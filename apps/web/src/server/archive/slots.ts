import 'server-only';
import { SECURITY_POLICY } from '@mahkama/core';

// The downloads of a whole file under way on this server (review of lot 4ك, R4K-3): each holds documents in memory for as long as its
// reader takes them, so that their number is bounded for an account and for the server, whatever the sessions.

const running = new Map<string, number>();
let total = 0;

/** Takes a place for the account; null when none is free. What it returns gives the place back, once however often it is called. */
export function takeDownloadSlot(userId: string): (() => void) | null {
  const { perAccount, perServer } = SECURITY_POLICY.archive.concurrent;
  const mine = running.get(userId) ?? 0;
  if (mine >= perAccount || total >= perServer) return null;
  running.set(userId, mine + 1);
  total += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    total -= 1;
    const left = (running.get(userId) ?? 1) - 1;
    if (left > 0) running.set(userId, left);
    else running.delete(userId);
  };
}
