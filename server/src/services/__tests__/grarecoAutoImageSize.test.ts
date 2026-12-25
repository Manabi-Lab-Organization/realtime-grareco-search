import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ calls: [] as any[], fail: 0 }));
vi.mock('@google/genai', () => ({
  ThinkingLevel: {},
  GoogleGenAI: class {
    models = {
      generateContent: async (req: any) => {
        h.calls.push(req.config.imageConfig);
        if (h.calls.length <= h.fail) throw new Error('一時的な失敗');
        return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } }] };
      },
    };
  },
}));
vi.mock('../audit/audit.js', async (orig) => ({ ...(await orig<any>()), auditGeminiCall: (_: any, f: any) => (typeof f === 'function' ? f() : f) }));

process.env.GEMINI_API_KEY = 'dummy';
const { generateAutoGraphicRecording, generateGraphicRecording, reviseGraphicRecording } = await import('../geminiService.js');
const { autoGrarecoImageSize, geminiImageCostUsd, isFromAutoGrareco } = await import('../grareco/imageOutput.js');

beforeEach(() => {
  h.calls = [];
  h.fail = 0;
  delete process.env.GRARECO_AUTO_IMAGE_SIZE;
});

describe('自動グラレコの解像度', () => {
  it('自動グラレコは 2K、画角は 16:9 のまま', async () => {
    await generateAutoGraphicRecording('【タイトル】T');
    expect(h.calls).toEqual([{ aspectRatio: '16:9', imageSize: '2K' }]);
  });
  it('手動・会議終了時は解像度を指定しない（今までどおり）', async () => {
    await generateGraphicRecording('本文');
    expect(h.calls).toEqual([{ aspectRatio: '16:9' }]);
  });
  it('1 回目が失敗したら、解像度と画角の指定を外して描き直す', async () => {
    h.fail = 1;
    await generateAutoGraphicRecording('【タイトル】T');
    expect(h.calls).toEqual([{ aspectRatio: '16:9', imageSize: '2K' }, undefined]);
  }, 10_000);
  it('環境変数で 1K に戻せる', () => {
    expect(autoGrarecoImageSize({})).toBe('2K');
    expect(autoGrarecoImageSize({ GRARECO_AUTO_IMAGE_SIZE: '1k' })).toBe('1K');
  });
  it('内訳が取れないとき、2K は 1,680 トークンを画像とみなす', () => {
    const usage = { promptTokenCount: 1308, candidatesTokenCount: 1680, thoughtsTokenCount: 1170 };
    expect(geminiImageCostUsd(usage, undefined, '2K')).toBeCloseTo(0.0611, 4);
  });
});

describe('グラレコの修正の解像度', () => {
  const image = 'data:image/webp;base64,AAAA';
  it('2K を渡すと 2K で描き、渡さなければ今までどおり', async () => {
    await reviseGraphicRecording(image, '本文', '赤くして', '2K');
    await reviseGraphicRecording(image, '本文', '赤くして');
    expect(h.calls).toEqual([{ imageSize: '2K' }, undefined]);
  });
  it('2K で失敗したら、指定を外して 1 回だけ描き直す', async () => {
    h.fail = 1;
    await reviseGraphicRecording(image, '本文', '赤くして', '2K');
    expect(h.calls).toEqual([{ imageSize: '2K' }, undefined]);
    h.calls = [];
    h.fail = 9;
    await expect(reviseGraphicRecording(image, '本文', '赤くして', '2K')).rejects.toThrow();
    expect(h.calls).toHaveLength(2);
  });
  it('指定なしの修正は、失敗しても描き直さない（今までどおり）', async () => {
    h.fail = 9;
    await expect(reviseGraphicRecording(image, '本文', '赤くして')).rejects.toThrow();
    expect(h.calls).toHaveLength(1);
  });
  it('自動グラレコと、その修正を見分ける', () => {
    expect(isFromAutoGrareco({ draftJson: { title: 't' }, metadata: null })).toBe(true);
    expect(isFromAutoGrareco({ draftJson: null, metadata: { revised: true, fromAutoGrareco: true } })).toBe(true);
    expect(isFromAutoGrareco({ draftJson: null, metadata: null })).toBe(false);
  });
});
