// Review A-11: the job queue (src/server/jobs/queue.ts). A job left RUNNING
// after an abrupt stop is recovered once its lease expires (back to PENDING,
// its attempt counted, or DEAD once the attempts are spent); a running job
// renews its lease; the stop signal is checked before each job and handed to
// the job, which then goes back to PENDING without counting the attempt.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JOB_POLICY, reviveUnreadJobs, runDueJobs, type JobHandlers } from '@/server/jobs/queue';
import { StopRequested } from '@/server/jobs/stop';
import { one, sql } from '../helpers/db';
import { SRC_ROOT } from '../helpers/env';
import { useFreshDatabase } from '../helpers/reset';

type JobRow = { id: string; status: string; attempts: number; lockedAt: Date | null; lockedBy: string | null; lastErrorClass: string | null };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function insertJob(values: { status?: string; attempts?: number; lockedMinutesAgo?: number | null; type?: string } = {}): Promise<string> {
  const row = await one<{ id: string }>(
    `INSERT INTO "Job" (id, type, payload, "runAt", status, attempts, "lockedAt", "lockedBy", "createdAt", "updatedAt")
     VALUES (gen_random_uuid(), $1, '{}'::jsonb, now() - interval '1 minute', $2::"JobStatus", $3,
             CASE WHEN $4::int IS NULL THEN NULL ELSE now() - make_interval(mins => $4::int) END,
             CASE WHEN $4::int IS NULL THEN NULL ELSE 'a-worker-that-crashed' END, now(), now())
     RETURNING id`,
    [values.type ?? 'maintenance.cleanup', values.status ?? 'PENDING', values.attempts ?? 0, values.lockedMinutesAgo ?? null],
  );
  return row.id;
}

const jobOf = (id: string) => one<JobRow>('SELECT id, status::text AS status, attempts, "lockedAt", "lockedBy", "lastErrorClass" FROM "Job" WHERE id = $1', [id]);

function handlers(overrides: Partial<JobHandlers> = {}): JobHandlers & { readonly calls: string[] } {
  const calls: string[] = [];
  const record = (name: string) => async () => {
    await Promise.resolve();
    calls.push(name);
  };
  return {
    calls,
    'events.verify-chain': record('events.verify-chain'),
    'maintenance.cleanup': record('maintenance.cleanup'),
    'security.throttle-summaries': record('security.throttle-summaries'),
    'filing.fixed-copy': record('filing.fixed-copy'),
    'payment.receipt': record('payment.receipt'),
    'filing.receipt': record('filing.receipt'),
    'filing.signature-certificate': record('filing.signature-certificate'),
    'case.order.print': record('case.order.print'),
    'case.summons.print': record('case.summons.print'),
    'case.deposit.sms': record('case.deposit.sms'),
    'case.receipt-notice.print': record('case.receipt-notice.print'),
    'case.cure-defects.copy': record('case.cure-defects.copy'),
    'case.certificate.print': record('case.certificate.print'),
    'case.service-minutes.print': record('case.service-minutes.print'),
    'case.address-notice.print': record('case.address-notice.print'),
    'case.brief-receipt.print': record('case.brief-receipt.print'),
    ...overrides,
  };
}

