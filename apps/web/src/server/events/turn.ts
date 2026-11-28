import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The turn the transactions of the event log take in a process before they
 * take a connection (decision 84). One turn at a time, in the order of arrival.
 * A waiter that waited past `waitMs` fails with EventLogBusyError; its place is
 * released only once the turn before it has ended, so that a waiter giving up
 * never lets the next one start beside a turn still running (review of the
 * fixes, finding 1). A turn started inside a turn does not wait for itself.
 */
export class EventLogBusyError extends Error {
  constructor() {
    super('the event log was busy past the wait of a turn');
    this.name = 'EventLogBusyError';
  }
}

export type TurnQueue = <T>(fn: () => Promise<T>) => Promise<T>;

function makeQueue(options: { readonly waitMs: number }): TurnQueue {
  const inTurnContext = new AsyncLocalStorage<true>();
  let lastTurn: Promise<void> = Promise.resolve();
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (inTurnContext.getStore()) return fn();
    const previous = lastTurn;
    let release: () => void = () => undefined;
    lastTurn = new Promise<void>((resolve) => {
      release = resolve;
    });
    let timer: NodeJS.Timeout | undefined;
    const waited = await Promise.race([
      previous.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => {
          resolve(false);
        }, options.waitMs);
      }),
    ]);
    clearTimeout(timer);
    if (!waited) {
      // Given up: the place is handed on only when the turn before it ends.
      void previous.then(release);
      throw new EventLogBusyError();
    }
    try {
      return await inTurnContext.run(true, fn);
    } finally {
      release();
    }
  };
}

const TURN_WAIT_MS = 30_000;
// One queue per process, on the same global holder as the connection pool
// (src/server/db.ts), whatever module instance asks for it (finding 2).
const holder = globalThis as unknown as { __mahkamaEventTurn?: TurnQueue };

export const createTurnQueue = Object.assign(makeQueue, {
  shared(): TurnQueue {
    holder.__mahkamaEventTurn ??= makeQueue({ waitMs: TURN_WAIT_MS });
    return holder.__mahkamaEventTurn;
  },
});
