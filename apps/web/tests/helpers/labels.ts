// Every Arabic (and fr/zgh) label the end-to-end tests rely on, in one place,
// with the source of its wording, so that the author of the interface can
// align with it (or ask for a change here) in a single file.
//
// Sources:
//   contract  docs/phases/phase-0-contract.md (§4.1 role labels, §7 page titles, dashboard, top bar, §8 statuses)
//   plan      docs/phases/phase-0.md
//   study     docs/study.md («دفتر الواجهات»، «العناصر المشتركة»)
//   prompt    docs/build-prompt.md
//   proposed  no reference gives the wording: chosen on the study's model
//             (formal, impersonal); the interface may differ, then this file changes.
// Patterns are regular expressions where a small variation (a colon, a
// trailing mark of a required field) must not matter.

/** Page titles (contract §7, "Title (from the study/prompt)"); each page carries it in <title> and the <h1>. */
export const PAGE_TITLES = {
  access: 'كلمة عبور الزوار', // contract §7
  home: 'صفحة الاستقبال', // contract §7 (document title; the <h1> may be the wordmark)
  track: 'تتبع الملف', // contract §7, prompt
  hearings: 'جدول الجلسات', // contract §7, prompt
  environment: 'مكونات بيئة العرض', // contract §7, prompt rule 9
  login: 'الدخول', // contract §7, study «الدخول واختيار الصفة»
  loginConfirm: 'وسيلة التأكيد الثانية', // contract §7, study «وسيلة تأكيد ثانية»
  loginRole: 'اختيار الصفة', // contract §7, study
  activate: 'تفعيل الحساب', // contract §7
  dashboard: 'لوحة البداية', // contract §7, study
  office: 'حساب المكتب', // screens.office; study, «من حساب مكتبه»
  calculator: 'الآلة الحاسبة', // screens.cases-:caseId-calculator; conception, line 355
  deadlines: 'تقويم الآجال', // screens.deadlines; conception, line 177
  notifications: 'الإشعارات', // contract §7
  account: 'الحساب الشخصي', // contract §7, study (fifth element of the top bar)
  reauth: 'إعادة التحقق من الهوية', // contract §7
  adminAccounts: 'الحسابات', // contract §7
  adminAccountsNew: 'إنشاء حساب', // contract §7
  adminAccount: 'الحساب',
  demoOutbox: 'صندوق الرسائل الصادرة', // contract §7, prompt
  caseFile: 'صفحة الملف', // study «العناصر المشتركة» (Phase 1)
  // Phase 2 (docs/phases/phase-2.md)
  filings: 'مشاريع الإيداع', // proposed: the lawyer's saved drafts, with «دعوى جديدة»
  filing: 'دعوى جديدة', // study «واجهة المحامي»: the path «دعوى جديدة»
  receipt: 'وصل الإيداع', // study «المرحلة الأولى»
  payment: 'أداء (محاكاة)', // prompt, «الأداء»
  registry: 'مكتب التقييد', // study «واجهة كتابة الضبط», glossary roles.CLERK_REGISTRATION
  cashier: 'الصندوق', // study «واجهة كتابة الضبط»
  receipts: 'سجل الوصولات', // conception, line 191
  cases: 'لائحة الملفات', // study «واجهة المحامي»: «جلسات الأسبوع ولائحة الملفات»
  // Phase 3 (docs/phases/phase-3.md, lot 3)
  assignment: 'تعيين القاضي المقرر', // the conception, president's interface: «تعيين القاضي المقرر أو المكلف بالقضية»
  distribution: 'قواعد التوزيع', // study, «شاشة قواعد التوزيع»
  courtFiles: 'الملفات الرائجة بالمحكمة', // the conception, president's interface: «الولوج إلى جميع الملفات الرائجة بالمحكمة»
  // Phase 3, lot 4هـ: study, «جدول الجلسة. يولد النظام جدول كل جلسة من الملفات المدرجة فيها، ويبلغه إلى النيابة العامة»
  hearingRoll: 'جدول الجلسة',
  // Phase 5, lot 5أ: «جدول الجلسة» of one hearing, and «ورقة الجلسة» (conception, line 73).
  hearingDay: 'جدول الجلسة',
  hearingSheet: 'ورقة الجلسة',
  // Phase 3, شطر 5أ: study, «ويتلقى مكتب التبليغ في خانة «طيات جاهزة» ما أمر القاضي بتبليغه»
  serviceOffice: 'مكتب التبليغ',
  // Phase 3, شطر 6أ: conception, «واجهة المفوض القضائي»: «صندوق الطيات المسندة»
  bailiffBox: 'صندوق الطيات المسندة',
  // Phase 3, lot «سجل الأعطال والشهادة الورقية»: conception, line 291 («ليتحقق منها القاضي وفق المادة 639»)
  adminOutages: 'سجل الأعطال',
  adminAiSettings: 'إعدادات الذكاء الاصطناعي',
  outageFiles: 'ملفات صادف يومها الأخير عطبا',
  institution: 'فضاء الإدارات والمؤسسات والجماعات الترابية',
  // Phase 4, lot 4ب: the lawyer's search of a file and his appearance, and the brief editor
  findCase: 'الدخول إلى ملف',
  briefNew: 'إيداع مذكرة',
  // Phase 4, lot 4هـ: study, «واجهة الخبير»: «فضاء الخبير»
  expert: 'فضاء الخبير',
  expertMission: 'مهمة الخبرة',
  expertMinutesForm: 'نموذج محضر الخبرة',
} as const;

