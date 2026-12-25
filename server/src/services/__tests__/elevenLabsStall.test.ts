import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ sockets: [] as any[], pong: true }));
vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  class FakeWs extends EventEmitter {
    static OPEN = 1;
    readyState = 1;
    sent = 0;
    msgs: any[] = [];
    constructor(_url: string, public options: any) { super(); h.sockets.push(this); setTimeout(() => this.emit('open'), 0); }
    send(m: string) { this.sent++; this.msgs.push(JSON.parse(m)); }
    ping() { if (h.pong) this.emit('pong'); }
    close() { this.readyState = 2; }
    terminate() { this.readyState = 3; this.emit('close', 1006, Buffer.from('')); }
    reply(o: object) { this.emit('message', Buffer.from(JSON.stringify(o))); }
  }
  return { default: FakeWs, WebSocket: FakeWs };
});
const { ElevenLabsSession, closeAllSessions } = await import('../elevenLabsService.js');

const loud = Buffer.alloc(32_000);
for (let i = 0; i < loud.length; i += 2) loud.writeInt16LE(i % 4 ? 3000 : -3000, i);
const quiet = Buffer.alloc(32_000);

let session: InstanceType<typeof ElevenLabsSession>;
const finals: string[] = [];
const run = async (seconds: number, chunk: Buffer, each?: (ws: any, t: number) => void) => {
  for (let t = 1; t <= seconds; t++) {
    session.sendAudio(chunk);
    each?.(h.sockets.at(-1), t);
    await vi.advanceTimersByTimeAsync(1000);
  }
};
const partial = (ws: any) => ws.reply({ message_type: 'partial_transcript', text: '話している' });
const commit = (ws: any) => ws.reply({ message_type: 'committed_transcript', text: '話した' });

beforeEach(async () => {
  vi.useFakeTimers();
  h.sockets.length = 0;
  h.pong = true;
  finals.length = 0;
  session = new ElevenLabsSession('k', (r: any) => { if (r.isFinal) finals.push(r.text); }, () => {}, () => {});
  session.connect();
  await vi.advanceTimersByTimeAsync(1);
});
afterEach(() => { closeAllSessions('test'); vi.useRealTimers(); });

describe('返事の来ない接続', () => {
  it('切断の知らせが無くても、pong が途絶えたら 1 分以内につなぎ直し、文字起こしが続く', async () => {
    h.pong = false;
    await run(60, loud);
    expect(h.sockets.length).toBeGreaterThan(1);
    commit(h.sockets.at(-1));
    expect(finals).toEqual(['話した']);
  });

  it('pong は返るのに文字が返らないときは、音のある音声 2 分ぶんでつなぎ直す', async () => {
    await run(115, loud);
    expect(h.sockets).toHaveLength(1);
    await run(20, loud);
    expect(h.sockets).toHaveLength(2);
  });

  it('無音が続くだけなら、つなぎ直さない', async () => {
    await run(600, quiet);
    expect(h.sockets).toHaveLength(1);
  });

  it('返事が来ている間はつなぎ直さず、60 分になる前に発話の切れ目で張り直す', async () => {
    await run(49 * 60, loud, commit);
    expect(h.sockets).toHaveLength(1);
    await run(3 * 60, loud, partial);
    expect(h.sockets).toHaveLength(1);
    await run(20, loud, commit);
    expect(h.sockets).toHaveLength(2);
  });

  it('切れ目が無くても 55 分過ぎには張り直す', async () => {
    await run(56 * 60, loud, partial);
    expect(h.sockets.length).toBe(2);
  });

  it('時間切れの知らせが届いたら、すぐつなぎ直す', async () => {
    h.sockets[0].reply({ message_type: 'session_time_limit_exceeded' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.sockets).toHaveLength(2);
  });
});

describe('つなぎ直しの間も、音声と文字を落とさない', () => {
  const numbered = (n: number) => { const b = Buffer.from(loud); b.writeInt32LE(n, 0); return b; };
  const received = (ws: any): number[] => ws.msgs
    .filter((m: any) => m.audio_base_64)
    .map((m: any) => Buffer.from(m.audio_base_64, 'base64').readInt32LE(0));
  const send = async (from: number, to: number) => {
    for (let n = from; n <= to; n++) {
      session.sendAudio(numbered(n));
      await vi.advanceTimersByTimeAsync(1000);
    }
  };

  it('言いかけの滞留が続いても待ち時間が延びず、音声は順番どおり全部届く', async () => {
    let n = 0;
    for (let round = 0; round < 10; round++) {
      partial(h.sockets.at(-1));
      await send(n + 1, n + 8);
      n += 8;
    }
    commit(h.sockets.at(-1));
    await send(n + 1, n + 1);
    const all = h.sockets.flatMap(received);
    expect([...new Set(all)]).toEqual(Array.from({ length: n + 1 }, (_, i) => i + 1));
    expect(h.sockets.length).toBeGreaterThan(8);
    expect(finals.filter((t) => t === '話している')).toHaveLength(10);
  });

  it('用語の更新では、送り済みの分の確定を受け取ってからつなぎ直す', async () => {
    const first = h.sockets[0];
    partial(first);
    session.setKeyterms(['用語']);
    expect(first.msgs.at(-1).commit).toBe(true);
    session.sendAudio(numbered(7));
    expect(received(first)).toEqual([]);
    commit(first);
    await vi.advanceTimersByTimeAsync(1000);
    expect(finals).toEqual(['話した']);
    expect(h.sockets).toHaveLength(2);
    expect(received(h.sockets[1])).toEqual([7]);
  });

  it('接続が急に切れたら、言いかけの文字を渡し、文字の返っていない音声を送り直す', async () => {
    for (const n of [1, 2, 3]) session.sendAudio(numbered(n));
    partial(h.sockets[0]);
    session.sendAudio(numbered(4));
    h.sockets[0].terminate();
    session.sendAudio(numbered(5));
    await vi.advanceTimersByTimeAsync(2000);
    expect(finals).toEqual(['話している']);
    expect(received(h.sockets[1])).toEqual([2, 3, 4, 5]);
  });

  it('文字の返らないざわめきが続いても、同じ音声を送り直すのは 1 回だけ', async () => {
    await send(1, 400);
    const counts = new Map<number, number>();
    for (const n of h.sockets.flatMap(received)) counts.set(n, (counts.get(n) ?? 0) + 1);
    expect(h.sockets.length).toBeGreaterThan(2);
    expect(Math.max(...counts.values())).toBe(2);
  });

  it('接続の失敗が続くときは、これまでどおり待ち時間を延ばす', async () => {
    for (let i = 0; i < 4; i++) {
      h.sockets.at(-1).terminate();
      await vi.advanceTimersByTimeAsync(1300 * 2 ** i);
    }
    const before = h.sockets.length;
    h.sockets.at(-1).terminate();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.sockets).toHaveLength(before);
  });

  it('開かない接続を待ち続けないよう、時間切れを付けてつなぐ', () => {
    expect(h.sockets[0].options.handshakeTimeout).toBeLessThanOrEqual(10_000);
  });

  it('会議を終えた後は、つなぎ直しの途中でも接続を増やさない', async () => {
    session.setKeyterms(['用語']);
    session.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.sockets).toHaveLength(1);
  });
});
