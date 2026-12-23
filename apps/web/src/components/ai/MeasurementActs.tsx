'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ActionButton } from '@/components/ui/ActionButton';
import type { ConfirmLines } from '@/components/ui/ConfirmDialog';
import { navigate } from '@/components/client/api';
import { ActRefusal, API, useAiAct, type ReauthLabels } from './shared';

// The acts of a measurement (Phase 8, lot 8ب; decision 303): start a report, run what is left of it, judge each output.

/** What a model answered badly counts against it and the run goes on; anything else stops it (server/ai/measurement.ts). */
const GOES_ON = ['OK', 'OUTPUT_INVALID', 'OUTPUT_TRUNCATED', 'OUTPUT_REFUSED'];

export function MeasureStart({ code, rank, action, lines, labels, messages }: { code: string; rank: number; action: string; lines: ConfirmLines; labels: ReauthLabels; messages: Record<string, string> }) {
  const act = useAiAct(messages);
  const start = async () => {
    const data = await act.send<{ measurementId: string }>(`${API}/functions/${code}/measurements`, { rank });
    if (data) navigate(`/admin/ai-measurements/${data.measurementId}`);
    return true;
  };
  return (
    <div>
      <ActRefusal act={act} labels={labels} />
      <ActionButton label={action} lines={lines} onConfirm={start} disabled={act.busy} variant="secondary" />
    </div>
  );
}

export interface RunLabels extends ReauthLabels {
  readonly run: string;
  /** with {count} */
  readonly running: string;
  readonly finished: string;
  /** with {reason} */
  readonly stopped: string;
}

export function MeasurementRun({ id, left, lines, labels, messages }: { id: string; left: number; lines: ConfirmLines; labels: RunLabels; messages: Record<string, string> }) {
  const router = useRouter();
  const act = useAiAct(messages);
  const [running, setRunning] = useState<number | null>(null);
  const [said, setSaid] = useState('');

  const run = async () => {
    setSaid('');
    let remaining = left;
    while (remaining > 0) {
      setRunning(remaining);
      const data = await act.send<{ result: string; remaining: number }>(`${API}/measurements/${id}/next`, {});
      if (!data) break;
      if (!GOES_ON.includes(data.result)) {
        setSaid(labels.stopped.replace('{reason}', messages[`ai.result.${data.result}`] ?? data.result));
        break;
      }
      remaining = data.remaining;
      if (remaining === 0) setSaid(labels.finished);
      router.refresh();
    }
    setRunning(null);
  };

  return (
    <div>
      <ActRefusal act={act} labels={labels} next={`/admin/ai-measurements/${id}`} />
      {left > 0 ? (
        <ActionButton
          label={labels.run}
          lines={lines}
          disabled={running !== null}
          onConfirm={() => {
            // The window closes at once: the progress of the run is said on the page.
            void run();
            return Promise.resolve(true);
          }}
        />
      ) : null}
      <p role="status" className="mt-3 font-semibold">
        {running !== null ? labels.running.replace('{count}', String(running)) : said}
      </p>
    </div>
  );
}

export function AssessActs({
  id,
  itemCode,
  choices,
  lines,
  labels,
  messages,
}: {
  id: string;
  itemCode: string;
  choices: readonly { readonly verdict: string; readonly label: string }[];
  lines: ConfirmLines;
  labels: ReauthLabels;
  messages: Record<string, string>;
}) {
  const router = useRouter();
  const act = useAiAct(messages);
  const assess = async (verdict: string) => {
    if ((await act.send(`${API}/measurements/${id}/assess`, { itemCode, verdict })) !== null) router.refresh();
    return true;
  };
  return (
    <div className="mt-4">
      <ActRefusal act={act} labels={labels} next={`/admin/ai-measurements/${id}`} />
      <div className="flex flex-wrap gap-3">
        {choices.map((c) => (
          <ActionButton key={c.verdict} label={c.label} lines={lines} onConfirm={() => assess(c.verdict)} disabled={act.busy} variant="secondary" />
        ))}
      </div>
    </div>
  );
}
