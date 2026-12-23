'use client';

import { useId, useState, useSyncExternalStore } from 'react';
import { Notice } from '@/components/ui/Notice';
import { FormError } from '@/components/forms/FormError';
import { useApiForm } from '@/components/forms/useApiForm';

export const API = '/api/v1/admin/ai';
export const PAGE = '/admin/ai-settings';

export interface ReauthLabels {
  readonly reauthNeeded: string;
  readonly reauthLink: string;
}

/** One act of the settings: its submission, and the re-authentication the server asks for, said with the link to it. */
export function useAiAct(messages: Record<string, string>) {
  const form = useApiForm(messages);
  const [reauth, setReauth] = useState(false);
  const id = useId().replace(/:/g, '');
  async function send<T>(path: string, body: unknown): Promise<T | null> {
    setReauth(false);
    const r = await form.submit<T>(path, body);
    if (r.ok) return r.data;
    if (r.error.code === 'REAUTH_REQUIRED') setReauth(true);
    return null;
  }
  return { id, send, reauth, busy: form.busy, error: form.error, fields: form.fields };
}

/** `next`: where the re-authentication returns to. */
export function ActRefusal({ act, labels, next = PAGE }: { act: { reauth: boolean; error: string | null }; labels: ReauthLabels; next?: string }) {
  return (
    <>
      {act.reauth ? (
        <div className="mb-4">
          <Notice tone="warning">
            {labels.reauthNeeded} <a href={`/reauth?next=${encodeURIComponent(next)}`}>{labels.reauthLink}</a>
          </Notice>
        </div>
      ) : null}
      <FormError text={act.reauth ? null : act.error} />
    </>
  );
}

// The models each key opened at its last connection test of this visit, offered when a model is typed. Kept in memory only.
const EMPTY: Readonly<Record<string, readonly string[]>> = {};
let tested = EMPTY;
const listeners = new Set<() => void>();

export function rememberModels(keyId: string, models: readonly string[]): void {
  tested = { ...tested, [keyId]: models };
  for (const listener of listeners) listener();
}

export function useTestedModels(): Readonly<Record<string, readonly string[]>> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => tested,
    () => EMPTY,
  );
}
