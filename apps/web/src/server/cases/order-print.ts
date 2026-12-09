import 'server-only';
import { randomUUID } from 'node:crypto';
import {
  CURE_GROUNDS,
  CURE_PRIOR_PROCEDURES,
  cureWarningBasis,
  cureWarningBasisProvisional,
  cureWarningPenalty,
  formatMoroccoDate,
  formatMoroccoTime,
  roleLabelKey,
  type CaseKind,
  type CureGround,
  type CurePriorProcedure,
  type LegalBasis,
  type RoleCode,
} from '@mahkama/core';
import { translator } from '@/i18n/translate';
import { clock } from '../clock';
import { getDb } from '../db';
import { DocumentGenerationError, generatePdf, type GenerateInput } from '../documents/generate';
import { createCaseDocument, sha256Hex } from '../documents/service';
import { documentStore } from '../documents/store';
import { appendEvent, appendStandaloneEvent, eventTransaction } from '../events/append';
import { log } from '../log';

// The printed copy of a signed order of the file (decision 113, item 4; Phase 3, lot 4d): the order
// of the assignment of station 3 and the orders of the rapporteur («إنذار بتصحيح المسطرة», lot 4d; the
// summons, its reissue and another channel, lot 4و; «إحالة على النيابة العامة», lot 4ز).
// The order itself is the fixed record its signer signed in the act's transaction (its bytes and
// their hash never change); printing it means generating, in the worker, a PDF of the order from
// that record, from a template whose every value is escaped, with the signature, the stamp, the
// date and hour of the signature, and the hash of the record it copies. The copy joins the file
// linked to the order it attests (attestsDocumentId), at the order's visibility, once: a second run
// finds it and prints nothing. A record whose bytes no longer match their hash is not printed.

const t = translator('ar');

/** What the worker passes to a print: its stop signal, and whether a failure is final. */
export interface PrintContext {
  readonly signal?: AbortSignal;
  readonly lastAttempt: boolean;
}

const ASSIGNMENT_ACTS = ['CONFIRM', 'OTHER', 'CHANGE'] as const;
/** The orders of the rapporteur (lots 4d, 4و and 4ز). */
const RAPPORTEUR_ACTS = ['CURE_DEFECTS', 'SUMMONS', 'SUMMONS_REISSUE', 'SERVICE_CHANNEL', 'PROSECUTION_REFERRAL'] as const;
type OrderAct = (typeof ASSIGNMENT_ACTS)[number] | (typeof RAPPORTEUR_ACTS)[number];

interface OrderRecord {
  readonly act: OrderAct;
  readonly [key: string]: unknown;
}

