import type { Line, Token } from './types';

const ZWNJ = '\u200C';          // نیم‌فاصله
const TATWEEL = '\u0640';       // کشیده

// Letters that, when appearing as the final character of a word, indicate
// the word ends in a vowel sound (important for cross-word elision).
const FINAL_VOWEL_CHARS = new Set(['ا', 'آ', 'و', 'ی', 'ه']);

// Letters that begin a word as alef-wasl (potential elision target).
const ALEF_CHARS = new Set(['ا', 'آ', 'إ', 'أ', 'ؤ', 'ئ']);

// Diacritics that carry phonetic information – we preserve them but strip
// them for structural analysis.
const DIACRITICS_RE = /[\u064B-\u0652\u0670\u0671]/g;

/**
 * Normalize and split raw input into an array of Lines.
 * One non-empty text line → one مصرع.
 */
export function preprocess(input: string): Line[] {
  // NFC normalisation ensures combining characters are in canonical form.
  const text = input.normalize('NFC');

  return text
    .split(/\n/)
    .map(raw => raw.trim())
    .filter(raw => raw.length > 0)
    .map(raw => ({
      raw,
      tokens: tokenizeLine(raw),
    }));
}

function tokenizeLine(line: string): Token[] {
  // Split on runs of white-space to get space-delimited words.
  const words = line.split(/\s+/).filter(w => w.length > 0);
  return words.map((word, index) => buildToken(word, index));
}

function buildToken(raw: string, index: number): Token {
  // Remove tatweel (purely cosmetic extension strokes).
  const text = raw.replace(TATWEEL, '');

  // Split on ZWNJ to get morpheme parts.
  // Example: "پروانه‌ی" → ["پروانه", "ی"]
  const parts = text.split(ZWNJ).filter(p => p.length > 0);
  const hasZWNJ = text.includes(ZWNJ);

  // Structural metadata derived from the final and first characters
  // of the *full* written token (excluding diacritics).
  const clean = text.replace(DIACRITICS_RE, '');
  const lastChar = clean[clean.length - 1] ?? '';
  const firstChar = clean[0] ?? '';

  return {
    text,
    index,
    parts,
    hasZWNJ,
    hasSilentFinalHe: lastChar === 'ه',
    startsWithAlef: ALEF_CHARS.has(firstChar),
  };
}
