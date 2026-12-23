// The summary of a file and the measurement of its function, ready to be asked (Phase 8, lot 8ب), for the matrices of the routes.
// No request leaves the platform: a stand-in model answers.
import { randomBytes } from 'node:crypto';
import { setAiFunctionForTests } from '@/server/ai/functions';
import { setOutboundTransportForTests } from '@/server/outbound/client';
import { adminSession } from './admin';
import { goodSummary, modelAnswering } from './ai-summary';
import { fakeNetwork } from './ai-transport';
import { login } from './auth';
import { caseScenario } from './cases';
import { sql } from './db';
import { describeResponse, type Client } from './http';

/** A new key; those no function uses are set aside, so that the probes of a file never reach the number a provider may have. */
async function keyOf(client: Client): Promise<string> {
  await sql(`UPDATE "AiProviderKey" SET "deletedAt" = now() WHERE "deletedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "AiAssignment" a WHERE a."keyId" = "AiProviderKey".id AND a."replacedAt" IS NULL)`);
  const res = await client.post<{ keyId: string }>('/api/v1/admin/ai/keys', { provider: 'DEEPSEEK', label: 'مفتاح', key: `sk-test-${randomBytes(20).toString('hex')}`, dailyCap: 100 });
  if (!res.data) throw new Error(describeResponse(res));
  return res.data.keyId;
}

/** The summary of a file asked by its judge, the function active in the court and a stand-in model answering (lot 8ب). */
export async function summaryOfFile(): Promise<{ c: Client; path: string; body: object }> {
  const { client } = await adminSession();
  const keyId = await keyOf(client);
  await client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: 'model-a' }] });
  setAiFunctionForTests('SUMMARY', { measured: true });
  const scenario = await caseScenario();
  await client.post('/api/v1/admin/ai/functions/SUMMARY/activate', { courtId: scenario.courtId });
  await sql(`INSERT INTO "DocumentParagraph" (id, "documentId", position, text) VALUES (gen_random_uuid(), $1, 1, 'نص المقال')`, [scenario.applicationDocumentId]);
  setOutboundTransportForTests(fakeNetwork(modelAnswering('DEEPSEEK', goodSummary)).transport);
  return { c: await login(scenario.users.rapporteur), path: `/api/v1/cases/${scenario.caseFileId}/ai/summary`, body: { sources: [{ kind: 'document', id: scenario.applicationDocumentId }] } };
}
/** A measurement under way (lot 8ب), its model a stand-in that answers. */
export async function measurementUnderWay(): Promise<{ client: Client; measurementId: string }> {
  const { client } = await adminSession();
  const keyId = await keyOf(client);
  await client.post('/api/v1/admin/ai/assignments', { functions: ['SUMMARY'], entries: [{ keyId, model: `model-${randomBytes(3).toString('hex')}` }] });
  setOutboundTransportForTests(fakeNetwork(modelAnswering('DEEPSEEK', goodSummary)).transport);
  const started = await client.post<{ measurementId: string }>('/api/v1/admin/ai/functions/SUMMARY/measurements', { rank: 0 });
  if (!started.data) throw new Error(describeResponse(started));
  return { client, measurementId: started.data.measurementId };
}
