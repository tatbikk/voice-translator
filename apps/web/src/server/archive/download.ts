import 'server-only';
import { formatMoroccoDate, moroccoLocal, SECURITY_POLICY, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { translator } from '@/i18n/translate';
import { caseView } from '../cases/view';
import { getDb } from '../db';
import { documentBytes, sha256Hex } from '../documents/service';
import { appendEvent, appendStandaloneEvent, eventTransaction, type EventActor } from '../events/append';
import { basisOf } from '../events/basis';
import { log, errorFields } from '../log';
import { recordOpening } from '../organizations/space';
import { briefText, fileDataText, indexText, type IndexRow } from './content';
import { takeDownloadSlot } from './slots';
import { safeName, ZipWriter } from './zip';

// «تنزيل الملف» (arts. 102 and 621; conception, line 173; س125; Phase 4, lot 4ك): one archive of what the requester reads of the file and
// of nothing else. What he reads is his own view of the page (cases/view.ts: documentVisible, briefVisible and the rest, each decided
// by the core); the documents are then read one at a time from the store, checked against their hash, and written to the answer as
// they come, so that no whole file sits in memory. One whose bytes changed, or that cannot be read, is left out and the index says
// so. The event names how many documents and the hash of their list, before the first byte leaves.

const t = translator('ar');
const EXTENSIONS: Readonly<Record<string, string>> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/json': 'json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};
const utf8 = (text: string) => new TextEncoder().encode(`\ufeff${text}`);
const numbered = (i: number, digits: number) => String(i + 1).padStart(digits, '0');

export type ArchiveOutcome = { readonly ok: true; readonly fileName: string; readonly stream: ReadableStream<Uint8Array> } | { readonly ok: false; readonly reason: 'NOT_FOUND' | 'TOO_LARGE' | 'BUSY' };

export async function archiveOf(subject: UserSubject, snapshot: CaseSnapshot, actor: EventActor, now: Date, { stallMs = SECURITY_POLICY.archive.stallMs }: { readonly stallMs?: number } = {}): Promise<ArchiveOutcome> {
  const release = takeDownloadSlot(subject.userId);
  if (!release) return { ok: false, reason: 'BUSY' };
  let started = false;
  try {
    const outcome = await prepare(subject, snapshot, actor, now, release, stallMs);
    started = outcome.ok;
    return outcome;
  } finally {
    if (!started) release();
  }
}

