
import { analyzeWithClaudeJson } from '../anthropicService.js';
import { grarecoDraftModel } from './draftRequest.js';
import { GRARECO_DESIGNS, type GrarecoDesign } from './grarecoDesigns.js';
import { anonymizeForImageGeneration, buildStyleSection } from './grarecoPrompt.js';
import type { GrarecoDraft, GrarecoDraftHighlight } from './types.js';

export function autoGrarecoUsesStructure(env: Record<string, string | undefined> = process.env): boolean {
  return env.GRARECO_AUTO_LAYOUT?.trim().toLowerCase() !== 'list';
}

export const LAYOUT_TYPES = {
  flow: {
    ja: '流れ',
    when: '手順・時間の順・段階が進む話。かたまりは実際の段階だけにし、全体の説明を段階に数えない',
  },
  causal: {
    ja: '因果',
    when: '「だから」「その結果」「原因は」でつながる話',
  },
  tree: {
    ja: 'ツリー',
    when: '1 つのものを種類・要素・内訳に分ける話',
  },
  mindmap: {
    ja: 'マインドマップ',
    when: '主役と呼べる話が無く、事例や話題が対等に並ぶとき（ほかの型が合わないときの最後の選択肢）',
  },
  compare: {
    ja: '対比',
    when: '2〜3 つのもの・以前と今・良い例と悪い例を比べる話。各かたまりの項目は、同じ観点を同じ順に並べる',
  },
  matrix: {
    ja: '2 軸',
    when: '2 つの軸の組み合わせで位置づける話（発言に軸が 2 つ出ているときだけ）',
  },
  layers: {
    ja: '重なり',
    when: '土台と上に乗るもの・外側と内側・含む含まれるの話',
  },
  cycle: {
    ja: '循環',
    when: '最後が最初に戻って繰り返す話',
  },
} as const;
export type LayoutType = keyof typeof LAYOUT_TYPES;

const BLOCK_FORMS = {
  steps: '左から右へ、小さな矢印でつなぐ',
  cause: '原因の絵から結果の絵へ矢印を描く',
  versus: '2 つを左右に並べて見比べる',
  branch: '親の絵から枝分かれさせる',
  scale: '量や大小を、絵の大きさ・本数・高さの差で見せる',
  loop: 'かたまりの内側だけで、小さな輪にして一周させる',
  scene: '1 つの場面の中に描き込む',
  inside: '入れ物の中に中身を描く',
} as const;
type BlockForm = keyof typeof BLOCK_FORMS;

const LINKED_TYPES: ReadonlySet<LayoutType> = new Set(['flow', 'causal', 'cycle']);

export interface LayoutItem {
  label: string;
  picture: string;
  src: number[];
  tag?: string;
}
export interface LayoutBlock {
  id: string;
  name: string;
  where: string;
  side: boolean;
  form: BlockForm;
  items: LayoutItem[];
}
export interface GrarecoLayout {
  title: string;
  type: LayoutType;
  center: string;
  axes: { x: string[]; y: string[] };
  blocks: LayoutBlock[];
  links: { from: string; to: string; label: string }[];
  emphasis: string;
}

const str = { type: 'string' };
const strings = { type: 'array', items: str };
const obj = (properties: Record<string, unknown>) => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});
export const GRARECO_LAYOUT_SCHEMA: Record<string, unknown> = obj({
  title: str,
  type: { type: 'string', enum: Object.keys(LAYOUT_TYPES) },
  center: str,
  axes: obj({ x: strings, y: strings }),
  blocks: {
    type: 'array',
    items: obj({
      id: str,
      name: str,
      where: str,
      side: { type: 'boolean' },
      form: { type: 'string', enum: Object.keys(BLOCK_FORMS) },
      items: {
        type: 'array',
        items: obj({ label: str, picture: str, src: { type: 'array', items: { type: 'integer' } } }),
      },
    }),
  },
  links: { type: 'array', items: obj({ from: str, to: str, label: str }) },
  emphasis: str,
});

