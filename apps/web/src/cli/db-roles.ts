// Provisions the runtime database role and its grants (contract §8).
// Runs with the OWNER connection (MIGRATION_DATABASE_URL) after every
// `prisma migrate deploy`, locally, in CI and in the Railway pre-deploy step.
//
// The runtime role (the user of DATABASE_URL) owns nothing, cannot create
// objects, and holds only SELECT and INSERT on the event log, so it can neither
// rewrite the log, nor disable its triggers, nor drop the table.
import { z } from 'zod';
import pg from 'pg';
import { enforceBuild } from '@/server/boot/build-info';
import { SCRAM_PASSWORD, scramSha256Verifier } from './scram';

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

const schema = z.object({
  APP_MODE: z.enum(['demo', 'production']),
  MIGRATION_DATABASE_URL: z.string().min(1),
  DATABASE_URL: z.string().min(1),
  APP_DB_PASSWORD: z.string().min(12).max(128).regex(SCRAM_PASSWORD),
});

function fail(code: string): never {
  // Names only, never values.
  console.error(JSON.stringify({ level: 'error', msg: 'db-roles failed', code }));
  process.exit(1);
}

/** The single row a query must return. */
function only<T>(rows: readonly T[]): T {
  const [row] = rows;
  if (row === undefined || rows.length !== 1) throw new Error('expected exactly one row');
  return row;
}

