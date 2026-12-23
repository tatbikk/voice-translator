// Attempt limits, temporary locks and request limits (contract §4.5). These are
// technical values, not legal rules; they are recorded in docs/decisions.md.
// The functions are pure: the server feeds them the attempts it stored.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MIB = 1024 * 1024;

export const SECURITY_POLICY = {
  password: { maxFailures: 5, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  /**
   * Lock notices (a notification and a text message) sent to the account holder:
   * at most this many per account in the last 24 hours of real time. Past it the
   * lock still happens and is logged, but nobody is notified (review S-08).
   */
  lockNotices: { perDay: 3, windowMs: DAY },
  secondFactor: {
    codeDigits: 6,
    codeTtlMs: 5 * MINUTE,
    maxFailures: 5,
    windowMs: 15 * MINUTE,
    lockMs: 15 * MINUTE,
    issuePerWindow: 5,
    issueWindowMs: 15 * MINUTE,
    issuePerDay: 20,
    pendingSessionMs: 10 * MINUTE,
  },
  signaturePin: { maxFailures: 3, windowMs: 15 * MINUTE, lockMs: 15 * MINUTE },
  reauth: { windowMs: 10 * MINUTE },
  accessCode: {
    perClient: { max: 10, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE },
    global: { max: 50, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE },
    cookieMs: 12 * HOUR,
  },
  loginPerClient: { max: 20, windowMs: 15 * MINUTE },
  activationPerClient: { max: 10, windowMs: 15 * MINUTE },
  caseLookup: { perClient: { max: 10, windowMs: 5 * MINUTE }, global: { max: 300, windowMs: 5 * MINUTE } },
  hearings: { perClient: { max: 30, windowMs: 5 * MINUTE }, daysBefore: 7, daysAfter: 60 },
  refusals: {
    unauthenticatedPerClient: { max: 30, windowMs: MINUTE },
    authenticatedPerSession: { max: 60, windowMs: MINUTE },
    /** every request without a session together: beyond it, one summary per minute */
    unauthenticatedGlobal: { max: 300, windowMs: MINUTE },
  },
  demoEndpoints: { perClient: { max: 60, windowMs: MINUTE } },
  preferencesPerClient: { max: 30, windowMs: 15 * MINUTE },
  body: { maxBytes: 16 * 1024 },
  /**
   * Phase 2 (decision 62; Phase 2 memo, rows 13 and 15): uploads are raw bytes,
   * read after authorization and cut at the limit of their place; the type is
   * read from the content. These are security values, not legal rules (س37).
   */
  uploads: {
    applicationMaxBytes: 10 * MIB,
    exhibitMaxBytes: 15 * MIB,
    scanMaxBytes: 20 * MIB,
    conclusionsMaxBytes: 10 * MIB,
    draftMaxDocuments: 40,
    draftMaxTotalBytes: 150 * MIB,
    /** everything a draft ever stored, removed documents included (review P2-S-07) */
    draftMaxStoredBytes: 300 * MIB,
    perSession: { max: 120, windowMs: HOUR },
    /** documents one act may file on one case file (review P2-A-10) */
    caseMaxFiledPerAct: 50,
    docx: { maxEntries: 1000, maxEntryBytes: 30 * MIB, maxTotalBytes: 60 * MIB },
    titleMaxChars: 150,
  },
  /** the pasted application (JSON, read after authorization) */
  applicationText: { maxBytes: 1024 * 1024, maxChars: 200_000, maxParagraphs: 5_000 },
  /** the case card and the other bodies of the filing path */
  filingBody: { maxBytes: 128 * 1024 },
  /**
   * The writes of the filing path (review P2-S-07): open drafts per account, and
   * per session the changes of a draft and the pasted texts, each of which has
   * the worker print a fixed copy.
   */
  filing: {
    maxOpenDrafts: 50,
    /**
     * A litigant files for himself (decision 120): his account holds fewer open drafts than a
     * lawyer's, each of which may store its documents (a platform parameter, not law).
     */
    maxOpenDraftsLitigant: 10,
    /** a draft untouched for this long no longer counts toward the cap: no account is locked out for good */
    openDraftWindowMs: 30 * DAY,
    writesPerSession: { max: 600, windowMs: HOUR },
    pastesPerSession: { max: 60, windowMs: HOUR },
    /**
     * The worker's sweep tries again, silently, a paid and signed draft whose copy the store does not
     * return, for this long of platform time after the later of the settlement and the signature; past
     * it, the miss is recorded once as DOCUMENT_MISSING with a notification (check after the fixes, NEW-1).
     */
    missingCopyRetryMs: HOUR,
  },
  /** the president's delegation to assign (decision 87): at most this many days, from today on */
  delegation: { maxDays: 366 },
  /** a payment opened on the simulated gateway expires after this time */
  paymentIntent: { ttlMs: 30 * MINUTE },
  registerLookup: { perSession: { max: 60, windowMs: 15 * MINUTE } },
  /**
   * The acts on a file and on an envelope (the two routes of the acts), replays of a key included (Phase 4, lot 4أ;
   * F3-48): each request of a session counts, before the core is asked, so that a flood of retries never fills the
   * event log. Above what a clerk dispatching his ready files one by one sends in ten minutes.
   */
  actions: { perSession: { max: 120, windowMs: 10 * MINUTE } },
  /**
   * «الإدلاء بالنيابة» (Phase 4, lot 4ب; decision 100): every attempt of a lawyer counts, a right one included, before
   * the secret is checked and the file looked up, so that numbers of files are not guessed one after the other. A
   * lawyer appears in a few files a day; the text of a power is a short act.
   */
  appearance: { perUser: { max: 10, windowMs: HOUR }, powerTextMaxChars: 20_000 },
  /**
   * «إيداع مذكرة» (lot 4ب): the drafts a user keeps open in one file, the exhibits of one draft, and the writes of a
   * session on drafts (a platform parameter, not law).
   */
  briefs: {
    maxOpenDraftsPerCase: 10,
    /** every exhibit the draft ever stored, removed ones included (review R4B-4) */
    maxExhibitsPerDraft: 50,
    /** every byte the draft ever stored, removed and replaced files included (review R4B-4; as draftMaxStoredBytes) */
    maxStoredBytesPerDraft: 300 * MIB,
    writesPerSession: { max: 300, windowMs: HOUR },
  },
  /** the private notes of a judge on a file (lot 4ك; س67) */
  judgeNotes: { maxChars: 20_000, bodyBytes: 128 * 1024 },
  /**
   * «تنزيل الملف» (lot 4ك; art. 102): the whole file, streamed document by document. The size is bounded below what an archive
   * without the 64-bit extension holds; a file beyond it is asked for at the registry.
   */
  archive: {
    perSession: { max: 10, windowMs: 10 * MINUTE },
    maxBytes: 1024 * MIB,
    maxEntries: 5_000,
    /** downloads under way at once: each holds up to two documents in memory (review R4K-3) */
    concurrent: { perAccount: 2, perServer: 8 },
    /** a download its reader takes nothing of for so long is closed */
    stallMs: MINUTE,
  },
  /** a reminder is sent this many days before the last day of a limit (س127) */
  deadlineReminder: { days: 3 },
  /**
   * The AI layer (Phase 8, lot 8أ; س305): platform parameters, not law. The caps count the requests of the last twenty-four hours
   * of real time; the administrator changes them within `maxDailyCap`. A request goes to at most `maxChain` models in turn, each
   * bounded in time, all together within `chainBudgetMs`.
   */
  ai: {
    userDailyCap: 40,
    keyDailyCap: 200,
    maxDailyCap: 100_000,
    /** in the demo, whose administrator's password is every demo account's: a ceiling the page cannot raise (review R8A-5) */
    maxDailyCapDemo: 1_000,
    /** what one request may send, its paragraph numbers included (review R8A-12) */
    maxInputChars: 400_000,
    capWindowMs: DAY,
    maxChain: 4,
    keysPerProvider: 10,
    requestTimeoutMs: 45_000,
    chainBudgetMs: 100_000,
    connectionTimeoutMs: 15_000,
    /** what a model may write, its own reasoning included */
    maxOutputTokens: 8_192,
    responseMaxBytes: 2 * MIB,
    /** documents and briefs one summary reads; what an edited summary may weigh (lot 8ب) */
    maxSources: 20,
    editBodyBytes: 256 * 1024,
    /** askers under whom no count is shown: it would tell of one judge (decision 303) */
    countsFromAskers: 3,
    keyMinChars: 16,
    keyMaxChars: 512,
    labelMaxChars: 60,
  },
  fields: { passwordMin: 12, passwordMax: 128, email: 254, name: 120, phone: 32, requestReferenceMin: 8, requestReferenceMax: 64 },
  /** maxWaiting: hashing calls queued behind the running ones; past it the call fails (503, review S-03) */
  argon2: { concurrency: 4, maxWaiting: 32, memoryCost: 19456, timeCost: 2, parallelism: 1, outputLen: 32 },
  session: { absoluteMs: 12 * HOUR, idleDefaultMinutes: 30, idleMinMinutes: 5, idleMaxMinutes: 60 },
  deviceCookie: { lifetimeMs: 180 * DAY },
  activation: { ttlMs: DAY },
  /**
   * The confirmation code that verifies an e-mail or a phone (conception, line 399; Phase 3, lot 7): valid for
   * ten minutes, a few attempts per code, a few sends per hour and per day for the same account.
   */
  contactVerification: { ttlMs: 10 * MINUTE, maxAttempts: 5, sendsPerHour: 5, sendsPerDay: 20 },
} as const;

export interface Attempt {
  readonly at: Date;
  readonly ok: boolean;
}

export interface LimitRule {
  readonly max: number;
  readonly windowMs: number;
}

/** Failures within the window that came after the most recent success. */
export function failuresSinceLastSuccess(attempts: readonly Attempt[], now: Date, windowMs: number): number {
  const since = now.getTime() - windowMs;
  const ordered = [...attempts].sort((a, b) => a.at.getTime() - b.at.getTime());
  let failures = 0;
  for (const attempt of ordered) {
    if (attempt.at.getTime() > now.getTime()) continue;
    if (attempt.ok) {
      failures = 0;
      continue;
    }
    if (attempt.at.getTime() >= since) failures += 1;
  }
  return failures;
}

/**
 * Whether a new lock must start after recording the latest attempt.
 * Attempts made while a lock is in force are never recorded (the caller checks
 * the lock first), so a lock cannot be extended by an attacker.
 */
export function shouldLock(
  attempts: readonly Attempt[],
  now: Date,
  rule: { readonly maxFailures: number; readonly windowMs: number },
): boolean {
  return failuresSinceLastSuccess(attempts, now, rule.windowMs) >= rule.maxFailures;
}

export function activeLockUntil(locks: readonly { readonly until: Date }[], now: Date): Date | null {
  let latest: Date | null = null;
  for (const lock of locks) {
    if (lock.until.getTime() > now.getTime() && (latest === null || lock.until.getTime() > latest.getTime())) {
      latest = lock.until;
    }
  }
  return latest;
}

export function countInWindow(timestamps: readonly Date[], now: Date, windowMs: number): number {
  const since = now.getTime() - windowMs;
  return timestamps.filter((t) => t.getTime() >= since && t.getTime() <= now.getTime()).length;
}

/** Whether one more event would exceed the limit. */
export function wouldExceed(timestamps: readonly Date[], now: Date, rule: LimitRule): boolean {
  return countInWindow(timestamps, now, rule.windowMs) >= rule.max;
}

/** Whether a new second-factor code may be issued for the account. */
export function issuanceAllowed(issued: readonly Date[], now: Date): boolean {
  const p = SECURITY_POLICY.secondFactor;
  return countInWindow(issued, now, p.issueWindowMs) < p.issuePerWindow && countInWindow(issued, now, DAY) < p.issuePerDay;
}

/** Whether one more lock notice may be sent, given those sent to the account in the window. */
export function lockNoticeAllowed(sent: readonly Date[], now: Date): boolean {
  const p = SECURITY_POLICY.lockNotices;
  return countInWindow(sent, now, p.windowMs) < p.perDay;
}

/** Remaining wrong codes before the account is locked. */
export function secondFactorRemaining(attempts: readonly Attempt[], now: Date): number {
  const p = SECURITY_POLICY.secondFactor;
  return Math.max(0, p.maxFailures - failuresSinceLastSuccess(attempts, now, p.windowMs));
}

export function clampIdleMinutes(value: number | undefined): number {
  const p = SECURITY_POLICY.session;
  if (value === undefined || !Number.isInteger(value)) return p.idleDefaultMinutes;
  return Math.min(p.idleMaxMinutes, Math.max(p.idleMinMinutes, value));
}