describe('job queue (review A-11)', () => {
  useFreshDatabase();

  it('a job left RUNNING past its lease goes back to PENDING, its attempt counted, and runs again', async () => {
    const id = await insertJob({ status: 'RUNNING', attempts: 1, lockedMinutesAgo: JOB_POLICY.leaseMs / 60_000 + 1 });
    const h = handlers();
    expect(await runDueJobs(h)).toBe(1);
    expect(h.calls).toEqual(['maintenance.cleanup']);
    const job = await jobOf(id);
    expect(job.status).toBe('DONE');
    expect(job.attempts, 'the lost attempt and the new one').toBe(2);
  });

  it('a job left RUNNING past its lease with its attempts spent becomes DEAD', async () => {
    const id = await insertJob({ status: 'RUNNING', attempts: JOB_POLICY.maxAttempts, lockedMinutesAgo: JOB_POLICY.leaseMs / 60_000 + 1 });
    const h = handlers();
    await runDueJobs(h);
    expect(h.calls).toEqual([]);
    const job = await jobOf(id);
    expect({ status: job.status, attempts: job.attempts, lastErrorClass: job.lastErrorClass }).toEqual({
      status: 'DEAD',
      attempts: JOB_POLICY.maxAttempts,
      lastErrorClass: 'LEASE_EXPIRED',
    });
    expect(job.lockedBy).toBeNull();
  });

  it('a job RUNNING within its lease is left alone', async () => {
    const id = await insertJob({ status: 'RUNNING', attempts: 1, lockedMinutesAgo: 1 });
    const h = handlers();
    expect(await runDueJobs(h)).toBe(0);
    const job = await jobOf(id);
    expect({ status: job.status, lockedBy: job.lockedBy }).toEqual({ status: 'RUNNING', lockedBy: 'a-worker-that-crashed' });
    await sql(`UPDATE "Job" SET status = 'DONE', "lockedAt" = NULL, "lockedBy" = NULL WHERE id = $1`, [id]);
  });

  it('a running job renews its lease', async () => {
    const id = await insertJob();
    let seen: Date | null = null;
    const h = handlers({
      'maintenance.cleanup': async () => {
        const first = (await jobOf(id)).lockedAt;
        await sleep(400);
        seen = (await jobOf(id)).lockedAt;
        expect(seen?.getTime() ?? 0).toBeGreaterThan(first?.getTime() ?? Number.POSITIVE_INFINITY);
      },
    });
    await runDueJobs(h, { renewEveryMs: 100 });
    expect(seen).not.toBeNull();
    expect((await jobOf(id)).status).toBe('DONE');
  });

  it('no job starts once the stop signal is given', async () => {
    const first = await insertJob();
    const second = await insertJob();
    let stop = false;
    const h = handlers({
      'maintenance.cleanup': async () => {
        await Promise.resolve();
        h.calls.push('cleanup');
        stop = true;
      },
    });
    expect(await runDueJobs(h, { stopping: () => stop })).toBe(1);
    const statuses = [(await jobOf(first)).status, (await jobOf(second)).status].sort();
    expect(statuses, 'one ran, the other waits for the next start').toEqual(['DONE', 'PENDING']);
    expect(await runDueJobs(handlers())).toBe(1);
  });

  it('a job stopped by the stop signal goes back to PENDING without counting the attempt', async () => {
    const id = await insertJob();
    let stop = false;
    const h = handlers({
      'maintenance.cleanup': async (_payload, { stopping }) => {
        await Promise.resolve();
        stop = true;
        if (stopping()) throw new StopRequested();
      },
    });
    await runDueJobs(h, { stopping: () => stop });
    const job = await jobOf(id);
    expect({ status: job.status, attempts: job.attempts, lockedBy: job.lockedBy }).toEqual({ status: 'PENDING', attempts: 0, lockedBy: null });
  });

  it('a job past its time limit is aborted, given time to close what it started, and counted as failed (review P2-S-15)', async () => {
    const id = await insertJob();
    const seen = { aborted: false, closed: false };
    const h = handlers({
      'maintenance.cleanup': async (_payload, { signal }) => {
        await new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => {
            seen.aborted = true;
            resolve();
          });
        });
        await sleep(100);
        seen.closed = true;
      },
    });
    await runDueJobs(h, { timeoutMs: 200 });
    expect(seen).toEqual({ aborted: true, closed: true });
    const job = await jobOf(id);
    expect({ status: job.status, attempts: job.attempts, lastErrorClass: job.lastErrorClass }).toEqual({ status: 'PENDING', attempts: 1, lastErrorClass: 'JobTimedOut' });
    await sql(`UPDATE "Job" SET status = 'DONE' WHERE id = $1`, [id]);
  });

  it('a job is told when its attempt is the last, and a failure then makes it DEAD (review P2-A-05)', async () => {
    const told: boolean[] = [];
    const failing = handlers({
      'maintenance.cleanup': async (_payload, { lastAttempt }) => {
        told.push(lastAttempt);
        await Promise.resolve();
        throw new Error('print failed');
      },
    });
    const first = await insertJob();
    await runDueJobs(failing);
    expect((await jobOf(first)).status).toBe('PENDING');
    await sql(`UPDATE "Job" SET status = 'DONE' WHERE id = $1`, [first]);
    const last = await insertJob({ attempts: JOB_POLICY.maxAttempts - 1 });
    await runDueJobs(failing);
    expect((await jobOf(last)).status).toBe('DEAD');
    expect(told).toEqual([false, true]);
  });

  it('a handler that throws at once fails its job like any other, and the worker goes on (fix review L3)', async () => {
    const id = await insertJob();
    const h = handlers({
      'maintenance.cleanup': (() => {
        throw new Error('thrown before any promise');
      }) as unknown as JobHandlers['maintenance.cleanup'],
    });
    await runDueJobs(h, { timeoutMs: 200 });
    // The time limit passes with the job already closed: nothing is left to reject unheard.
    await sleep(300);
    const job = await jobOf(id);
    expect({ status: job.status, attempts: job.attempts, lastErrorClass: job.lastErrorClass }).toEqual({ status: 'PENDING', attempts: 1, lastErrorClass: 'Error' });
    await sql(`UPDATE "Job" SET status = 'DONE' WHERE id = $1`, [id]);
  });

  it('a job recovered and claimed by another worker is not closed by the first one', async () => {
    const id = await insertJob();
    const h = handlers({
      'maintenance.cleanup': async () => {
        // Meanwhile the lease expired and another worker took the job.
        await sql(`UPDATE "Job" SET "lockedBy" = 'another-worker' WHERE id = $1`, [id]);
      },
    });
    await runDueJobs(h);
    const job = await jobOf(id);
    expect({ status: job.status, lockedBy: job.lockedBy }).toEqual({ status: 'RUNNING', lockedBy: 'another-worker' });
    await sql(`UPDATE "Job" SET status = 'DONE', "lockedAt" = NULL, "lockedBy" = NULL WHERE id = $1`, [id]);
  });
});

