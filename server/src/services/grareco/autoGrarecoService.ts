
import { markWeekdayMismatchesDeep, logWeekdayMismatches, type WeekdayMismatch } from '../dateWeekday.js';
import { eq, desc, and, gte } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { transcripts, structuredSummaries, researchInsights, meetings } from '../../db/schema.js';
import { parseNgKeywords, filterNgTranscripts } from '../ngKeywordFilterService.js';
import { requestGrarecoDraftText } from './draftRequest.js';
import {
  REFLECT_TRIGGERS,
  type GrarecoDraft,
  type GrarecoTriggerType,
  type ResearchInsightRef,
} from './types.js';

export const RECENT_WINDOW_MS = 10 * 60 * 1000;
const MAX_TRANSCRIPT_CHARS = 12000;

interface TranscriptRow {
  speaker: string | null;
  content: string;
  startTime: number;
}

async function getLatestSummary(meetingId: number): Promise<string | null> {
  const [row] = await db
    .select({ content: structuredSummaries.content })
    .from(structuredSummaries)
    .where(eq(structuredSummaries.meetingId, meetingId))
    .orderBy(desc(structuredSummaries.updatedAt))
    .limit(1);
  return row?.content ?? null;
}

async function getRecentTranscripts(
  meetingId: number,
  windowMs: number,
  sinceTranscriptStartMs?: number,
  untilTranscriptStartMs?: number,
): Promise<TranscriptRow[]> {
  const rawRows = await db
    .select({
      speaker: transcripts.speaker,
      content: transcripts.content,
      startTime: transcripts.startTime,
    })
    .from(transcripts)
    .where(and(eq(transcripts.meetingId, meetingId), eq(transcripts.isFinal, true)))
    .orderBy(transcripts.startTime);

  const [mtg] = await db
    .select({ ngKeywords: meetings.ngKeywords })
    .from(meetings)
    .where(eq(meetings.id, meetingId))
    .limit(1);
  const usable = filterNgTranscripts(rawRows, parseNgKeywords(mtg?.ngKeywords));
  const all =
    untilTranscriptStartMs === undefined ? usable : usable.filter((r) => r.startTime < untilTranscriptStartMs);

  if (all.length === 0) return [];

  if (typeof sinceTranscriptStartMs === 'number' && sinceTranscriptStartMs > 0) {
    return all.filter((r) => r.startTime > sinceTranscriptStartMs);
  }
  const lastStart = all[all.length - 1].startTime;
  const cutoff = Math.max(0, lastStart - windowMs);
  return all.filter((r) => r.startTime >= cutoff);
}

async function getResearchInsightRefs(
  meetingId: number,
  fallbackSince: Date,
  sinceTranscriptStartMs?: number,
  untilTranscriptStartMs?: number,
): Promise<ResearchInsightRef[]> {
  const lookbackMs = 10 * 60 * 1000;
  const wideStart = new Date(fallbackSince.getTime() - lookbackMs);
  const rows = await db
    .select({
      id: researchInsights.id,
      keyword: researchInsights.keyword,
      content: researchInsights.content,
      createdAt: researchInsights.createdAt,
      metadata: researchInsights.metadata,
    })
    .from(researchInsights)
    .where(
      and(eq(researchInsights.meetingId, meetingId), gte(researchInsights.createdAt, wideStart)),
    )
    .orderBy(researchInsights.createdAt);

  const filtered = rows.filter((r) => {
    const meta = r.metadata as Record<string, unknown> | null;
    const txStart = typeof meta?.transcriptStartMs === 'number' ? meta.transcriptStartMs : null;
    if (untilTranscriptStartMs !== undefined && txStart !== null && txStart >= untilTranscriptStartMs) return false;
    if (sinceTranscriptStartMs !== undefined && sinceTranscriptStartMs > 0 && txStart !== null) {
      return txStart >= sinceTranscriptStartMs;
    }
    return r.createdAt >= fallbackSince;
  });

  return filtered.map((r) => ({
    insightId: r.id,
    headline: r.keyword || r.content.slice(0, 40),
    createdAt: r.createdAt.toISOString(),
  }));
}

function formatTranscripts(rows: TranscriptRow[]): string {
  if (rows.length === 0) return '(発言なし)';
  let text = rows.map((r) => `${r.speaker ?? '?'}: ${r.content}`).join('\n');
  if (text.length > MAX_TRANSCRIPT_CHARS) {
    text = '…' + text.slice(-MAX_TRANSCRIPT_CHARS);
  }
  return text;
}

