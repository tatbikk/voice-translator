import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { authorize, SECURITY_POLICY, stripInvisible, type AuthorizationContext, type CaseSnapshot, type UserSubject } from '@mahkama/core';
import { clock } from '../clock';
import { getDb } from '../db';
import { appendEvent, eventTransaction, type EventActor } from '../events/append';
import { basisOf } from '../events/basis';
import { masterKey } from '../keys';
import { errorFields, log } from '../log';

// «ملاحظاتي الخاصة» (conception, line 353: «لا يظهر لغيره، ولا يعد جزءا من الملف الإلكتروني»; س67; Phase 4, lot 4ك). One space for
// each judge of the file, named by nobody but his own session: no request carries another judge's identifier. The words are
// encrypted with AES-256-GCM for that judge, that file and that writing (the additional data), so that a row read from the database
// says nothing, and one moved to another judge or file, or an old one put back, does not open. No other module reads this table; the event says that a judge
// saved his notes, never what they say.

const KEY_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function key(version: number): Buffer {
  if (version !== KEY_VERSION) throw new Error('unknown key version of the judge notes');
  return masterKey('judge-notes-v1');
}
const boundTo = (caseFileId: string, judgeUserId: string, revision: number) => Buffer.from(`${caseFileId}|${judgeUserId}|${String(revision)}`, 'utf8');

export const JudgeNotesBody = z.strictObject({
  /** empty once the judge clears them */
  text: z.string().max(SECURITY_POLICY.judgeNotes.maxChars).transform(stripInvisible),
  /** the revision the page read: a page older than the last write is refused */
  revision: z.number().int().min(0),
});

export interface JudgeNotes {
  readonly text: string;
  /** 0 while nothing was ever written */
  readonly revision: number;
  readonly updatedAt: Date | null;
  /** a row is there and does not open: the page says so and never offers to write over it (review R4K-5) */
  readonly unreadable?: true;
}

/** The subject's own notes on the file; null for whoever is no judge of it now. */
export async function judgeNotesOf(subject: UserSubject, snapshot: CaseSnapshot, context: AuthorizationContext): Promise<JudgeNotes | null> {
  if (!authorize(subject, 'case.judge-notes.write', { kind: 'case', snapshot }, context).allowed) return null;
  const row = await getDb().judgeNote.findUnique({ where: { caseFileId_judgeUserId: { caseFileId: snapshot.caseFileId, judgeUserId: subject.userId } } });
  if (!row) return { text: '', revision: 0, updatedAt: null };
  try {
    if (row.iv.length !== IV_BYTES || row.tag.length !== TAG_BYTES) throw new Error('malformed judge notes');
    const decipher = createDecipheriv('aes-256-gcm', key(row.keyVersion), row.iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(boundTo(row.caseFileId, row.judgeUserId, row.revision));
    decipher.setAuthTag(row.tag);
    return { text: Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString('utf8'), revision: row.revision, updatedAt: row.updatedAt };
  } catch (error) {
    // Another key, or a row not written by this module: his notes alone are lost to the page, never the file.
    log.error('the notes of a judge do not open', { notesId: row.id, ...errorFields(error) });
    return { text: '', revision: row.revision, updatedAt: row.updatedAt, unreadable: true };
  }
}

/** Writes the subject's own notes, after the core allowed it on this file (the route); null when the page was not the latest. */
export async function saveJudgeNotes(subject: UserSubject, snapshot: CaseSnapshot, input: z.infer<typeof JudgeNotesBody>, actor: EventActor): Promise<{ revision: number } | null> {
  const { caseFileId } = snapshot;
  const judgeUserId = subject.userId;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key(KEY_VERSION), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(boundTo(caseFileId, judgeUserId, input.revision + 1));
  const ciphertext = Buffer.concat([cipher.update(input.text, 'utf8'), cipher.final()]);
  const sealed = { ciphertext, iv, tag: cipher.getAuthTag(), keyVersion: KEY_VERSION, updatedAt: clock.now() };
  return eventTransaction(async (tx) => {
    let notesId: string;
    if (input.revision === 0) {
      notesId = randomUUID();
      const created = await tx.judgeNote.createMany({ data: [{ id: notesId, caseFileId, judgeUserId, revision: 1, ...sealed }], skipDuplicates: true });
      if (created.count === 0) return null;
    } else {
      const row = await tx.judgeNote.findUnique({ where: { caseFileId_judgeUserId: { caseFileId, judgeUserId } }, select: { id: true } });
      if (!row) return null;
      notesId = row.id;
      const written = await tx.judgeNote.updateMany({ where: { id: row.id, revision: input.revision }, data: { ...sealed, revision: input.revision + 1 } });
      if (written.count === 0) return null;
    }
    await appendEvent(tx, { action: 'case.judge-notes.saved', details: { caseFileId, notesId }, caseFileId, actor, legalBasis: basisOf('case.judge-notes.write', clock.now(), { kind: 'case', snapshot }) });
    return { revision: input.revision + 1 };
  });
}