export const LAYOUT_SYSTEM_PROMPT = `あなたは会議の内容を 1 枚の図にする情報デザイナー。渡された【下書き】の中身を減らさずに、文章を「絵・配置・矢印・大きさ」へ置き換えた図の設計を JSON で作ります。

考える順番:
1. いちばん長く、または熱を込めて話された「主役の話」を 1 つ決め、その骨組みに合う型（type）を選ぶ。主役の話が画面の 6〜7 割を占める。話された順番は「流れ」ではない
${Object.entries(LAYOUT_TYPES).map(([k, v]) => `   - ${k}（${v.ja}）: ${v.when}`).join('\n')}
2. 下書きの項目を 2〜7 個のかたまり（blocks）に分ける。主役の話は、型の要素（段階・原因と結果・列・枝・層 など）ごとに 1 つのかたまりにする（2〜5 個）。主役と関係の薄い話は side: true にして 0〜3 個にまとめ、型の要素には入れない。下書きの枠と同じ分け方でなくてよい
3. かたまりごとに、中の話の関係に合う小さな形（form）を選ぶ
${Object.entries(BLOCK_FORMS).map(([k, v]) => `   - ${k}: ${v}`).join('\n')}
4. 下書きの項目を 1 つずつ、絵（picture）と言葉（label）に置き換える

書く内容:
- title: 話題の中身が分かる題。8〜20 字
- center: 根・中心・土台・輪の中央の言葉。要らない型では空文字
- axes: matrix のときだけ x に [左, 右]、y に [下, 上] の名前。ほかの型では空の配列
- blocks: name は 4〜14 字。where は型の上での場所（例: 原因側、左の列、土台の層、2 番目の段階）
- 題に「3 段階」「4 つの壁」のような数を書くときは、主役のかたまりの数と合わせる。背景・理由・補足は主役に数えず、side: true にする
- links: 主役のかたまりの id どうしのつながり。flow・causal・cycle のときだけ書き、「前が無いと次が成り立たない」と言えるものだけにする。label は 8 字以内で、要らなければ空文字
- emphasis: 主役の中でいちばん大事なかたまりの id

決まり:
- 【下書き】の番号つきの項目は、すべてどれかの item に入れ、src に番号を書く。落とさない。1 つの item にまとめてよいのは、同じことを言っている 2 項目まで（src に両方の番号を書く）。それより多くはまとめず、別々の item にする
- label は 8〜18 字（12〜16 字が目安）。その言葉だけを読んでも「何が・どうなる」が分かるようにする。label の合計は 420 字まで。絵で分かることは label に書かない
  - 悪い例「データ検索」「1日10本」「重要性」「〇〇の例」（何の話か分からない）
  - 良い例「AIが社内データを探して答える」「案内動画は1日10本作れる」
- 固有名詞・数字・主語は label に残し、綴りは 1 字も変えない。動作・理由・結果・気持ちは picture に移す
- 日付・時刻・曜日と「【日付要確認】」の印は、書かれているとおりに label に残す
- picture は 15〜40 字。理由や結果まで 1 つの場面で分かるように、人物の表情・動作・物の量・大小・○×・矢印で描く。「〜のアイコン」で済ませない
- picture には、文字を書かないと意味が通じないもの（看板・札・旗・文字入りの吹き出し・画面や書類の文面・グラフの項目名）を入れない。言葉は label だけが受け持つ
- 下書きに無い事実・因果・数字を作らない。推測や分からない点を書き足さない。誰の話か分からないときは名前を書かない
- 下書きと同じ言語で書く`;

const HIGHLIGHT_KIND: Record<GrarecoDraftHighlight['kind'], string> = {
  decision: '決定',
  question: '問い',
  risk: 'リスク',
  insight: '気付き',
};

export function numberDraft(draft: GrarecoDraft): { text: string; lines: string[]; tags: (string | undefined)[] } {
  const lines: string[] = [];
  const tags: (string | undefined)[] = [];
  const out = [`【タイトル】${draft.title}`];
  const add = (text: string, tag?: string) => {
    lines.push(text);
    tags.push(tag);
    out.push(`${lines.length}. ${tag ? `[${tag}] ` : ''}${text}`);
  };
  if (draft.subtitle) out.push(`【副題】${draft.subtitle}`);
  for (const s of draft.sections) {
    out.push('', `${s.icon} ${s.heading}`);
    for (const b of s.bullets) add(b);
  }
  if (draft.highlights.length > 0) out.push('', '【ハイライト】');
  for (const h of draft.highlights) add(h.text, HIGHLIGHT_KIND[h.kind] ?? undefined);
  return { text: out.join('\n'), lines, tags };
}