async function main(): Promise<void> {
  // The build marker first, like every process (review A-15).
  enforceBuild('db-roles');
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    fail(`INVALID_ENV:${parsed.error.issues.map((i) => i.path.join('.')).join(',')}`);
  }
  const env = parsed.data;
  const runtimeRole = decodeURIComponent(new URL(env.DATABASE_URL).username);
  const ownerRole = decodeURIComponent(new URL(env.MIGRATION_DATABASE_URL).username);
  if (!ROLE_NAME.test(runtimeRole)) fail('RUNTIME_ROLE_NAME_INVALID');
  if (runtimeRole === ownerRole) fail('RUNTIME_ROLE_IS_OWNER');

  // Only the SCRAM-SHA-256 verifier is sent, never the password itself (review S-12).
  const verifier = scramSha256Verifier(env.APP_DB_PASSWORD);

  const client = new pg.Client({ connectionString: env.MIGRATION_DATABASE_URL });
  await client.connect();
  try {
    const ident = (await client.query<{ q: string }>('SELECT quote_ident($1) AS q', [runtimeRole])).rows[0]?.q;
    if (!ident) fail('QUOTE_FAILED');

    const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [runtimeRole]);
    if (exists.rowCount === 0) {
      const create = await client.query<{ sql: string }>(
        `SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION PASSWORD %L', $1::text, $2::text) AS sql`,
        [runtimeRole, verifier],
      );
      await client.query(only(create.rows).sql);
    } else {
      const alter = await client.query<{ sql: string }>(
        // Only a superuser may restate SUPERUSER/REPLICATION, even to "NO": the
        // attributes are verified by the final check instead.
        `SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', $1::text, $2::text) AS sql`,
        [runtimeRole, verifier],
      );
      await client.query(only(alter.rows).sql);
    }

    const db = only((await client.query<{ d: string }>('SELECT quote_ident(current_database()) AS d')).rows).d;

    await client.query('BEGIN');
    await client.query(`GRANT CONNECT ON DATABASE ${db} TO ${ident}`);
    await client.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await client.query(`GRANT USAGE ON SCHEMA public TO ${ident}`);
    await client.query(`REVOKE CREATE ON SCHEMA public FROM ${ident}`);
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC`);
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${ident}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ident}`);
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON "Event" FROM ${ident}`);
    // Phase 1: the rule tables are loaded by the owner only (release step), the
    // signatures are append-only and a document is never deleted (memo, rows 9 and 14).
    await client.query(`REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "RuleSet", "RuleChange" FROM ${ident}`);
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "Signature" FROM ${ident}`);
    await client.query(`REVOKE DELETE, TRUNCATE ON "Document" FROM ${ident}`);
    // Phase 2 (memo, rows 4 to 8 and 12): money is never deleted and changes only
    // by its link to the file (trigger money_record_guard); the registry's notes
    // and the referrals are written once; the simulated register is read only;
    // the files, their numbers, the drafts and their documents are never deleted
    // (a draft document is marked removed).
    await client.query(`REVOKE DELETE, TRUNCATE ON "Payment", "TreasuryEntry", "FeeAssessment", "PaymentIntent" FROM ${ident}`);
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "CaseNote", "CaseReferral", "DocumentParagraph" FROM ${ident}`);
    await client.query(`REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "SimulatedRegistryEntry" FROM ${ident}`);
    await client.query(`REVOKE DELETE, TRUNCATE ON "CaseFile", "CaseSequence", "FilingDraft", "FilingDocument" FROM ${ident}`);
    // Decision 120 (memo rows 31 to 33): the lawyer's signature of a draft is never deleted; it changes
    // only by its voiding or its link to the file, each once (trigger filing_signature_guard).
    await client.query(`REVOKE DELETE, TRUNCATE ON "FilingSignature" FROM ${ident}`);
    // An investigation is never deleted: the database marks the latest of a file on insertion and on a
    // change of its date or file only, so a deletion would leave the file with no marked investigation
    // (decision 76; review of the IR-11 fix).
    await client.query(`REVOKE DELETE, TRUNCATE ON "Investigation" FROM ${ident}`);
    // Phase 3, lot 3 (decision 113): the assignment log is written once; a delegation is never
    // deleted and changes only by its end (trigger court_delegation_guard).
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "RapporteurAssignment" FROM ${ident}`);
    await client.query(`REVOKE DELETE, TRUNCATE ON "CourtDelegation" FROM ${ident}`);
    // Phase 3, lot 4a: an opening of a file by its rapporteur is written once, never changed nor deleted.
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "CaseOpening" FROM ${ident}`);
    // Phase 4, lot 4ب: the text of a power is written once; a brief, its draft and the exhibits of a draft are never
    // deleted (an exhibit is marked removed; a brief changes only by its service, trigger Brief_guard).
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "CounselAppearance" FROM ${ident}`);
    await client.query(`REVOKE DELETE, TRUNCATE ON "Brief", "BriefDraft", "BriefDraftExhibit" FROM ${ident}`);
    // Phase 4, lot 4د: the simulated roll of experts and the legal-aid decisions registered are loaded by the owner (the
    // seed), read only at runtime (س47: the system checks a reference against them, never writes one).
    await client.query(`REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON "ExpertRollEntry", "LegalAidGrant" FROM ${ident}`);
    // Phase 4, lot 4هـ: a report deposited by an expert is written once; a meeting he summoned changes only by its minutes
    // or the summons that supersedes it (trigger ExpertSession_guard); a report's draft and its annexes are never deleted.
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "ExpertReport" FROM ${ident}`);
    await client.query(`REVOKE DELETE, TRUNCATE ON "ExpertSession", "ExpertReportDraft", "ExpertReportAnnex" FROM ${ident}`);
    // Phase 4, lot 4و: a challenge, a report returned, a fee order and an objection to it change only by their one later step
    // (trigger expert_step_guard); a service established exhausted never does. None is ever deleted.
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "ExpertServiceExhaustion" FROM ${ident}`);
    await client.query(`REVOKE DELETE, TRUNCATE ON "ExpertChallenge", "ExpertReportReturn", "ExpertFeeOrder", "ExpertFeeObjection" FROM ${ident}`);
    // Phase 4, lot 4ز: what was presented to the prosecution and the plea of incompetence change only by their later steps, each
    // once (triggers ProsecutionPresentation_guard and IncompetencePlea_guard); neither is ever deleted.
    await client.query(`REVOKE DELETE, TRUNCATE ON "ProsecutionPresentation", "IncompetencePlea" FROM ${ident}`);
    // Phase 4, lot 4ح: a request for a document and an order of the preparation change only by their later steps, each once
    // (triggers ProductionRequest_guard and PreparationOrder_guard); neither is ever deleted.
    await client.query(`REVOKE DELETE, TRUNCATE ON "ProductionRequest", "PreparationOrder" FROM ${ident}`);
    // Phase 4, lot 4ك: an order in the judge's own words changes only by what became of it, once (trigger WrittenOrder_guard); the
    // receipt of a brief and a reminder sent are written once. A judge's notes are never deleted: he empties them.
    await client.query(`REVOKE DELETE, TRUNCATE ON "WrittenOrder", "JudgeNote" FROM ${ident}`);
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "BriefReceipt", "DeadlineReminder" FROM ${ident}`);
    // Phase 4, lot 4ط: what is claimed is written once, with who claims it (triggers Claim_guard and ClaimParty_guard).
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "Claim", "ClaimParty" FROM ${ident}`);
    // Phase 3, lot 4هـ: a version of a hearing's roll is written once; a listing is never deleted (a move keeps it, IR-46).
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "HearingRoll" FROM ${ident}`);
    await client.query(`REVOKE DELETE, TRUNCATE ON "HearingListing" FROM ${ident}`);
    // Review of lot 4هـ, C-5: of a listing, only its outcome changes; the hearing, the file, and who listed it
    // and when never do (IR-46). The outcome itself is set once (trigger HearingListing_outcome_once).
    await client.query(`REVOKE UPDATE ON "HearingListing" FROM ${ident}`);
    await client.query(`GRANT UPDATE ("outcome", "outcomeReason", "outcomeAt", "movedToHearingId", "minutesDocumentId") ON "HearingListing" TO ${ident}`);
    // Phase 5, lot 5أ: the composition of a hearing, how it is held, and what conclusions mention are written once, never changed
    // nor deleted (triggers HearingComposition_guard, HearingModeDecision_guard and ConclusionsMention_guard).
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "HearingComposition", "HearingModeDecision", "ConclusionsMention" FROM ${ident}`);
    // Phase 5, lot 5ب: so are the presences and the decisions of a hearing (triggers HearingAttendance_guard and HearingDecision_guard).
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "HearingAttendance", "HearingDecision" FROM ${ident}`);
    // Phase 5, lot 5ج: minutes are never deleted, and change until both signed (trigger HearingMinutes_guard); given back, the
    // register of a hearing and its signatures are written once.
    await client.query(`REVOKE DELETE, TRUNCATE ON "HearingMinutes" FROM ${ident}`);
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "HearingMinutesReturn", "HearingRegister", "HearingRegisterSignature" FROM ${ident}`);
    // Phase 3, lot 4و: «الأمر بالتبليغ بطريقة أخرى» is written once per party, never changed nor deleted;
    // the latest of a party governs its next summons (art. 83, decision 86).
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "ServiceChannelOrder" FROM ${ident}`);
    // Phase 3, lot «سجل الأعطال والشهادة الورقية»: an outage of the register is never erased; its start is written
    // once, its end and its bulletin each once (trigger PlatformOutage_guard; decision 111).
    await client.query(`REVOKE DELETE, TRUNCATE ON "PlatformOutage" FROM ${ident}`);
    // A delivery certificate is written once (art. 85; trigger DeliveryCertificate_guard).
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "DeliveryCertificate" FROM ${ident}`);
    // Lot 6ب: the bailiff's certificate receives its printed document once, its other columns never (the same trigger).
    await client.query(`GRANT UPDATE ("documentId") ON "DeliveryCertificate" TO ${ident}`);
    // Lot 6ب-2: the rapporteur draws its effect once (decision 142; the same trigger).
    await client.query(`GRANT UPDATE ("outcome", "occurredAt", "assessedByUserId", "assessedAt") ON "DeliveryCertificate" TO ${ident}`);
    // Phase 3, lot 5د: a receipt notice is never erased, and changes only by its printed notice, once (trigger
    // ReceiptNotice_guard); the key of a request is written once with the act's result (L4D-C7).
    await client.query(`REVOKE DELETE, TRUNCATE ON "ReceiptNotice" FROM ${ident}`);
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "ActRequest" FROM ${ident}`);
    // A designation of the bailiff is never erased, its end written once (BailiffDesignation_guard; lot 6أ).
    await client.query(`REVOKE DELETE, TRUNCATE ON "BailiffDesignation" FROM ${ident}`);
    // Phase 3, lot 7: an organisation's units, contacts and allocations are never erased (an allocation changes by its
    // unit, recorded in the event log); the first opening of a served document is written once («سجل الاطلاع»).
    await client.query(`REVOKE DELETE, TRUNCATE ON "OrganizationUnit", "OrganizationContact", "OrganizationCaseAllocation" FROM ${ident}`);
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "DocumentOpening" FROM ${ident}`);
    // Phase 8, lot 8أ: the technical log of the AI layer is written once; a key's row, an assignment and an activation are never
    // erased, and change only by their later step (their triggers); the one row of its settings is the migration's.
    await client.query(`REVOKE UPDATE, DELETE, TRUNCATE ON "AiUsage" FROM ${ident}`);
    await client.query(`REVOKE DELETE, TRUNCATE ON "AiProviderKey", "AiAssignment", "AiActivation" FROM ${ident}`);
    await client.query(`REVOKE INSERT, DELETE, TRUNCATE ON "AiLayerSetting" FROM ${ident}`);
    await client.query(`REVOKE ALL ON "_prisma_migrations" FROM ${ident}`);
    // Read only: the boot check compares the applied migrations with the code.
    await client.query(`GRANT SELECT ON "_prisma_migrations" TO ${ident}`);
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${ident}`);

    // Production: an empty, unstamped database is stamped once, here. Demo
    // databases are stamped by the seed. The stamp never changes afterwards
    // (trigger "system_state_stamp_guard").
    if (env.APP_MODE === 'production') {
      const state = await client.query<{ databaseMode: string | null }>('SELECT "databaseMode" FROM "SystemState" WHERE id = 1');
      const users = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM "User"');
      const events = await client.query<{ n: string }>('SELECT count(*)::text AS n FROM "Event"');
      if (state.rows[0]?.databaseMode == null && users.rows[0]?.n === '0' && events.rows[0]?.n === '0') {
        await client.query(`UPDATE "SystemState" SET "databaseMode" = 'production', "updatedAt" = now() WHERE id = 1`);
      }
    }
    await client.query('COMMIT');

    const check = await client.query<{ super: boolean; owns: boolean; modify: boolean }>(
      `SELECT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
               OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)) AS super,
              (SELECT c.relowner = r.oid FROM pg_class c WHERE c.oid = '"Event"'::regclass) AS owns,
              (has_table_privilege(r.oid, '"Event"', 'UPDATE')
               OR has_table_privilege(r.oid, '"Event"', 'DELETE')
               OR has_table_privilege(r.oid, '"Event"', 'TRUNCATE')) AS modify
         FROM pg_roles r WHERE r.rolname = $1`,
      [runtimeRole],
    );
    const row = check.rows[0];
    if (!row || row.super || row.owns || row.modify) fail('RUNTIME_ROLE_TOO_POWERFUL');
    console.log(JSON.stringify({ level: 'info', msg: 'db-roles applied', runtimeRole }));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const code = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'UNKNOWN';
    fail(`SQL_${code}`);
  } finally {
    await client.end();
  }
}

await main();
