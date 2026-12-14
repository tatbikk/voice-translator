// Demo data of Phase 3, lot 7: the space of the litigant and the space of public-law persons. Every person and body here
// is fictitious, named in the study's lettered manner (rule 11 of the prompt); every address is invented.

/**
 * The demo litigants who have verified nothing and accepted nothing, so that the owner can try «التحقق من البريد
 * الإلكتروني والهاتف» and «قبول التبليغ الإلكتروني»; each is linked to a natural party without counsel of a demo file, and
 * the browser's acceptance path uses one per project, since an acceptance is written once. The first is the defendant of
 * file 1188; the second is a guarantor added to file 1067 (a party the fixture of the file does not have).
 */
export const DEMO_NEW_LITIGANTS = [
  { account: 'litigant.verifying', file: 1188, party: 'السيد خاء زاي', add: null },
  {
    account: 'litigant.verifying.second',
    file: 1067,
    party: 'السيدة ثاء راء',
    add: { side: 'GUARANTOR' as const, quality: 'كفيلة متضامنة', address: 'الدار البيضاء، حي المثال، رقم 21', locality: 'casablanca' },
  },
] as const;

/** The sub-accounts of the demo administration, the first of which receives the files, and the staff member attached to it. */
export const DEMO_UNITS = [
  { name: 'المصلحة القانونية', kind: 'LEGAL_SERVICE' as const },
  { name: 'المديرية الجهوية', kind: 'REGIONAL_DIRECTORATE' as const },
] as const;
export const DEMO_UNIT_STAFF = { account: 'administration.litigation', unit: 'المصلحة القانونية' } as const;

/**
 * The demo files the administration is a party to (art. 626): a party added to a file of the demo, against it (the
 * defendant of 1103) and for it (a plaintiff of 1150), both allocated to the legal service.
 */
export const DEMO_ADMINISTRATION_PARTIES = [
  { file: 1103, side: 'DEFENDANT' as const, quality: 'مدعى عليها' },
  { file: 1150, side: 'PLAINTIFF' as const, quality: 'مدعية' },
] as const;
export const DEMO_ADMINISTRATION_PARTY = {
  name: 'الإدارة العمومية النموذجية',
  address: 'الرباط، مقر الإدارة النموذجية، رقم 1',
  locality: 'rabat',
} as const;
