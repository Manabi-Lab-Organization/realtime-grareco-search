import { describe, expect, it } from 'vitest';
import { __test__ } from '../grareco/autoGrarecoService.js';

describe('全体像の材料', () => {
  it('話した内容の節だけを残し、画面の資料・メモの節は中身ごと落とす', () => {
    const summary = [
      '## 1. メモ [00:00] [補足資料]', '📅 予定', '',
      '## 2. 開始 [06:52-16:44]', '・目的を共有した。', '',
      '## 3. 共有画面の資料 [08:20] [補足資料]', '### 資料の小見出し', '- 映っていた文字', '',
      '## 4. 講義 [16:44-19:49]', '・歴史を話した。',
    ].join('\n');
    const out = __test__.spokenSummary(summary);
    expect(out).toContain('目的を共有した');
    expect(out).toContain('歴史を話した');
    expect(out).not.toMatch(/予定|映っていた文字|小見出し/);
  });
});
