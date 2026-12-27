/** Local persistent key-value store (offline-first cache + sync queue). */

const PREFIX = 'smartbartender-v1';

export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`${PREFIX}:${key}`);
    if (raw !== null) return JSON.parse(raw) as T;
  } catch {
    /* ignore corrupt / unavailable storage */
  }
  return fallback;
}

export function saveJSON<T>(key: string, value: T): void {
  try {
    localStorage.setItem(`${PREFIX}:${key}`, JSON.stringify(value));
  } catch {
    /* storage full / private mode — state stays in memory */
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(`${PREFIX}:${key}`);
  } catch {
    /* ignore */
  }
}

/* --------------------------- pending sync queue --------------------------- */

export interface PendingWrite {
  id: string;
  /** Firestore collection path, e.g. users/uid/recipes */
  path: string;
  docId: string;
  /** Document payload; null = delete */
  data: Record<string, unknown> | null;
}

export function loadQueue(): PendingWrite[] {
  return loadJSON<PendingWrite[]>('sync-queue', []);
}

export function saveQueue(queue: PendingWrite[]): void {
  saveJSON('sync-queue', queue);
}

/** Forget a waiting write once a newer one for the same document went through. */
export function dropQueuedWrite(path: string, docId: string): void {
  const queue = loadQueue();
  const rest = queue.filter((q) => !(q.path === path && q.docId === docId));
  if (rest.length !== queue.length) saveQueue(rest);
}

export function enqueueWrite(entry: Omit<PendingWrite, 'id'>): void {
  const queue = loadQueue().filter(
    (q) => !(q.path === entry.path && q.docId === entry.docId),
  );
  queue.push({
    ...entry,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  });
  saveQueue(queue);
}