const MAX_MISSING_RATIO = 0.34;

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const stripQuotes = (v: string): string => v.replace(/[「」『』“”"]/g, '');

export function normalizeLayout(raw: string, source: Pick<ReturnType<typeof numberDraft>, 'lines' | 'tags'>): GrarecoLayout | null {
  let o: any;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!o || !Object.hasOwn(LAYOUT_TYPES, o.type) || !Array.isArray(o.blocks)) return null;
  const type = o.type as LayoutType;
  const total = source.lines.length;
  const covered = new Set<number>();
  const blocks: LayoutBlock[] = [];
  for (const b of o.blocks) {
    const items: LayoutItem[] = [];
    for (const i of Array.isArray(b?.items) ? b.items : []) {
      const label = text(i?.label);
      if (!label) continue;
      const src = (Array.isArray(i.src) ? i.src : []).filter((n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= total);
      src.forEach((n: number) => covered.add(n));
      const kinds = new Set(src.map((n: number) => source.tags[n - 1]));
      const tag = kinds.size === 1 ? ([...kinds][0] as string | undefined) : undefined;
      items.push({ label, picture: stripQuotes(text(i.picture)), src, ...(tag ? { tag } : {}) });
    }
    if (items.length === 0) continue;
    blocks.push({
      id: text(b.id),
      name: text(b.name),
      where: text(b.where),
      side: b.side === true,
      form: Object.hasOwn(BLOCK_FORMS, b.form) ? b.form : 'scene',
      items,
    });
  }
  if (!blocks.some((b) => !b.side)) return null;

  const missing = source.lines.map((_, i) => i + 1).filter((n) => !covered.has(n));
  if (missing.length > total * MAX_MISSING_RATIO) return null;
  if (missing.length > 0) {
    blocks.push({
      id: '_rest',
      name: 'そのほかの話',
      where: '画面の端',
      side: true,
      form: 'scene',
      items: missing.map((n) => {
        const tag = source.tags[n - 1];
        return { label: source.lines[n - 1], picture: '中身が伝わる小さな絵', src: [n], ...(tag ? { tag } : {}) };
      }),
    });
  }

  const ids = (side: boolean) => new Set(blocks.filter((b) => b.side === side).map((b) => b.id));
  const links: GrarecoLayout['links'] = LINKED_TYPES.has(type) && Array.isArray(o.links)
    ? o.links
        .map((l: any) => ({ from: text(l?.from), to: text(l?.to), label: text(l?.label) }))
        .filter((l: { from: string; to: string }) => l.from !== l.to && ids(false).has(l.from) && ids(false).has(l.to))
    : [];
  if (links.length > 0) {
    const linked = new Set(links.flatMap((l) => [l.from, l.to]));
    for (const b of blocks) if (!linked.has(b.id)) b.side = true;
  }
  const main = ids(false);
  const names = (v: unknown) => (Array.isArray(v) ? v.map(text).filter(Boolean).slice(0, 2) : []);
  return {
    title: text(o.title),
    type,
    center: text(o.center),
    axes: { x: names(o.axes?.x), y: names(o.axes?.y) },
    blocks,
    links,
    emphasis: main.has(text(o.emphasis)) ? text(o.emphasis) : '',
  };
}

const MAX_SRC_PER_ITEM = 2;

export function layoutProblems(raw: string, lineCount: number): string[] {
  let o: any;
  try {
    o = JSON.parse(raw);
  } catch {
    return ['JSON として読めない'];
  }
  const items = (Array.isArray(o?.blocks) ? o.blocks : []).flatMap((b: any) => (Array.isArray(b?.items) ? b.items : []));
  const srcs: number[][] = items.map((i: any) => (Array.isArray(i?.src) ? i.src : []));
  const covered = new Set(srcs.flat());
  const missing = Array.from({ length: lineCount }, (_, i) => i + 1).filter((n) => !covered.has(n));
  const merged = srcs.filter((s) => s.length > MAX_SRC_PER_ITEM);
  return [
    ...(missing.length > 0 ? [`入っていない項目: ${missing.join('、')}`] : []),
    ...(merged.length > 0 ? [`まとめすぎた項目（別々の item に分ける）: ${merged.map((s) => s.join('と')).join('、')}`] : []),
  ];
}

const LAYOUT_MAX_TOKENS = 12000;
const TRANSCRIPT_MARKER = '【直近の議論】\n';

export function layoutInput(source: Pick<ReturnType<typeof numberDraft>, 'text' | 'lines'>, sourceText: string): string {
  const at = sourceText.lastIndexOf(TRANSCRIPT_MARKER);
  const transcript = at >= 0 ? sourceText.slice(at + TRANSCRIPT_MARKER.length) : '';
  const n = source.lines.length;
  return [
    `【下書き】\n${source.text}`,
    transcript && `【もとの発言（話のつながりを確かめるためだけに使う）】\n${transcript}`,
    !transcript && 'これは会議全体の俯瞰図です。title は【タイトル】をそのまま使い、話の大きな流れが一目で追える型にしてください。',
    `下書きの項目は全部で ${n} 個です。1 から ${n} までの番号が、どれも必ずどこかの src に入るように、最後の項目まで設計してください。`,
  ].filter(Boolean).join('\n\n');
}

export function layoutRetryInput(input: string, previous: string, problems: string[]): string {
  return `${input}\n\n【前回の設計】\n${previous}\n\n【前回の設計の直すところ】\n${problems.map((p) => `- ${p}`).join('\n')}\n直した設計の全体を出してください。`;
}

export const LAYOUT_TIMEOUT_MS = 75_000;

export async function requestGrarecoLayout(draft: GrarecoDraft, sourceText: string): Promise<GrarecoLayout | null> {
  const t0 = Date.now();
  const source = numberDraft(draft);
  if (source.lines.length === 0) return null;
  const input = layoutInput(source, sourceText);

  let best: GrarecoLayout | null = null;
  let problems: string[] = [];
  let tries = 0;
  const design = async () => {
    const ask = async (message: string) => {
      tries++;
      const { text: raw } = await analyzeWithClaudeJson(LAYOUT_SYSTEM_PROMPT, message, GRARECO_LAYOUT_SCHEMA, {
        model: grarecoDraftModel(), maxTokens: LAYOUT_MAX_TOKENS, feature: 'anthropic:grareco.autoLayout',
      });
      return raw;
    };
    const first = await ask(input);
    best = normalizeLayout(first, source);
    problems = layoutProblems(first, source.lines.length);
    if (best && problems.length === 0) return;
    const why = problems.length > 0 ? problems : ['主役のかたまりが無い'];
    console.log(`[autoGrareco] layout retry ms=${Date.now() - t0} ${why.join(' / ')}`);
    const second = await ask(layoutRetryInput(input, first, why));
    const fixed = normalizeLayout(second, source);
    const left = layoutProblems(second, source.lines.length);
    if (fixed && (!best || left.length <= problems.length)) {
      best = fixed;
      problems = left;
    }
  };

  let timer: NodeJS.Timeout | undefined;
  let stopped = '';
  await Promise.race([
    design().catch((err) => {
      stopped = ` error=${err instanceof Error ? err.message : err}`;
    }),
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        stopped = ' timeout';
        resolve();
      }, LAYOUT_TIMEOUT_MS);
      timer.unref?.();
    }),
  ]);
  clearTimeout(timer);

  const layout = best as GrarecoLayout | null;
  if (!layout) {
    console.warn(`[autoGrareco] layout unusable tries=${tries} ms=${Date.now() - t0}${stopped} ${problems.join(' / ')}`);
    return null;
  }
  if (!sourceText.includes(TRANSCRIPT_MARKER)) layout.title = draft.title;
  const labels = layout.blocks.flatMap((b) => b.items.map((i) => i.label));
  const added = layout.blocks.find((b) => b.id === '_rest')?.items.length ?? 0;
  console.log(
    `[autoGrareco] layout ok type=${layout.type} tries=${tries} blocks=${layout.blocks.length} items=${labels.length} from=${source.lines.length} added=${added} chars=${labels.join('').length} ms=${Date.now() - t0}${stopped}`,
  );
  return layout;
}

