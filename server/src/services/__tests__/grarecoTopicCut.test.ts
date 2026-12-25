import { describe, it, expect } from 'vitest';
import { MIN_CHARS_BEFORE_CUT, phraseCutMs, usableCutMs, windowStartMs } from '../grareco/topicCut.js';

const rows = [
  { content: '前の話の続きです', startTime: 1000 },
  { content: 'ということで、ここまでが壁の話でした', startTime: 2000 },
  { content: '次のテーマはワークの進め方です', startTime: 3000 },
];

describe('windowStartMs', () => {
  it('窓の先頭の時刻を返す。発言が無ければ null', () => {
    expect(windowStartMs(rows)).toBe(1000);
    expect(windowStartMs([])).toBeNull();
  });
});

describe('phraseCutMs', () => {
  it('締めくくりの言い方は、その発言までを前の 1 枚に入れる', () => {
    const cut = phraseCutMs(rows, 'ということで', 'wrapup')!;
    expect(rows.filter((r) => r.startTime < cut)).toHaveLength(2);
  });
  it('次へ移る言い方は、その発言から次の 1 枚にする', () => {
    const cut = phraseCutMs(rows, '次のテーマ', 'chapter')!;
    expect(rows.filter((r) => r.startTime < cut)).toHaveLength(2);
    expect(cut).toBe(3000);
  });
  it('言い方が見つからなければ区切らない', () => {
    expect(phraseCutMs(rows, 'ちなみに', 'switch')).toBeNull();
    expect(phraseCutMs(rows, null, null)).toBeNull();
  });
});

describe('usableCutMs', () => {
  it('前の話が十分あるときだけ区切る', () => {
    expect(usableCutMs(5000, 1000, MIN_CHARS_BEFORE_CUT)).toBe(5000);
    expect(usableCutMs(5000, 1000, MIN_CHARS_BEFORE_CUT - 1)).toBeUndefined();
  });
  it('前回使った位置より前や、位置なしでは区切らない', () => {
    expect(usableCutMs(1000, 1000, 9999)).toBeUndefined();
    expect(usableCutMs(null, 0, 9999)).toBeUndefined();
  });
});
