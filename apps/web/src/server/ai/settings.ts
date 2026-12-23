import 'server-only';
import { randomUUID } from 'node:crypto';
import { SECURITY_POLICY, TRIAL_SCHEMA, activationRefusal, checkTrialOutput, isAiProvider, type ActivationRefusal, type AiFunctionCode, type AiProvider, type TrialOutput } from '@mahkama/core';
import type { Prisma } from '@/generated/prisma/client';
import { sha256Hex } from '../auth/tokens';
import { clock, stopwatch } from '../clock';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { deleteSecret, describeSecret, putSecret } from '../secrets/store';
import { recordRefusal } from '../security/refusals';
import { aiAdapter } from './adapters';
import type { ConnectionResult } from './adapters/adapter';
import { currentChain, keySecretName, openKey, permitted, recordUsage, sendThroughChain, takeUserRequest, type ChainFailure } from './chain';
import { findAiFunction } from './functions';
import { numbered } from './gate';
import trial from './instructions/trial.v1.json';
import { lockedInstructions } from './locked-instructions';
import { isMeasured } from './measurement-state';

// «إعدادات الذكاء الاصطناعي» (Phase 8, lot 8أ; art. 624; conception, line 425; decision 302): the system administrator's acts on
// the layer, each after re-authentication (the endpoints) and each an event in the same transaction, without the key, its name or
// a model's. He opens no file here: a trial reads a fixed fictitious document of the repository.

type Tx = Prisma.TransactionClient;

export interface Administrator {
  readonly actor: EventActor;
  readonly clientIdHash: string;
  readonly sessionId?: string | null;
}

export type SettingsRefusal = 'NOT_FOUND' | 'INVALID_INPUT' | 'NO_CHANGE' | 'AI_KEY_LIMIT' | 'AI_PROVIDER_NOT_CONFIGURED' | 'AI_EXTERNAL_NOT_ALLOWED' | 'AI_DAILY_CAP' | ActivationRefusal;
export type SettingsOutcome<T = object> = ({ readonly ok: true } & T) | { readonly ok: false; readonly refusal: SettingsRefusal; readonly field?: string };
const refuse = (refusal: SettingsRefusal, field?: string) => ({ ok: false as const, refusal, ...(field ? { field } : {}) });

const event = (admin: Administrator) => ({ actor: admin.actor, clientIdHash: admin.clientIdHash });
/** A key not deleted, of a provider of the closed list. */
async function liveKey(db: Tx, keyId: string) {
  const row = await db.aiProviderKey.findFirst({ where: { id: keyId, deletedAt: null } });
  return row && isAiProvider(row.provider) ? { ...row, provider: row.provider } : null;
}

/** The provider may be used in this deployment: its address is known, and an external one is allowed (decision 96). */
function providerRefusal(provider: AiProvider): 'AI_PROVIDER_NOT_CONFIGURED' | 'AI_EXTERNAL_NOT_ALLOWED' | null {
  if (provider === 'HOSTED' && getEnv().aiHostedBaseUrl === null) return 'AI_PROVIDER_NOT_CONFIGURED';
  return permitted(provider, 'TEXT') ? null : 'AI_EXTERNAL_NOT_ALLOWED';
}

/** The demo's ceiling is lower, and no setting raises it (review R8A-5). */
const capAccepted = (dailyCap: number): boolean => dailyCap <= (getEnv().mode === 'demo' ? SECURITY_POLICY.ai.maxDailyCapDemo : SECURITY_POLICY.ai.maxDailyCap);

