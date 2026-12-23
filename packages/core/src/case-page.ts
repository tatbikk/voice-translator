// What the case page shows each role (review P1-S-14, IR-54; decision 93). The
// interface book («العناصر المشتركة») gives the page one structure in every
// space: the header, then eight tabs, «الخط الزمني»، «الوثائق»، «الأطراف»،
// «الطلبات»، «التبليغات»، «الآجال»، «الأداءات»، «المقررات»; and «ما يظهر من
// التبويبات وما يتاح من الأزرار يختلف باختلاف صفة المستعمل». This table is that
// variation, in one place a legal reviewer reads: for each role that may open a
// file (CASE_VIEW_HOLDERS), the tabs it sees and whose restricted fields it
// reads. What a tab holds is filtered further by the other rules of the core:
// documents (documentVisible), the notes of the registry (readsRegistryNotes),
// the deliberation.
//
// The book names no tab hidden from a role that may open the file, and the
// interfaces of the litigant and of the public administration name the services
// they receive, the documents, the payment and the copies: every row holds the
// eight tabs today, and the ninth below. What varies is whose identity number and electronic contacts
// a role reads: the court's side, the prosecution and counsel read every party's;
// a litigant reads those of the party it is, by its account, and a public
// administration those of the party that is its organization (IR-54).
import type { RoleCode } from './roles';
import type { UserSubject } from './subject';

// The conception (line 164) adds a ninth: from the list of his files the lawyer
// opens a page that shows «كافة الإجراءات المتخذة وجميع الإشعارات الموجهة إليه
// والخاصة بالملف المعني». «الإشعارات» holds the viewer's own notifications about
// the file, so every row holds it.
export const CASE_TABS = ['timeline', 'documents', 'parties', 'claims', 'services', 'deadlines', 'payments', 'decisions', 'notifications'] as const;
export type CaseTab = (typeof CASE_TABS)[number];

/** The fields of a party not every viewer reads: the identity or register number, the e-mail address and the phone. */
export const RESTRICTED_PARTY_FIELDS = ['ID_NUMBER', 'PRIVATE_CONTACTS'] as const;
export type RestrictedPartyField = (typeof RESTRICTED_PARTY_FIELDS)[number];

export interface CasePageRow {
  readonly tabs: readonly CaseTab[];
  /** whose restricted fields the role reads: every party's, or those of the party it is */
  readonly restrictedFields: 'EVERY_PARTY' | 'OWN_PARTY';
}

const COURT: CasePageRow = { tabs: CASE_TABS, restrictedFields: 'EVERY_PARTY' };
const PARTY: CasePageRow = { tabs: CASE_TABS, restrictedFields: 'OWN_PARTY' };

export const CASE_PAGE: Readonly<Partial<Record<RoleCode, CasePageRow>>> = {
  // The court's side: the judges in their relation with the file, its court's president and staff.
  JUDGE_RAPPORTEUR: COURT,
  JUDGE_IN_CHARGE: COURT,
  COUNSELLOR_RAPPORTEUR: COURT,
  PANEL_PRESIDENT: COURT,
  PANEL_MEMBER: COURT,
  COURT_PRESIDENT: COURT,
  ENFORCEMENT_JUDGE: COURT,
  CLERK_REGISTRATION: COURT,
  CLERK_CASHIER: COURT,
  CLERK_NOTIFICATION: COURT,
  CLERK_HEARING: COURT,
  CLERK_COPIES_ENFORCEMENT: COURT,
  CHIEF_CLERK: COURT,
  // The prosecution and the royal commissioner, in a file referred to them.
  PUBLIC_PROSECUTOR: COURT,
  ROYAL_COMMISSIONER: COURT,
  // Counsel of a party of the file.
  LAWYER: COURT,
  // The assistant of a counsel (lot 4ي; س28): what the file shows, never a party's identity number nor its private contacts.
  LAWYER_ASSISTANT: PARTY,
  // The parties themselves: a litigant by its account, a public administration by its organization.
  LITIGANT: PARTY,
  PUBLIC_ADMIN_SUPERVISOR: PARTY,
  PUBLIC_ADMIN_LITIGATION: PARTY,
  STATE_JUDICIAL_AGENT: PARTY,
};

/** The tabs of the case page the subject sees; none for a role that may not open a file. */
export function caseTabsFor(subject: UserSubject): readonly CaseTab[] {
  return CASE_PAGE[subject.role]?.tabs ?? [];
}

/** Whether the subject is that party: the litigant by its account, the administration by its organization. */
export function isOwnParty(subject: UserSubject, party: { readonly litigantUserId: string | null; readonly organizationId: string | null }): boolean {
  if (party.litigantUserId !== null && party.litigantUserId === subject.userId) return true;
  return subject.organizationId !== null && party.organizationId === subject.organizationId;
}

/** The restricted fields of a party the subject reads (review P1-S-14, IR-54). */
export function partyFieldsFor(
  subject: UserSubject,
  party: { readonly litigantUserId: string | null; readonly organizationId: string | null },
): readonly RestrictedPartyField[] {
  const row = CASE_PAGE[subject.role];
  if (!row) return [];
  return row.restrictedFields === 'EVERY_PARTY' || isOwnParty(subject, party) ? RESTRICTED_PARTY_FIELDS : [];
}