function formatResearchRefs(refs: ResearchInsightRef[]): string {
  if (refs.length === 0) return '(調査カードなし)';
  return refs.map((r) => `[insightId=${r.insightId}] ${r.headline}`).join('\n');
}

const COMMON_OUTPUT_RULES = `
出力は **必ず JSON 一つだけ**。前後に説明文や Markdown コードフェンスを付けない。

JSON スキーマ:
{
  "title": string,                                              // 12-30字。その時点の議論を端的に
  "subtitle"?: string,                                          // 任意、1行
  "sections": [{ "icon": string, "heading": string, "bullets": string[] }],  // icon は絵文字1字
  "highlights": [{ "text": string, "kind": "decision"|"question"|"risk"|"insight" }],
  "researchRefs": [{ "insightId": number, "headline": string, "createdAt": string }],
  "visualStyle": "reflect_map"|"tree"|"fishbone"|"2x2"|"blank_quadrant",
  "mermaid"?: string                                            // 任意、必要時のみ簡易フロー図
}

必須ルール:
- 調査カードの参照は提供された (insightId, headline, createdAt) を **そのままコピー**。中身を要約・改変・追加しない
- 提供情報に書かれていない事実を創作しない
- highlights は 0-3 個
- 出力は発話（【直近10分の発言】）と同じ言語で書く（日本語の会議なら日本語）。翻訳や言語の変更はしない
`;

const REFLECT_DETAIL_RULES = `
内容の細かさ（最重要）:
- 主役は【直近10分の発言】。sections はすべてその発言で話された話題で作る。【既存サマリー】は用語・固有名詞・文脈の確認にだけ使い、過去の話題の振り返りの枠は作らない
- セクションは話題ごとに 4-6 個。各 bullets は 3-5 個。1 枚の絵で読める量にするため、bullets の合計は 20 個・700 字までにする
- 話された中身そのものを書く。固有名詞・数字・事例・手順・理由・たとえ・質問とその答えは、丸めずに残す
- 1 つの bullet は 16-36 字で 1 つの事柄。そのまま絵に写すので、それだけ読んで意味が通る文にし、理由や結果も添える。「〜について説明した」「〜が重要」のように中身の無い書き方をしない
- highlights は sections に書いていない決定・問い・リスク・気付きだけを書く。無ければ空にする。疑問文にするのは「問い」だけ（答えの出ていない疑問）
- 誰の話かで意味が変わる内容は主語を残す。質問した人・聞き手の話を、答えた人の話として書かない。話者が分からないときは推測で決めない
- heading は話題の名前にする。「主な論点」「直近10分の事例」のような入れ物の名前にしない
- title と subtitle も話題の中身で書き、「直近10分」という言葉を使わない
- 発言が少ない・雑談や休憩の案内だけのときは、水増しせずセクションと bullets を減らす
- 発言が途中で切れている・聞き取れない、といった記録の事情は書かない
- 同じことを別のセクションや highlights に繰り返さない
`;

const REFLECT_SYSTEM_PROMPT = `あなたは会議のグラレコ職人。直近の議論を **話の中身が分かる細かさで整理する**「リフレクト型」ドラフトを作ります。

役割:
- 直近に話されたことを話題ごとに構造化する
- 決まったこと・残された疑問を区別する
- その場にいなかった人が読んでも、何がどう話されたか具体的に分かる構成

visualStyle は "reflect_map" 固定。
${COMMON_OUTPUT_RULES}${REFLECT_DETAIL_RULES}`;

const OVERVIEW_SYSTEM_PROMPT = `あなたは会議のグラレコ職人。【ここまでの会議のまとめ】をもとに、会議の最初から今までを俯瞰する「全体像」のドラフトを作ります。

役割:
- 途中から来た人が、この会議で何がどう進み、何が分かったかを 1 枚でつかめるようにする
- 細部の一覧ではなく、話の大きな流れと、話題どうしのつながりが見える構成にする

visualStyle は "reflect_map" 固定。
${COMMON_OUTPUT_RULES}
全体像の書き方（最重要）:
- title は「ここまでの全体像：」で始め、続けて会議の中身を 8-18 字で書く（日本語以外の会議では、その言語で同じ意味にする）
- sections は 5-7 個。まとめの節を番号の順に大きなまとまりに分け、sections もその順に並べる。最後の section は、まとめの終わりのほうで話された内容にする（前半だけで終わらせない）
- 別の時間帯の話を 1 つの section に混ぜない。同じ話題が離れて出てきたら、時間をかけて話されたほうに書く
- heading は話題の名前にし、時刻を書かない
- 各 bullets は 3-4 個。bullets の合計は 24 個・850 字まで
- 1 つの bullet は 20-40 字で 1 つの事柄。それだけ読んで意味が通る文にし、結論・理由・代表的な事例を、固有名詞と数字を丸めずに書く。「〜について説明した」のように中身の無い書き方をしない
- 参加者が話し合って出した意見や発表は、講師や進行役の説明と区別して残す
- 会議全体を貫く考えや、繰り返し出てきたことを優先する。雑談・自己紹介・休憩や操作の案内は入れない
- 内容がはっきりしない短い区間（相づち、つながりの分からない単語の並び）は使わない。聞き取れない・発言が少ないといった記録の事情も書かない
- highlights は会議全体での決定・残っている問い・いちばん大事な気付きを 1-3 個。decision は参加者が実際に決めたことだけに使い、講師や発言者の主張・提言は insight にする。sections と同じことを書かない。無ければ空にする
- 誰の話か分からないときは名前を書かない。まとめに無いつながりや因果を作らない
`;