export async function addKey(input: { provider: AiProvider; label: string; key: string; dailyCap: number }, admin: Administrator): Promise<SettingsOutcome<{ keyId: string }>> {
  if (!capAccepted(input.dailyCap)) return refuse('INVALID_INPUT', 'dailyCap');
  const refused = providerRefusal(input.provider);
  if (refused) return refuse(refused);
  return eventTransaction(async (tx) => {
    if ((await tx.aiProviderKey.count({ where: { provider: input.provider, deletedAt: null } })) >= SECURITY_POLICY.ai.keysPerProvider) return refuse('AI_KEY_LIMIT');
    const keyId = randomUUID();
    const { provider, label, dailyCap } = input;
    await tx.aiProviderKey.create({ data: { id: keyId, provider, label, dailyCap, createdAt: clock.now(), createdByUserId: admin.actor.userId } });
    await putSecret(keySecretName(provider, keyId), input.key, admin.actor.userId, tx);
    await appendEvent(tx, { action: 'ai.key.added', details: { keyId, provider, dailyCap }, ...event(admin) });
    return { ok: true, keyId };
  });
}

export async function replaceKey(keyId: string, value: string, admin: Administrator): Promise<SettingsOutcome> {
  return eventTransaction(async (tx) => {
    const key = await liveKey(tx, keyId);
    if (!key) return refuse('NOT_FOUND');
    await putSecret(keySecretName(key.provider, keyId), value, admin.actor.userId, tx);
    await tx.aiProviderKey.update({ where: { id: keyId }, data: { lastTestAt: null, lastTestResult: null } });
    await appendEvent(tx, { action: 'ai.key.replaced', details: { keyId, provider: key.provider }, ...event(admin) });
    return { ok: true };
  });
}

export async function changeKeySettings(keyId: string, input: { dailyCap: number; disabled: boolean }, admin: Administrator): Promise<SettingsOutcome> {
  if (!capAccepted(input.dailyCap)) return refuse('INVALID_INPUT', 'dailyCap');
  return eventTransaction(async (tx) => {
    const key = await liveKey(tx, keyId);
    if (!key) return refuse('NOT_FOUND');
    if (key.dailyCap === input.dailyCap && (key.disabledAt !== null) === input.disabled) return refuse('NO_CHANGE');
    await tx.aiProviderKey.update({ where: { id: keyId }, data: { dailyCap: input.dailyCap, disabledAt: input.disabled ? (key.disabledAt ?? clock.now()) : null } });
    await appendEvent(tx, { action: 'ai.key.settings-changed', details: { keyId, ...input }, ...event(admin) });
    return { ok: true };
  });
}

/** «حذف»: the value is erased, the row kept, and the functions it served pass to their next model. */
export async function deleteKey(keyId: string, admin: Administrator): Promise<SettingsOutcome> {
  return eventTransaction(async (tx) => {
    const key = await liveKey(tx, keyId);
    if (!key) return refuse('NOT_FOUND');
    const now = clock.now();
    await deleteSecret(keySecretName(key.provider, keyId), tx);
    await tx.aiProviderKey.update({ where: { id: keyId }, data: { deletedAt: now } });
    const ended = await tx.aiAssignment.updateMany({ where: { keyId, replacedAt: null }, data: { replacedAt: now, replacedByUserId: admin.actor.userId } });
    await appendEvent(tx, { action: 'ai.key.deleted', details: { keyId, provider: key.provider, assignmentsEnded: ended.count }, ...event(admin) });
    return { ok: true };
  });
}

async function takeRequest(admin: Administrator, target: string): Promise<boolean> {
  if (await takeUserRequest(admin.actor.userId)) return true;
  await recordRefusal({ step: 'RATE', reason: 'AI_DAILY_CAP', target, clientIdHash: admin.clientIdHash, sessionId: admin.sessionId ?? null, actor: admin.actor });
  return false;
}