/** The path «دعوى جديدة» (study «واجهة المحامي» and «المرحلة الأولى»; prompt «الأداء»). */
export const FILING = {
  newCase: 'دعوى جديدة', // study
  // The six screens of the electronic filing: «فحص المقال» and the signature before «أداء الرسوم القضائية» (decision 120)
  steps: ['نوع القضية والمحكمة', 'المقال', 'بطاقة الدعوى', 'المستندات', 'فحص المقال والتوقيع', 'الرسم القضائي'] as const, // study, the six screens (proposed short titles)
  // The paper filing keeps its order: the counter payment, then the clerk's authentication (decisions 59 and 60)
  paperSteps: ['نوع القضية والمحكمة', 'المقال', 'بطاقة الدعوى', 'المستندات', 'الرسم القضائي', 'التوقيع والإيداع'] as const,
  demoNotice: /لا ترفعوا وثائق حقيقية/, // prompt rule 11
  caseType: 'نوع القضية', // study
  defendantLocality: 'موطن المدعى عليه', // study («تسأل المنصة عن نوع القضية وعن المدعى عليه»)
  suggestedCourt: 'المحكمة المقترحة', // study
  court: 'المحكمة', // study
  uploadFile: 'تحميل ملف', // study
  pasteText: 'لصق النص', // study
  applicationMode: 'طريقة تقديم المقال', // proposed
  applicationPreferred: /بلصق نصه أو بتحميل وثيقة معالج نصوص، وهما المفضلان/, // the conception, lines 117, 153 and 161
  applicationPdfAsIs: /المستند المحمول يودع كما هو دون أن تستخرج منه فقرات/, // what is built: paragraphs come from pasted text or a Word document only
  applicationText: 'نص المقال', // proposed
  fixedCopyReady: /النسخة الثابتة جاهزة/, // proposed (study: «نسخة ثابتة غير قابلة للتعديل»)
  conforms: 'مطابق للمقال', // study
  lookupRegister: 'جلب البيانات من السجل التجاري', // proposed (study: «جلب بيانات الشركة المدعى عليها من السجل التجاري»)
  registerNumber: 'رقم التقييد في السجل التجاري', // proposed
  idNumber: 'رقم البطاقة الوطنية للتعريف الإلكترونية أو ما يقوم مقامها', // filing.card.idNumber
  simulatedSource: 'مصدر محاكى', // prompt, «السجلات ومنصة البيانات»
  addParty: 'إضافة طرف', // proposed
  addClaim: 'إضافة طلب', // proposed
  addExhibit: 'إضافة مستند', // proposed
  natures: { ORIGINAL: 'أصلية', CERTIFIED_COPY: 'نسخة مطابقة للأصل', PHOTOCOPY: 'صورة شمسية' } as const, // study, art. 631
  next: 'التالي', // proposed
  save: 'حفظ', // proposed
  pay: 'أداء الرسوم القضائية', // the conception, line 153: «زر أداء الرسوم القضائية» (decision 120)
  registersOnSuccess: /عند نجاح الأداء يقيد الملف في سجل المحكمة في الحين/, // decision 120: no second step
  registered: 'قيد الملف في سجل المحكمة.', // decision 120
  filingReceipt: 'وصل الإيداع', // art. 628; study
  uncertain: 'قيمة مؤقتة غير مؤكدة', // prompt rule 5
  succeed: 'نجاح الأداء', // prompt
  fail: 'فشل الأداء', // prompt
  cancel: 'إلغاء', // prompt
  paymentReceipt: 'وصل الأداء', // proposed (art. 628: «بوصل يتضمن تاريخ وساعة الإجراء»)
  backToDraft: 'العودة إلى مشروع الإيداع', // proposed
  checks: 'فحص المقال', // conception, «الفحص القبلي للمقال قبل إيداعه»; decision 99
  bailiff: 'المفوض القضائي', // study, art. 87
  signingSecret: 'الرمز السري للتوقيع', // Phase 1 signature service
  signAndFile: 'التوقيع والإيداع', // study
  paperFile: 'المصادقة على البطاقة وتسليم الوصل', // proposed (study: «ويصادق الموظف على البطاقة بحضور المودع، ويسلمه الوصل»)
  pages: 'عدد الصفحات', // study
  originalLocation: 'مكان حفظ الأصل', // study
  // Decision 120, lot 3: the litigant who files for himself
  selfFiling: 'ما يجوز لكم إيداعه دون محام', // proposed (Law 66.23, art. 38; Law 58.25, art. 96)
  selfPlaintiff: 'أنا هذا المدعي، وأودع المقال لنفسي', // proposed
  eServiceDeclaration: /أصرح بقبول تبليغي جميع مساطر وإجراءات الدعوى/, // art. 627
  // Decision 134: the court select groups the first-instance courts of the judicial map (law 38.15, art. 1)
  courtGroups: ['المحاكم الابتدائية', 'المحاكم الابتدائية التجارية', 'المحاكم الابتدائية الإدارية'],
  courtFilter: 'تصفية قائمة المحاكم', // proposed
  courtFilterCount: /عدد المحاكم المعروضة/, // proposed: filing.court.filterCount, read out as the list narrows
  // The review of decision 120 (C115-03, C115-08)
  eServiceEffects: /ما يترتب على هذا التصريح/, // conception: the declaration «تبين ما يترتب عليه»
  notSigned: /لا يفتح الأداء قبل التوقيع على المقال/, // decision 120: the signature before «أداء الرسوم القضائية»
  lawyerRequired: 'يلزم المحامي في هذه القضية', // Law 66.23, art. 38
  filingsNav: 'مشاريع الإيداع', // the top bar's entry
  stepsNav: 'شاشات الإيداع', // filing.steps.label
  mainNav: 'القائمة الرئيسية', // shell.nav.main
} as const;

/** The registry office, the cashier and the prosecution (study «دفتر الواجهات»). */
export const OFFICES = {
  incoming: 'الملفات الواردة', // study
  stamp: 'تأشير', // study
  reclassify: 'تصحيح التصنيف', // study; removed by decision 120, its absence is checked
  noteToJudge: 'ملاحظة إلى القاضي', // study
  paperFiling: 'إيداع ورقي', // study
  caseCard: 'بطاقة الدعوى', // study
  incomingPayments: 'الأداءات الواردة', // study («لائحة الأداءات الواردة ومطابقتها للطلبات»)
  deposits: 'المبالغ المودعة على ذمة إجراءات التحقيق', // study
  paymentMatches: 'مطابق للرسم المحتسب', // proposed (the match the study asks for: «ومطابقتها للطلبات»)
  referrals: 'الإحالات', // study («تعرض لوحة البداية الإحالات»)
  principalParty: 'قضايا تكون فيها طرفا أصليا', // study
  communication: 'قضايا تبلغ إليها عملا بالمادة 20', // study
  viewCase: 'الاطلاع على الملف', // study
  conclusions: 'إيداع مستنتجات كتابية', // study
} as const;

/** The pages of a list (independent review IR-11, decision 75). */
export const LISTS = {
  next: 'الصفحة الموالية', // proposed
  previous: 'الصفحة السابقة', // proposed
} as const;

export const WORDMARK = 'منصة المحكمة الرقمية'; // prompt rule 10, contract §7

/** Dashboard (contract §7, study «العناصر المشتركة», prompt «لغة الواجهة»). */
export const DASHBOARD = {
  boxes: ['ينتظر إجراء مني', 'آجال تقترب', 'جديد منذ آخر دخول'] as const, // study, contract §7
  emptyAwaiting: 'لا يوجد إجراء في انتظاركم.', // contract §7 (prompt: «لا يوجد إجراء في انتظاركم»)
} as const;

/** The case page (study «العناصر المشتركة», interface book). */
/** Station 3 (Phase 3, lot 3): the conception's names for the two buttons, the study's for the change. */
export const ASSIGNMENT = {
  nav: 'تعيين القاضي المقرر', // the conception, president's interface
  distributionNav: 'قواعد التوزيع', // study, «شاشة قواعد التوزيع»
  filesNav: 'الملفات الرائجة', // the conception, «الولوج إلى جميع الملفات الرائجة بالمحكمة»
  confirm: 'تعيين', // the conception: «زر التعيين»
  other: 'تغيير', // the conception: «زر تغيير»
  change: 'تغيير القاضي المقرر', // study, case page
  judge: 'القاضي المقرر',
  reason: 'التعليل', // the conception: «خانة لكتابة التعليل»
  secret: 'الرمز السري للتوقيع',
  ok: 'تأكيد',
  windowLines: ['ما يترتب على الإجراء', 'من يبلغ به', 'السند'], // rule 1 of the prompt
  wrongSecret: 'تعذر التوقيع: الرمز السري غير صحيح.',
  delegations: 'تفويض النيابة في التعيين',
  mainNav: 'القائمة الرئيسية', // the top bar's entries (shell.nav.main)
  menu: 'القائمة', // the button that opens them on a phone
} as const;

/** «مكتب التبليغ» in the browser (Phase 3, شطر 5أ): the study's names (study, «واجهة كتابة الضبط»). */
export const SERVICE_OFFICE = {
  office: 'مكتب التبليغ',
  ready: 'طيات جاهزة',
  tracking: 'لوحة التتبع',
  dispatch: 'تنفيذ', // study: «وينفذه بزر «تنفيذ»»
  dispatched: 'موزع على القناة', // case.services.status.DISPATCHED
  served: 'تم التبليغ', // case.services.status.SERVED: an electronic envelope is served by its deposit (شطر 5د)
} as const;

