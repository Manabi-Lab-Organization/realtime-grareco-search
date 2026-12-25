
export interface TimedText {
  content: string;
  startTime: number;
}

export const MIN_CHARS_BEFORE_CUT = 1000;

export function windowStartMs(rows: TimedText[]): number | null {
  if (rows.length === 0) return null;
  return Math.min(...rows.map((r) => r.startTime));
}

const CLOSING_CATEGORIES: ReadonlySet<string> = new Set(['wrapup', 'recess']);

export function phraseCutMs(rows: TimedText[], phrase: string | null, category: string | null): number | null {
  if (!phrase) return null;
  const hit = rows.find((r) => r.content.includes(phrase));
  if (!hit) return null;
  return CLOSING_CATEGORIES.has(category ?? '') ? hit.startTime + 1 : hit.startTime;
}

export function usableCutMs(
  cutMs: number | null,
  lastFiredTranscriptEndMs: number,
  charsBeforeCut: number,
): number | undefined {
  if (cutMs === null || cutMs <= lastFiredTranscriptEndMs) return undefined;
  return charsBeforeCut >= MIN_CHARS_BEFORE_CUT ? cutMs : undefined;
}