/** «اختبار الاتصال»: asks the provider the models the key opens. It generates nothing, so it counts for the user, not for the key. */
export async function testKey(keyId: string, admin: Administrator): Promise<SettingsOutcome<{ result: string; models: readonly string[] }>> {
  const key = await liveKey(getDb(), keyId);
  if (!key) return refuse('NOT_FOUND');
  const refused = providerRefusal(key.provider);
  if (refused) return refuse(refused);
  if (!(await takeRequest(admin, 'admin.ai.key.test'))) return refuse('AI_DAILY_CAP');
  const secretName = keySecretName(key.provider, keyId);
  const written = (await describeSecret(secretName))?.updatedAt.getTime();
  const secret = await openKey(key.provider, keyId);
  // As for every request: a row before it leaves, another with its result (F8-03; review R8B-4).
  const row = {
    purpose: 'CONNECTION_TEST' as const,
    requestId: randomUUID(),
    functionCode: null,
    asker: { userId: admin.actor.userId, courtId: null, caseFileId: null },
    keyId,
    provider: key.provider,
    model: null,
    instructionsVersion: null,
    inputTokens: null,
    outputTokens: null,
  };
  if (secret !== null) await recordUsage({ ...row, result: 'SENT', durationMs: 0 });
  const took = stopwatch();
  const answer: ConnectionResult | null = secret === null ? null : await aiAdapter(key.provider).checkConnection(secret);
  const result = answer === null ? 'KEY_MISSING' : answer.ok ? 'OK' : answer.error;
  if (answer !== null) await recordUsage({ ...row, result, durationMs: took() });
  await eventTransaction(async (tx) => {
    // The key may have been deleted or replaced meanwhile: its row then says nothing of a value never tested (review R8A-10).
    const current = await tx.secretSetting.findUnique({ where: { name: secretName }, select: { updatedAt: true } });
    if (current?.updatedAt.getTime() === written) await tx.aiProviderKey.updateMany({ where: { id: keyId, deletedAt: null }, data: { lastTestAt: clock.now(), lastTestResult: result } });
    await appendEvent(tx, { action: 'ai.key.tested', details: { keyId, result }, ...event(admin) });
  });
  return { ok: true, result, models: answer?.ok ? answer.models : [] };
}

export interface AssignmentEntry {
  readonly keyId: string;
  readonly model: string;
}

/** «إسناد النماذج إلى الوظائف»: the ordered models of each function named, in place of those it had; none leaves it unassigned. */
export async function setAssignments(functions: readonly AiFunctionCode[], entries: readonly AssignmentEntry[], admin: Administrator): Promise<SettingsOutcome> {
  return eventTransaction(async (tx) => {
    const providers = new Set<AiProvider>();
    for (const { keyId } of entries) {
      const key = await liveKey(tx, keyId);
      if (!key) return refuse('INVALID_INPUT', 'entries');
      providers.add(key.provider);
    }
    const capable = functions.every((code) => {
      const fn = findAiFunction(code);
      return fn !== null && [...providers].every((p) => aiAdapter(p).capabilities.includes(fn.capability));
    });
    if (!capable) return refuse('INVALID_INPUT', 'functions');
    const now = clock.now();
    const by = admin.actor.userId;
    const chainHash = sha256Hex(JSON.stringify(entries.map((e) => [e.keyId, e.model])));
    for (const functionCode of functions) {
      await tx.aiAssignment.updateMany({ where: { functionCode, replacedAt: null }, data: { replacedAt: now, replacedByUserId: by } });
      if (entries.length > 0) {
        await tx.aiAssignment.createMany({ data: entries.map((e, rank) => ({ id: randomUUID(), functionCode, rank, keyId: e.keyId, model: e.model, setAt: now, setByUserId: by })) });
      }
      await appendEvent(tx, { action: 'ai.assignment.changed', details: { functionCode, count: entries.length, chainHash }, ...event(admin) });
    }
    return { ok: true };
  });
}

export interface TrialReport {
  readonly result: 'OK' | ChainFailure;
  readonly output: TrialOutput | null;
  readonly provider: AiProvider | null;
  readonly model: string | null;
  readonly durationMs: number | null;
}

/** The fixed fictitious document a trial reads, by its numbered paragraphs. */
export const TRIAL_DOCUMENT: readonly string[] = trial.document;