/** The bailiff's designation and his box (Phase 3, شطر 6أ; art. 87): the conception's names, «واجهة المفوض القضائي». */
export const BAILIFF = {
  box: 'صندوق الطيات المسندة', // conception, «واجهة المفوض القضائي»
  designate: 'تعيين المفوض القضائي', // conception, line 185; glossary
  accept: 'قبول الطي', // conception, line 297
  decline: 'الاعتذار عن الطي', // conception, line 297
  start: 'بدء الإنجاز', // conception, line 297
  lastDay: 'آخر يوم للتبليغ', // conception, «تنبيه الأجل الفاصل عن الجلسة»
  copy: 'النسخة المطبوعة للطي',
  summons: 'استدعاء', // conception: «نوع كل طي (استدعاء، إنذار، تنفيذ)»
  waitingAccept: 'موزع، في انتظار قبولكم',
  accepted: 'مقبول، في انتظار بدء الإنجاز',
  inProgress: 'قيد الإنجاز',
  reasonTitle: 'سبب الاعتذار',
  reasonChosen: 'عذر', // bailiff.declineReason.UNAVAILABLE
  reasonMissing: 'اختاروا سبب الاعتذار قبل التأكيد.',
  empty: 'لا طي مسند إليكم الآن.',
  awaiting: 'ينتظر إجراء مني', // dashboard box
  bailiffField: 'المفوض القضائي',
  designateMissing: 'اختاروا مفوضا قضائيا من الدليل.',
  confirm: 'تأكيد',
} as const;

/** The bailiff's certificate of delivery in the browser (Phase 3, شطر 6ب; arts. 84 to 86): the messages' names (bailiff.certificate.*, serviceOffice.paper.*). */
export const CERTIFICATE = {
  open: 'إيداع شهادة التسليم', // bailiff.certificate.open
  file: 'صورة الشهادة', // bailiff.certificate.file
  occurredAt: 'تاريخ الإجراء وساعته', // bailiff.certificate.occurredAt
  note: 'الملاحظة المدونة في الشهادة', // bailiff.certificate.note
  noteMissing: 'أدخلوا الملاحظة المدونة في الشهادة، في حدود 1000 حرف.', // bailiff.certificate.missing.note
  fileMissing: 'ضموا صورة الشهادة.', // bailiff.certificate.missing.file
  secret: 'الرمز السري للتوقيع', // case.act.secret
  sign: 'إيداع الشهادة', // bailiff.certificate.sign
  warning: 'تنبيه المادة 84: الطرف جماعة ترابية', // bailiff.localAuthority.title
  effect: 'تودع صورة شهادة التسليم', // actions.envelope.certificate.file.effect
  notification: 'صورة شهادة التسليم', // notifications.bailiff.certificate
  // The rapporteur's section (case.certificates.*) and its acts (actions.case.certificate.assess.*)
  assessTitle: 'شهادات تنتظر ترتيب أثرها',
  assessOccurredAt: 'التاريخ الذي تقرؤونه في الشهادة وساعته',
  assessOpen: 'فتح صورة الشهادة',
  assessServed: 'ثبوت التسليم',
  assessEffect: 'يثبت تبليغ الطرف',
} as const;

/** The electronic deposit and its receipt notice in the browser (Phase 3, شطر 5د; art. 629): the glossary's and the messages' names. */
export const DEPOSIT = {
  legalNotification: 'تبليغ قانوني', // notifications.case.deposited.summons
  summons: 'استدعاء', // documents.title.summons: the summons and its printed copy bear this title
  receiptNotice: 'الإشعار بالتوصل', // case.services.proof.RECEIPT_NOTICE
  appearanceLimit: 'أجل الحضور', // case.deadlines.rule.APPEARANCE_*
  provisional: 'قيمة مؤقتة غير مؤكدة', // common.provisionalValue
  documentsTab: 'الوثائق',
  deadlinesTab: 'الآجال',
  notificationsTab: 'الإشعارات',
} as const;

/** The acceptance path of the model case (Phase 3, lot 8; tests/acceptance/model-case-service.md): the names the screens give. */
export const MODEL_PATH = {
  note: 'سلمت الطي إلى من وجدته بالعنوان', // the bailiff's note on the certificate (demo text)
  changeReason: 'تخصص القاضي في منازعات التوريد التجاري المعروضة على الهيئة التجارية الأولى', // the president's reason (demo text)
  plaintiff: 'شركة ألف للتوريدات',
  baa: 'شركة باء للصناعة',
  jim: 'السيد جيم',
  reissue: 'إعادة الاستدعاء', // actions.case.summons.reissue.label
  assessAt: 'التاريخ الذي تقرؤونه في الشهادة وساعته', // case.certificates.occurredAt
  assessGround: 'سبب تعذر التبليغ', // case.certificates.ground
  groundMoved: 'انتقل من العنوان', // case.certificates.ground.MOVED
  assessServed: /ثبوت التسليم/, // actions.case.certificate.assess.served.label
  assessFailed: /تعذر التبليغ/, // actions.case.certificate.assess.failed.label
  boardTexts: ['الحساب الإلكتروني', 'المفوض القضائي', 'تعذر التبليغ (انتقل من العنوان)', 'شهادة التسليم'], // case.services.channel.*, status.FAILED_MOVED, proof.CERTIFICATE
} as const;

/** «سجل الوصولات» (Phase 3, lot 8; conception, line 191): receipts.* and shell.nav.receipts. */
export const RECEIPTS = {
  nav: 'سجل الوصولات',
  filing: 'وصل الإيداع', // receipts.kind.FILING_RECEIPT
  payment: 'وصل الأداء', // receipts.kind.PAYMENT_RECEIPT
  notice: 'الإشعار بالتوصل', // receipts.kind.RECEIPT_NOTICE
  open: 'فتح الوثيقة',
  prevails: 'والعبرة بما سجلته المنصة',
} as const;

/** The account's lifecycle at the administrator's (Phase 3, شطر 5ب; decision 130). */
export const ACCOUNT_LIFECYCLE = {
  accounts: 'الحسابات',
  account: 'الحساب',
  disable: 'تعطيل الحساب',
  enable: 'إعادة تفعيل الحساب',
  revoke: 'سحب الصفة',
  standing: 'تغيير وضعية المحامي',
  newStanding: 'الوضعية الجديدة',
  reason: 'السبب',
  reference: 'مرجع الطلب',
  suspended: 'موقوف',
  barDecision: 'مقرر هيئة المحامين',
  endOfDuties: 'انتهاء المهام',
  errorCorrection: 'تصحيح خطأ',
  suspendedState: 'وضعية المحامي: موقوف',
  disabledState: 'معطل، والسبب: انتهاء المهام.',
  activeState: 'مفعل',
  ok: 'تأكيد',
} as const;

