/**
 * meter-matcher.ts
 *
 * Matches a sequence of syllable weights against the classical meter database.
 *
 * Algorithm:
 *   For each meter definition, attempt to greedily fit its feet left-to-right.
 *   For each foot position, the variant (canonical or زحاف substitution) that
 *   best fits the remaining weight sequence is chosen.
 *   A confidence score is computed as:
 *       matched_positions / total_expected_positions
 *   where -U syllables contribute 1.5 (they occupy two meter positions but one
 *   display cell).
 *
 * Returns the top-N matches sorted by confidence (descending).
 */

import type { MeterDef, MeterMatch, Weight } from './types';

const TOP_N = 3;

/**
 * Expand syllable weights so -U occupies two positions in the pattern.
 * The expanded array is used purely for pattern comparison.
 */
function expandWeights(weights: Weight[]): Weight[] {
  const out: Weight[] = [];
  for (const w of weights) {
    if (w === '-U') {
      out.push('-', 'U');
    } else {
      out.push(w);
    }
  }
  return out;
}

/**
 * Score how well `actual` (a slice of the expanded weight sequence) matches
 * `pattern` (a foot pattern from the meter DB).
 *
 * Returns a value 0..1.  Partial overlap (when the input is shorter than the
 * pattern) is penalised proportionally to the missing positions.
 */
function scoreFootMatch(actual: Weight[], patternLen: number, pattern: Weight[]): number {
  let matched = 0;
  for (let i = 0; i < patternLen; i++) {
    const a = actual[i];
    const p = pattern[i];
    if (a === undefined) break; // ran out of input
    if (a === p) {
      matched += 1;
    } else if ((a === '-' && p === 'U') || (a === 'U' && p === '-')) {
      matched += 0.3; // wrong-weight mismatch, small partial credit
    }
  }
  return matched / patternLen;
}

/**
 * Given a flat array of syllable weights (already expanded for -U), attempt
 * to match `meter` and return a MeterMatch or null if catastrophically bad.
 */
function matchOneMeter(
  expanded: Weight[],
  originalSyllables: Weight[],
  meter: MeterDef,
): MeterMatch | null {
  let pos = 0; // position in the EXPANDED sequence
  let origPos = 0; // position in the ORIGINAL (unexpanded) syllable array

  const arkan: string[] = [];
  const footBoundaries: number[] = []; // in terms of original syllable indices
  let totalScore = 0;
  let totalExpected = 0;

  for (const foot of meter.feet) {
    if (pos >= expanded.length && totalExpected > 0) break;

    // Build list of (name, pattern) to try
    const candidates = [
      { name: foot.name, pattern: foot.canonical },
      ...foot.variants.map(v => ({ name: v.name, pattern: v.pattern })),
    ];

    let best = { score: -1, name: foot.name, pattern: foot.canonical };

    for (const cand of candidates) {
      const slice = expanded.slice(pos, pos + cand.pattern.length);
      const s = scoreFootMatch(slice, cand.pattern.length, cand.pattern);
      if (s > best.score) {
        best = { score: s, name: cand.name, pattern: cand.pattern };
      }
    }

    // Advance by the best pattern length in the EXPANDED sequence
    const expandedAdvance = best.pattern.length;
    pos += expandedAdvance;

    // Advance in the ORIGINAL syllable array by mapping expanded positions back.
    // We track by re-counting: each -U original syllable costs 2 expanded positions.
    let origAdvance = 0;
    let used = 0;
    while (used < expandedAdvance && (origPos + origAdvance) < originalSyllables.length) {
      const w = originalSyllables[origPos + origAdvance];
      used += w === '-U' ? 2 : 1;
      origAdvance++;
    }
    origPos += origAdvance;

    arkan.push(best.name);
    footBoundaries.push(origPos);
    totalScore += best.score * best.pattern.length;
    totalExpected += best.pattern.length;
  }

  // Penalise leftover syllables (input longer than the meter expects)
  const remaining = expanded.length - pos;
  totalExpected += remaining;
  // Leftover add 0 to score but inflate the denominator → lowers confidence.

  if (totalExpected === 0) return null;

  const confidence = Math.min(1, totalScore / totalExpected);

  return {
    name: meter.name,
    arkan,
    confidence,
    footBoundaries,
  };
}

/**
 * Match a weight sequence against all meters in the database.
 * Returns up to TOP_N matches sorted by confidence (best first).
 */
export function matchMeters(
  syllableWeights: Weight[],
  meters: MeterDef[],
): MeterMatch[] {
  if (syllableWeights.length === 0) return [];

  const expanded = expandWeights(syllableWeights);

  const results: MeterMatch[] = [];

  for (const meter of meters) {
    const match = matchOneMeter(expanded, syllableWeights, meter);
    if (match) results.push(match);
  }

  // Sort by confidence descending
  results.sort((a, b) => b.confidence - a.confidence);

  return results.slice(0, TOP_N);
}
