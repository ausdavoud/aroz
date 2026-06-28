/**
 * syllabifier.ts
 *
 * Converts a Line (array of Tokens) into a flat array of Syllables using
 * two strategies in order:
 *   1. Lexicon lookup  – fast, pre-verified
 *   2. Rule-based fallback – heuristic, marks ambiguous cases
 *
 * Cross-word effects handled here:
 *   • ZWNJ+ی (ezafe): adds standalone U syllable after the base word
 *   • Final-cluster split: words flagged as `finalCluster` in the lexicon
 *     get their last consonant detached as a U syllable when the NEXT token
 *     starts with a consonant.
 *   • Pausa: the very last syllable of the line is always forced to (-).
 */

import type { Line, Syllable, Weight } from "./types";

// ─── Lexicon entry type (mirrors lexicon.json schema) ─────────────────────
interface LexEntry {
  syllables: string[];
  weights: Weight[];
  /** Word ends in a consonant cluster; last C splits off as U before next C */
  finalCluster?: boolean;
}

type Lexicon = Record<string, LexEntry>;

// ─── Persian letter sets ───────────────────────────────────────────────────

/** Letters that can serve as CONSONANT onsets / codas */
const CONSONANTS = new Set([
  "ب",
  "پ",
  "ت",
  "ث",
  "ج",
  "چ",
  "ح",
  "خ",
  "د",
  "ذ",
  "ر",
  "ز",
  "ژ",
  "س",
  "ش",
  "ص",
  "ض",
  "ط",
  "ظ",
  "ع",
  "غ",
  "ف",
  "ق",
  "ک",
  "گ",
  "ل",
  "م",
  "ن",
  "ه",
  "و",
  "ی",
]);

/** Pure long-vowel marker letters (in non-initial, post-consonant positions) */
const LONG_VOWEL_LETTERS = new Set(["ا", "آ", "و", "ی"]);

/** Initial alef forms that represent a short vowel (alef-wasl) or long â (alef with madda) */
const INITIAL_ALEF = new Set(["ا", "آ", "إ", "أ"]);

// ─── Phoneme representation for the rule-based engine ─────────────────────

type PhoKind =
  | "C" // consonant
  | "LV" // long vowel letter (ا/آ medial, ی/و post-consonant)
  | "AI" // initial alef (short vowel, alef-wasl, or long â at word start)
  | "WC" // و acting as consonant /v/ (appears before ا)
  | "SH" // silent final ه (he-ye ghayrmolfuz, after consonant)
  | "RH"; // real coda /h/ (ه after a long vowel)

interface Phon {
  kind: PhoKind;
  char: string;
}

// ─── Parse a single written word into a phoneme sequence ──────────────────

function parsePhonemes(word: string): Phon[] {
  const chars = [...word.normalize("NFC")];
  // Strip combining diacritics for structural analysis
  const clean = chars.filter(
    (c) => c.charCodeAt(0) < 0x064b || c.charCodeAt(0) > 0x0670,
  );
  const result: Phon[] = [];

  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    const isFirst = i === 0;
    const isLast = i === clean.length - 1;
    const prev = result[result.length - 1] ?? null;
    const nextChar = clean[i + 1] ?? null;

    if (c === "ا" || c === "آ") {
      if (isFirst) {
        result.push({ kind: "AI", char: c });
      } else {
        result.push({ kind: "LV", char: c });
      }
    } else if (c === "و") {
      // و before ا → consonant /v/
      if (prev?.kind === "C" && nextChar === "ا") {
        result.push({ kind: "WC", char: c });
      } else if (
        prev?.kind === "C" ||
        prev?.kind === "AI" ||
        prev?.kind === "WC"
      ) {
        result.push({ kind: "LV", char: c }); // long vowel /u/ or /o/
      } else {
        result.push({ kind: "C", char: c }); // consonant /v/
      }
    } else if (c === "ی") {
      if (isFirst) {
        result.push({ kind: "C", char: c }); // consonant /y/
      } else if (
        prev?.kind === "C" ||
        prev?.kind === "AI" ||
        prev?.kind === "WC"
      ) {
        result.push({ kind: "LV", char: c }); // long vowel /i/ or /e/
      } else {
        result.push({ kind: "C", char: c }); // consonant /y/ after vowel
      }
    } else if (c === "ه") {
      if (isLast) {
        // After consonant → silent he; after long vowel → real /h/ coda
        if (prev?.kind === "C" || prev === null) {
          result.push({ kind: "SH", char: c });
        } else {
          result.push({ kind: "RH", char: c });
        }
      } else {
        result.push({ kind: "C", char: c }); // medial ه = consonant /h/
      }
    } else if (CONSONANTS.has(c)) {
      result.push({ kind: "C", char: c });
    }
    // Skip tatweel, diacritics already filtered above
  }

  return result;
}

