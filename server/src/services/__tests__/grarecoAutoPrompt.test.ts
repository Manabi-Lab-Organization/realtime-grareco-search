import { describe, it, expect } from 'vitest';
import { buildAutoGrarecoPrompt, buildGrarecoPrompt } from '../grareco/grarecoPrompt.js';

const draft = '【タイトル】T\n\n🧱 壁\n・営業と開発の情報不足';

describe('buildAutoGrarecoPrompt', () => {
  it('下書きを写させ、要約し直す指示・自動グラレコに無い節の話を入れない', () => {
    const p = buildAutoGrarecoPrompt(draft, 0);
    expect(p).toContain(draft);
    expect(p).toContain('書かれている言葉のまま写してください');
    for (const ng of ['短いフレーズに要約', '【サマリー】', '【全文書き起こし】', 'アイコンを多用', '最後に必ず']) {
      expect(p).not.toContain(ng);
    }
  });
  it('ハイライトがあるときだけハイライトの枠を頼み、別のまとめは作らせない', () => {
    expect(buildAutoGrarecoPrompt(`${draft}\n\n【ハイライト】\n[決定] A`, 0)).toContain('最後に 1 つの枠へまとめ');
    expect(buildAutoGrarecoPrompt(draft, 0)).toContain('まとめの枠は作らない');
  });
  it('図の型を渡す。話題ごとの枠（既定）では何も足さない', () => {
    expect(buildAutoGrarecoPrompt(draft, 0, '2x2')).toContain('2×2 のマス目');
    expect(buildAutoGrarecoPrompt(draft, 0, 'reflect_map')).toBe(buildAutoGrarecoPrompt(draft, 0));
  });
  it('手動・会議終了時の指示文は今までどおり', () => {
    expect(buildGrarecoPrompt(draft, 0)).toContain('短いフレーズに要約');
  });
});
