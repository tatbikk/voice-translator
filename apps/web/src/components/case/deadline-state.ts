import type { DeadlineState } from '@/components/ui/DeadlineCounter';

const APPROACHING_MS = 3 * 86_400_000;

/** What the counter of a time limit says, on the file's page and in «تقويم الآجال». */
export function deadlineState(status: string, endsAt: Date, now: Date): { state: DeadlineState; key: string } {
  if (status === 'MET') return { state: 'running', key: 'met' };
  if (status === 'CLOSED') return { state: 'running', key: 'closed' };
  if (status === 'ELAPSED' || endsAt.getTime() <= now.getTime()) return { state: 'elapsed', key: 'elapsed' };
  if (endsAt.getTime() - now.getTime() <= APPROACHING_MS) return { state: 'approaching', key: 'approaching' };
  return { state: 'running', key: 'running' };
}