async function prepare(subject: UserSubject, snapshot: CaseSnapshot, actor: EventActor, now: Date, release: () => void, stallMs: number): Promise<ArchiveOutcome> {
  const { caseFileId } = snapshot;
  const view = await caseView(caseFileId, subject, snapshot);
  if (!view) return { ok: false, reason: 'NOT_FOUND' };
  const db = getDb();
  const shown = view.documents;
  const rows = new Map(
    (await db.document.findMany({ where: { caseFileId, id: { in: shown.map((d) => d.id) } }, select: { id: true, storageKey: true, sha256: true, byteSize: true, mediaType: true } })).map((d) => [d.id, d]),
  );
  const documents = shown.flatMap((d) => {
    const row = rows.get(d.id);
    return row ? [{ ...d, ...row }] : [];
  });
  const texts = view.briefs.filter((b) => b.paragraphs.length > 0);
  const bytes = documents.reduce((sum, d) => sum + d.byteSize, 0);
  const { maxBytes, maxEntries } = SECURITY_POLICY.archive;
  if (bytes > maxBytes || documents.length + texts.length > maxEntries) return { ok: false, reason: 'TOO_LARGE' };

  const number = `${String(view.header.number.number)}/${String(view.header.number.code)}/${String(view.header.number.year)}`;
  const requester = await db.user.findUnique({ where: { id: subject.userId }, select: { fullName: true } });
  const manifest = documents.map((d) => `${d.id} ${d.sha256}`).join('\n');
  await eventTransaction((tx) =>
    appendEvent(tx, {
      action: 'case.file.downloaded',
      details: { caseFileId, documents: documents.length, briefs: texts.length, bytes, manifestSha256: sha256Hex(new TextEncoder().encode(manifest)) },
      caseFileId,
      actor,
      legalBasis: basisOf('case.file.download', now, { kind: 'case', snapshot }),
    }),
  );

  const local = moroccoLocal(now);
  const zip = new ZipWriter(local);
  const folder = { documents: safeName(t('archive.folder.documents'), 'documents'), briefs: safeName(t('archive.folder.briefs'), 'briefs') };
  const index: IndexRow[] = [];

  async function* parts(): AsyncGenerator<Uint8Array> {
    yield zip.entry(`${safeName(t('archive.name.data'), 'data')}.txt`, utf8(fileDataText(t, view as NonNullable<typeof view>, requester?.fullName ?? '', now)));
    const briefNames: string[] = [];
    for (const [i, brief] of texts.entries()) {
      const name = `${folder.briefs}/${numbered(i, 3)} - ${safeName(`${t(`briefs.kind.${brief.kind}`)} - ${formatMoroccoDate(brief.filedAt)}`, 'brief')}.txt`;
      briefNames.push(name);
      yield zip.entry(name, utf8(briefText(t, brief)));
    }
    for (const [i, d] of documents.entries()) {
      const title = d.title !== null && d.title.trim() !== '' ? d.title : t(`case.docType.${d.docType}`);
      const row = { title, depositor: d.depositor, depositedAt: d.depositedAt, sha256: d.sha256, withdrawn: d.withdrawn };
      let stored: Awaited<ReturnType<typeof documentBytes>> = null;
      try {
        stored = await documentBytes(d);
      } catch (error) {
        log.error('archive: a document could not be read', { documentId: d.id, ...errorFields(error) });
      }
      if (!stored) {
        index.push({ ...row, name: null, reason: 'UNAVAILABLE' });
        continue;
      }
      if (stored.sha256 !== d.sha256) {
        await appendStandaloneEvent({ action: 'document.integrity.failed', details: { documentId: d.id, currentSha256: stored.sha256 }, caseFileId, actor });
        index.push({ ...row, name: null, reason: 'ALTERED' });
        continue;
      }
      const name = `${folder.documents}/${numbered(i, 4)} - ${safeName(title, t(`case.docType.${d.docType}`))}.${EXTENSIONS[d.mediaType] ?? 'bin'}`;
      index.push({ ...row, name, reason: null });
      // «سجل الاطلاع» (art. 626): what was served on a party of the reader's organisation is opened by its download, as one by one:
      // once its bytes are found whole, and never one left out (review R4K-4).
      await recordOpening(subject, d.id, caseFileId);
      yield zip.entry(name, stored.bytes);
    }
    yield zip.entry(`${safeName(t('archive.name.index'), 'index')}.txt`, utf8(indexText(t, number, index, briefNames, now)));
    yield zip.end();
  }

  return { ok: true, fileName: `${safeName(t('archive.name.archive', { number: number.replaceAll('/', '-') }), 'file')}.zip`, stream: streamOf(parts(), caseFileId, release, stallMs) };
}

/** What leaves at once: a slow reader shows he still reads by taking one piece of a large document after the other. */
const PIECE_BYTES = 256 * 1024;

/** The parts as they are asked for, piece by piece. Its place is given back at its end, whichever: read, given up, failed or stalled. */
function streamOf(source: AsyncGenerator<Uint8Array>, caseFileId: string, release: () => void, stallMs: number): ReadableStream<Uint8Array> {
  let part: Uint8Array = new Uint8Array();
  let ended = false;
  let stalled: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    ended = true;
    clearTimeout(stalled);
    part = new Uint8Array();
    release();
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      clearTimeout(stalled);
      try {
        while (part.byteLength === 0) {
          const next = await source.next();
          // The reader left while the document was read.
          if (ended) return;
          if (next.done) {
            end();
            controller.close();
            return;
          }
          part = next.value;
        }
        controller.enqueue(part.slice(0, PIECE_BYTES));
        part = part.subarray(PIECE_BYTES);
        stalled = setTimeout(() => {
          end();
          controller.error(new Error('the download stalled'));
          void source.return(undefined);
        }, stallMs);
        stalled.unref();
      } catch (error) {
        // The archive stays without its end: what the reader received does not open as a whole one.
        end();
        log.error('archive: interrupted', { caseFileId, ...errorFields(error) });
        controller.error(error);
      }
    },
    async cancel() {
      end();
      await source.return(undefined);
    },
  });
}