// Review of the IR-12 fix: four job types gained a legal basis, and the queue's schemas refuse an
// unknown key. During a deployment the new web may queue such a job that the old worker still
// claims: it declares it DEAD, unread (INVALID_PAYLOAD; UNKNOWN_JOB_TYPE for the certificate it does
// not know), and the receipt of art. 628 would never be printed. The new worker puts back, at its start
// and then on a tick, every job declared dead unread that it reads.
describe('the jobs an earlier worker could not read (review of the IR-12 fix)', () => {
  const dead = (type: string, payload: unknown, lastErrorClass: string) =>
    one<{ id: string }>(
      `INSERT INTO "Job" (id, type, payload, "runAt", status, attempts, "lastErrorClass", "createdAt", "updatedAt")
       VALUES (gen_random_uuid(), $1, $2::jsonb, now() - interval '1 hour', 'DEAD', 1, $3, now() - interval '1 hour', now() - interval '1 hour') RETURNING id`,
      [type, JSON.stringify(payload), lastErrorClass],
    ).then((r) => r.id);
  const basis = { kind: 'LAW', law: '58.25', articles: [628] };

  it('are put back by a run of the revive when the worker reads them, and only those', async () => {
    const receipt = await dead('payment.receipt', { paymentId: '00000000-0000-4000-8000-000000000001', legalBasis: basis }, 'INVALID_PAYLOAD');
    const certificate = await dead('filing.signature-certificate', { documentId: '00000000-0000-4000-8000-000000000002', legalBasis: basis }, 'UNKNOWN_JOB_TYPE');
    const unreadable = await dead('payment.receipt', { paymentId: 'not-a-uuid' }, 'INVALID_PAYLOAD');
    const unknown = await dead('no.such-job', {}, 'UNKNOWN_JOB_TYPE');
    const spent = await dead('payment.receipt', { paymentId: '00000000-0000-4000-8000-000000000003' }, 'TIMEOUT');

    expect(await reviveUnreadJobs()).toBe(2);
    for (const id of [receipt, certificate]) {
      expect(await jobOf(id)).toMatchObject({ status: 'PENDING', attempts: 0, lastErrorClass: null, lockedAt: null, lockedBy: null });
    }
    for (const id of [unreadable, unknown, spent]) expect((await jobOf(id)).status, id).toBe('DEAD');
    // Once put back, a job is no longer dead: a second start puts back nothing.
    expect(await reviveUnreadJobs()).toBe(0);
    // And the worker runs them as any job.
    const h = handlers();
    await runDueJobs(h, { limit: 10 });
    expect(h.calls).toEqual(expect.arrayContaining(['payment.receipt', 'filing.signature-certificate']));
    await sql(`DELETE FROM "Job" WHERE id = ANY($1::uuid[])`, [[receipt, certificate, unreadable, unknown, spent]]);
  });

  it('are put back by the worker before it runs its tasks, and again on a tick while it runs', () => {
    const main = readFileSync(join(SRC_ROOT, 'worker', 'main.ts'), 'utf8');
    const revive = main.indexOf('reviveUnreadJobs(');
    expect(revive).toBeGreaterThan(-1);
    expect(revive).toBeLessThan(main.indexOf('scheduler.every('));
    // The old worker may run on after the new one started (the platform drains it): what it
    // declares dead unread in that window is put back on the next tick, not at the next start.
    expect(main).toMatch(/scheduler\.every\(\s*[A-Z_]+,\s*'revive-unread-jobs',\s*\(\)\s*=>\s*reviveUnreadJobs\(\)\s*\)/);
  });
});
