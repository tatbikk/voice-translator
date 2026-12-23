import 'server-only';
import { randomUUID } from 'node:crypto';
import {
  isAiProvider,
  measurementTotals,
  scoreSummary,
  type AiFunctionCode,
  type MeasureVerdict,
  type MeasuredItem,
  type MeasurementTotals,
  type SummaryExpectation,
  type SummaryOutput,
  type SummarySection,
} from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, eventTransaction } from '../events/append';
import { recordRefusal } from '../security/refusals';
import { currentChain, permitted, sendThroughChain, takeUserRequest, type ChainFailure } from './chain';
import { findAiFunction } from './functions';
import { modelInput } from './gate';
import { lockedInstructions } from './locked-instructions';
import { measureVersions } from './measurement-state';
import summarySet from './measurement-sets/summary.v1.json';
import type { Administrator, SettingsOutcome, SettingsRefusal } from './settings';
import { SUMMARY_TASK } from './summary';

// The measurement of a function (Phase 8, lot 8ب; conception, line 27; the prompt, «تفعيل الوظائف في المحاكم»; decision 303; س18, س309):
// one model of its assignment, on a locked set of fictitious documents, by the function's own instructions and check. Each item is a
// request of its own, so that a report is taken up again where it stopped. The administrator then judges each output: a whole report
// opens the activation. No file is read here.

type Tx = Prisma.TransactionClient;

export interface MeasureItem extends SummaryExpectation {
  readonly code: string;
  readonly sources: readonly { readonly what: string; readonly side: string; readonly paragraphs: readonly { readonly number: number; readonly text: string }[] }[];
}

const ITEMS: readonly MeasureItem[] = summarySet.items.map((item) => ({
  code: item.code,
  sources: item.sources.map((s) => ({ what: s.what, side: s.side, paragraphs: s.paragraphs.map((text, i) => ({ number: i + 1, text })) })),
  expected: item.expected.map((point) => ({ ...point, section: point.section as SummarySection })),
  traps: item.traps,
}));
/** The set of each function measured; one kind of output so far. */
const setOf = (code: string): readonly MeasureItem[] => (code === 'SUMMARY' ? ITEMS : []);

/** What a model answered badly counts against it; a provider that did not answer leaves the item to run again. */
const OF_THE_MODEL: readonly ChainFailure[] = ['OUTPUT_INVALID', 'OUTPUT_TRUNCATED', 'OUTPUT_REFUSED'];

const refuse = (refusal: SettingsRefusal) => ({ ok: false as const, refusal });
const by = (admin: Administrator) => ({ actor: admin.actor, clientIdHash: admin.clientIdHash });

/** Starts the report of the model at this rank of the assignment, or takes up the one under way for it. */
export async function startMeasurement(functionCode: string, rank: number, admin: Administrator): Promise<SettingsOutcome<{ measurementId: string }>> {
  const fn = findAiFunction(functionCode);
  if (!fn) return refuse('NOT_FOUND');
  const versions = measureVersions(fn.code);
  if (fn.action === null || versions === null) return refuse('AI_FUNCTION_NOT_READY');
  const entry = (await currentChain(fn.code))[rank];
  if (!entry) return refuse('AI_FUNCTION_NOT_ASSIGNED');
  const { provider } = entry.key;
  if (!isAiProvider(provider) || !permitted(provider, fn.capability)) return refuse('AI_EXTERNAL_NOT_ALLOWED');
  const measured = { functionCode: fn.code, keyId: entry.key.id, provider, model: entry.model, ...versions };
  return eventTransaction(async (tx) => {
    const underWay = await tx.aiMeasurement.findFirst({ where: { ...measured, completedAt: null }, select: { id: true } });
    if (underWay) return { ok: true, measurementId: underWay.id };
    const measurementId = randomUUID();
    await tx.aiMeasurement.create({ data: { id: measurementId, ...measured, startedAt: clock.now(), startedByUserId: admin.actor.userId } });
    await appendEvent(tx, { action: 'ai.measurement.started', details: { functionCode: fn.code, measurementId }, ...by(admin) });
    return { ok: true, measurementId };
  });
}

