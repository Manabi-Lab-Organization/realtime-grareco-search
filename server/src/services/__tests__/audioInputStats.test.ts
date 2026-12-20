import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../db/index.js', () => ({ db: {} }));
vi.mock('../../db/schema.js', () => ({ meetingAudioStats: {} }));

import {
  addPcmChunk,
  flushAllAudioInputStats,
  isAudioInputStatsEnabled,
  meanSquareToDb,
  newTally,
  recordAudioInput,
  setAudioStatsWriterForTest,
  summarizeTally,
  sweepAudioInputStats,
  type AudioStatsRow,
} from '../audioInputStats.js';

function pcmOf(amplitude: number, samples: number): Buffer {
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(i % 2 === 0 ? amplitude : -amplitude, i * 2);
  return buf;
}

describe('meanSquareToDb', () => {
  it('上限いっぱいの音は 0 dB になる', () => {
    expect(meanSquareToDb(32768 * 32768)).toBeCloseTo(0, 5);
  });
  it('振幅が半分になると約 6 dB 下がる', () => {
    expect(meanSquareToDb(16384 * 16384)).toBeCloseTo(-6.02, 1);
  });
  it('無音や不正な値は下限の -100 dB になる', () => {
    expect(meanSquareToDb(0)).toBe(-100);
    expect(meanSquareToDb(Number.NaN)).toBe(-100);
  });
});

describe('addPcmChunk と summarizeTally', () => {
  it('何も足していなければ秒数 0・声の大きさは null', () => {
    const summary = summarizeTally(newTally());
    expect(summary.audioSeconds).toBe(0);
    expect(summary.speechRmsDb).toBeNull();
    expect(summary.rmsDb).toBe(-100);
    expect(summary.quietRatio).toBe(0);
  });

  it('1 秒ぶんの音の大きさと秒数を出す', () => {
    const tally = newTally();
    for (let i = 0; i < 10; i++) addPcmChunk(tally, pcmOf(3277, 1600));
    const summary = summarizeTally(tally);
    expect(summary.audioSeconds).toBe(1);
    expect(summary.rmsDb).toBeCloseTo(-20, 0);
    expect(summary.speechRmsDb).toBeCloseTo(-20, 0);
    expect(summary.peakDb).toBeCloseTo(-20, 0);
    expect(summary.quietRatio).toBe(0);
    expect(summary.clipRatio).toBe(0);
  });

  it('静かな区間は割合に数え、声の大きさの平均からは外す', () => {
    const tally = newTally();
    addPcmChunk(tally, pcmOf(3277, 1600));
    addPcmChunk(tally, pcmOf(10, 1600));
    addPcmChunk(tally, pcmOf(0, 1600));
    addPcmChunk(tally, pcmOf(10, 1600));
    const summary = summarizeTally(tally);
    expect(summary.quietRatio).toBe(0.75);
    expect(summary.speechRmsDb).toBeCloseTo(-20, 0);
    expect(summary.rmsDb).toBeLessThan(summary.speechRmsDb!);
  });

  it('上限に張り付いたサンプルの割合を出す', () => {
    const tally = newTally();
    addPcmChunk(tally, pcmOf(32767, 400));
    addPcmChunk(tally, pcmOf(3277, 1200));
    const summary = summarizeTally(tally);
    expect(summary.clipRatio).toBe(0.25);
    expect(summary.peakDb).toBeCloseTo(0, 1);
  });

  it('空のかたまりと端数の 1 バイトで落ちない', () => {
    const tally = newTally();
    addPcmChunk(tally, Buffer.alloc(0));
    addPcmChunk(tally, Buffer.alloc(1));
    addPcmChunk(tally, Buffer.concat([pcmOf(3277, 2), Buffer.alloc(1)]));
    expect(tally.chunkCount).toBe(1);
    expect(tally.sampleCount).toBe(2);
  });
});

describe('isAudioInputStatsEnabled', () => {
  it('off と書いたときだけ止まる', () => {
    expect(isAudioInputStatsEnabled({})).toBe(true);
    expect(isAudioInputStatsEnabled({ AUDIO_INPUT_STATS: '' })).toBe(true);
    expect(isAudioInputStatsEnabled({ AUDIO_INPUT_STATS: ' OFF ' })).toBe(false);
    expect(isAudioInputStatsEnabled({ AUDIO_INPUT_STATS: 'false' })).toBe(true);
  });
});

describe('recordAudioInput', () => {
  let rows: AudioStatsRow[];
  const T0 = Date.UTC(2001, 0, 10, 10, 0, 0);

  beforeEach(() => {
    rows = [];
    setAudioStatsWriterForTest(async (row) => { rows.push(row); });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.AUDIO_INPUT_STATS;
  });

  afterEach(() => {
    flushAllAudioInputStats();
    setAudioStatsWriterForTest(null);
    vi.restoreAllMocks();
    delete process.env.AUDIO_INPUT_STATS;
  });

  it('5 分たつと 1 行を書き出し、次の区間を始める', () => {
    recordAudioInput(1, pcmOf(3277, 1600), 'native_ws', T0);
    recordAudioInput(1, pcmOf(3277, 1600), 'native_ws', T0 + 299_000);
    expect(rows).toHaveLength(0);
    recordAudioInput(1, pcmOf(3277, 1600), 'native_ws', T0 + 300_000);
    expect(rows).toHaveLength(1);
    expect(rows[0].meetingId).toBe(1);
    expect(rows[0].channel).toBe('native_ws');
    expect(rows[0].windowStartedAt.getTime()).toBe(T0);
    flushAllAudioInputStats();
    expect(rows).toHaveLength(2);
    expect(rows[1].windowStartedAt.getTime()).toBe(T0 + 300_000);
  });

  it('音声が 1 分来なければ残りを書き出す', () => {
    recordAudioInput(2, pcmOf(3277, 1600), 'socket_io', T0);
    sweepAudioInputStats(T0 + 59_000);
    expect(rows).toHaveLength(0);
    sweepAudioInputStats(T0 + 60_000);
    expect(rows).toHaveLength(1);
    sweepAudioInputStats(T0 + 120_000);
    expect(rows).toHaveLength(1);
  });

  it('会議ごとに別々に数える', () => {
    recordAudioInput(3, pcmOf(3277, 1600), 'browser_ws', T0);
    recordAudioInput(4, pcmOf(100, 1600), 'native_ws', T0);
    flushAllAudioInputStats();
    expect(rows.map((r) => r.meetingId).sort()).toEqual([3, 4]);
  });

  it('AUDIO_INPUT_STATS=off なら何も残さない', () => {
    process.env.AUDIO_INPUT_STATS = 'off';
    recordAudioInput(5, pcmOf(3277, 1600), 'native_ws', T0);
    flushAllAudioInputStats();
    expect(rows).toHaveLength(0);
  });

  it('保存に失敗しても例外を外へ出さない', async () => {
    setAudioStatsWriterForTest(async () => { throw new Error('db down'); });
    recordAudioInput(6, pcmOf(3277, 1600), 'native_ws', T0);
    expect(() => flushAllAudioInputStats()).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(console.error).toHaveBeenCalled();
  });
});
