import { ACTIONS, type NotifyTarget } from '@mahkama/core';

// Who an act informs (NotifyTarget of the core's table), as far as the server
// resolves it to users today. A target is resolved once the data it needs is
// built (the registry's offices, the former rapporteur, the prosecution of the
// court, the bailiff and whoever designated him: Phase 3, lots 3 to 6). Until
// then an executor informing it is refused when the server loads, and a target
// is never sent to the lawyers by default (review of the corrected table).

export const RESOLVED_NOTIFY_TARGETS: ReadonlySet<NotifyTarget> = new Set<NotifyTarget>(['RAPPORTEUR', 'RAPPORTEUR_OR_PRESIDENT', 'COUNSEL']);

/** The targets the given acts would inform and the server cannot resolve yet, act by act, in the table's order. */
export function unresolvedNotifyTargets(codes: readonly string[]): { readonly code: string; readonly target: NotifyTarget }[] {
  return codes.flatMap((code) =>
    (ACTIONS[code]?.procedure?.notifies ?? []).filter((target) => !RESOLVED_NOTIFY_TARGETS.has(target)).map((target) => ({ code, target })),
  );
}
