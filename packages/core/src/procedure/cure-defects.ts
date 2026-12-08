// «إنذار بتدارك البيانات» (art. 77; Phase 3, lot 4d): what the core decides of the warning, a
// human decision of the rapporteur (decision 95) prepared by scripts:
//   - the defects of the checklist it names (CURE_DEFECT_CODES): the statements art. 77 requires of
//     the application «تحت طائلة عدم القبول», and its signature («ينذر الطرف أو الوكيل أو المحامي
//     بتصحيح المسطرة»); the claims are read into its «موجزا لموضوع الدعوى» (decision 117). Not the
//     amount of a claim, which art. 77 does not list (it weighs on the fee and the jurisdiction), the
//     court fee (art. 619), the judicial agent (art. 605) nor a paper filing whose signature is read on
//     its original;
//   - whom it addresses by default: art. 77 lets the judge warn «كل طرف أو وكيله أو محاميه»; the
//     application is the claimant's act, and the penalty, inadmissibility, is his; so a defect of a
//     claimant's statements addresses that claimant, and a defect of the application as a whole, or
//     of the other side's statements in it, every claimant. The judge chooses otherwise at will;
//   - the days the judge fixes: art. 77 sets no bound («داخل أجل يحدده»). The bound here guards the
//     input only (a slip of the keyboard), «قيمة مؤقتة غير مؤكدة» (open question 78);
//   - the original channel of each addressee, from the law, never from anyone's choice (plan of lot
//     4, decision 5; memo row 45).
import type { FilingCheck, CheckCode } from '../filing/checks';

/** The defects of «الفحص الأولي» a warning to cure names (art. 77). */
export const CURE_DEFECT_CODES: readonly CheckCode[] = [
  'NO_DEFENDANT',
  'PARTY_QUALITY_MISSING',
  'PARTY_ADDRESS_MISSING',
  'PLAINTIFF_ID_MISSING',
  'AGENT_ADDRESS_MISSING',
  'LEGAL_REPRESENTATIVE_MISSING',
  'LEGAL_FORM_MISSING',
  'REGISTER_ADDRESS_MISSING',
  'PARTY_EMAIL_MISSING',
  'SUMMARY_MISSING',
  'NO_CLAIM',
  'APPLICATION_NOT_SIGNED',
];

/** The checks of the checklist a warning names, in their order. */
export function cureDefectChecks(checks: readonly FilingCheck[]): FilingCheck[] {
  return checks.filter((c) => CURE_DEFECT_CODES.includes(c.code));
}

/** The sides that file the application (an appellant is a claimant, lot 4c). */
const CLAIMANT_SIDES: readonly string[] = ['PLAINTIFF', 'APPELLANT'];

/**
 * The parties a warning addresses by default, in the order of the parties: the claimant whose
 * statement is missing; every claimant for any other defect the warning names; none when the
 * checklist names no defect (the judge chooses).
 */
export function cureDefectsAddressees(checks: readonly FilingCheck[], parties: readonly { readonly key: string; readonly side: string }[]): string[] {
  const claimants = parties.filter((p) => CLAIMANT_SIDES.includes(p.side)).map((p) => p.key);
  const chosen = new Set<string>();
  for (const c of cureDefectChecks(checks)) {
    if (c.partyKey !== null && claimants.includes(c.partyKey)) chosen.add(c.partyKey);
    else for (const key of claimants) chosen.add(key);
  }
  return parties.map((p) => p.key).filter((key) => chosen.has(key));
}

/** The days the judge may fix: whole days, from one to the bound (open question 78). */
export const CURE_DEFECTS_DAYS = { min: 1, max: 90 } as const;

export function cureDefectsDaysValid(days: number): boolean {
  return Number.isInteger(days) && days >= CURE_DEFECTS_DAYS.min && days <= CURE_DEFECTS_DAYS.max;
}

/** What the law reads of a party to know how it is served at first. */
export interface ServiceChannelParty {
  readonly counselUserIds: readonly string[];
  readonly litigantUserId: string | null;
  /** the litigant accepted electronic service (art. 627) */
  readonly eServiceAccepted: boolean;
  /** the institutional account of a public-law party */
  readonly organizationId: string | null;
  readonly publicEntityKind: string | null;
}

export type OriginalServiceChannel = 'COUNSEL_ACCOUNT' | 'LITIGANT_ACCOUNT' | 'INSTITUTION_ACCOUNT' | 'BAILIFF';

/**
 * The original channel of service of a party (plan of lot 4, decision 5): its counsel's electronic
 * account when represented (art. 78: his office is the domicile chosen for service; arts. 625 and
 * 629); the litigant's account when he accepted electronic service (art. 627); the institutional
 * account of an administration (art. 626), a public-law party linked to its organisation, save a
 * local authority (decision 106); otherwise the bailiff (art. 83). Only «الأمر بالتبليغ بطريقة أخرى»
 * orders another (decision 86).
 */
export function originalServiceChannel(party: ServiceChannelParty): OriginalServiceChannel {
  if (party.counselUserIds.length > 0) return 'COUNSEL_ACCOUNT';
  if (party.litigantUserId !== null && party.eServiceAccepted) return 'LITIGANT_ACCOUNT';
  // A public-law party alone has an institutional account (review of lot 4d, S-1).
  if (party.organizationId !== null && party.publicEntityKind !== null && party.publicEntityKind !== 'LOCAL_AUTHORITY') return 'INSTITUTION_ACCOUNT';
  return 'BAILIFF';
}
