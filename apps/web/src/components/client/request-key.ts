'use client';

// Browser request key (L4D-C7): one UUID per (case file, act), kept in local storage until the act succeeds, so two
// tabs opened together share it and the server answers the second with the first result. Storage can be absent or
// throw (private window, blocked data): the key then lives in memory only.

const memory = new Map<string, string>();

const storageKey = (caseFileId: string, code: string) => `act-key:${caseFileId}:${code}`;

export function requestKeyFor(caseFileId: string, code: string): string {
  const name = storageKey(caseFileId, code);
  try {
    const stored = window.localStorage.getItem(name);
    if (stored) return stored;
  } catch {
    const kept = memory.get(name);
    if (kept) return kept;
  }
  const fresh = crypto.randomUUID();
  memory.set(name, fresh);
  try {
    window.localStorage.setItem(name, fresh);
  } catch {
    // in-memory fallback only
  }
  return fresh;
}

export function clearRequestKey(caseFileId: string, code: string): void {
  const name = storageKey(caseFileId, code);
  memory.delete(name);
  try {
    window.localStorage.removeItem(name);
  } catch {
    // nothing to remove
  }
}