/** «تجربة»: the models of a function on the fixed document, by general instructions: that they answer at all. Its own are measured. */
export async function runTrial(functionCode: string, admin: Administrator): Promise<SettingsOutcome<TrialReport>> {
  const fn = findAiFunction(functionCode);
  if (!fn) return refuse('NOT_FOUND');
  const chain = await currentChain(fn.code);
  if (chain.length === 0) return refuse('AI_FUNCTION_NOT_ASSIGNED');
  if (!chain.some(({ key }) => isAiProvider(key.provider) && permitted(key.provider, fn.capability))) return refuse('AI_EXTERNAL_NOT_ALLOWED');
  if (!(await takeRequest(admin, 'admin.ai.trial.run'))) return refuse('AI_DAILY_CAP');
  const { text: instructions, version } = lockedInstructions(trial);
  const answer = await sendThroughChain({
    functionCode: fn.code,
    capability: fn.capability,
    purpose: 'TRIAL',
    asker: { userId: admin.actor.userId, courtId: null, caseFileId: null },
    instructionsVersion: version,
    request: { instructions, input: numbered(TRIAL_DOCUMENT), schema: TRIAL_SCHEMA },
    check: (text) => checkTrialOutput(text, TRIAL_DOCUMENT),
  });
  const report: TrialReport = answer.ok
    ? { result: 'OK', output: answer.output, provider: answer.provider, model: answer.model, durationMs: answer.durationMs }
    : { result: answer.failure, output: null, provider: null, model: null, durationMs: null };
  await eventTransaction((tx) => appendEvent(tx, { action: 'ai.trial.run', details: { functionCode: fn.code, result: report.result }, ...event(admin) }));
  return { ok: true, ...report };
}

const running = (functionCode: string, courtId: string) => ({ functionCode, courtId, disabledAt: null });

/** «تفعيل»: never before the function is built, measured and assigned (the prompt; core, activationRefusal). */
export async function activateFunction(functionCode: string, courtId: string, admin: Administrator): Promise<SettingsOutcome> {
  const fn = findAiFunction(functionCode);
  if (!fn) return refuse('NOT_FOUND');
  const measured = await isMeasured(fn.code);
  return eventTransaction(async (tx) => {
    const assigned = (await tx.aiAssignment.count({ where: { functionCode: fn.code, replacedAt: null } })) > 0;
    const refused = activationRefusal({ fn, measured, assigned });
    if (refused) return refuse(refused);
    if ((await tx.court.count({ where: { id: courtId } })) === 0) return refuse('INVALID_INPUT', 'courtId');
    if ((await tx.aiActivation.count({ where: running(fn.code, courtId) })) > 0) return refuse('NO_CHANGE');
    const activationId = randomUUID();
    await tx.aiActivation.create({ data: { id: activationId, functionCode: fn.code, courtId, enabledAt: clock.now(), enabledByUserId: admin.actor.userId } });
    await appendEvent(tx, { action: 'ai.function.activated', details: { functionCode: fn.code, courtId, activationId }, ...event(admin) });
    return { ok: true };
  });
}

/** «تعطيل»: at any time, whatever became of the function (conception, line 425). */
export async function deactivateFunction(functionCode: string, courtId: string, admin: Administrator): Promise<SettingsOutcome> {
  const fn = findAiFunction(functionCode);
  if (!fn) return refuse('NOT_FOUND');
  return eventTransaction(async (tx) => {
    const current = await tx.aiActivation.findFirst({ where: running(fn.code, courtId), select: { id: true } });
    if (!current) return refuse('NO_CHANGE');
    await tx.aiActivation.update({ where: { id: current.id }, data: { disabledAt: clock.now(), disabledByUserId: admin.actor.userId } });
    await appendEvent(tx, { action: 'ai.function.deactivated', details: { functionCode: fn.code, courtId, activationId: current.id }, ...event(admin) });
    return { ok: true };
  });
}

export async function setUserCap(dailyCap: number, admin: Administrator): Promise<SettingsOutcome> {
  if (!capAccepted(dailyCap)) return refuse('INVALID_INPUT', 'dailyCap');
  return eventTransaction(async (tx) => {
    await tx.aiLayerSetting.update({ where: { id: 1 }, data: { userDailyCap: dailyCap, updatedAt: clock.now(), updatedByUserId: admin.actor.userId } });
    await appendEvent(tx, { action: 'ai.user-cap.changed', details: { dailyCap }, ...event(admin) });
    return { ok: true };
  });
}