/** Station 4 at the rapporteur's, in the browser (Phase 3, lot 4ز): the conception's and the study's names. */
export const RAPPORTEUR_PATH = {
  newFiles: 'ملفات جديدة', // the conception, line 345
  notOpened: 'لم يفتح بعد', // the conception, line 345
  open: 'فتح الملف', // lot 4b
  review: 'الفحص الأولي', // the conception, «الفحص الأولي»
  cure: 'إنذار بتصحيح المسطرة', // the owner's decision of 8 December 2026 (decision 124; arts. 11 and 77)
  conditionsGround: 'إثبات توفر شروط الدعوى', // decision 124, the ground of art. 11
  capacity: 'الصفة', // art. 11
  days: 'الأجل بالأيام',
  hearingSet: 'تعيين الجلسة', // study
  proposed: 'مقترحة', // lot 4هـ
  summons: 'استدعاء الأطراف وتبليغ المقال الافتتاحي', // study
  referral: 'إحالة على النيابة العامة', // study, art. 19 (IR-13)
  referralReason: 'تعليل الإحالة', // lot 4ز (the act is reasoned)
  hearingRoll: 'جدول الجلسة', // the plan, «جدول الجلسة» (art. 90)
  servicesTab: 'التبليغات', // study, the case page's tabs
  ready: 'جاهز للتوزيع', // case.services.status.READY
  noEnvelope: 'لم يوجه في هذا الملف طي بعد.', // case.services.empty
  secret: 'الرمز السري للتوقيع',
  ok: 'تأكيد',
} as const;

/** The acts of impossible service on the case page (Phase 3, lot 6ج; art. 86): case.serviceFailure.* and actions.case.*. */
export const SERVICE_FAILURE = {
  title: 'الأطراف الذين تعذر تبليغهم',
  lookup: 'الاستعلام عن العنوان', // actions.case.address.lookup.label
  minutes: 'تحرير محضر تعذر التبليغ', // actions.case.service.failure-minutes.label
  exhausted: 'إثبات استنفاد إجراءات التبليغ', // actions.case.service.exhausted.label
  notYet: 'لم يستعلم بعد عن عنوانه.',
  found: 'فورد عنوان من قاعدة المعطيات المتعلقة بالبطاقة الوطنية للتعريف الإلكترونية (مصدر محاكى)',
  minutesDone: 'حرر محضر تعذر التبليغ.',
  secret: 'الرمز السري للتوقيع',
  ok: 'تأكيد',
} as const;

export const CASE_PAGE = {
  tabs: ['الخط الزمني', 'الوثائق', 'الأطراف', 'الطلبات', 'التبليغات', 'الآجال', 'الأداءات', 'المقررات', 'الإشعارات'] as const, // study, the eight tabs, and «الإشعارات» of the conception (line 164; decision 119)
  actionsTitle: 'شريط الإجراءات', // study «شريط للإجراءات», glossary case.actionBar
  dispatch: 'تنفيذ', // study, «واجهة كتابة الضبط» (envelopes ready)
  challengeDeadline: 'أجل طلب تجريح الخبير', // case.deadlines.rule.EXPERT_CHALLENGE
  download: 'تنزيل', // linguistic review P1-L-02
} as const;

/** Top bar (contract §7). */
export const TOP_BAR = {
  logoSlot: 'موضع الشعار الرسمي', // prompt rule 10, contract §7
  demoIndicator: 'بيئة العرض', // prompt rule 9, contract §7
  notifications: /الإشعارات/, // contract §7 (bell); accessible name proposed
  language: /اللغة|اختيار اللغة/, // study «اختيار اللغة»; accessible name proposed
  readingEase: /تيسير القراءة/, // plan «أداة تيسير القراءة (حجم الخط والتباين)»
  readingLarger: /تكبير الخط|خط أكبر|حجم الخط/, // proposed (plan: «حجم الخط»)
  account: /الحساب الشخصي/, // study «الحساب الشخصي», contract §7 (account menu)
  logout: /الخروج|تسجيل الخروج/, // proposed
} as const;

/** Language names in the switcher, each in its own language (proposed). */
export const LANGUAGES = {
  ar: /العربية/,
  fr: /Français/i,
  zgh: /ⵜⴰⵎⴰⵣⵉⵖⵜ|Tamazight/i,
} as const;

/** The one-line notice that the translation is partial, in the selected language (contract §7; wording proposed). */
export const PARTIAL_TRANSLATION_NOTICE = {
  fr: /traduction/i,
} as const;

/** Forms (field names follow the API bodies of contract §6; wording proposed unless stated). */
export const FORMS = {
  demo: { switcher: 'مبدل الحسابات', switch: 'الانتقال إلى الحساب' },
  access: {
    passphrase: /كلمة (ال)?عبور/, // prompt «كلمة عبور واحدة للزوار»; glossary «كلمة عبور الزوار»
    submit: /متابعة|دخول/, // proposed
  },
  login: {
    email: /البريد الإلكتروني/, // prompt «يدخل المستعمل ببريده»
    password: /كلمة السر/, // prompt «وكلمة سره»
    submit: /^الدخول$|^دخول$/, // study «الدخول»
  },
  confirm: {
    code: /رمز التأكيد|الرمز/, // prompt «رمز من ستة أرقام»
    // exact: the page also has «إعادة إرسال رمز التأكيد»
    submit: /^تأكيد الدخول$|^تأكيد$/,
  },
  role: {
    submit: /متابعة|اختيار|تأكيد/, // proposed (when the role is chosen by a radio button)
  },
  reauth: {
    password: /كلمة السر/,
    submit: /تأكيد|إعادة التحقق/, // proposed
  },
  track: {
    court: /المحكمة/, // prompt «واختيار المحكمة»
    number: /رقم الملف|الرقم/, // prompt «رقم الملف ورمزه وسنته»
    code: /الرمز/,
    year: /السنة/,
    submit: /بحث|تتبع/, // proposed
  },
  hearings: {
    court: /المحكمة/,
    date: /التاريخ|اليوم/, // proposed
    submit: /عرض|بحث/, // proposed
    chooseCourt: /يرجى اختيار المحكمة/, // hearings.chooseCourt: the page opens with no court chosen (decision 134, review F3-R-13)
  },
  account: {
    fullName: /الاسم الكامل|الاسم/, // contract §6 body «fullName»
    email: /البريد الإلكتروني/,
    phone: /الهاتف/,
    role: /الصفة/, // study «الصفة»
    court: /المحكمة/,
    requestReference: /مرجع الطلب/, // memo row 10 «مرجع الطلب الموثق»
    submit: 'إنشاء حساب', // contract §7: «إنشاء حساب» submit opens the confirmation
    confirm: /تأكيد/, // proposed: the button that confirms inside the dialog
    cancel: /إلغاء|رجوع/, // proposed
  },
} as const;

/** Role labels (contract §4.1, values of roles.json from the study). */
export const ROLE_LABELS: Record<string, string> = {
  LAWYER: 'المحامي',
  LAWYER_ASSISTANT: 'مساعد مكتب المحاماة',
  CLERK_REGISTRATION: 'مكتب التقييد',
  CLERK_CASHIER: 'صندوق المحكمة',
  CLERK_NOTIFICATION: 'مكتب التبليغ',
  CLERK_HEARING: 'كاتب الجلسة',
  CLERK_COPIES_ENFORCEMENT: 'مكتب النسخ والتنفيذ',
  CHIEF_CLERK: 'رئيس كتابة الضبط',
  COURT_PRESIDENT: 'رئيس المحكمة',
  COURT_PRESIDENT_APPEAL: 'الرئيس الأول',
  JUDGE_RAPPORTEUR: 'القاضي المقرر',
  JUDGE_IN_CHARGE: 'القاضي المكلف بالقضية',
  COUNSELLOR_RAPPORTEUR: 'المستشار المقرر',
  PANEL_PRESIDENT: 'رئيس الهيئة',
  PANEL_MEMBER: 'عضو الهيئة',
  PUBLIC_PROSECUTOR: 'النيابة العامة',
  ROYAL_COMMISSIONER: 'المفوض الملكي للدفاع عن القانون والحق',
  BAILIFF: 'المفوض القضائي',
  EXPERT: 'الخبير',
  ENFORCEMENT_JUDGE: 'قاضي التنفيذ',
  LITIGANT: 'المتقاضي',
  PUBLIC_ADMIN_SUPERVISOR: 'المسؤول عن الحساب المؤسسي',
  PUBLIC_ADMIN_LITIGATION: 'موظف مصلحة المنازعات',
  STATE_JUDICIAL_AGENT: 'الوكيل القضائي للمملكة',
  GARNISHEE_BANK: 'البنك المحجوز لديه',
  SYSTEM_ADMIN: 'مدبر النظام',
  RULES_LEGAL_VALIDATOR: 'المختص القانوني المصادق على القواعد',
};

