import 'server-only';
import { AI_FUNCTION_CODES, AI_PROVIDERS, SECURITY_POLICY, activationRefusal, type ActivationRefusal, type AiCapability, type AiFunctionCode, type AiProvider, type MeasurementState } from '@mahkama/core';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { describeSecret } from '../secrets/store';
import { countHits } from '../security/rate-limit';
import { aiAdapters } from './adapters';
import { currentChain, keyCounter, keySecretName, permitted } from './chain';
import { aiFunction } from './functions';
import { reportsOf, type MeasurementReport } from './measurement';
import { measureVersions, measurementStateOf } from './measurement-state';

// What «إعدادات الذكاء الاصطناعي» shows (Phase 8, lot 8أ): never a key beyond its last four characters, never who asked what.

export interface AiKeyView {
  readonly id: string;
  readonly provider: string;
  readonly label: string;
  readonly last4: string | null;
  readonly dailyCap: number;
  /** requests of the last twenty-four hours */
  readonly used: number;
  readonly disabled: boolean;
  readonly lastTestAt: Date | null;
  readonly lastTestResult: string | null;
}
export interface AiFunctionView {
  readonly code: AiFunctionCode;
  readonly capability: AiCapability;
  /** a provider of this version can serve it */
  readonly assignable: boolean;
  readonly chain: readonly { readonly keyId: string; readonly provider: string; readonly label: string; readonly model: string }[];
  /** its reports, and whether they stand for every model assigned now (lot 8ب, decision 303) */
  readonly measurement: { readonly state: MeasurementState; readonly reports: readonly MeasurementReport[] };
  readonly measurable: boolean;
  readonly activationRefusal: ActivationRefusal | null;
  readonly courts: readonly { readonly courtId: string; readonly name: string; readonly enabledAt: Date }[];
}
/** What became of the proposals of a function, by model and by court: never by whom (conception, line 35). */
export interface AiCount {
  readonly functionCode: string;
  readonly provider: string;
  readonly model: string;
  readonly court: string;
  readonly open: number;
  readonly accepted: number;
  readonly edited: number;
  readonly rejected: number;
}
export interface AiSettingsView {
  readonly providers: readonly { readonly code: AiProvider; readonly usable: boolean }[];
  readonly keys: readonly AiKeyView[];
  readonly functions: readonly AiFunctionView[];
  readonly courts: readonly { readonly id: string; readonly name: string }[];
  readonly userDailyCap: number;
  readonly counts: readonly AiCount[];
}

/** The counts of the proposals, each shown only from three askers on: under them, it would tell of one judge (decision 303). */
async function proposalCounts(): Promise<readonly AiCount[]> {
  const db = getDb();
  const [rows, courts] = await Promise.all([
    db.aiProposal.groupBy({ by: ['functionCode', 'provider', 'model', 'courtId', 'userId', 'status'], _count: { _all: true } }),
    db.court.findMany({ select: { id: true, name: true } }),
  ]);
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = JSON.stringify([row.functionCode, row.provider, row.model, row.courtId]);
    groups.set(group, [...(groups.get(group) ?? []), row]);
  }
  return [...groups.values()]
    .filter((group) => new Set(group.map((r) => r.userId)).size >= SECURITY_POLICY.ai.countsFromAskers)
    .flatMap((group) => {
      const [first] = group;
      const of = (status: string) => group.filter((r) => r.status === status).reduce((sum, r) => sum + r._count._all, 0);
      return first ? [{ functionCode: first.functionCode, provider: first.provider, model: first.model, court: courts.find((c) => c.id === first.courtId)?.name ?? '', open: of('PENDING'), accepted: of('ACCEPTED'), edited: of('EDITED'), rejected: of('REJECTED') }] : [];
    });
}

export async function aiSettingsView(): Promise<AiSettingsView> {
  const db = getDb();
  const [rows, settings, activations] = await Promise.all([
    db.aiProviderKey.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'asc' } }),
    db.aiLayerSetting.findUnique({ where: { id: 1 }, select: { userDailyCap: true } }),
    db.aiActivation.findMany({ where: { disabledAt: null }, orderBy: { enabledAt: 'asc' }, select: { functionCode: true, courtId: true, enabledAt: true, court: { select: { name: true } } } }),
  ]);
  const keys = await Promise.all(
    rows.map(async (r): Promise<AiKeyView> => ({
      id: r.id,
      provider: r.provider,
      label: r.label,
      last4: (await describeSecret(keySecretName(r.provider, r.id)))?.last4 ?? null,
      dailyCap: r.dailyCap,
      used: await countHits(keyCounter(r.id), SECURITY_POLICY.ai.capWindowMs),
      disabled: r.disabledAt !== null,
      lastTestAt: r.lastTestAt,
      lastTestResult: r.lastTestResult,
    })),
  );
  const labels = new Map(rows.map((r) => [r.id, r.label]));
  const served = new Set(aiAdapters().flatMap((a) => a.capabilities));
  const functions = await Promise.all(
    AI_FUNCTION_CODES.map(async (code): Promise<AiFunctionView> => {
      const fn = aiFunction(code);
      const state = await measurementStateOf(code);
      const chain = (await currentChain(code)).map(({ model, key }) => ({ keyId: key.id, provider: key.provider, label: labels.get(key.id) ?? '', model }));
      return {
        code,
        capability: fn.capability,
        assignable: served.has(fn.capability),
        chain,
        measurement: { state, reports: measureVersions(code) ? await reportsOf(code) : [] },
        measurable: fn.action !== null && measureVersions(code) !== null,
        activationRefusal: activationRefusal({ fn, measured: fn.measured ?? state === 'CURRENT', assigned: chain.length > 0 }),
        courts: activations.filter((a) => a.functionCode === code).map((a) => ({ courtId: a.courtId, name: a.court.name, enabledAt: a.enabledAt })),
      };
    }),
  );
  const activable = functions.some((f) => f.activationRefusal === null);
  return {
    providers: AI_PROVIDERS.map((code) => ({ code, usable: permitted(code, 'TEXT') && (code !== 'HOSTED' || getEnv().aiHostedBaseUrl !== null) })),
    keys,
    functions,
    courts: activable ? await db.court.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }) : [],
    userDailyCap: settings?.userDailyCap ?? SECURITY_POLICY.ai.userDailyCap,
    counts: await proposalCounts(),
  };
}
