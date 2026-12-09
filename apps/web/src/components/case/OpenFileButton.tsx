'use client';

import { useState } from 'react';
import { apiPost, navigate } from '@/components/client/api';
import { errorText, type Dict } from '@/components/client/messages';
import { Button } from '@/components/ui/Button';

/** «فتح الملف» in «ملفات جديدة»: records the opening (a POST, never a page read), then shows the file (lot 4b). */
export function OpenFileButton({ caseFileId, label, dict }: { caseFileId: string; label: string; dict: Dict }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <Button
        variant="secondary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          void apiPost<{ opened: boolean }>(`/api/v1/cases/${caseFileId}/open`, {}).then((res) => {
            if (res.ok) {
              navigate(`/cases/${caseFileId}`);
              return;
            }
            setBusy(false);
            setError(errorText(dict, res.error.messageKey));
          });
        }}
      >
        {label}
      </Button>
      <p aria-live="polite" className={error ? 'mt-2 text-elapsed' : 'sr-only'}>
        {error ?? ''}
      </p>
    </div>
  );
}