/** Case statuses (contract §8). */
export const STATUS_LABELS: Record<string, string> = {
  FILED: 'مودع',
  REGISTERED: 'مقيد', // the law's term prevails over the contract's «مسجل» (docs/decisions.md, decision 21)
  RAPPORTEUR_ASSIGNED: 'معين مقرره',
  IN_NOTIFICATION: 'في التبليغ',
  IN_PREPARATION: 'في التجهيز',
  IN_EXPERTISE: 'في الخبرة',
  READY: 'جاهز',
  IN_DELIBERATION: 'في المداولة',
  JUDGMENT_ISSUED: 'صدر الحكم',
  UNDER_APPEAL: 'مطعون فيه',
  IN_ENFORCEMENT: 'في التنفيذ',
  CLOSED: 'منته',
};

/** Text that only the administration pages show (to prove a 404 page leaks none of it). */
export const ADMIN_ONLY_TEXT = [PAGE_TITLES.adminAccounts, PAGE_TITLES.adminAccountsNew, 'مرجع الطلب'] as const;

/** The landmark of the demo tools bar (contract §9: "its own landmark aria-label"; wording proposed). */
export const DEMO_BAR = /أدوات العرض/;

/** The 26 roles of contract §4.1 (the e2e suite does not import the core). */
export const ROLE_CODES_E2E: readonly string[] = Object.keys(ROLE_LABELS).filter((code) => code !== 'COURT_PRESIDENT_APPEAL');

/** The language control, whatever the current language (fr «Langue», zgh «ⵜⵓⵜⵍⴰⵢⵜ»: proposed). */
export const LANGUAGE_CONTROL = /اللغة|Langue|ⵜⵓⵜⵍⴰⵢⵜ/i;

/** Phase 3, lot 7: the litigant's space of the account (art. 627), as the person reads it. */
export const LITIGANT_SPACE = {
  verify: 'التحقق من البريد الإلكتروني والهاتف',
  accept: 'قبول التبليغ الإلكتروني',
  change: 'تغيير العنوان أو الهاتف',
  email: 'البريد الإلكتروني',
  phone: 'الهاتف',
  sendEmail: 'إرسال رمز التأكيد إلى بريدي الإلكتروني',
  sendPhone: 'إرسال رمز التأكيد إلى هاتفي',
  codeEmail: 'رمز التأكيد المرسل إلى البريد الإلكتروني',
  codePhone: 'رمز التأكيد المرسل إلى الهاتف',
  confirmEmail: 'تأكيد رمز البريد الإلكتروني',
  confirmPhone: 'تأكيد رمز الهاتف',
  verified: 'تم التحقق.',
  checkbox: 'أصرح بقبول التبليغ الإلكتروني على النحو المبين أعلاه',
  declarationRequired: 'تعذر القبول: يلزم التأشير على التصريح بقبول التبليغ الإلكتروني.',
  accepted: 'قبلتم التبليغ الإلكتروني يوم',
  changeChannel: 'ما تريدون تغييره',
  newPhone: 'رقم الهاتف الجديد',
  sendChange: 'إرسال رمز التأكيد إلى القيمة الجديدة',
  changeCode: 'رمز التأكيد المرسل إلى القيمة الجديدة',
  confirmChange: 'تأكيد التغيير',
  receipt: 'وصل التغيير: جرى تغيير رقم هاتفكم يوم',
  ok: 'تأكيد',
} as const;

/** Phase 3, lot 7: the space of public-law persons (art. 626). */
export const INSTITUTION = {
  list: 'القائمة الموحدة',
  units: 'الحسابات الفرعية',
  contacts: 'العناوين الإلكترونية وأرقام الهاتف',
  log: 'سجل الاطلاع',
  createUnit: 'إنشاء حساب فرعي',
  unitName: 'اسم الحساب الفرعي',
  legalService: 'المصلحة القانونية',
  staff: 'موظفو مصلحة المنازعات',
  none: 'بلا مصلحة',
  noUnit: 'غير موزع',
  contactValue: 'العنوان الإلكتروني',
  addContact: 'تسجيل وإرسال رمز التأكيد',
  confirmContact: 'تأكيد الرمز',
  pending: 'في انتظار تأكيد الرمز',
  verified: 'تم التحقق منه يوم',
  ok: 'تأكيد',
} as const;

/**
 * The appearance of counsel and the briefs not yet served (Phase 4, lot 4ب): src/i18n/messages/ar/briefs.json, case.json and the
 * action labels. The texts typed are fictitious, as every demo datum.
 */
export const BRIEFS = {
  find: 'الدخول إلى ملف', // conception row ت-101, which names it «البحث عن ملف», a phrase the glossary abandons for «تتبع الملف»
  search: 'بحث',
  court: 'المحكمة',
  number: 'الرقم',
  code: 'الرمز',
  year: 'السنة',
  notOpen: /لا يوجد في حسابكم ملف بهذا الرقم/,
  opened: 'الملف متاح لكم.',
  appearance: 'الإدلاء بالنيابة', // decision 100
  idNumber: 'رقم البطاقة الوطنية أو السجل التجاري',
  power: 'نص النيابة',
  powerText: 'وكلني السيد قاف تاء للنيابة عنه في هذا الملف (نص مفترض لبيئة العرض).',
  appearanceReceipt: 'وصل الإدلاء بالنيابة', // art. 628
  openFile: 'فتح الملف',
  cancel: 'إلغاء',
  back: 'العودة إلى الملف',
  noMatch: /لم يطابق ما أدخل ملفا يقبل الإدلاء بالنيابة فيه/,
  fileBrief: 'إيداع مذكرة', // arts. 103, 628 and 631
  startDraft: 'بدء المسودة',
  text: 'نص المذكرة',
  textLines: ['يدفع المدعى عليه بأن الثمن المطلوب لا يطابق ما سلم فعلا.', 'ويلتمس إجراء خبرة (فقرة مفترضة لبيئة العرض).'],
  saveText: 'حفظ النص',
  exhibitFile: 'ملف المستند',
  exhibitType: 'نوع المستند',
  exhibitTitle: 'سند التسليم',
  nature: 'نوعية الوثيقة',
  natureOriginal: 'أصلية',
  addExhibit: 'إضافة المستند',
  submit: 'إيداع المذكرة',
  receipt: 'وصل إيداع المذكرة', // art. 628
  notServed: 'لم تبلغ بعد', // س74
  briefsTitle: 'المذكرات',
  documentsTab: 'الوثائق',
  partiesTab: 'الأطراف',
  endCounsel: 'إنهاء نيابة', // decision 100 («إنهاء نيابة» then the lawyer's name)
  endReason: 'التعليل',
  endReasonText: 'انتهاء الوكالة بإعلام من الطرف المنوب عنه (تعليل مفترض لبيئة العرض).',
} as const;