/** Holds the report until the end of the transaction, so that two answers at once see one another; false once it is complete. */
const hold = async (tx: Tx, id: string): Promise<boolean> => (await tx.aiMeasurement.updateMany({ where: { id, completedAt: null }, data: { completedAt: null } })).count > 0;

const measuredItem = (row: { result: string; durationMs: number; expected: number; found: number; trapped: number; verdict: string | null }): MeasuredItem => ({ ...row, verdict: row.verdict as MeasureVerdict | null });

/** Completes the report once nothing is left to run nor to assess. The last statement of its transaction. */
async function completeIfWhole(tx: Tx, id: string, functionCode: AiFunctionCode, admin: Administrator): Promise<void> {
  const totals = measurementTotals((await tx.aiMeasurementItem.findMany({ where: { measurementId: id } })).map(measuredItem), setOf(functionCode).length);
  if (!totals.complete) return;
  await tx.aiMeasurement.update({ where: { id }, data: { completedAt: clock.now() } });
  const { valid, accepted, edited, rejected } = totals;
  await appendEvent(tx, { action: 'ai.measurement.completed', details: { functionCode, measurementId: id, valid, accepted, edited, rejected }, ...by(admin) });
}

/** The report, while its versions are still those in force: an old set or old instructions are not measured any more. */
async function openReport(id: string) {
  const report = await getDb().aiMeasurement.findUnique({ where: { id }, include: { items: { select: { itemCode: true } }, key: { select: { deletedAt: true } } } });
  const fn = report ? findAiFunction(report.functionCode) : null;
  return report && fn ? { report, fn, versions: measureVersions(fn.code) } : null;
}

export interface ItemRun {
  readonly itemCode: string;
  readonly result: 'OK' | ChainFailure;
  /** the items left to run after this one */
  readonly remaining: number;
}

/** Runs the next item of the report on its model: one request, of the administrator's day and of the key's. */
export async function runNextItem(id: string, admin: Administrator): Promise<SettingsOutcome<ItemRun>> {
  const opened = await openReport(id);
  if (!opened) return refuse('NOT_FOUND');
  const { report, fn, versions } = opened;
  const done = new Set(report.items.map((i) => i.itemCode));
  const left = setOf(fn.code).filter((i) => !done.has(i.code));
  const [item] = left;
  const old = versions === null || versions.instructionsVersion !== report.instructionsVersion || versions.setVersion !== report.setVersion;
  if (!item || old || report.completedAt !== null || report.key.deletedAt !== null) return refuse('NO_CHANGE');
  if (!(await takeUserRequest(admin.actor.userId))) {
    await recordRefusal({ step: 'RATE', reason: 'AI_DAILY_CAP', target: 'admin.ai.measurement.next', clientIdHash: admin.clientIdHash, sessionId: admin.sessionId ?? null, actor: admin.actor });
    return refuse('AI_DAILY_CAP');
  }
  const instructions = lockedInstructions(SUMMARY_TASK.instructions);
  const answer = await sendThroughChain({
    functionCode: fn.code,
    capability: fn.capability,
    purpose: 'MEASUREMENT',
    only: { keyId: report.keyId, model: report.model },
    asker: { userId: admin.actor.userId, courtId: null, caseFileId: null },
    instructionsVersion: instructions.version,
    request: { instructions: instructions.text, input: modelInput(item.sources, instructions.headingOf), schema: SUMMARY_TASK.schema },
    check: (text) => SUMMARY_TASK.check(text, item.sources),
  });
  const result = answer.ok ? 'OK' : answer.failure;
  if (!answer.ok && !OF_THE_MODEL.includes(answer.failure)) return { ok: true, itemCode: item.code, result, remaining: left.length };
  const score = answer.ok ? scoreSummary(answer.output, item) : { expected: item.expected.length, found: 0, trapped: 0 };
  return eventTransaction(async (tx): Promise<SettingsOutcome<ItemRun>> => {
    if (!(await hold(tx, id)) || (await tx.aiMeasurementItem.count({ where: { measurementId: id, itemCode: item.code } })) > 0) return refuse('NO_CHANGE');
    await tx.aiMeasurementItem.create({
      data: { id: randomUUID(), measurementId: id, itemCode: item.code, ranAt: clock.now(), result, durationMs: answer.ok ? answer.durationMs : 0, ...score, ...(answer.ok ? { output: answer.output as unknown as Prisma.InputJsonValue } : {}) },
    });
    await completeIfWhole(tx, id, fn.code, admin);
    return { ok: true, itemCode: item.code, result, remaining: left.length - 1 };
  });
}

