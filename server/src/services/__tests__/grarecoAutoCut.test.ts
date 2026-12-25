import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rows: [] as { content: string; startTime: number; speaker: string | null }[],
  statsChars: 5000,
  shifted: false,
  section: { shifted: false, category: null as string | null, phrase: undefined as string | undefined },
  drafts: [] as { trigger: string; since?: number; until?: number; kind: string }[],
  silence: null as any,
  summaryReady: true,
}));

vi.mock('../../db/index.js', () => ({
  db: {
    select: (f: Record<string, unknown> = {}) => {
      const keys = Object.keys(f);
      const pick = () => {
        if (keys.includes('maxStart')) return [{ maxStart: h.rows.at(-1)?.startTime ?? null }];
        if (keys.includes('ngKeywords')) return [{ ngKeywords: null }];
        if (keys.includes('researchSettings')) {
          return [{ researchSettings: { autoGrareco: { enabled: true, autoPromoteMode: 'manual' } } }];
        }
        if (keys.length === 1 && keys[0] === 'content') {
          return Array.from({ length: 10 }, () => ({ content: 'あ'.repeat(h.statsChars / 10) }));
        }
        if (keys.includes('content')) return h.rows;
        return [{ id: 1 }];
      };
      const q: any = {};
      for (const m of ['from', 'where', 'orderBy', 'limit', 'innerJoin']) q[m] = () => q;
      q.then = (ok: any, ng: any) => Promise.resolve(pick()).then(ok, ng);
      return q;
    },
    insert: () => ({ values: () => ({ returning: async () => [{ id: 99 }] }) }),
  },
}));
vi.mock('../research/connectionRegistry.js', () => ({ broadcastToUser: vi.fn() }));
vi.mock('../features.js', () => ({ serverFeatures: () => ({ autoGrareco: true }) }));
vi.mock('../geminiService.js', () => ({ generateGraphicRecording: vi.fn(), generateAutoGraphicRecording: vi.fn() }));
vi.mock('../grareco/topicShiftDetector.js', () => ({
  detectTopicShift: vi.fn(async () => ({ shifted: h.shifted })),
  updateBaselineToLatest: vi.fn(),
  cleanupTopicShiftDetector: vi.fn(),
  setTopicShiftNotifier: vi.fn(),
  confirmTopicShiftCandidate: vi.fn(),
  dismissTopicShiftCandidate: vi.fn(),
}));
vi.mock('../grareco/sectionTransitionDetector.js', () => ({
  detectSectionTransition: vi.fn(async () => h.section),
  cleanupSectionTransitionDetector: vi.fn(),
}));
vi.mock('../grareco/silenceDetector.js', () => ({
  registerActiveMeeting: vi.fn(),
  recordTranscript: vi.fn(),
  recordAnyFire: vi.fn(),
  unregisterMeeting: vi.fn(),
  startSilenceDetector: (cb: any) => { h.silence = cb; },
}));
vi.mock('../grareco/autoGrarecoService.js', () => {
  const make = (kind: string) => async (_m: number, trigger: string, since?: number, until?: number) => {
    h.drafts.push({ trigger, since, until, kind });
    const used = h.rows.filter((r) => until === undefined || r.startTime < until);
    return {
      draft: { title: 't', sections: [], highlights: [], researchRefs: [], visualStyle: 'reflect_map' },
      sourceText: '', researchRefs: [], lastTranscriptStartMs: used.at(-1)?.startTime ?? since ?? 0,
    };
  };
  const overview = async (_m: number, trigger: string) => {
    if (!h.summaryReady) return null;
    h.drafts.push({ trigger, kind: 'overview' });
    return { draft: { title: 't', sections: [], highlights: [], researchRefs: [], visualStyle: 'reflect_map' }, sourceText: '', researchRefs: [] };
  };
  return {
    generateReflectDraft: make('reflect'), generateDiscoverDraft: make('discover'),
    generateOverviewDraft: overview, RECENT_WINDOW_MS: 600_000,
  };
});

const { processFinalTranscript, ensureSilenceDetectorStarted, fireFromUserConfirmation } = await import('../grareco/autoGrarecoOrchestrator.js');

const at = (...ts: number[]) =>
  ts.flatMap((t) => Array.from({ length: 5 }, () => ({ content: `発言${t}${'あ'.repeat(200)}`, startTime: t, speaker: null })));