export function buildStructuredGrarecoPrompt(
  layout: GrarecoLayout,
  refImageCount: number,
  design: GrarecoDesign = GRARECO_DESIGNS[layout.type][0],
): string {
  const name = new Map(layout.blocks.map((b) => [b.id, b.name]));
  const main = layout.blocks.filter((b) => !b.side);
  const side = layout.blocks.filter((b) => b.side);
  const describe = (b: LayoutBlock, n: number) =>
    `* ${b.side ? '端に小さく' : `大きく${layout.type === 'flow' ? `、番号 ${n + 1} を付けて` : ''}`}、「${b.name}」を描く（${b.side ? '' : `${b.where}。`}中は、${BLOCK_FORMS[b.form]}）。\n${b.items
      .map((i) => `  - ${i.picture || '中身が伝わる絵'} → 横に「${i.label}」${i.tag ? `。その左上に小さく「${i.tag}」` : ''}`)
      .join('\n')}`;
  const { x, y } = layout.axes;
  const plan = [
    `題は「${layout.title}」。画面の上に、いちばん大きな字で書く。`,
    layout.center && `全体の名前は「${layout.center}」。題とは別の場所に、題より小さな字で書く。`,
    layout.type === 'matrix' && x.length === 2 && y.length === 2 && `横軸は左が「${x[0]}」、右が「${x[1]}」。縦軸は下が「${y[0]}」、上が「${y[1]}」。`,
    [...main, ...side].map(describe).join('\n'),
    ...layout.links.map((l) => `* 太い矢印を、「${name.get(l.from)}」から「${name.get(l.to)}」へ。${l.label ? `矢印に「${l.label}」` : '矢印に言葉は添えない'}。`),
  ].filter(Boolean).join('\n');

  return `**役割設定:**
あなたは、会議や講義の内容を手書き風のグラフィックレコーディング（グラレコ）に描くプロのイラストレーター兼情報デザイナーです。

${buildStyleSection(refImageCount).replace('番号付きリスト、', '')}

**タスク指示:**
下の設計図を、文字を読む前に「話の構造」が目に入る 1 枚の図解に描いてください。箇条書きの枠を並べた資料にはしないでください。

1. **全体の配置（最優先）:** ${design.layout}${layout.type === 'flow' ? '番号は、設計図に指定されたものだけを付ける。' : ''}
* 道・島・建物などの見立ては、背景とかたまりの形だけに使ってください。見立ての飾りで、かたまりの絵と文字を小さくしないでください。
* 上の配置は「大きく」と書かれたかたまりで作り、画面の 6〜7 割を使ってください。同じ大きさの四角い枠を格子状に並べないでください。
* 「端に小さく」と書かれたかたまりは、画面の下か端に、背景の色を変えて置いてください。ほかのかたまりと矢印や線でつながないでください。${layout.emphasis ? `\n* 「${name.get(layout.emphasis)}」のかたまりを最も大きく、目立つ色で描いてください。` : ''}
* かたまりどうしの矢印は、設計図に書かれたものだけを描いてください。書かれていなければ描かないでください。

2. **絵:**
* 設計図の「→」の前に書かれた場面は、省略せずすべて描いてください。表情・動作・物の量・大きさの差・○×で、理由や結果まで伝えてください。
* 絵を大きく描き、画面の端まで使ってください。大きな余白を残さず、空いたところは絵を大きくして埋めてください（関係のない飾りや文字では埋めない）。

3. **文字:**
* 書いてよい文字は、設計図で「」に囲まれた言葉（と、指定された番号）だけです。すべて省かず、書かれているとおりに 1 回ずつ写してください。「」の記号と、「」の外の説明の文は描かないでください。
* 絵の中には文字を書かないでください。書類・本・画面・黒板・看板・箱は、文字の代わりに波線や記号で表してください（英語の単語も書かない）。読めない文字やでたらめな文字を描かないでください。吹き出しの中は「！」「？」「…」か絵だけにしてください。
* 言葉は、その絵のすぐ横に、太く読みやすい大きさで置いてください。漢字の形が崩れない大きさで書き、長い言葉は 2 行に分けてください。
* 日付・時刻・曜日は、書かれている文字のとおりに写してください。${plan.includes('【日付要確認】') ? '「【日付要確認】」の印は省かずに書いてください。' : ''}
* 言葉と同じ言語で書いてください。
* 人物に、名前・年齢・年代・性別・肩書を書き添えないでください。

**設計図**
${anonymizeForImageGeneration(plan)}`;
}
