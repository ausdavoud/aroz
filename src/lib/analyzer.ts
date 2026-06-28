/**
 * analyzer.ts
 *
 * Orchestrates the full analysis pipeline:
 *   preprocess → syllabify → meter-match
 *
 * Also handles poem-level meter consistency: if multiple lines exist, the
 * meter that appears most frequently across lines is promoted to rank 1.
 */

import { preprocess } from "./preprocessor";
import { syllabifyLine } from "./syllabifier";
import { matchMeters } from "./meter-matcher";
import type { Line, LineAnalysis, MeterDef, Weight, Syllable } from "./types";

// Lexicon and meters are imported as raw JSON; their types are defined inline.
type Lexicon = Record<
  string,
  { syllables: string[]; weights: Weight[]; finalCluster?: boolean }
>;

export interface AnalysisResult {
  lines: LineAnalysis[];
}

/**
 * Full analysis of a block of Persian poetic text.
 *
 * @param text   - raw input (one مصرع per line)
 * @param lexicon - imported lexicon JSON
 * @param meters  - imported meters JSON
 */
export function analyze(
  text: string,
  lexicon: Lexicon,
  meters: MeterDef[],
): AnalysisResult {
  const lines: Line[] = preprocess(text);

  if (lines.length === 0) return { lines: [] };

  // ── First pass: syllabify each line and build weight sequences ──────────
  const perLine: Array<{ syllables: Syllable[]; weights: Weight[] }> =
    lines.map((line) => {
      const syllables = syllabifyLine(line, lexicon);
      // Expand -U for meter matching but keep original for display
      const weights: Weight[] = syllables.map((s) => s.weight);
      return { syllables, weights };
    });

  // ── Second pass: match meters per line ──────────────────────────────────
  const lineAnalyses: LineAnalysis[] = perLine.map(({ syllables, weights }) => {
    const meterMatches = matchMeters(weights, meters);
    return {
      syllables,
      weightPattern: weights,
      meterMatches,
    };
  });

  // ── Third pass: poem-level consistency ──────────────────────────────────
  // If there are 2+ lines, find the meter name that appears most often as
  // the top candidate and re-sort lines so that shared meter is rank 1.
  if (lineAnalyses.length >= 2) {
    const topNames = lineAnalyses
      .map((la) => la.meterMatches[0]?.name)
      .filter(Boolean);

    const freq = new Map<string, number>();
    for (const name of topNames) freq.set(name, (freq.get(name) ?? 0) + 1);

    const consensusName = [...freq.entries()].sort(
      (a, b) => b[1] - a[1],
    )[0]?.[0];

    if (consensusName) {
      for (const la of lineAnalyses) {
        const idx = la.meterMatches.findIndex((m) => m.name === consensusName);
        if (idx > 0) {
          // Move the consensus match to the front and give it a confidence boost
          const [moved] = la.meterMatches.splice(idx, 1);
          moved.confidence = Math.min(1, moved.confidence * 1.1);
          la.meterMatches.unshift(moved);
        }
      }
    }
  }

  return { lines: lineAnalyses };
}
