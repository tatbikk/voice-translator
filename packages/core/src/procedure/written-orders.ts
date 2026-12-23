// «أمر بصيغة القاضي» (Phase 4, lot 4ك; art. 105; conception, lines 269 and 349; س124): an order the rapporteur writes in his own
// words, from a ready text or none, for an office of the registry to carry out. It has no effect on the platform: the acts that open
// a limit, serve or move the file have their own buttons.
import type { RoleCode } from '../roles';

/** The offices of the registry an order may be given to: each records what became of the orders given to it, and of no other. */
export const WRITTEN_ORDER_OFFICES = ['CLERK_REGISTRATION', 'CLERK_NOTIFICATION', 'CLERK_HEARING'] as const satisfies readonly RoleCode[];
export type WrittenOrderOffice = (typeof WRITTEN_ORDER_OFFICES)[number];

/** The ready texts offered, filled with the data of the file; the judge changes them as he wishes, or starts from nothing. */
export const WRITTEN_ORDER_TEMPLATES = ['BLANK', 'NOTIFY_PERSON', 'REGISTERED_MAIL', 'KEEP_BRIEF', 'CALL_FILE'] as const;
export type WrittenOrderTemplate = (typeof WRITTEN_ORDER_TEMPLATES)[number];

export const WRITTEN_ORDER_OUTCOMES = ['EXECUTED', 'IMPOSSIBLE'] as const;
export type WrittenOrderOutcome = (typeof WRITTEN_ORDER_OUTCOMES)[number];

export const WRITTEN_ORDER_TEXT_MAX = 5_000;

/** Whether an order given to this office waits for this role's record. */
export const writtenOrderAwaits = (order: { readonly office: string; readonly executed: boolean }, role: RoleCode): boolean => !order.executed && order.office === role;
