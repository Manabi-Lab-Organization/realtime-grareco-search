import { db } from '../db/index.js';
import { meetingAudioStats } from '../db/schema.js';

export const QUIET_THRESHOLD_DB = -50;
const FULL_SCALE = 32768;
const CLIP_AMPLITUDE = 32700;
const SAMPLES_PER_SECOND = 16000;
const MIN_DB = -100;
const WINDOW_MS = 5 * 60_000;
const IDLE_MS = 60_000;
const SWEEP_INTERVAL_MS = 30_000;

export type AudioChannel = 'native_ws' | 'socket_io' | 'browser_ws';

export interface AudioLevelSummary {
  audioSeconds: number;
  rmsDb: number;
  speechRmsDb: number | null;
  peakDb: number;
  clipRatio: number;
  quietRatio: number;
}

export interface AudioLevelTally {
  sampleCount: number;
  squareSum: number;
  loudSampleCount: number;
  loudSquareSum: number;
  maxAmplitude: number;
  clippedCount: number;
  chunkCount: number;
  quietChunkCount: number;
}

export interface AudioStatsRow extends AudioLevelSummary {
  meetingId: number;
  channel: AudioChannel;
  windowStartedAt: Date;
}

export function meanSquareToDb(meanSquare: number): number {
  if (!Number.isFinite(meanSquare) || meanSquare <= 0) return MIN_DB;
  const value = 10 * Math.log10(meanSquare / (FULL_SCALE * FULL_SCALE));
  return value < MIN_DB ? MIN_DB : value;
}

export function newTally(): AudioLevelTally {
  return {
    sampleCount: 0,
    squareSum: 0,
    loudSampleCount: 0,
    loudSquareSum: 0,
    maxAmplitude: 0,
    clippedCount: 0,
    chunkCount: 0,
    quietChunkCount: 0,
  };
}

export function addPcmChunk(tally: AudioLevelTally, pcm: Buffer): void {
  const count = Math.floor(pcm.length / 2);
  if (count === 0) return;
  let squareSum = 0;
  let maxAmplitude = 0;
  let clippedCount = 0;
  for (let offset = 0; offset < count * 2; offset += 2) {
    const sample = pcm.readInt16LE(offset);
    const amplitude = Math.abs(sample);
    squareSum += sample * sample;
    if (amplitude > maxAmplitude) maxAmplitude = amplitude;
    if (amplitude >= CLIP_AMPLITUDE) clippedCount += 1;
  }
  tally.sampleCount += count;
  tally.squareSum += squareSum;
  tally.clippedCount += clippedCount;
  tally.chunkCount += 1;
  if (maxAmplitude > tally.maxAmplitude) tally.maxAmplitude = maxAmplitude;
  if (meanSquareToDb(squareSum / count) < QUIET_THRESHOLD_DB) {
    tally.quietChunkCount += 1;
  } else {
    tally.loudSampleCount += count;
    tally.loudSquareSum += squareSum;
  }
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function summarizeTally(tally: AudioLevelTally): AudioLevelSummary {
  const hasSamples = tally.sampleCount > 0;
  return {
    audioSeconds: Math.round(tally.sampleCount / SAMPLES_PER_SECOND),
    rmsDb: roundTo(meanSquareToDb(hasSamples ? tally.squareSum / tally.sampleCount : 0), 1),
    speechRmsDb: tally.loudSampleCount > 0
      ? roundTo(meanSquareToDb(tally.loudSquareSum / tally.loudSampleCount), 1)
      : null,
    peakDb: roundTo(meanSquareToDb(tally.maxAmplitude * tally.maxAmplitude), 1),
    clipRatio: hasSamples ? roundTo(tally.clippedCount / tally.sampleCount, 4) : 0,
    quietRatio: tally.chunkCount > 0 ? roundTo(tally.quietChunkCount / tally.chunkCount, 4) : 0,
  };
}

export function isAudioInputStatsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.AUDIO_INPUT_STATS ?? '').trim().toLowerCase() !== 'off';
}

type RowWriter = (row: AudioStatsRow) => Promise<void>;

const writeRowToDb: RowWriter = async (row) => {
  await db.insert(meetingAudioStats).values(row);
};

let writeRow: RowWriter = writeRowToDb;

export function setAudioStatsWriterForTest(writer: RowWriter | null): void {
  writeRow = writer ?? writeRowToDb;
}

interface OpenWindow {
  tally: AudioLevelTally;
  channel: AudioChannel;
  startedAt: number;
  lastAudioAt: number;
}

const openWindows = new Map<number, OpenWindow>();
let sweepTimer: NodeJS.Timeout | null = null;

function closeWindow(meetingId: number, window: OpenWindow): void {
  if (window.tally.sampleCount === 0) return;
  const summary = summarizeTally(window.tally);
  const speech = summary.speechRmsDb === null ? '-' : `${summary.speechRmsDb}dB`;
  console.log(
    `[audio-input] meetingId=${meetingId} channel=${window.channel} seconds=${summary.audioSeconds}`
    + ` speech=${speech} overall=${summary.rmsDb}dB peak=${summary.peakDb}dB`
    + ` quiet=${Math.round(summary.quietRatio * 100)}% clipped=${(summary.clipRatio * 100).toFixed(2)}%`,
  );
  writeRow({ meetingId, channel: window.channel, windowStartedAt: new Date(window.startedAt), ...summary })
    .catch((err) => {
      console.error(`[audio-input] meetingId=${meetingId} の記録を保存できませんでした:`, err instanceof Error ? err.message : err);
    });
}

function stopSweepIfIdle(): void {
  if (openWindows.size > 0 || !sweepTimer) return;
  clearInterval(sweepTimer);
  sweepTimer = null;
}

export function sweepAudioInputStats(now: number = Date.now()): void {
  for (const [meetingId, window] of openWindows) {
    if (now - window.lastAudioAt < IDLE_MS) continue;
    closeWindow(meetingId, window);
    openWindows.delete(meetingId);
  }
  stopSweepIfIdle();
}

export function flushAllAudioInputStats(): void {
  for (const [meetingId, window] of openWindows) closeWindow(meetingId, window);
  openWindows.clear();
  stopSweepIfIdle();
}

function ensureSweepTimer(): void {
  if (sweepTimer) return;
  sweepTimer = setInterval(() => {
    try {
      sweepAudioInputStats();
    } catch {
      return;
    }
  }, SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();
}

export function recordAudioInput(meetingId: number, pcm: Buffer, channel: AudioChannel, now: number = Date.now()): void {
  try {
    if (!isAudioInputStatsEnabled()) return;
    let window = openWindows.get(meetingId);
    if (window && now - window.startedAt >= WINDOW_MS) {
      closeWindow(meetingId, window);
      window = undefined;
    }
    if (!window) {
      window = { tally: newTally(), channel, startedAt: now, lastAudioAt: now };
      openWindows.set(meetingId, window);
    }
    addPcmChunk(window.tally, pcm);
    window.lastAudioAt = now;
    ensureSweepTimer();
  } catch {
    return;
  }
}
