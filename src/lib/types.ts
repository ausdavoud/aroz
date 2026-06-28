// ─── Prosodic weight ───────────────────────────────────────────────────────
// "-"  = هجای بلند  (long):     CVC (short vowel) or CVV (long vowel, no coda)
// "U"  = هجای کوتاه (short):    CV  (consonant + short vowel, no coda)
// "-U" = هجای کشیده (overlong): CVVC (consonant + LONG vowel + coda consonant)
export type Weight = '-' | 'U' | '-U';

// ─── A single هجا (syllable) with its weight ──────────────────────────────
export interface Syllable {
  /** Written Persian text of this syllable, used for display */
  text: string;
  /** Prosodic weight */
  weight: Weight;
  /** True if we could not determine weight confidently */
  ambiguous: boolean;
  /** Human-readable explanation of why this weight was assigned */
  reason: string;
  /** Index of the source word token in the line */
  wordIndex: number;
  /** True if the user has manually overridden the weight */
  overridden: boolean;
}

// ─── Tokenizer output ─────────────────────────────────────────────────────
export interface Token {
  /** Original written text of the token (space-separated word) */
  text: string;
  /** Zero-based index in the token array for this line */
  index: number;
  /**
   * Sub-parts after splitting on ZWNJ (نیم‌فاصله, U+200C).
   * e.g. "پروانه‌ی"  →  ["پروانه", "ی"]
   * Words without ZWNJ → ["fullword"]
   */
  parts: string[];
  /** True if the token contains at least one ZWNJ */
  hasZWNJ: boolean;
  /**
   * True if the last letter of the full token is ه (he-ye ghayrmolfuz).
   * Used for cross-word silent-he handling.
   */
  hasSilentFinalHe: boolean;
  /**
   * True if the first letter is ا or آ (potential alef-wasl).
   * Used for cross-word elision logic.
   */
  startsWithAlef: boolean;
}

// ─── A single line (مصرع) of input text ───────────────────────────────────
export interface Line {
  raw: string;
  tokens: Token[];
}

// ─── Meter database types ──────────────────────────────────────────────────
export interface FootVariant {
  name: string;
  pattern: Weight[];
}

export interface FootDef {
  name: string;
  canonical: Weight[];
  variants: FootVariant[];
}

export interface MeterDef {
  name: string;
  feet: FootDef[];
}

// ─── Meter matching result ─────────────────────────────────────────────────
export interface MeterMatch {
  name: string;
  /** Foot names actually matched (may include زحاف substitutions) */
  arkan: string[];
  /** 0–1 confidence score */
  confidence: number;
  /**
   * Syllable index (exclusive upper bound) where each foot ends.
   * footBoundaries[i] is the index of the first syllable of foot i+1.
   * Length == arkan.length.
   */
  footBoundaries: number[];
}

// ─── Full analysis of one line ─────────────────────────────────────────────
export interface LineAnalysis {
  syllables: Syllable[];
  /** The flat weight sequence, already expanded (-U → ['-','U'] for matching) */
  weightPattern: Weight[];
  meterMatches: MeterMatch[];
}
