import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ask = vi.hoisted(() => vi.fn());
vi.mock('../anthropicService.js', () => ({ analyzeWithClaudeJson: ask, analyzeWithClaude: vi.fn() }));

import {
  GRARECO_LAYOUT_SCHEMA,
  LAYOUT_TIMEOUT_MS,
  autoGrarecoUsesStructure,
  buildStructuredGrarecoPrompt,
  normalizeLayout,
  numberDraft,
  requestGrarecoLayout,
} from '../grareco/grarecoLayout.js';
import type { GrarecoDraft } from '../grareco/types.js';

const draft: GrarecoDraft = {
  title: '検証の進め方',
  sections: [
    { icon: '🧪', heading: '3 段階', bullets: ['技術実証で動くか確かめる', '試作で使われるか確かめる'] },
    { icon: '💰', heading: '費用', bullets: ['ROI は最後に見る', '12/25(金) に決める'] },
  ],
  highlights: [{ kind: 'question', text: '事業性はいつ見るか' }, { kind: 'decision', text: '混ぜて検証しない' }],
  researchRefs: [],
  visualStyle: 'reflect_map',
};
const source = numberDraft(draft);
const item = (label: string, src: number[], picture = '人が笑う') => ({ label, picture, src });
const answer = (over: Record<string, unknown> = {}) => ({
  title: '検証は 3 段階', type: 'flow', center: '', axes: { x: [], y: [] },
  blocks: [
    { id: 'a', name: '技術実証', where: '1 番目', side: false, form: 'steps', items: [item('動くか確かめる', [1])] },
    { id: 'b', name: '試作', where: '2 番目', side: false, form: 'scene', items: [item('使われるか確かめる', [2])] },
    { id: 'c', name: '費用', where: '端', side: true, form: 'scale', items: [item('ROIは最後に見る', [3, 4]), item('事業性はいつ見る？', [5]), item('混ぜない', [6])] },
  ],
  links: [{ from: 'a', to: 'b', label: '' }],
  emphasis: 'b',
  ...over,
});
const layoutOf = (over?: Record<string, unknown>) => normalizeLayout(JSON.stringify(answer(over)), source);

describe('autoGrarecoUsesStructure', () => {
  it('既定は構造つき。GRARECO_AUTO_LAYOUT=list で今までの描き方に戻る', () => {
    expect(autoGrarecoUsesStructure({})).toBe(true);
    expect(autoGrarecoUsesStructure({ GRARECO_AUTO_LAYOUT: ' LIST ' })).toBe(false);
  });
});

describe('normalizeLayout', () => {
  it('ハイライトだけの項目には、決定・問いの札を付ける', () => {
    const items = layoutOf()!.blocks[2].items;
    expect(items.map((i) => i.tag)).toEqual([undefined, '問い', '決定']);
  });

  it('入らなかった項目は、元の文のまま端のかたまりに足す', () => {
    const blocks = answer().blocks.map((b) => ({ ...b, items: b.items.filter((i) => !i.src.includes(5)) }));
    const rest = layoutOf({ blocks })!.blocks.at(-1)!;
    expect(rest.side).toBe(true);
    expect(rest.items).toEqual([expect.objectContaining({ label: '事業性はいつ見るか', src: [5], tag: '問い' })]);
  });

  it('抜けが多すぎる・主役が無い・型が違う・読めないときは使わない', () => {
    expect(layoutOf({ blocks: answer().blocks.slice(0, 2) })).toBeNull();
    expect(layoutOf({ blocks: answer().blocks.map((b) => ({ ...b, side: true })) })).toBeNull();
    expect(layoutOf({ type: 'constructor' })).toBeNull();
    expect(normalizeLayout('{"title":', source)).toBeNull();
  });

  it('存在しない番号は数えない', () => {
    const blocks = answer().blocks.map((b, n) => (n === 0 ? { ...b, items: [item('動く', [99])] } : b));
    expect(layoutOf({ blocks })!.blocks.at(-1)!.items[0].src).toEqual([1]);
  });

  it('矢印は、流れ・因果・循環の、主役どうしだけに残す', () => {
    const links = [{ from: 'a', to: 'b', label: '次に' }, { from: 'b', to: 'c', label: '' }, { from: 'a', to: 'a', label: '' }];
    expect(layoutOf({ links })!.links).toEqual([{ from: 'a', to: 'b', label: '次に' }]);
    expect(layoutOf({ links, type: 'tree' })!.links).toEqual([]);
  });

  it('流れ・因果で、どの矢印にもつながらないかたまりは端へ回す', () => {
    const blocks = answer().blocks.map((b) => ({ ...b, side: false }));
    expect(layoutOf({ blocks })!.blocks.map((b) => b.side)).toEqual([false, false, true]);
    expect(layoutOf({ blocks, links: [] })!.blocks.map((b) => b.side)).toEqual([false, false, false]);
  });

  it('絵の説明の引用符を外す（絵の中に文字を書かせない）', () => {
    const blocks = answer().blocks.map((b, n) => (n === 0 ? { ...b, items: [item('動く', [1], '「合格」の旗を持つ人')] } : b));
    expect(layoutOf({ blocks })!.blocks[0].items[0].picture).toBe('合格の旗を持つ人');
  });
});