// ─── Build syllables from a phoneme sequence ──────────────────────────────

function buildSyllables(phonemes: Phon[], wordIndex: number): Syllable[] {
  const result: Syllable[] = [];
  let i = 0;

  while (i < phonemes.length) {
    const p = phonemes[i];

    // Skip initial-alef: it represents either a very short onset or is elided.
    // We treat it as starting a syllable with a "long" reading if it is آ, or
    // as a bare short vowel syllable.
    if (p.kind === "AI") {
      const isLongAlef = p.char === "آ";
      i++;
      // Look ahead: is the next phoneme a consonant?
      if (i < phonemes.length && phonemes[i].kind === "C") {
        // Consume the consonant as the coda → CVC = - (or CVVC = -U for آ)
        const coda = phonemes[i];
        i++;
        const afterCoda = phonemes[i] ?? null;
        if (!afterCoda) {
          // Word is just آ/ا + C  (e.g. آب)
          result.push({
            text: p.char + coda.char,
            weight: isLongAlef ? "-" : "-",
            ambiguous: false,
            reason: "initial-alef + coda → one heavy syllable (-)",
            wordIndex,
            overridden: false,
          });
        } else {
          // e.g. آمد → آ(-) then مد(-)
          result.push({
            text: p.char,
            weight: "-",
            ambiguous: false,
            reason: "initial-alef → long syllable (-)",
            wordIndex,
            overridden: false,
          });
          i--; // put coda back as onset of next syllable
        }
      } else {
        // Bare initial alef (e.g. در اندیشه where "ا" precedes "ن")
        result.push({
          text: p.char,
          weight: isLongAlef ? "-" : "U",
          ambiguous: true,
          reason: "initial-alef standalone → assumed long",
          wordIndex,
          overridden: false,
        });
      }
      continue;
    }

    if (p.kind !== "C" && p.kind !== "WC") {
      i++;
      continue; // shouldn't happen, but skip stray phonemes
    }

    // ── We are at a consonant onset ──────────────────────────────────────
    const onset = p;
    i++;

    if (i >= phonemes.length) {
      // Bare final consonant → epenthetic short vowel (U)
      result.push({
        text: onset.char,
        weight: "U",
        ambiguous: true,
        reason: "bare final consonant → epenthetic short vowel (U)",
        wordIndex,
        overridden: false,
      });
      break;
    }

    const next = phonemes[i];

    if (next.kind === "LV") {
      // ── Consonant + Long Vowel ────────────────────────────────────────
      const vowel = next;
      i++;
      const potential = phonemes[i] ?? null;

      if (!potential) {
        // CVV – no coda; بلند (-)
        result.push({
          text: onset.char + vowel.char,
          weight: "-",
          ambiguous: false,
          reason: "C+LV (no coda) = CVV → بلند (-)",
          wordIndex,
          overridden: false,
        });
      } else if (potential.kind === "C" || potential.kind === "WC") {
        // Is this coda consonant the last phoneme?
        const afterCoda = phonemes[i + 1] ?? null;
        if (!afterCoda) {
          // CVVC (long vowel + final coda) → کشیده (-U)
          i++;
          result.push({
            text: onset.char + vowel.char + potential.char,
            weight: "-U",
            ambiguous: false,
            reason: "C+LV+C (final) = CVVC → کشیده (-U)",
            wordIndex,
            overridden: false,
          });
        } else {
          // More phonemes follow → the C is onset of the next syllable → CVV (-)
          result.push({
            text: onset.char + vowel.char,
            weight: "-",
            ambiguous: false,
            reason: "C+LV+C (non-final, C is next onset) = CVV → بلند (-)",
            wordIndex,
            overridden: false,
          });
        }
      } else if (potential.kind === "SH") {
        // Silent final ه after long vowel: the ه is silent – leave as CVV (-)
        // (e.g. the final ه in "آگاهه" which is unusual, but guard against it)
        result.push({
          text: onset.char + vowel.char,
          weight: "-",
          ambiguous: false,
          reason: "C+LV+SH (silent-he after LV) → CVV (-)",
          wordIndex,
          overridden: false,
        });
        i++; // consume SH
      } else if (potential.kind === "RH") {
        // Real /h/ coda after long vowel (e.g. شاه = šâh) → CVVC = -U
        i++;
        result.push({
          text: onset.char + vowel.char + potential.char,
          weight: "-U",
          ambiguous: false,
          reason: "C+LV+RH (real h coda) = CVVC → کشیده (-U)",
          wordIndex,
          overridden: false,
        });
      } else {
        // Fallback
        result.push({
          text: onset.char + vowel.char,
          weight: "-",
          ambiguous: true,
          reason: "C+LV → assumed بلند (-)",
          wordIndex,
          overridden: false,
        });
      }
    } else if (next.kind === "C" || next.kind === "WC") {
      // ── Consonant + Consonant (implicit short vowel between them) ─────
      // Look ahead: if the consonant after this one is itself followed by a
      // long vowel, it is an onset (not a coda) → current C gets a short syllable (U).
      // Otherwise: CC → CVC = بلند (-).
      const afterNext = phonemes[i + 1] ?? null;
      const nextIsOnset =
        afterNext !== null &&
        (afterNext.kind === "LV" ||
          (afterNext.kind === "WC" && phonemes[i + 2]?.kind === "LV"));

      if (nextIsOnset) {
        // next consonant will be onset of a long-vowel syllable → current C = U
        result.push({
          text: onset.char,
          weight: "U",
          ambiguous: true,
          reason: "C before C+LV → implied short vowel only → کوتاه (U)",
          wordIndex,
          overridden: false,
        });
        // Don't consume `next`; it will become the onset on the next iteration
      } else {
        // CVC → بلند (-)
        const coda = next;
        i++;
        result.push({
          text: onset.char + coda.char,
          weight: "-",
          ambiguous: true,
          reason: "CC → CVC (implied short vowel) → بلند (-)",
          wordIndex,
          overridden: false,
        });
      }
    } else if (next.kind === "SH") {
      // ── Consonant + Silent He → CV short vowel (U) ───────────────────
      i++;
      result.push({
        text: onset.char,
        weight: "U",
        ambiguous: false,
        reason: "C+SH (silent he) = CV → کوتاه (U)",
        wordIndex,
        overridden: false,
      });
    } else if (next.kind === "RH") {
      // Real /h/ without preceding long vowel → treat as CVC (-)
      i++;
      result.push({
        text: onset.char + next.char,
        weight: "-",
        ambiguous: true,
        reason: "C+RH (real h) = CVC → بلند (-)",
        wordIndex,
        overridden: false,
      });
    } else {
      result.push({
        text: onset.char,
        weight: "-",
        ambiguous: true,
        reason: "unknown structure → assumed بلند (-)",
        wordIndex,
        overridden: false,
      });
      i++;
    }
  }

  return result;
}