/** «تبليغ المذكرة» and «اعتبار القضية جاهزة» (Phase 4, lot 4ج; arts. 103, 104 and 106): exchange.*, actions.case.* and dashboard.lapsedMonth.*. */
export const EXCHANGE = {
  timeline: 'الخط الزمني للتبادل',
  serve: 'تبليغ المذكرة', // actions.case.brief.serve.label
  reply: 'منح أجل للتعقيب', // actions.case.order.reply-deadline.label
  declareReady: 'اعتبار القضية جاهزة', // actions.case.declare-ready.label
  notServed: 'لم تبلغ بعد', // س74
  served: /بلغت \d/,
  afterReady: 'أدلي به بعد اعتبار القضية جاهزة',
  electronic: 'يبلغ في حسابه في الحين',
  paper: 'يبلغ بطي يوجه إلى مكتب التبليغ',
  days: 'عدد الأيام',
  reasonUnserved: 'سبب عدم تبليغ المذكرة',
  current: 'الجلسة المحددة الآن',
  legalNotice: /تبليغ قانوني.*مذكرة/,
  monthRunning: /يجري إلى يوم/,
  limitsTitle: 'آجال التعقيب',
  noLimits: 'لم يمنح أجل للتعقيب بعد.',
  textSha: 'بصمة النص',
  readyState: 'جاهز', // states.READY
  secret: 'الرمز السري للتوقيع',
  ok: 'تأكيد',
  plaintiff: 'شركة ثاء كاف للتكييف', // seed-data/cases.ts, file 1225
  defendant: 'شركة غين نون للتجهيز',
  lapsedMonth: 'ملفات انصرم فيها أجل الشهر', // dashboard.lapsedMonth.title
} as const;

/** «الأمر بإجراء تحقيق» and «إيداع مبلغ التحقيق» (Phase 4, lot 4د; arts. 105, 116 to 119 and 123): investigations.* and actions.case.investigation.*. */
export const INVESTIGATION = {
  register: 'سجل إجراءات التحقيق', // investigations.register.title
  order: 'الأمر بإجراء تحقيق', // actions.case.investigation.order.label
  kindField: 'نوع الإجراء',
  kindExpertise: 'خبرة',
  requestedBy: 'الطالب',
  point: 'النقطة 1', // investigations.order.point
  specialty: 'تخصص الخبير',
  specialtyBuilding: 'البناء والأشغال',
  noAccount: 'بلا حساب: لا يعين',
  expert: 'السيد تاء', // seed-data/investigations.ts, the demo expert with an account
  amount: 'المبلغ بالدرهم',
  // asked from the table of 2026-12-24.1 on (IR-22; lot 5أ)
  depositDays: 'أجل الإيداع بالأيام',
  secret: 'الرمز السري للتوقيع',
  ok: 'تأكيد',
  simulated: 'جدول محاكى',
  depositTitle: 'إيداع مبلغ التحقيق', // investigations.deposit.title
  depositSucceed: 'نجاح الأداء',
  depositFail: 'فشل الأداء',
  paymentFailed: /لم يتم الأداء/, // errors.PAYMENT_NOT_COMPLETED
  receipt: /مرجع العملية/,
  point1Text: 'تحديد قيمة الأثاث المسلم ومقارنتها بما ورد في الفواتير (نص مفترض لبيئة العرض).',
  sum: '5.000 درهم',
  sum1228: '8.000 درهم', // seed-data/investigations.ts, 800 000 centimes
  plaintiff1228: 'شركة غين طاء للأشغال',
  expertLine: /السيد تاء، تخصص المحاسبة/,
} as const;

/** «فضاء الخبير» (Phase 4, lot 4هـ; arts. 119, 120, 124 to 127, 625 and 631): expert.*, actions.case.expert.* and investigations.*. */
export const EXPERT = {
  feeNotice: /ولا تتسلموا أي مبلغ من الأطراف مباشرة/, // expert.feeNotice (art. 120)
  accepted: 'قبلتم المهمة، وتنتظر تبليغ المأمورية',
  open: 'المهمة مفتوحة',
  reported: 'أودع التقرير',
  questions: 'الأسئلة التقنية',
  summon: 'استدعاء الأطراف', // actions.case.expert.summon-parties.label
  date: 'تاريخ الخبرة',
  time: 'الساعة',
  place: 'المكان',
  placeText: 'مكان مفترض لبيئة العرض',
  tooShort: /لا يترك هذا الموعد خمسة أيام كاملة/, // errors.EXPERT_NOTICE_TOO_SHORT
  minutes: 'محضر الخبرة',
  minutesFile: 'محضر الخبرة الممسوح الموقع',
  minutesPresent: /^حضر الطرف/,
  notReconciled: 'لم يتصالح الأطراف',
  form: 'طباعة نموذج محضر الخبرة',
  start: 'بدء مسودة التقرير',
  text: 'نص التقرير',
  saveText: 'حفظ النص',
  reportText: 'تحديد الأشغال المنجزة وقيمتها (تقرير مفترض لبيئة العرض).',
  annexFile: 'ملف المرفق (مستند محمول أو صورة)',
  annexTitle: 'عنوان المرفق',
  annexTitleText: 'صور الأشغال (مرفق مفترض)',
  addAnnex: 'إضافة المرفق',
  deposit: 'إيداع التقرير',
  receipt: 'وصل إيداع التقرير',
  secret: 'الرمز السري للتوقيع',
  ok: 'تأكيد',
  transmit: 'تبليغ المأمورية إلى الخبير',
  days: 'أجل وضع التقرير بالأيام',
  served: /بلغت المأمورية بتاريخ/,
  register: 'سجل إجراءات التحقيق',
  inPreparation: 'في التجهيز', // states.IN_PREPARATION
  download: /^تنزيل/,
} as const;

/** The incidents of an expertise (Phase 4, lot 4و): the words of the screens, as expert.json and investigations.json state them. */
export const INCIDENTS = {
  ok: 'تأكيد',
  suspended: 'المهمة موقوفة: ينتظر البت في طلب التجريح',
  ended: 'انتهى الإجراء',
  returned: 'أرجع إليكم التقرير لتدارك نقص فيه',
  reported: 'أودع التقرير',
  pending: 'ينتظر البت في غرفة المشورة',
  upheld: /قبلته المحكمة في غرفة المشورة/,
  ground: 'سبق أن كان الخبير مستشارا لأحد الأطراف أو نائبا قانونيا له',
  statement: 'بيان أسباب مفترض لبيئة العرض.',
  operative: 'قبول طلب التجريح (منطوق مفترض لبيئة العرض).',
  replacementGround: 'CHALLENGED',
  missing: 'ما ينقص التقرير',
  reasonField: 'بيان الأسباب',
  operativeField: 'منطوق المقرر',
  missingText: 'يعوز التقرير تقدير الباقي من الأشغال (ملاحظة مفترضة لبيئة العرض).',
  supplementText: 'قدرت ما بقي من الأشغال (تدارك مفترض لبيئة العرض).',
  reference: 'E2E/4F-1',
  paid: /صرفت الأتعاب من صندوق المحكمة/,
  authorized: /أذن القاضي المقرر بصرف الأتعاب/,
  deposited: /أودع المبلغ بصندوق المحكمة/,
  supplement: 'تدارك النقص',
  start: 'بدء مسودة التقرير',
  text: 'نص التقرير',
  saveText: 'حفظ النص',
  secret: 'الرمز السري للتوقيع',
} as const;