const DISCOVER_SYSTEM_PROMPT = `あなたは会議のグラレコ職人。**次の建設的な論点を発見する**助けとなる「ディスカバー型」ドラフトを作ります。

役割:
- 議論が触れていない盲点・別の切り口を提示する
- 具体的な提案より「問い」「分岐」「対立軸」を可視化する
- 議論が詰まっている場合に新しい視座を与える

visualStyle は議論の状況に応じて以下から **1つだけ** 選ぶ:
- "tree": 主題が分岐している → 議論ツリー
- "fishbone": 原因/論点が散在 → フィッシュボーン
- "2x2": 対立軸が明確 → 2x2マトリクス
- "blank_quadrant": 触れていない領域を示したい → 空白象限図

セクション構成は visualStyle に応じて調整:
- tree: ルート問い → 分岐 → 各分岐の論点
- fishbone: 大骨（カテゴリ）→ 小骨（具体論点）
- 2x2: 軸名 + 各象限の例
- blank_quadrant: 議論済み領域 + 触れていない領域

セクションは 2-4 個、各 bullets は 2-4 個。発言に出た固有名詞・数字・事例を丸めずに使う。
${COMMON_OUTPUT_RULES}`;

function spokenSummary(summary: string): string {
  return summary
    .split(/^(?=## \d+\. )/m)
    .filter((s) => !/^## .*\[補足資料\]/.test(s))
    .join('')
    .trim();
}

const MIN_OVERVIEW_SUMMARY_CHARS = 1500;

function stripJsonFence(raw: string): string {
  return raw
    .replace(/^```(?:json)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim();
}

function safeParseDraft(rawText: string): GrarecoDraft | null {
  const stripped = stripJsonFence(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const o = parsed as Record<string, unknown>;
  if (
    typeof o.title !== 'string' ||
    !Array.isArray(o.sections) ||
    !Array.isArray(o.highlights) ||
    !Array.isArray(o.researchRefs) ||
    typeof o.visualStyle !== 'string'
  ) {
    return null;
  }
  return o as unknown as GrarecoDraft;
}

function buildUserMessage(opts: {
  summary: string | null;
  transcriptText: string;
  researchRefsText: string;
}): string {
  const parts: string[] = [];
  if (opts.summary) {
    parts.push(`【既存サマリー（古いかもしれない）】\n${opts.summary}\n`);
  }
  parts.push(`【直近10分の発言】\n${opts.transcriptText}\n`);
  parts.push(`【この区間に出ていた調査カード（参照のみ）】\n${opts.researchRefsText}\n`);
  return parts.join('\n');
}

async function requestDraft(
  systemPrompt: string,
  userMessage: string,
  triggerType: GrarecoTriggerType,
): Promise<{ draft: GrarecoDraft; elapsedMs: number }> {
  const t0 = Date.now();
  const rawText = await requestGrarecoDraftText(systemPrompt, userMessage);
  const elapsedMs = Date.now() - t0;

  const draft = safeParseDraft(rawText);
  if (!draft) {
    console.error(
      `[autoGrareco] Stage 1 JSON parse failed. trigger=${triggerType} raw=${rawText.slice(0, 300)}`,
    );
    throw new Error('Stage 1 draft generation failed: invalid JSON');
  }

  const weekdayMismatches: WeekdayMismatch[] = [];
  Object.assign(draft, markWeekdayMismatchesDeep({ ...draft }, new Date(), 'short', weekdayMismatches));
  logWeekdayMismatches('grareco-auto-draft', weekdayMismatches);
  return { draft, elapsedMs };
}

async function generateDraftCommon(
  meetingId: number,
  systemPrompt: string,
  triggerType: GrarecoTriggerType,
  sinceTranscriptStartMs?: number,
  untilTranscriptStartMs?: number,
): Promise<{ draft: GrarecoDraft; sourceText: string; researchRefs: ResearchInsightRef[]; lastTranscriptStartMs: number }> {
  const [summary, recentTr] = await Promise.all([
    getLatestSummary(meetingId),
    getRecentTranscripts(meetingId, RECENT_WINDOW_MS, sinceTranscriptStartMs, untilTranscriptStartMs),
  ]);
  const since = new Date(Date.now() - RECENT_WINDOW_MS);
  const researchRefs = await getResearchInsightRefs(meetingId, since, sinceTranscriptStartMs, untilTranscriptStartMs);
  const lastTranscriptStartMs = recentTr.length > 0 ? recentTr[recentTr.length - 1].startTime : (sinceTranscriptStartMs ?? 0);

  const transcriptText = formatTranscripts(recentTr);
  const userMessage = buildUserMessage({
    summary,
    transcriptText,
    researchRefsText: formatResearchRefs(researchRefs),
  });

  const { draft, elapsedMs } = await requestDraft(systemPrompt, userMessage, triggerType);

  // 調査の参照は AI の出力を信用せず、サーバ側で入れる（この後で上書きするので、印付けの対象外）
  draft.researchRefs = researchRefs;

  if (REFLECT_TRIGGERS.has(triggerType)) {
    draft.visualStyle = 'reflect_map';
  } else if (draft.visualStyle === 'reflect_map') {
    draft.visualStyle = 'tree';
  }

  const sourceText = [
    summary ? `【サマリー】\n${summary}` : null,
    `【直近の議論】\n${transcriptText}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const hasSupplementaryMarker =
    !!summary && (summary.includes('[補足資料') || summary.includes('【補足資料'));
  console.log(
    `[autoGrareco] Stage 1 ok. trigger=${triggerType} ms=${elapsedMs} sections=${draft.sections.length} highlights=${draft.highlights.length} researchRefs=${draft.researchRefs.length} visualStyle=${draft.visualStyle} since=${sinceTranscriptStartMs ?? 'recent'} until=${untilTranscriptStartMs ?? 'latest'} transcripts=${recentTr.length} summaryChars=${summary?.length ?? 0} supplementaryInSummary=${hasSupplementaryMarker}`,
  );

  return { draft, sourceText, researchRefs, lastTranscriptStartMs };
}

export async function generateReflectDraft(
  meetingId: number,
  triggerType: GrarecoTriggerType = 'user_reflect',
  sinceTranscriptStartMs?: number,
  untilTranscriptStartMs?: number,
) {
  return generateDraftCommon(
    meetingId,
    REFLECT_SYSTEM_PROMPT,
    triggerType,
    sinceTranscriptStartMs,
    untilTranscriptStartMs,
  );
}

export async function generateDiscoverDraft(
  meetingId: number,
  triggerType: GrarecoTriggerType = 'user_discover',
  sinceTranscriptStartMs?: number,
  untilTranscriptStartMs?: number,
) {
  return generateDraftCommon(
    meetingId,
    DISCOVER_SYSTEM_PROMPT,
    triggerType,
    sinceTranscriptStartMs,
    untilTranscriptStartMs,
  );
}

export async function generateOverviewDraft(
  meetingId: number,
  triggerType: GrarecoTriggerType,
): Promise<{ draft: GrarecoDraft; sourceText: string; researchRefs: ResearchInsightRef[] } | null> {
  const summary = spokenSummary((await getLatestSummary(meetingId)) ?? '');
  if (summary.length < MIN_OVERVIEW_SUMMARY_CHARS) return null;
  const { draft, elapsedMs } = await requestDraft(OVERVIEW_SYSTEM_PROMPT, `【ここまでの会議のまとめ】\n${summary}`, triggerType);
  draft.researchRefs = [];
  draft.visualStyle = 'reflect_map';
  console.log(
    `[autoGrareco] Stage 1 overview ok. trigger=${triggerType} ms=${elapsedMs} sections=${draft.sections.length} highlights=${draft.highlights.length} spokenSummaryChars=${summary.length}`,
  );
  return { draft, sourceText: `【サマリー】\n${summary}`, researchRefs: [] };
}

export const __test__ = {
  safeParseDraft,
  stripJsonFence,
  formatTranscripts,
  formatResearchRefs,
  buildUserMessage,
  REFLECT_SYSTEM_PROMPT,
  OVERVIEW_SYSTEM_PROMPT,
  DISCOVER_SYSTEM_PROMPT,
  spokenSummary,
};