function parseRecord(bytes: Uint8Array): OrderRecord | null {
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    if (typeof value !== 'object' || value === null) return null;
    const act = (value as { act?: unknown }).act;
    return (RAPPORTEUR_ACTS as readonly unknown[]).includes(act) || (ASSIGNMENT_ACTS as readonly unknown[]).includes(act) ? (value as OrderRecord) : null;
  } catch {
    return null;
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

function basisText(basis: LegalBasis | null, fallback: readonly number[]): string {
  const articles = basis?.kind === 'LAW' ? basis.articles : fallback;
  const list = articles.join(t('actions.basis.articleSeparator'));
  const key = articles.length === 1 ? 'actions.basis.article' : articles.length === 2 ? 'actions.basis.articles.two' : 'actions.basis.articles.many';
  return t(key, { articles: list });
}

/** What a printed warning states besides its text (decision 120; review of the grounds, C-1, C-4 and C-5). */
export interface CureOrderTerms {
  /** the basis its job carries, or else the one its grounds and the file's degree give */
  readonly basis: LegalBasis;
  /** no ground chosen gives an article: the basis is the warning's power, «قيمة مؤقتة غير مؤكدة» */
  readonly provisional: boolean;
  /** the law attaches inadmissibility to one of its grounds (arts. 11, 77 and 216) */
  readonly penalty: boolean;
}

/**
 * The basis, its provisional mark and the penalty of a warning, from the codes of its fixed record and
 * the file's degree. An order of before decision 120 has no grounds: it warned of the statements of
 * art. 77 (art. 216 in appeal), and is printed as it was given.
 */
export function cureOrderTerms(record: Readonly<Record<string, unknown>>, kind: CaseKind, basis: LegalBasis | null): CureOrderTerms {
  const recorded = Array.isArray(record.grounds) ? record.grounds : null;
  const grounds: CureGround[] = recorded === null ? ['STATEMENTS'] : CURE_GROUNDS.filter((g) => recorded.includes(g));
  const prior = (CURE_PRIOR_PROCEDURES as readonly unknown[]).includes(record.priorProcedure) ? (record.priorProcedure as CurePriorProcedure) : null;
  const choice = { grounds, priorProcedure: prior };
  return {
    basis: basis ?? cureWarningBasis(choice, kind),
    provisional: grounds.length > 0 && cureWarningBasisProvisional(choice, kind),
    penalty: cureWarningPenalty(grounds),
  };
}

/** «يوم واحد», «يومين», «{n} أيام», «{n} يوما»: the days of a limit in the order's words. */
function daysText(days: number): string {
  if (days === 1) return t('case.cure.days.one');
  if (days === 2) return t('case.cure.days.two');
  return t(days <= 10 ? 'case.cure.days.few' : 'case.cure.days.many', { days });
}

async function userName(userId: string | null): Promise<string> {
  if (!userId) return '';
  return (await getDb().user.findUnique({ where: { id: userId }, select: { fullName: true } }))?.fullName ?? '';
}

interface Body {
  readonly title: string;
  readonly intro: string;
  readonly paragraphs: readonly string[];
  readonly closing: string;
}

/** The orders of lot 4و: the summons and its reissue (arts. 81 and 101), another channel (art. 83). */
function summonsBody(record: OrderRecord, signer: string, signerRole: string, basis: LegalBasis | null): Body {
  const names = texts(record.partyNames);
  const channels = texts(record.channels);
  if (record.act === 'SERVICE_CHANNEL') {
    const channel = text(record.channel);
    return {
      title: t('documents.title.order-copy.SERVICE_CHANNEL'),
      intro: t('documents.orderCopy.channel.intro', {
        judge: signer,
        role: signerRole,
        basis: basisText(basis, [83]),
        parties: names.join(t('documents.orderCopy.separator')),
        channel: t(`documents.orderCopy.channel.by.${channel}`),
      }),
      paragraphs: [t('documents.orderCopy.channel.reason', { reason: text(record.reason) })],
      closing: t('documents.orderCopy.channel.closing'),
    };
  }
  const startsAt = new Date(text(record.hearingStartsAt));
  const valid = !Number.isNaN(startsAt.getTime());
  return {
    title: t(`documents.title.order-copy.${record.act}`),
    intro: t(record.act === 'SUMMONS' ? 'documents.orderCopy.summons.intro' : 'documents.orderCopy.summons.reissueIntro', {
      judge: signer,
      role: signerRole,
      basis: basisText(basis, record.act === 'SUMMONS' ? [81, 101] : [81, 88]),
      date: valid ? formatMoroccoDate(startsAt) : '',
      time: valid ? formatMoroccoTime(startsAt) : '',
      room: text(record.room),
    }),
    paragraphs: names.map((name, i) => t('documents.orderCopy.summons.party', { party: name, channel: t(`case.services.channel.${channels[i] ?? 'BAILIFF'}`) })),
    closing: t('documents.orderCopy.summons.closing'),
  };
}

/** «إحالة على النيابة العامة» (art. 19, item 4, and the article of its ground; lot 4ز): its ground and its reason. */
function referralBody(record: OrderRecord, signer: string, signerRole: string, basis: LegalBasis | null): Body {
  const article = typeof record.article === 'number' ? record.article : 0;
  const item = typeof record.item === 'number' ? record.item : 0;
  const ground = text(record.ground) === 'COMMUNICATION' ? 'COMMUNICATION' : 'PRINCIPAL_PARTY';
  return {
    title: t('documents.title.order-copy.PROSECUTION_REFERRAL'),
    intro: t('documents.orderCopy.referral.intro', {
      judge: signer,
      role: signerRole,
      basis: basisText(basis, article > 0 ? [...new Set([19, article])].sort((a, b) => a - b) : [19]),
      ground: t(`documents.orderCopy.referral.ground.${ground}`, { article, item }),
    }),
    paragraphs: [t('documents.orderCopy.referral.reason', { reason: text(record.reason) })],
    closing: t('documents.orderCopy.referral.closing'),
  };
}

async function bodyOf(record: OrderRecord, signer: string, signerRole: string, basis: LegalBasis | null, kind: CaseKind): Promise<Body> {
  if (record.act === 'SUMMONS' || record.act === 'SUMMONS_REISSUE' || record.act === 'SERVICE_CHANNEL') return summonsBody(record, signer, signerRole, basis);
  if (record.act === 'PROSECUTION_REFERRAL') return referralBody(record, signer, signerRole, basis);
  if (record.act === 'CURE_DEFECTS') {
    const days = typeof record.days === 'number' ? record.days : 0;
    const names = texts(record.partyNames);
    const terms = cureOrderTerms(record, kind, basis);
    const basisLine = basisText(terms.basis, []);
    // One addressee or several, in words that agree with them (art. 77: «كل طرف أو وكيله أو محاميه»).
    return {
      title: t('documents.title.order-copy.CURE_DEFECTS'),
      intro: t(names.length > 1 ? 'documents.orderCopy.cure.introMany' : 'documents.orderCopy.cure.intro', {
        judge: signer,
        role: signerRole,
        basis: terms.provisional ? t('documents.orderCopy.cure.provisionalBasis', { basis: basisLine, mark: t('common.provisionalValue') }) : basisLine,
        addressees: names.join(t('documents.orderCopy.separator')),
      }),
      paragraphs: [text(record.text)],
      // The penalty only where the law attaches it to a ground chosen (review of the grounds, C-1).
      closing: t(terms.penalty ? 'documents.orderCopy.cure.limit' : 'documents.orderCopy.cure.limitNoPenalty', { days: daysText(days) }),
    };
  }
  const judge = await userName(text(record.assignedUserId) || null);
  const lines = [
    record.act === 'CONFIRM'
      ? t('documents.orderCopy.assignment.CONFIRM', { judge, version: text(record.ruleVersion) })
      : record.act === 'OTHER'
        ? t('documents.orderCopy.assignment.OTHER', { judge, proposed: (await userName(text(record.proposedUserId) || null)) || t('documents.orderCopy.assignment.noProposal'), version: text(record.ruleVersion) })
        : t('documents.orderCopy.assignment.CHANGE', { judge, previous: await userName(text(record.previousUserId) || null) }),
  ];
  if (text(record.reason) !== '') lines.push(t('documents.orderCopy.assignment.reason', { reason: text(record.reason) }));
  if (text(record.delegationId) !== '') lines.push(t('documents.orderCopy.assignment.delegation'));
  return {
    title: t(`documents.title.order-copy.${record.act}`),
    intro: t('documents.orderCopy.assignment.intro', { actor: signer, role: signerRole, basis: basisText(basis, [628]) }),
    paragraphs: lines,
    closing: t('documents.orderCopy.assignment.closing'),
  };
}

/** Prints the copy of the signed order `documentId`, once. */
export async function printOrderCopy(documentId: string, context: PrintContext = { lastAttempt: true }, legalBasis: LegalBasis | null = null): Promise<void> {
  const db = getDb();
  const doc = await db.document.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      caseFileId: true,
      docType: true,
      sha256: true,
      storageKey: true,
      visibility: true,
      depositedAt: true,
      caseFile: { select: { number: true, code: true, year: true, nationalRef: true, kind: true, court: { select: { name: true, degree: true } } } },
      circles: {
        where: { status: 'COMPLETED', purpose: 'RAPPORTEUR_ORDER' },
        orderBy: { openedAt: 'asc' },
        select: { documentSha256: true, signatures: { orderBy: { position: 'asc' }, select: { signerUserId: true, signerRole: true, signedAt: true, provider: true } } },
      },
    },
  });
  if (doc?.docType !== 'ORDER') return;
  if (await db.document.findFirst({ where: { attestsDocumentId: doc.id, docType: 'ORDER_COPY' }, select: { id: true } })) return;
  const circle = doc.circles.find((c) => c.documentSha256 === doc.sha256 && c.signatures.length > 0);
  const stored = await documentStore().get(doc.storageKey);
  const record = stored && sha256Hex(stored) === doc.sha256 ? parseRecord(stored) : null;
  if (!circle || !record) {
    // Nothing to print: an order unsigned, or a record that is not the one signed.
    log.warn('order copy not printed', { documentId, signed: Boolean(circle), intact: Boolean(record) });
    return;
  }
  const file = doc.caseFile;
  const signers = await Promise.all(
    circle.signatures.map(async (s) => ({
      name: await userName(s.signerUserId),
      role: t(roleLabelKey(s.signerRole as RoleCode, file.court.degree)),
      when: t('documents.signedAt', { date: formatMoroccoDate(s.signedAt), time: formatMoroccoTime(s.signedAt) }),
      stamp: t(s.provider === 'SIMULATED' ? 'signature.stamp.simulated' : 'signature.stamp.qualified'),
    })),
  );
  const first = signers[0] ?? { name: '', role: '', when: '', stamp: '' };
  const body = await bodyOf(record, first.name, first.role, legalBasis, file.kind);
  const generate: GenerateInput = {
    template: 'order-copy',
    header: {
      logoSlot: t('documents.logoSlot'),
      headerLines: [file.court.name],
      title: body.title,
      caseNumberLabel: t('documents.caseNumber'),
      caseNumber: `${String(file.number)}/${String(file.code)}/${String(file.year)}`,
      nationalRefLabel: t('documents.nationalRef'),
      nationalRef: file.nationalRef,
      dateLabel: t('documents.date'),
      date: formatMoroccoDate(doc.depositedAt),
    },
    data: {
      intro: body.intro,
      paragraphs: body.paragraphs.map((p) => ({ text: p })),
      rows: signers.flatMap((s) => [
        { label: t('documents.signatureCertificate.signer'), value: s.name },
        { label: t('documents.signatureCertificate.role'), value: s.role },
        { label: t('documents.signatureCertificate.signedAt'), value: s.when },
        { label: t('documents.signatureCertificate.kind'), value: s.stamp },
      ]),
      hashLabel: t('documents.orderCopy.hash'),
      hash: doc.sha256,
      closing: `${body.closing} ${t('documents.orderCopy.attests')}`,
    },
    signatures: signers.map((s) => ({ role: s.role, name: s.name, stamp: s.stamp, when: s.when, pendingText: '' })),
    environmentLine: t('documents.environmentLine'),
    pageLabel: t('documents.pageLabel'),
  };
  let bytes: Uint8Array;
  try {
    bytes = await generatePdf(generate, context.signal);
  } catch (error) {
    // A failure is tried again within the job's attempts; only the last is recorded (review P2-A-05).
    if (error instanceof DocumentGenerationError && context.lastAttempt) {
      await appendStandaloneEvent({ action: 'document.generation.failed', details: { template: 'order-copy', errorClass: error.stage }, caseFileId: doc.caseFileId });
      return;
    }
    throw error;
  }
  const id = randomUUID();
  const key = `cases/${doc.caseFileId}/${id}`;
  const digest = sha256Hex(bytes);
  await documentStore().put(key, bytes, 'application/pdf');
  await eventTransaction(async (tx) => {
    // The order is locked: one copy, whatever runs at the same time.
    await tx.$queryRaw`SELECT id FROM "Document" WHERE id = ${doc.id}::uuid FOR UPDATE`;
    if (await tx.document.findFirst({ where: { attestsDocumentId: doc.id, docType: 'ORDER_COPY' }, select: { id: true } })) return;
    await createCaseDocument(
      tx,
      {
        id,
        caseFileId: doc.caseFileId,
        storageKey: key,
        sha256: digest,
        byteSize: bytes.byteLength,
        mediaType: 'application/pdf',
        docType: 'ORDER_COPY',
        title: body.title,
        declaredNature: null,
        channel: 'ELECTRONIC',
        depositedByUserId: null,
        depositedByPartyId: null,
        depositedAt: clock.now(),
        generated: true,
        simulated: circle.signatures.some((s) => s.provider === 'SIMULATED'),
        visibility: doc.visibility,
        attestsDocumentId: doc.id,
      },
      { legalBasis },
    );
    await appendEvent(tx, { action: 'case.order.printed', details: { caseFileId: doc.caseFileId, documentId: id, attestsDocumentId: doc.id }, caseFileId: doc.caseFileId, legalBasis });
  });
}