// ─── Syllabify a single word part ─────────────────────────────────────────

function syllabifyPart(
  part: string,
  wordIndex: number,
  lexicon: Lexicon,
): { syllables: Syllable[]; finalCluster: boolean } {
  // 1. Lexicon lookup (exact match)
  const entry = lexicon[part];
  if (entry) {
    const syllables = entry.syllables.map((text, j) => ({
      text,
      weight: entry.weights[j],
      ambiguous: false,
      reason: "lexicon",
      wordIndex,
      overridden: false,
    }));
    return { syllables, finalCluster: entry.finalCluster ?? false };
  }

  // 2. Rule-based fallback
  const phonemes = parsePhonemes(part);
  const syllables = buildSyllables(phonemes, wordIndex);
  // Detect final cluster from the written form:
  // ends in two consecutive consonant letters (not ا/آ)
  const cleanPart = part.replace(/[\u200C\u200D]/g, "");
  const chars = [...cleanPart];
  const last = chars[chars.length - 1] ?? "";
  const secondLast = chars[chars.length - 2] ?? "";
  const isVowelChar = (c: string) =>
    c === "ا" || c === "آ" || c === "و" || c === "ی" || c === "ه";
  const finalCluster =
    CONSONANTS.has(last) &&
    !isVowelChar(last) &&
    CONSONANTS.has(secondLast) &&
    !isVowelChar(secondLast);

  return { syllables, finalCluster };
}

