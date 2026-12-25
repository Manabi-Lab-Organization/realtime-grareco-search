import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  layout: vi.fn(), image: vi.fn(), style: 'reflect_map', saved: [] as any[], used: [] as string[],
}));
const draft = () => ({ title: 't', sections: [], highlights: [], researchRefs: [], visualStyle: h.style });

vi.mock('../../db/index.js', () => ({
  db: {
    select: (f: Record<string, unknown> = {}) => {
      const k = Object.keys(f);
      const row = k.includes('draftJson') ? { sourceText: 's', stage: 'draft', draftJson: draft(), metadata: {} }
        : k.includes('researchSettings') ? { researchSettings: { autoGrareco: { enabled: true, autoPromoteMode: 'auto' } } }
        : { id: 1, count: 0, maxStart: 1, content: 'あ'.repeat(300), startTime: 1 };
      const q: any = {};
      for (const m of ['from', 'where', 'orderBy', 'limit', 'innerJoin']) q[m] = () => q;
      q.then = (ok: any, ng: any) => Promise.resolve(k.includes('design') ? h.used.map((design) => ({ design })) : k.includes('content') ? Array(5).fill(row) : [row]).then(ok, ng);
      return q;
    },
    insert: () => ({ values: () => ({ returning: async () => [{ id: 5 }] }) }),
    update: () => ({ set: (v: any) => { h.saved.push(v); return { where: async () => undefined }; } }),
  },
}));
vi.mock('../research/connectionRegistry.js', () => ({ broadcastToUser: vi.fn() }));
vi.mock('../geminiService.js', () => ({ generateGraphicRecording: vi.fn(), generateAutoGraphicRecording: h.image }));
vi.mock('../grareco/topicShiftDetector.js', () => ({
  detectTopicShift: vi.fn(), updateBaselineToLatest: vi.fn(), cleanupTopicShiftDetector: vi.fn(),
  setTopicShiftNotifier: vi.fn(), confirmTopicShiftCandidate: vi.fn(), dismissTopicShiftCandidate: vi.fn(),
}));
vi.mock('../grareco/silenceDetector.js', () => ({
  registerActiveMeeting: vi.fn(), recordTranscript: vi.fn(), recordAnyFire: vi.fn(),
  unregisterMeeting: vi.fn(), startSilenceDetector: vi.fn(),
}));
vi.mock('../grareco/autoGrarecoService.js', () => {
  const make = async () => ({ draft: draft(), sourceText: 's', researchRefs: [], lastTranscriptStartMs: 1 });
  return { generateReflectDraft: make, generateDiscoverDraft: make, generateOverviewDraft: async () => null, RECENT_WINDOW_MS: 600_000 };
});
vi.mock('../grareco/grarecoLayout.js', () => ({ autoGrarecoUsesStructure: () => true, requestGrarecoLayout: h.layout }));

const { emitDraft, promoteNow, cancelPendingPromotion } = await import('../grareco/autoGrarecoOrchestrator.js');
const LAYOUT = { type: 'causal', blocks: [{ side: false }, { side: false }, { side: true }] };

beforeEach(() => {
  vi.useFakeTimers();
  h.layout.mockReset().mockResolvedValue(LAYOUT);
  h.image.mockReset().mockResolvedValue({ imageUrl: 'data:', modelUsed: 'm', layoutType: 'causal', layoutDesign: 'causal-domino' });
  h.style = 'reflect_map';
  h.saved = [];
  h.used = [];
});

describe('図の設計の流れ', () => {
  it('下書きの直後に作り始め、画像化ではそれを使う（2 回作らない）', async () => {
    await emitDraft(1, 7, 'auto_reflect', true);
    expect(h.layout).toHaveBeenCalledTimes(1);
    expect(h.image).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.image.mock.calls[0][2]).toBe(LAYOUT);
    expect(h.layout).toHaveBeenCalledTimes(1);
    expect(h.saved.at(-1).metadata.layoutType).toBe('causal');
  });

  it('先に作った設計が無いとき（手動の画像化など）は、その場で作る', async () => {
    await promoteNow(2, 7, 5);
    expect(h.layout).toHaveBeenCalledTimes(1);
    expect(h.image.mock.calls[0][2]).toBe(LAYOUT);
  });

  it('取り消したあとに、古い設計を残さない', async () => {
    await emitDraft(3, 7, 'auto_reflect', true);
    expect(cancelPendingPromotion(3, 5)).toBe(true);
    await promoteNow(3, 7, 5);
    expect(h.layout).toHaveBeenCalledTimes(2);
  });

  it('ディスカバー型の下書きと、設計に失敗したときは、今までの描き方になる', async () => {
    h.style = 'tree';
    await promoteNow(4, 7, 5);
    expect(h.layout).not.toHaveBeenCalled();
    expect(h.image.mock.calls[0][2]).toBeNull();

    h.style = 'reflect_map';
    h.layout.mockResolvedValue(null);
    await promoteNow(4, 7, 5);
    expect(h.image.mock.calls[1][2]).toBeNull();
  });

  it('同じ会議でまだ使っていない見た目で描き、使った見た目を残す', async () => {
    h.used = ['causal-arrow', 'causal-water'];
    await promoteNow(6, 7, 5);
    expect(h.image.mock.calls[0][3].id).toBe('causal-domino');
    expect(h.saved.at(-1).metadata.layoutDesign).toBe('causal-domino');
  });
});