/** What the administrator judges of an output, once: accepted as it is, to be edited, or rejected. */
export async function assessItem(id: string, itemCode: string, verdict: MeasureVerdict, admin: Administrator): Promise<SettingsOutcome> {
  const opened = await openReport(id);
  if (!opened || !setOf(opened.fn.code).some((i) => i.code === itemCode)) return refuse('NOT_FOUND');
  return eventTransaction(async (tx) => {
    if (!(await hold(tx, id))) return refuse('NO_CHANGE');
    const assessed = await tx.aiMeasurementItem.updateMany({ where: { measurementId: id, itemCode, result: 'OK', verdict: null }, data: { verdict, verdictAt: clock.now(), verdictByUserId: admin.actor.userId } });
    if (assessed.count === 0) return refuse('NO_CHANGE');
    await appendEvent(tx, { action: 'ai.measurement.assessed', details: { measurementId: id, itemCode, verdict }, ...by(admin) });
    await completeIfWhole(tx, id, opened.fn.code, admin);
    return { ok: true };
  });
}

export interface MeasurementReport {
  readonly id: string;
  readonly functionCode: string;
  readonly provider: string;
  readonly model: string;
  readonly instructionsVersion: string;
  readonly setVersion: string;
  /** its instructions or its set are no longer those in force */
  readonly old: boolean;
  readonly startedAt: Date;
  readonly completedAt: Date | null;
  readonly setSize: number;
  readonly totals: MeasurementTotals;
}

type ReportRow = Prisma.AiMeasurementGetPayload<{ include: { items: true } }>;
function reportOf(row: ReportRow): MeasurementReport {
  const fn = findAiFunction(row.functionCode);
  const versions = fn && measureVersions(fn.code);
  const old = versions?.instructionsVersion !== row.instructionsVersion || versions.setVersion !== row.setVersion;
  const { id, functionCode, provider, model, instructionsVersion, setVersion, startedAt, completedAt } = row;
  // A report of a former set was whole for that set: its own items are then its size.
  const setSize = old ? row.items.length : setOf(functionCode).length;
  return { id, functionCode, provider, model, instructionsVersion, setVersion, old, startedAt, completedAt, setSize, totals: measurementTotals(row.items.map(measuredItem), setSize) };
}

const REPORTS_SHOWN = 10;
/** The latest reports of a function, whole or under way. */
export async function reportsOf(functionCode: string): Promise<readonly MeasurementReport[]> {
  return (await getDb().aiMeasurement.findMany({ where: { functionCode }, orderBy: { startedAt: 'desc' }, take: REPORTS_SHOWN, include: { items: true } })).map(reportOf);
}

export interface MeasuredItemView {
  readonly code: string;
  readonly sources: MeasureItem['sources'];
  /** null while it did not run */
  readonly run: { readonly result: string; readonly durationMs: number; readonly expected: number; readonly found: number; readonly trapped: number; readonly output: SummaryOutput | null; readonly verdict: string | null } | null;
}

/** One report with its fictitious documents and what the model answered on each; null when there is none. */
export async function measurementView(id: string): Promise<{ readonly report: MeasurementReport; readonly items: readonly MeasuredItemView[] } | null> {
  const row = await getDb().aiMeasurement.findUnique({ where: { id }, include: { items: true } });
  if (!row) return null;
  const items = setOf(row.functionCode).map((item): MeasuredItemView => {
    const ran = row.items.find((i) => i.itemCode === item.code);
    return {
      code: item.code,
      sources: item.sources,
      run: ran ? { result: ran.result, durationMs: ran.durationMs, expected: ran.expected, found: ran.found, trapped: ran.trapped, output: ran.output as unknown as SummaryOutput | null, verdict: ran.verdict } : null,
    };
  });
  return { report: reportOf(row), items };
}