describe('buildStructuredGrarecoPrompt', () => {
  it('言葉・札・矢印がすべて入り、番号は流れの型だけで求める', () => {
    const p = buildStructuredGrarecoPrompt(layoutOf()!, 0);
    for (const s of ['大きく、番号 2 を付けて、「試作」', '人が笑う → 横に「事業性はいつ見る？」。その左上に小さく「問い」', '「技術実証」から「試作」へ。矢印に言葉は添えない', '「試作」のかたまりを最も大きく']) {
      expect(p).toContain(s);
    }
    for (const w of ['番号付きリスト', '主役', '脇役', '札']) expect(p).not.toContain(w);
    expect(buildStructuredGrarecoPrompt(layoutOf({ type: 'tree' })!, 0)).not.toContain('番号 1');
  });

  it('「【日付要確認】」の指示は、その印がある回だけ入れる（無い回に書くと絵に写る）', () => {
    expect(buildStructuredGrarecoPrompt(layoutOf()!, 0)).not.toContain('【日付要確認】');
    const blocks = answer().blocks.map((b, n) => (n === 0 ? { ...b, items: [item('12/25【日付要確認】に決める', [1])] } : b));
    expect(buildStructuredGrarecoPrompt(layoutOf({ blocks })!, 0)).toContain('の印は省かずに');
  });

  it('公人の名前は、ほかのグラレコと同じく伏せる', () => {
    const blocks = answer().blocks.map((b, n) => (n === 0 ? { ...b, items: [item('山田大臣が話す', [1])] } : b));
    expect(buildStructuredGrarecoPrompt(layoutOf({ blocks })!, 0)).not.toContain('山田');
    const plain = answer().blocks.map((b, n) => (n === 0 ? { ...b, name: '製造業の暗黙知事例' } : b));
    expect(buildStructuredGrarecoPrompt(layoutOf({ blocks: plain })!, 0)).toContain('「製造業の暗黙知事例」');
  });
});

describe('requestGrarecoLayout', () => {
  it('会議全体の俯瞰図（直近の発言が無い）では、題を下書きのまま使う', async () => {
    ask.mockResolvedValue({ text: JSON.stringify(answer()), stopReason: 'end_turn' });
    const title = 'ここまでの全体像：新商品の準備';
    expect((await requestGrarecoLayout({ ...draft, title }, '【サマリー】\n要約'))!.title).toBe(title);
    expect((await requestGrarecoLayout({ ...draft, title }, '【直近の議論】\n?: 話'))!.title).toBe(answer().title);
  });

  beforeEach(() => {
    ask.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('下書きと直近の発言だけを渡す（長いサマリーは渡さない）', async () => {
    ask.mockResolvedValue({ text: JSON.stringify(answer()), stopReason: 'end_turn' });
    const got = await requestGrarecoLayout(draft, '【サマリー】\n長い要約\n\n【直近の議論】\n?: 動くか見ましょう');
    expect(got?.type).toBe('flow');
    const [, user, schema] = ask.mock.calls[0];
    expect(user).toContain('5. [問い] 事業性はいつ見るか');
    expect(user).toContain('動くか見ましょう');
    expect(user).not.toContain('長い要約');
    expect(user).toContain('全部で 6 個');
    expect(schema).toBe(GRARECO_LAYOUT_SCHEMA);
  });

  it('失敗しても投げずに null を返す', async () => {
    ask.mockRejectedValue(new Error('529'));
    expect(await requestGrarecoLayout(draft, '')).toBeNull();
    ask.mockResolvedValue({ text: '{"title":"途中で', stopReason: 'max_tokens' });
    expect(await requestGrarecoLayout(draft, '')).toBeNull();
  });

  it('項目が抜けたら、足りない所を伝えて 1 回だけ作り直す', async () => {
    const short = answer({ blocks: answer().blocks.map((b) => ({ ...b, items: b.items.filter((i) => !i.src.includes(5)) })) });
    ask.mockResolvedValueOnce({ text: JSON.stringify(short) }).mockResolvedValueOnce({ text: JSON.stringify(answer()) });
    const got = await requestGrarecoLayout(draft, '');
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][1]).toContain('入っていない項目: 5');
    expect(got!.blocks.some((b) => b.id === '_rest')).toBe(false);
  });

  it('まとめすぎも作り直す。2 回目が失敗・時間切れなら 1 回目の設計で描く', async () => {
    const merged = JSON.stringify(answer({ blocks: answer().blocks.map((b, n) => (n === 0 ? { ...b, items: [item('全部', [1, 2, 3])] } : b)) }));
    ask.mockResolvedValueOnce({ text: merged }).mockRejectedValueOnce(new Error('529'));
    expect((await requestGrarecoLayout(draft, ''))!.type).toBe('flow');
    expect(ask.mock.calls[1][1]).toContain('1と2と3');

    vi.useFakeTimers();
    ask.mockResolvedValueOnce({ text: merged }).mockReturnValueOnce(new Promise(() => {}));
    const p = requestGrarecoLayout(draft, '');
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMEOUT_MS);
    expect((await p)!.type).toBe('flow');
  });

  it('返事が来なければ、時間で見切る', async () => {
    vi.useFakeTimers();
    ask.mockReturnValue(new Promise(() => {}));
    const p = requestGrarecoLayout(draft, '');
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMEOUT_MS);
    expect(await p).toBeNull();
  });
});