/** The file presented to the prosecution and the plea of incompetence (Phase 4, lot 4ز), as case.json and offices.json state them. */
export const PROSECUTION = {
  ok: 'تأكيد',
  secret: 'الرمز السري للتوقيع',
  awaitingReceipt: 'في انتظار تسجيل التوصل',
  late: 'أودعت بعد المهلة',
  conclusionsAct: 'إيداع مستنتجات كتابية',
  uploadNotice: 'يقرأ الأطراف مستنتجاتكم الكتابية',
  brief: /مذكرة جوابية/,
  provisional: 'قيمة مؤقتة غير مؤكدة',
  competent: 'المحكمة مختصة نوعيا',
  entered: /أدخله القاضي المقرر/,
  awaitingJudgment: 'لم يدخل الحكم بعد.',
  operativeField: 'منطوق الحكم',
  unservedField: 'سبب البت قبل تبليغ المذكرة',
  operative: 'تصرح المحكمة باختصاصها النوعي (منطوق مفترض لبيئة العرض).',
  unservedReason: 'دعت ضرورة الأجل إلى البت قبل تبليغ المذكرة (سبب مفترض لبيئة العرض).',
  dashboard: /آخر يوم في مهلة الاطلاع|توصلتم بالملف|عرض عليكم الملف|أودعت المستنتجات/,
} as const;

/** «أوامر التجهيز» (Phase 4, lot 4ح), worded as src/i18n/messages/ar. */
export const PREPARATION = {
  secret: 'الرمز السري للتوقيع',
  ok: 'تأكيد',
  holderParty: 'طرف في الملف',
  holderThird: 'الغير',
  holderPartyGroup: 'الطرف الحائز',
  thirdName: 'اسم الغير',
  thirdAddress: 'عنوان الغير',
  documentKind: 'نوع المستند',
  days: 'الأجل بالأيام',
  servedOn: 'تاريخ التبليغ إلى الغير',
  nature: 'صورة شمسية',
  mode: 'الإدلاء بالأصول مباشرة أمام كتابة الضبط',
  on: 'تاريخ الإدلاء أو الإرسال',
  location: 'مكان حفظ الأصل',
  feeReason: 'سبب الإنذار',
  amount: 'المبلغ الباقي بالدرهم',
  failed: 'فشل الأداء',
  succeeded: 'نجاح الأداء',
  notCompleted: 'لم يتم الأداء',
  pending: 'ينتظر أمر القاضي المقرر',
  toServe: 'في انتظار تسجيل التبليغ إلى الغير',
  awaited: 'ينتظر التنفيذ',
  produced: 'أدلي بالمستند',
  received: 'تسلمت كتابة الضبط الأصول',
  paid: 'استكمل الرسم',
  produceFromRequest: 'الأمر بالإدلاء بمستند',
  /** what the act is given: fictitious */
  askedKind: 'عقد الكراء (مستند مفترض)',
  thirdKind: 'كشف حساب (مستند مفترض)',
  bank: 'مؤسسة بنكية مفترضة',
  bankAddress: 'شارع المثال، رقم 90، الدار البيضاء',
  place: 'خزانة مكتب التقييد (مكان مفترض)',
  warning: 'رسم الطلبات الإضافية (سبب مفترض)',
} as const;

/** The claims filed in the course of a case (Phase 4, lot 4ط; arts. 26, 69, 176 and 619): briefs.*, case.claims.* and case.payments.*. */
export const CASE_CLAIMS = {
  kindCounter: 'طلب مقابل', // briefs.kind.COUNTER_CLAIM
  kindAdditional: 'المقال الإضافي', // glossary: briefs.kind.ADDITIONAL_APPLICATION
  party: 'الطرف',
  kind: 'نوع المذكرة',
  nature: 'طبيعة الطلب',
  damages: 'تعويض', // case.claims.nature.DAMAGES
  amount: 'المبلغ بالدرهم',
  basis: 'بيان الطلب وأساسه (اختياري)',
  basisText: 'تعويض عن عيوب البضاعة المسلمة (أساس مفترض لبيئة العرض).',
  textLine: 'يلتمس المدعى عليه الحكم بالتعويض على وجه المقابلة (فقرة مفترضة لبيئة العرض).',
  save: 'حفظ الطلبات',
  payAndFile: 'أداء الرسم وإيداع الطلب',
  provisional: 'قيمة مؤقتة غير مؤكدة',
  cancelled: 'إلغاء الأداء',
  succeeded: 'نجاح الأداء',
  notCompleted: /لم يتم الأداء|لم ينجح|لم يتم/,
  feePaid: /رسم الطلبات المؤدى/,
  claimsTab: 'الطلبات',
  paymentsTab: 'الأداءات',
  counterSection: 'claims-COUNTER',
  noClaims: 'لا توجد في هذا الملف طلبات من هذا الصنف.',
  claimFee: 'رسم الطلبات المقابلة والعارضة', // case.payments.purpose.CLAIM_FEE
  claimFiled: /أودع طلب عارض أو مقابل/,
} as const;

/** Phase 4, lot 4ي: «حساب المكتب», the change of address and the assistant (art. 625). */
export const OFFICE = {
  company: 'الشركة المدنية المهنية للمحاماة «المثال» (مفترضة)', // seed-data/accounts.ts
  delegate: 'تفويض مساعد', // actions.office.assistant.delegate.label
  end: 'إنهاء التفويض', // actions.office.delegation.end.label
  prepareBrief: 'إعداد مذكرة', // briefs.prepare.link
  noActs: 'لا يوجد إجراء تخوله لكم صفتكم في هذا الملف وهو في حالته الراهنة.', // case.actions.empty
  briefText: 'يدفع المدعى عليه بأن الثمن المطلوب لا يطابق ما سلم (فقرة مفترضة لبيئة العرض).',
  preparingNote: /للمحامي وحده/, // briefs.preparing.note
  prepared: 'أعده مساعد المكتب.', // briefs.prepared
  changeAddress: 'case.address.change-notice',
  elect: 'case.address.elect',
  client: 'شركة قاف نون للتوزيع', // seed-data/lawyer-office.ts
  place: 'مكان الموكل', // case.address.what.PLACE
  seat: 'المقر الاجتماعي', // case.parties.address.REGISTERED_OFFICE
  address: 'العنوان الجديد', // case.address.address
  elected: 'عنوان محل المخابرة', // case.address.elected
  city: 'المدينة', // case.address.city
  casablanca: 'الدار البيضاء', // localities.casablanca
  noChange: /لم يتغير شيء/, // errors.NO_CHANGE
  partiesTab: 'الأطراف', // case.tabs.parties
} as const;

/** Phase 4, lot 4ك: the tools of the spaces (i18n space-tools.json and space-tools-ui.json). */
export const SPACE_TOOLS = {
  notes: 'نص ملاحظاتي',
  save: 'حفظ',
  notesSaved: 'حفظت ملاحظاتكم.',
  calculator: 'الآلة الحاسبة',
  calculate: 'احتساب',
  ruleField: 'القاعدة',
  from: 'من تاريخ',
  to: 'إلى تاريخ',
  principal: 'أصل الدين بالدرهم',
  rate: 'سعر الفائدة السنوي (في المائة)',
  explanation: 'كيف احتسب هذا الأجل',
  template: 'صيغة جاهزة',
  orderText: 'نص الأمر',
  office: 'المكتب المأمور بالتنفيذ',
  replaceKeep: 'الاحتفاظ بنصي',
  secret: 'الرمز السري للتوقيع',
  confirm: 'تأكيد',
  awaited: 'في انتظار التنفيذ',
  executed: 'نفذ الأمر',
  executedChoice: 'نفذ الأمر',
  executionDay: 'تاريخ ما تم',
  executionNote: 'بيان ما تم أو سبب التعذر',
  download: 'تنزيل الملف',
  nav: 'تقويم الآجال',
  noticeExplanation: 'ما معنى هذا الإشعار؟',
  stage: 'أين وصلت الدعوى؟',
  stageNow: 'يتبادل الأطراف مذكراتهم ومستنداتهم تحت إشراف القاضي المقرر',
} as const;

