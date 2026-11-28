// Decision 84, review of its fix (finding 1): the turn the transactions of the
// event log take in a process stays one at a time even when a waiter gives up.
// A waiter that waited past its limit fails with EventLogBusyError, and its
// place is released only once the turn before it has ended, so that no two turns
// ever run at once. A turn started inside a turn does not wait for itself.
import { describe, expect, it } from 'vitest';
import { EventLogBusyError, createTurnQueue } from '@/server/events/turn';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('the turn of the event-log transactions in a process (decision 84)', () => {
  it('runs one turn at a time, in the order of arrival', async () => {
    const inTurn = createTurnQueue({ waitMs: 5_000 });
    let running = 0;
    let most = 0;
    const order: number[] = [];
    await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        inTurn(async () => {
          running += 1;
          most = Math.max(most, running);
          await sleep(20);
          order.push(i);
          running -= 1;
        }),
      ),
    );
    expect(most).toBe(1);
    expect(order).toEqual([0, 1, 2, 3, 4]);
  });

  it('never runs two turns at once when waiters give up, and fails those with EventLogBusyError', async () => {
    const inTurn = createTurnQueue({ waitMs: 150 });
    let running = 0;
    let most = 0;
    const work = (ms: number) => async () => {
      running += 1;
      most = Math.max(most, running);
      await sleep(ms);
      running -= 1;
      return 'done';
    };
    const results = await Promise.allSettled([inTurn(work(500)), inTurn(work(10)), inTurn(work(10)), inTurn(work(10)), inTurn(work(10))]);
    expect(most).toBe(1);
    expect(results[0]).toEqual({ status: 'fulfilled', value: 'done' });
    for (const r of results.slice(1)) {
      expect(r.status).toBe('rejected');
      if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(EventLogBusyError);
    }
    // The queue still works afterwards.
    expect(await inTurn(work(1))).toBe('done');
  });

  it('releases the turn when the work throws', async () => {
    const inTurn = createTurnQueue({ waitMs: 1_000 });
    await expect(inTurn(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await inTurn(() => Promise.resolve(1))).toBe(1);
  });

  it('does not make a turn started inside a turn wait for itself', async () => {
    const inTurn = createTurnQueue({ waitMs: 200 });
    expect(await inTurn(() => inTurn(() => Promise.resolve('inner')))).toBe('inner');
  });

  it('keeps one queue per process, whatever module instance asks for it', () => {
    expect(createTurnQueue.shared()).toBe(createTurnQueue.shared());
  });
});
