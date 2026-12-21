export interface AdminUserRow {
  id: number;
  email: string;
  displayName: string | null;
  role: string;
  createdAt: string;
  meetingCount: number;
  lastMeetingAt: string | null;
}

export type UserView = 'active' | 'admin' | 'unused' | 'deleted' | 'all';
export type UserSortKey = 'name' | 'email' | 'meetingCount' | 'lastMeetingAt' | 'role' | 'createdAt';
export type SortDirection = 'asc' | 'desc';
export interface UserSort {
  key: UserSortKey;
  direction: SortDirection;
}

export const USER_VIEWS: Array<{ id: UserView; label: string }> = [
  { id: 'active', label: '利用中' },
  { id: 'admin', label: '管理者' },
  { id: 'unused', label: '会議なし' },
  { id: 'deleted', label: '削除済み' },
  { id: 'all', label: 'すべて' },
];

export const DEFAULT_USER_SORT: UserSort = { key: 'createdAt', direction: 'desc' };

export function isDeletedUser(user: Pick<AdminUserRow, 'email'>): boolean {
  return user.email.startsWith('deleted+') && user.email.endsWith('@removed.local');
}

export function matchesView(user: AdminUserRow, view: UserView): boolean {
  const deleted = isDeletedUser(user);
  switch (view) {
    case 'all':
      return true;
    case 'deleted':
      return deleted;
    case 'admin':
      return !deleted && user.role === 'admin';
    case 'unused':
      return !deleted && user.meetingCount === 0;
    default:
      return !deleted;
  }
}

export function countByView(users: AdminUserRow[]): Record<UserView, number> {
  const counts: Record<UserView, number> = { active: 0, admin: 0, unused: 0, deleted: 0, all: 0 };
  for (const user of users) {
    for (const { id } of USER_VIEWS) {
      if (matchesView(user, id)) counts[id] += 1;
    }
  }
  return counts;
}

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().trim();
}

export function matchesQuery(user: AdminUserRow, query: string): boolean {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normalize(`${user.email} ${user.displayName ?? ''}`);
  return words.every((word) => haystack.includes(word) || String(user.id) === word.replace(/^#/, ''));
}

function timeOf(value: string | null): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function compareNullable<T>(a: T | null, b: T | null, compare: (x: T, y: T) => number, direction: SortDirection): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const result = compare(a, b);
  return direction === 'asc' ? result : -result;
}

const byText = (x: string, y: string) => x.localeCompare(y, 'ja');
const byNumber = (x: number, y: number) => x - y;

function compareUsers(a: AdminUserRow, b: AdminUserRow, sort: UserSort): number {
  switch (sort.key) {
    case 'name':
      return compareNullable(a.displayName?.trim() || null, b.displayName?.trim() || null, byText, sort.direction);
    case 'email':
      return compareNullable(a.email, b.email, byText, sort.direction);
    case 'meetingCount':
      return compareNullable(a.meetingCount, b.meetingCount, byNumber, sort.direction);
    case 'lastMeetingAt':
      return compareNullable(timeOf(a.lastMeetingAt), timeOf(b.lastMeetingAt), byNumber, sort.direction);
    case 'role':
      return compareNullable(a.role === 'admin' ? 0 : 1, b.role === 'admin' ? 0 : 1, byNumber, sort.direction);
    default:
      return compareNullable(timeOf(a.createdAt), timeOf(b.createdAt), byNumber, sort.direction);
  }
}

export function selectUsers<T extends AdminUserRow>(
  users: T[],
  options: { view: UserView; query: string; sort: UserSort },
): T[] {
  return users
    .filter((user) => matchesView(user, options.view) && matchesQuery(user, options.query))
    .map((user, index) => ({ user, index }))
    .sort((a, b) => compareUsers(a.user, b.user, options.sort) || a.index - b.index)
    .map(({ user }) => user);
}

const DESC_FIRST: UserSortKey[] = ['meetingCount', 'lastMeetingAt', 'createdAt'];

export function nextSort(current: UserSort, key: UserSortKey): UserSort {
  if (current.key === key) {
    return { key, direction: current.direction === 'asc' ? 'desc' : 'asc' };
  }
  return { key, direction: DESC_FIRST.includes(key) ? 'desc' : 'asc' };
}