/** The acceptance path of the model case from the appearance of counsel (Phase 4, lot 4ل), where no other block states the word. */
export const MODEL_PREPARATION = {
  kind: 'نوع المذكرة',
  party: 'الطرف',
  reply: 'مذكرة جوابية',
  rejoinder: 'مذكرة تعقيبية',
  postExpertise: 'مستنتجات بعد الخبرة',
  counter: 'طلب مقابل',
  pleaLines: ['ندفع بعدم الاختصاص النوعي للمحكمة التجارية (فقرة مفترضة لبيئة العرض).', 'واحتياطيا أدي جزء من الدين (فقرة مفترضة لبيئة العرض).'],
  plaintiffLines: 'ننازع في ما تدعيه المدعى عليها من أداء (فقرة مفترضة لبيئة العرض).',
  conclusions: 'مستنتجات بعد الخبرة مفترضة لبيئة العرض.',
  late: 'مذكرة أدلي بها بعد الجاهزية (فقرة مفترضة لبيئة العرض).',
  claimBasis: 'تعويض عن عيوب يدعى وجودها في البضاعة (أساس مفترض لبيئة العرض).',
  scan: 'المذكرة الممسوحة ضوئيا',
  originalLocation: 'مكان حفظ الأصل',
  location: 'كتابة الضبط، خزانة المذكرات (مكان مفترض)',
  paperSubmit: 'تسجيل الإيداع الورقي',
  paperFile: 'إيداع ورقي', // actions.case.brief.file-paper.label
  paperMark: 'وردت ورقيا',
  accept: 'قبول المهمة', // actions.case.expert.accept.label
  declaration: /لا يقوم في حقي أي سبب من أسباب التجريح/,
  expert: 'السيد قاف ألف', // seed-data/investigations.ts
  points: 'تحديد المبالغ المؤداة فعلا عن الفواتير الست (نقطة مفترضة).',
  amount: '8000',
  plaintiff: 'شركة ألف للتوريدات',
  company: 'شركة باء للصناعة',
  guarantor: 'السيد جيم',
  findTitle: 'البحث عن ملف',
} as const;

/** «جدول الجلسة» and «ورقة الجلسة» (Phase 5, lot 5أ). */
export const HEARING_DAY = {
  open: 'فتح جدول الجلسة',
  noComposition: 'لم تثبت تشكيلة هذه الجلسة بعد.',
  fix: 'تثبيت تشكيلة الهيئة',
  firstMember: 'العضو الأول الأقدم',
  secondMember: 'العضو الثاني',
  clerk: 'كاتب الجلسة',
  reasonField: 'سبب تغيير التشكيلة',
  reasonShown: 'سبب التغيير',
  mode: 'نمط انعقاد الجلسة',
  electronic: 'إلكترونية',
  consent: /موافقة/,
  confirm: 'تأكيد',
  sheet: 'ورقة الجلسة',
  attendance: 'حضور النيابة العامة',
  notRecorded: 'لم يدون بعد',
  conclusions: 'المستنتجات الكتابية',
} as const;

// Phase 5, lot 5ب: the sitting of a hearing, its acts and what it decided (hearing-decisions.json).
export const HEARING_DECISION = {
  openSession: 'عقد الجلسة',
  raiseSession: 'رفع الجلسة',
  openedAt: /انعقدت على الساعة \d\d:\d\d/,
  raisedAt: /رفعت على الساعة \d\d:\d\d/,
  attendance: 'تأشير الحضور',
  state: 'الحضور',
  inPerson: 'حضر شخصيا',
  byCounsel: 'حضر محاميه',
  absent: 'تخلف',
  noResult: 'لم يتخذ قرار بعد',
  decide: 'قرار الجلسة',
  adjourn: 'تأخير',
  adjournReason: 'سبب التأخير',
  absentDefendant: /تخلف أحد المدعى عليهم رغم توصله/,
  summoned: 'يستدعى من جديد',
  reserve: 'حجز للمداولة',
  returnToRapporteur: 'إرجاع إلى القاضي المقرر',
  returnReason: 'تعليل الإرجاع',
  secret: /رمز التوقيع|الرمز السري/,
  confirm: 'تأكيد',
  adjourned: 'أخرت القضية',
  reserved: 'حجزت للمداولة',
  returned: 'أرجعت إلى القاضي المقرر',
  pronouncement: 'تاريخ النطق بالحكم',
  lastHearing: 'نتيجة آخر جلسة',
} as const;

// Phase 5, lot 5ج: the minutes of a file in a hearing and the register of the hearing (hearing-minutes.json).
export const HEARING_MINUTES = {
  row: 'محضر الجلسة',
  none: 'لم يحرر المحضر بعد',
  submitted: 'ينتظر توقيع رئيس الجلسة',
  signed: 'موقع ومقفل',
  draft: 'المحضر قيد التحرير',
  proceedings: 'ما راج بالجلسة',
  submissions: 'ما أدلي به',
  addWithdrawal: 'إضافة تنازل عن الدعوى',
  party: 'الطرف',
  plaintiff: 'المدعي',
  save: 'حفظ المسودة',
  saved: 'حفظت المسودة.',
  unsaved: /تعديلات لم تحفظ/,
  sign: 'توقيع المحضر',
  giveBack: 'إعادة المحضر إلى كاتبه',
  remark: 'ملاحظتكم',
  withdrawn: /بتنازله عن الدعوى التي أقامها بصفة أصلية/,
  pending: /لم يوقع محضرها من كاتب الجلسة ورئيسها بعد: 3/,
  ready: /محاضر ملفات الجلسة موقعة كلها/,
  signRegister: 'توقيع سجل الجلسة',
  valid: 'التوقيع صحيح',
} as const;

/** «إعدادات الذكاء الاصطناعي» (Phase 8, lot 8أ). */
export const AI_SETTINGS = {
  provider: 'المزود',
  hosted: 'النموذج المفتوح المستضاف',
  label: 'اسم المفتاح',
  key: 'المفتاح',
  add: 'إضافة المفتاح',
  test: 'اختبار الاتصال',
  trial: 'تجربة',
  assign: 'حفظ الإسناد',
  function: 'الوظيفة',
  firstKey: 'مفتاح النموذج الأول',
  firstModel: 'معرف النموذج الأول',
  secondKey: 'مفتاح البديل الأول',
  secondModel: 'معرف البديل الأول',
  manage: 'تعديل المفتاح أو حذفه',
  disable: 'تعطيل المفتاح',
  saveKey: 'حفظ سقف المفتاح وحاله',
  disabled: 'معطل',
  delete: 'حذف المفتاح',
  confirm: 'تأكيد',
  output: 'مقترح آلي يتعين التحقق منه',
  ok: 'نجح الطلب.',
  keyDisabled: 'المفتاح معطل.',
  unassigned: 'هذه الوظيفة غير مفعلة',
  reauthLink: 'إعادة التحقق من الهوية',
} as const;
