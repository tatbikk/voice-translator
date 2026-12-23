// The worker: the same code base, started with another command (contract §11).
// It runs the boot check, then the job queue, the periodic verification of the
// event chain, the summaries of throttled refusals, the sweep of the drafts paid
// and signed that were not registered (decision 120) and the cleanup of expired
// security records. Platform time drives the jobs; there is no host cron.
import { runDeemedServices } from '@/server/cases/deemed';
import { supersedePastMeetings } from '@/server/expert/acts';
import { runMonthCounterLapses } from '@/server/briefs/month-counter';
import { reprintMissingBriefReceipts } from '@/server/briefs/receipt-print';
import { reprintMissingMinutes } from '@/server/cases/service-failure';
import { clock } from '@/server/clock';
import { runDeadlineReminders } from '@/server/deadlines/reminders';
import { closeDb } from '@/server/db';
import { enforceBoot } from '@/server/boot/check';
import { registerPaidSignedDrafts } from '@/server/filings/registration';
import { verifyEventChain } from '@/server/events/verify';
import { JOB_HANDLERS } from '@/server/jobs/handlers';
import { reviveUnreadJobs, runDueJobs } from '@/server/jobs/queue';
import { log, errorFields } from '@/server/log';
import { cleanupExpired } from '@/server/security/maintenance';
import { refreshRunningOutage } from '@/server/outages/register';
import { flushThrottleSummaries } from '@/server/security/refusals';
import { createScheduler } from './scheduler';

// The fixed copy of an application is awaited by its author: the queue is read often.
const QUEUE_EVERY_MS = 2_000;
const THROTTLE_EVERY_MS = 60_000;
const MAINTENANCE_EVERY_MS = 10 * 60_000;

async function main(): Promise<void> {
  await enforceBoot('worker');
  // The jobs an earlier worker declared dead unread, during a deployment (review of the IR-12 fix),
  // before any task; the tick below puts back those it declares while it drains.
  await reviveUnreadJobs();
  const scheduler = createScheduler({
    beforeEach: () => clock.refresh(),
    onError: (task, error) => {
      log.error('worker task failed', { task, ...errorFields(error) });
    },
  });
  scheduler.every(QUEUE_EVERY_MS, 'jobs', (stopping) => runDueJobs(JOB_HANDLERS, { stopping }));
  scheduler.every(THROTTLE_EVERY_MS, 'throttle-summaries', () => flushThrottleSummaries());
  // The old worker may run on after this one started (the platform drains it): what it declares
  // dead unread meanwhile is put back on the next tick, not at the next start.
  scheduler.every(THROTTLE_EVERY_MS, 'revive-unread-jobs', () => reviveUnreadJobs());
  // A draft paid and signed is registered by its payment; one the previous web version paid during a
  // deployment, or left so by any failure, is registered here (memo row 42). A task of the tick, not a
  // job: the previous worker, still draining, would declare an unknown job dead (findings V-13).
  scheduler.every(THROTTLE_EVERY_MS, 'register-paid-signed-drafts', (stopping) => registerPaidSignedDrafts(25, stopping));
  // An ongoing outage counts until now (F3-14; lot 5د): the limits whose last day it met since it was written are
  // computed again each minute, so none shows elapsed while the platform is down.
  scheduler.every(THROTTLE_EVERY_MS, 'running-outage', async () => {
    await refreshRunningOutage();
  });
  // The tenth day after a refusal (art. 85; lot 6ج): each envelope whose day has come is deemed served, once.
  scheduler.every(THROTTLE_EVERY_MS, 'deemed-services', () => runDeemedServices(clock.now()));
  // The month counter of art. 104 run out (lot 4ج; س105): told to the rapporteur and the president, once.
  // The summonses of an expert to a meeting that passed, still at the office: dispatched no more (lot 4و).
  scheduler.every(THROTTLE_EVERY_MS, 'past-expert-meetings', () => supersedePastMeetings(clock.now()));
  scheduler.every(THROTTLE_EVERY_MS, 'month-counter-lapses', () => runMonthCounterLapses(clock.now()));
  // The limits about to run out (lot 4ك; س127): told once to whoever stands for their party.
  scheduler.every(THROTTLE_EVERY_MS, 'deadline-reminders', () => runDeadlineReminders(clock.now()));
  // The minutes of impossible service signed and never printed, put back in the queue (lot 7, F3-39).
  scheduler.every(MAINTENANCE_EVERY_MS, 'reprint-service-minutes', () => reprintMissingMinutes());
  // The receipts of briefs never printed (lot 4ك, R4K-9).
  scheduler.every(MAINTENANCE_EVERY_MS, 'reprint-brief-receipts', () => reprintMissingBriefReceipts(clock.now()));
  scheduler.every(MAINTENANCE_EVERY_MS, 'chain-verification', (stopping) => verifyEventChain({ stopping }));
  scheduler.every(MAINTENANCE_EVERY_MS, 'cleanup', () => cleanupExpired());

  let stopRequested = false;
  const stop = (signal: string) => {
    if (stopRequested) return;
    stopRequested = true;
    log.info('worker stopping', { signal });
    void scheduler.stop().finally(async () => {
      await closeDb();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => { stop('SIGTERM'); });
  process.on('SIGINT', () => { stop('SIGINT'); });
  log.info('worker started', {});
}

await main();