const thin = (...ts: number[]) => ts.map((t) => ({ content: 'はい。', startTime: t, speaker: null }));
const tick = async (meeting: number, rows: typeof h.rows, shifted: boolean) => {
  h.rows = rows;
  h.shifted = shifted;
  await processFinalTranscript(meeting, 7);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-22T04:00:00Z'));
  h.drafts = [];
  h.statsChars = 5000;
  h.summaryReady = true;
  h.section = { shifted: false, category: null, phrase: undefined };
});

describe('話題の変わり目での区切り', () => {
  it('間隔の中で見つけた変わり目は描かずに覚え、明けたらその位置で区切る。残りは次の材料になる', async () => {
    await tick(1, at(10_000, 20_000), true);
    expect(h.drafts).toHaveLength(1);

    vi.advanceTimersByTime(2 * 60_000);
    await tick(1, at(100_000, 110_000), true);
    expect(h.drafts).toHaveLength(1);

    vi.advanceTimersByTime(4 * 60_000);
    await tick(1, at(90_000, 100_000, 300_000), false);
    expect(h.drafts).toHaveLength(2);
    expect(h.drafts[1]).toMatchObject({ trigger: 'auto_reflect', until: 100_000 });

    vi.advanceTimersByTime(6 * 60_000);
    await tick(1, at(600_000), true);
    expect(h.drafts[2].since).toBe(90_000);
  });

  it('変わり目までの発言が少なければ、そこでは区切らない', async () => {
    await tick(2, at(10_000), true);
    vi.advanceTimersByTime(60_000);
    await tick(2, at(50_000), true);
    vi.advanceTimersByTime(5 * 60_000);
    h.statsChars = 500;
    await tick(2, at(300_000), false);
    expect(h.drafts).toHaveLength(1);
  });

  it('次へ移る言い方で見つけた節目は、その発言の手前で区切る', async () => {
    h.section = { shifted: true, category: 'chapter', phrase: '発言20000' };
    await tick(3, at(10_000, 20_000), false);
    expect(h.drafts[0]).toMatchObject({ trigger: 'auto_milestone', until: 20_000 });
  });

  it('話が止まったときも、ディスカバー型ではなく整理する型で描く', async () => {
    ensureSilenceDetectorStarted();
    h.rows = at(10_000);
    await h.silence.fireDiscover(4, 7);
    expect(h.drafts).toEqual([expect.objectContaining({ kind: 'reflect', trigger: 'auto_fallback' })]);
  });
});

describe('発言が少ないとき', () => {
  it('節目で発火しても断片では描かず、全体像を描く。続けては描かず、発言は次の材料に残す', async () => {
    h.section = { shifted: true, category: 'break', phrase: 'それでは' };
    await tick(11, thin(10_000, 20_000), false);
    expect(h.drafts).toEqual([{ trigger: 'auto_milestone', kind: 'overview' }]);

    vi.advanceTimersByTime(11 * 60_000);
    await tick(11, thin(10_000, 20_000, 30_000), false);
    expect(h.drafts).toHaveLength(1);

    vi.advanceTimersByTime(60_000);
    await tick(11, at(700_000), false);
    expect(h.drafts[1]).toMatchObject({ kind: 'reflect', since: undefined });

    vi.advanceTimersByTime(11 * 60_000);
    h.statsChars = 100;
    await tick(11, thin(1_400_000), false);
    expect(h.drafts[2]).toMatchObject({ kind: 'overview' });
  });

  it('まとめがまだ短いときは見送り、発言がたまってから描く', async () => {
    h.summaryReady = false;
    await tick(12, thin(10_000), true);
    expect(h.drafts).toHaveLength(0);
    h.section = { shifted: true, category: 'chapter', phrase: '発言20000' };
    await tick(12, at(10_000, 20_000), false);
    expect(h.drafts).toEqual([expect.objectContaining({ kind: 'reflect' })]);
  });

  it('沈黙・時間切れのときも、少なければ全体像を描く', async () => {
    ensureSilenceDetectorStarted();
    h.rows = thin(10_000);
    await h.silence.fireFallback(13, 7);
    await h.silence.fireDiscover(13, 7);
    expect(h.drafts).toEqual([{ trigger: 'auto_fallback', kind: 'overview' }]);
  });

  it('利用者がボタンで頼んだときは、見送らない', async () => {
    h.summaryReady = false;
    h.rows = thin(10_000);
    expect((await fireFromUserConfirmation(14, 7)).ok).toBe(true);
    expect(h.drafts).toHaveLength(1);
  });
});
