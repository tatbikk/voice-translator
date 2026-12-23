import { ACTIONS, AUTOMATIC_TRANSITIONS, type NotifyTarget } from '@mahkama/core';

// Who an act informs (NotifyTarget of the core's table), as far as the server
// resolves it to users today. A target is resolved once the data it needs is
// built (the registry's offices, the former rapporteur, the prosecution of the
// court, the bailiff and whoever designated him: Phase 3, lots 3 to 6). Until
// then an executor informing it is refused when the server loads, and a target
// is never sent to the lawyers by default (review of the corrected table).

export const RESOLVED_NOTIFY_TARGETS: ReadonlySet<NotifyTarget> = new Set<NotifyTarget>([
  'RAPPORTEUR',
  'RAPPORTEUR_OR_PRESIDENT',
  'COUNSEL',
  // Phase 3, lot 3c: the registry office of the file's court, and the rapporteur a change replaces.
  'REGISTRY',
  'FORMER_RAPPORTEUR',
  // Phase 3, lot 4هـ: the prosecution of the file's court, told of each hearing roll (art. 90).
  'PROSECUTION_OF_COURT',
  // Phase 3, lot 5د: the accounts an envelope was deposited in, told by the deposit itself (art. 629).
  'SERVED_ACCOUNTS',
  // Phase 3, lot 6أ: who designated the envelope's bailiff, and the bailiff designated (told pointing at his box).
  'DESIGNATOR',
  'DESIGNATED_BAILIFF',
  // The notification office of the file's court (review of lot 6أ, 6A-R-3).
  'NOTIFICATION_OFFICE',
  // Phase 4, lot 4هـ: the expert the latest measure names, told in his own space (ت-108).
  'APPOINTED_EXPERT',
  // Phase 4, lot 4و: the expert whose report the act concerns, the cashiers and the president of the file's court.
  'PARTIES',
  'FILING_EXPERT',
  'CASHIER',
  'COURT_PRESIDENT',
  // Phase 4, lot 4ز: the president of the file's panel.
  'PANEL_PRESIDENT',
  // Phase 4, lot 4ك: the office an order in the judge's own words names.
  'EXECUTING_OFFICE',
]);

/**
 * The targets the given acts would inform and the server cannot resolve yet, act by act, then for
 * each act the automatic transitions that follow it (applied in its transaction), in the table's order.
 */
export function unresolvedNotifyTargets(codes: readonly string[]): { readonly code: string; readonly target: NotifyTarget }[] {
  const unresolved = (code: string, targets: readonly NotifyTarget[]) =>
    targets.filter((target) => !RESOLVED_NOTIFY_TARGETS.has(target)).map((target) => ({ code, target }));
  return codes.flatMap((code) => [
    ...unresolved(code, ACTIONS[code]?.procedure?.notifies ?? []),
    ...AUTOMATIC_TRANSITIONS.filter((t) => t.after.includes(code)).flatMap((t) => unresolved(t.code, t.notifies)),
  ]);
}
