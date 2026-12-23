'use client';

import { SECURITY_POLICY } from '@mahkama/core';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiPost } from '@/components/client/api';
import { errorText, tr, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';

// «ملاحظاتي الخاصة» (conception, line 353; lot 4ك): the judge's own words on the file. The revision read is sent back, and a text is
// never taken from the field by a refusal.

export function JudgeNotesPanel({ caseFileId, initialText, initialRevision, savedLabel, dict }: {
  caseFileId: string;
  initialText: string;
  initialRevision: number;
  /** when they were last saved, as the server words it */
  savedLabel: string;
  /** errors. and judgeNotes. */
  dict: Dict;
}) {
  const t = (key: string) => tr(dict, key);
  const router = useRouter();
  const [text, setText] = useState(initialText);
  const [revision, setRevision] = useState(initialRevision);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    setDone(false);
    const res = await apiPost<{ revision: number }>(`/api/v1/cases/${caseFileId}/judge-notes`, { text, revision });
    setBusy(false);
    if (!res.ok) {
      setError(errorText(dict, res.error.messageKey));
      return;
    }
    setRevision(res.data.revision);
    setDone(true);
    router.refresh();
  };

  return (
    <section aria-labelledby="judge-notes-title" data-testid="judge-notes" className="card mt-8 px-5 py-5">
      <h2 id="judge-notes-title" className="text-xl">{t('judgeNotes.title')}</h2>
      <p id="judge-notes-private" className="mt-2 text-sm text-text-muted">{t('judgeNotes.private')}</p>
      <label htmlFor="judge-notes-text" className="mt-3 mb-1.5 block font-medium">{t('judgeNotes.field')}</label>
      <textarea
        id="judge-notes-text"
        aria-describedby="judge-notes-private"
        rows={6}
        maxLength={SECURITY_POLICY.judgeNotes.maxChars}
        className="block w-full rounded border border-line-strong bg-paper px-3 py-2 text-base"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setDone(false);
        }}
      />
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <Button onClick={() => void save()} disabled={busy}>{t('judgeNotes.save')}</Button>
        <p className="text-sm text-text-muted" data-testid="judge-notes-saved-at">{savedLabel}</p>
      </div>
      <p role="status" className="mt-2 text-sm">{done ? t('judgeNotes.saved') : ''}</p>
      <p role="alert" className="mt-1 text-sm text-elapsed">{error ?? ''}</p>
    </section>
  );
}