// ─── Standalone word analysis (used by merge in UI) ─────────────────────

/**
 * Analyse a single Persian word string using only rule-based fallback.
 * Useful for re-evaluating the weight of a merged syllable.
 */
export function syllabifyWord(word: string): Syllable[] {
  const { syllables } = syllabifyPart(word, 0, {});
  return syllables;
}

// ─── Main export ──────────────────────────────────────────────────────────

/**
 * Convert a pre-processed Line into a flat array of Syllables.
 *
 * Handles:
 *  • Lexicon lookup
 *  • Rule-based fallback
 *  • ZWNJ-split parts (ezafe ی, morpheme boundaries)
 *  • Final-cluster split before consonant-initial next token
 *  • Pausa (last syllable always -)
 */
export function syllabifyLine(line: Line, lexicon: Lexicon): Syllable[] {
  const result: Syllable[] = [];
  const tokens = line.tokens;

  for (let ti = 0; ti < tokens.length; ti++) {
    const token = tokens[ti];
    const nextToken = tokens[ti + 1] ?? null;

    // Process each ZWNJ-split part of this token
    for (let pi = 0; pi < token.parts.length; pi++) {
      const part = token.parts[pi];
      const { syllables, finalCluster } = syllabifyPart(part, ti, lexicon);

      // Apply final-cluster split: if this part ends in a consonant cluster
      // AND the very next thing in the stream starts with a consonant,
      // detach the last consonant of the last syllable as a separate U syllable.
      const isLastPart = pi === token.parts.length - 1;
      const nextStartsWithConsonant = isLastPart
        ? nextToken !== null &&
          !nextToken.startsWithAlef &&
          consonantInitial(nextToken.text)
        : false; // Within a ZWNJ group, don't split

      if (
        finalCluster &&
        isLastPart &&
        nextStartsWithConsonant &&
        syllables.length > 0
      ) {
        const lastSyl = syllables[syllables.length - 1];
        const lastSylChars = [...lastSyl.text];
        if (
          lastSylChars.length >= 2 &&
          CONSONANTS.has(lastSylChars[lastSylChars.length - 1])
        ) {
          // Split last consonant off
          const splitChar = lastSylChars[lastSylChars.length - 1];
          const baseText = lastSylChars.slice(0, -1).join("");
          syllables[syllables.length - 1] = {
            ...lastSyl,
            text: baseText,
            reason: lastSyl.reason + " [cluster-base]",
          };
          syllables.push({
            text: splitChar,
            weight: "U",
            ambiguous: false,
            reason:
              "final-cluster split before consonant-initial next word → U",
            wordIndex: ti,
            overridden: false,
          });
        }
      }

      result.push(...syllables);
    }
  }

  // Pausa rule: the last syllable of the line is always long (-)
  if (result.length > 0) {
    const last = result[result.length - 1];
    if (last.weight === "U" && !last.overridden) {
      result[result.length - 1] = {
        ...last,
        weight: "-",
        reason: last.reason + " + pausa (line-end lengthening → -)",
      };
    }
  }

  return result;
}

// ─── Helpers ──────────────────────────────────────────────────────────────

function consonantInitial(tokenText: string): boolean {
  const clean = tokenText.replace(/[\u200C\u200D\u0640]/g, "");
  const first = [...clean][0] ?? "";
  return CONSONANTS.has(first) && first !== "ا" && first !== "آ";
}
