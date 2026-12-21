import { describe, expect, it } from 'vitest';
import {
  countByView,
  isDeletedUser,
  matchesQuery,
  nextSort,
  selectUsers,
  type AdminUserRow,
} from './adminUserList';

function user(partial: Partial<AdminUserRow> & { id: number }): AdminUserRow {
  return {
    email: `user${partial.id}@example.com`,
    displayName: null,
    role: 'user',
    createdAt: '2001-01-01T00:00:00Z',
    meetingCount: 0,
    lastMeetingAt: null,
    ...partial,
  };
}

const yamada = user({ id: 1, email: 'yamada@example.com', displayName: '山田 太郎', role: 'admin', meetingCount: 12, lastMeetingAt: '2001-03-10T01:00:00Z', createdAt: '2001-01-05T00:00:00Z' });
const sato = user({ id: 2, email: 'sato@example.com', displayName: '佐藤 花子', meetingCount: 3, lastMeetingAt: '2001-03-20T01:00:00Z', createdAt: '2001-02-01T00:00:00Z' });
const newcomer = user({ id: 3, email: 'new@example.com', displayName: null, createdAt: '2001-03-01T00:00:00Z' });
const removed = user({ id: 4, email: 'deleted+4@removed.local', displayName: null, meetingCount: 5, createdAt: '2001-01-02T00:00:00Z' });
const all = [yamada, sato, newcomer, removed];
const ids = (rows: AdminUserRow[]) => rows.map((r) => r.id);
const byCreated = { key: 'createdAt', direction: 'desc' } as const;

describe('isDeletedUser', () => {
  it('削除済みの印のアドレスだけを削除済みとみなす', () => {
    expect(isDeletedUser(removed)).toBe(true);
    expect(isDeletedUser(yamada)).toBe(false);
    expect(isDeletedUser({ email: 'deleted+me@example.com' })).toBe(false);
  });
});

describe('countByView', () => {
  it('切り口ごとの人数を数える', () => {
    expect(countByView(all)).toEqual({ active: 3, admin: 1, unused: 1, deleted: 1, all: 4 });
  });
});

describe('matchesQuery', () => {
  it('空の検索はすべてに当たる', () => {
    expect(matchesQuery(yamada, '   ')).toBe(true);
  });
  it('メールアドレスと名前の一部で探せる（大文字・全角の違いは無視）', () => {
    expect(matchesQuery(yamada, 'YAMADA')).toBe(true);
    expect(matchesQuery(yamada, '太郎')).toBe(true);
    expect(matchesQuery(yamada, 'ｙａｍａｄａ')).toBe(true);
    expect(matchesQuery(yamada, '佐藤')).toBe(false);
  });
  it('番号でも探せる', () => {
    expect(matchesQuery(sato, '2')).toBe(true);
    expect(matchesQuery(sato, '#2')).toBe(true);
    expect(matchesQuery(yamada, '2')).toBe(false);
  });
  it('空白で区切った言葉は、すべて含むものだけに当たる', () => {
    expect(matchesQuery(yamada, '山田 example')).toBe(true);
    expect(matchesQuery(yamada, '山田 sato')).toBe(false);
  });
});

describe('selectUsers', () => {
  it('既定の切り口では削除済みを隠し、登録の新しい順に並べる', () => {
    expect(ids(selectUsers(all, { view: 'active', query: '', sort: byCreated }))).toEqual([3, 2, 1]);
  });
  it('削除済み・管理者・会議なしの切り口で絞り込む', () => {
    expect(ids(selectUsers(all, { view: 'deleted', query: '', sort: byCreated }))).toEqual([4]);
    expect(ids(selectUsers(all, { view: 'admin', query: '', sort: byCreated }))).toEqual([1]);
    expect(ids(selectUsers(all, { view: 'unused', query: '', sort: byCreated }))).toEqual([3]);
  });
  it('切り口と検索を重ねられる', () => {
    expect(ids(selectUsers(all, { view: 'all', query: 'example', sort: byCreated }))).toEqual([3, 2, 1]);
  });
  it('会議数で並べ替えられる', () => {
    expect(ids(selectUsers(all, { view: 'active', query: '', sort: { key: 'meetingCount', direction: 'desc' } }))).toEqual([1, 2, 3]);
    expect(ids(selectUsers(all, { view: 'active', query: '', sort: { key: 'meetingCount', direction: 'asc' } }))).toEqual([3, 2, 1]);
  });
  it('最終利用や名前が空の人は、昇順でも降順でも最後に並ぶ', () => {
    expect(ids(selectUsers(all, { view: 'active', query: '', sort: { key: 'lastMeetingAt', direction: 'desc' } }))).toEqual([2, 1, 3]);
    expect(ids(selectUsers(all, { view: 'active', query: '', sort: { key: 'lastMeetingAt', direction: 'asc' } }))).toEqual([1, 2, 3]);
    expect(ids(selectUsers(all, { view: 'active', query: '', sort: { key: 'name', direction: 'asc' } })).at(-1)).toBe(3);
  });
  it('役割で並べ替えると管理者が先に来る', () => {
    expect(ids(selectUsers(all, { view: 'active', query: '', sort: { key: 'role', direction: 'asc' } }))[0]).toBe(1);
  });
  it('元の配列を書き換えない', () => {
    const before = ids(all);
    selectUsers(all, { view: 'all', query: '', sort: { key: 'email', direction: 'asc' } });
    expect(ids(all)).toEqual(before);
  });
});

describe('nextSort', () => {
  it('同じ見出しを押すと向きが逆になる', () => {
    expect(nextSort({ key: 'email', direction: 'asc' }, 'email')).toEqual({ key: 'email', direction: 'desc' });
  });
  it('別の見出しを押すと、数と日付は大きい順、文字は小さい順から始まる', () => {
    expect(nextSort({ key: 'email', direction: 'asc' }, 'meetingCount')).toEqual({ key: 'meetingCount', direction: 'desc' });
    expect(nextSort({ key: 'meetingCount', direction: 'desc' }, 'name')).toEqual({ key: 'name', direction: 'asc' });
  });
});
