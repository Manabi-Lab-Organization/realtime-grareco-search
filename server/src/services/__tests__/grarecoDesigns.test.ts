import { describe, expect, it, vi } from 'vitest';

vi.mock('../anthropicService.js', () => ({ analyzeWithClaudeJson: vi.fn(), analyzeWithClaude: vi.fn() }));

import { GRARECO_DESIGNS, pickGrarecoDesign } from '../grareco/grarecoDesigns.js';
import { LAYOUT_TYPES, buildStructuredGrarecoPrompt, type GrarecoLayout, type LayoutType } from '../grareco/grarecoLayout.js';

const types = Object.keys(LAYOUT_TYPES) as LayoutType[];

describe('GRARECO_DESIGNS', () => {
  it('どの型にも 2 つ以上あり、先頭は数の制限が無く、名前は重複しない', () => {
    for (const t of types) {
      expect(GRARECO_DESIGNS[t].length).toBeGreaterThanOrEqual(2);
      expect(GRARECO_DESIGNS[t][0].min ?? GRARECO_DESIGNS[t][0].max).toBeUndefined();
    }
    const ids = types.flatMap((t) => GRARECO_DESIGNS[t].map((d) => d.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('番号を付けるのは流れの型だけ', () => {
    for (const t of types) for (const d of GRARECO_DESIGNS[t]) expect(d.layout.includes('番号は付けない')).toBe(t !== 'flow');
  });
});

describe('pickGrarecoDesign', () => {
  it('同じ型が続いても、一巡するまで同じ見た目を使わない', () => {
    for (const t of types) {
      const used: string[] = [];
      const usable = GRARECO_DESIGNS[t].filter((d) => 2 >= (d.min ?? 0) && 2 <= (d.max ?? Infinity)).length;
      for (let i = 0; i < usable * 2; i++) used.push(pickGrarecoDesign(t, 2, used, 694).id);
      expect(new Set(used.slice(0, usable)).size).toBe(usable);
      for (let i = 1; i < used.length; i++) expect(used[i]).not.toBe(used[i - 1]);
    }
  });

  it('かたまりの数に合わない見た目は選ばない', () => {
    for (let seed = 0; seed < 6; seed++) expect(pickGrarecoDesign('compare', 3, [], seed).id).toBe('compare-columns');
    for (const t of types) expect(pickGrarecoDesign(t, 9, [], 1)).toBeDefined();
  });

  it('1 枚目の見た目は会議によって変わる', () => {
    expect(new Set([1, 2, 3, 4, 5].map((m) => pickGrarecoDesign('tree', 4, [], m).id)).size).toBe(5);
  });
});

it('選んだ見た目が、画像の指示文に入る', () => {
  const layout: GrarecoLayout = {
    title: '題', type: 'tree', center: '全体', axes: { x: [], y: [] }, links: [], emphasis: '',
    blocks: [{ id: 'a', name: '名前', where: '左', side: false, form: 'scene', items: [{ label: '言葉', picture: '絵', src: [1] }] }],
  };
  for (const d of GRARECO_DESIGNS.tree) {
    const p = buildStructuredGrarecoPrompt(layout, 0, d);
    expect(p).toContain(d.layout);
    expect(p).toContain('「題」。画面の上に、いちばん大きな字で書く');
    expect(p).toContain('「全体」。題とは別の場所に、題より小さな字で書く');
    for (const other of GRARECO_DESIGNS.tree) if (other !== d) expect(p).not.toContain(other.layout);
  }
});
