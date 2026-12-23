// The content of the six demo case files (Phase 1): parties, counsel, claims,
// and the station each file has reached. Every name is fictitious, in the
// study's lettered manner (rule 11); every address and identifier is invented.
// The model case itself is not here: Phase 2 files it from the first screen.

export type DemoSide = 'PLAINTIFF' | 'DEFENDANT' | 'GUARANTOR' | 'APPELLANT' | 'RESPONDENT';

export interface DemoParty {
  readonly key: string;
  readonly side: DemoSide;
  readonly personKind: 'NATURAL' | 'LEGAL' | 'PUBLIC';
  /** a public party's kind (a territorial collectivity is LOCAL_AUTHORITY: art. 84) */
  readonly publicEntityKind?: 'LOCAL_AUTHORITY';
  readonly name: string;
  readonly legalForm?: string;
  /** the party's «صفة» (art. 77), as the application states it */
  readonly quality: string;
  readonly address: string;
  /** the locality code of the address in the districts table (rules/districts.json) */
  readonly locality: string;
  readonly addressSource: 'DECLARED' | 'COMMERCIAL_REGISTER';
  /** the number of the party's national identity card, which the simulated database of the card answers (lot 6ج) */
  readonly idNumber?: string;
  readonly counsel?: 'lawyer.plaintiff' | 'lawyer.defendants' | 'lawyer.designating' | 'lawyer.opposing' | 'lawyer.service' | 'lawyer.producing' | 'lawyer.ordered' | 'lawyer.claiming' | 'lawyer.countering' | 'lawyer.partner' | 'lawyer.manager' | 'lawyer.model.plaintiff' | 'lawyer.model.defendants';
  /** the party is the demo litigant, who accepted electronic service */
  readonly litigant?: boolean;
  /** the party is linked to this demo litigant's account, which accepted electronic service (lot 4هـ) */
  readonly account?: 'litigant' | 'litigant.self' | 'litigant.aided' | 'litigant.model.alif' | 'litigant.model.baa' | 'litigant.model.jim';
}

export interface DemoClaim {
  readonly party: string;
  readonly category: 'PRINCIPAL' | 'COUNTER';
  readonly nature: 'DEBT' | 'DAMAGES' | 'LEGAL_INTEREST' | 'PROVISIONAL_ENFORCEMENT' | 'COSTS';
  readonly dirhams: number | null;
}

export interface DemoCaseContent {
  readonly number: number;
  /** first instance, or the appeal of a first-instance judgment */
  readonly kind: 'FIRST_INSTANCE' | 'APPEAL';
  /** a code of the case-type table in force (rules/case-types.json), as on the files filed in Phase 2 */
  readonly caseType: string;
  readonly subject: string;
  readonly rapporteur: string | null;
  readonly panel: 'fiFirst' | 'fiSecond' | 'apFirst';
  readonly parties: readonly DemoParty[];
  readonly claims: readonly DemoClaim[];
  /** the generated judgment's texts, agreed with the parties of the file (judgment only) */
  readonly judgment?: {
    readonly plaintiffQuality: string;
    readonly defendantsQuality: string;
    readonly facts: readonly string[];
    readonly reasoning: readonly string[];
    readonly operative: readonly string[];
  };
}

const sarl = 'شركة ذات مسؤولية محدودة';
const sa = 'شركة مساهمة';

export const DEMO_CASE_CONTENT: readonly DemoCaseContent[] = [
  {
    number: 1201,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن مواد بناء',
    rapporteur: null,
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة حاء زاي للبناء', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 12', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة طاء ياء للتجهيز', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 40', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 125_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'LEGAL_INTEREST', dirhams: null },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1188,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن بضاعة موزعة',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة ياء دال للتوزيع', quality: 'مدعية', legalForm: sa, address: 'الدار البيضاء، زنقة المثال، رقم 3', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد خاء زاي', quality: 'مدعى عليه', address: 'المحمدية، حي النموذج، رقم 7', locality: 'mohammedia', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 92_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'DAMAGES', dirhams: 8_000 },
    ],
  },
  {
    number: 1150,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أقمشة',
    rapporteur: 'judge.rapporteur',
    panel: 'fiSecond',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة لام هاء للنسيج', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 18', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة ميم واو للخدمات', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، زنقة المثال، رقم 55', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 210_000 },
      { party: 'd', category: 'COUNTER', nature: 'DAMAGES', dirhams: 30_000 },
    ],
  },
  {
    number: 1103,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن معدات تبريد',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة نون زاي للأغذية', quality: 'مدعية', legalForm: sa, address: 'الدار البيضاء، شارع المثال، رقم 9', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة سين هاء للتبريد', quality: 'مدعى عليها', legalForm: sarl, address: 'برشيد، المنطقة الصناعية النموذجية، رقم 2', locality: 'berrechid', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 340_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'LEGAL_INTEREST', dirhams: null },
    ],
  },
  {
    number: 1067,
    kind: 'FIRST_INSTANCE',
    caseType: '8202',
    subject: 'تعويض عن إخلال بعقد توريد',
    rapporteur: 'judge.rapporteur',
    panel: 'fiSecond',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة عين دال للمعادن', quality: 'مدعية', legalForm: sa, address: 'الدار البيضاء، زنقة النموذج، رقم 30', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة فاء زاي للتصدير', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 71', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
    ],
    claims: [{ party: 'p', category: 'PRINCIPAL', nature: 'DAMAGES', dirhams: 150_000 }],
    judgment: {
      plaintiffQuality: 'تنوب عنها الأستاذة دال، بصفتها مدعية',
      defendantsQuality: 'ينوب عنها الأستاذ هاء، بصفتها مدعى عليها',
      facts: [
        'تقدمت المدعية بمقال افتتاحي تعرض فيه أنها أبرمت مع المدعى عليها عقد توريد أخلت هذه الأخيرة بالتزاماتها الناشئة عنه، والتمست الحكم لها بتعويض قدره 150.000 درهم.',
        'وأجابت المدعى عليها بمذكرة نازعت فيها في الإخلال وفي مقدار التعويض، وأدلى الطرفان بمستنداتهما، وحجزت القضية للمداولة.',
      ],
      reasoning: ['حيث ثبت للمحكمة من عقد التوريد والمراسلات المدلى بها أن المدعى عليها أخلت بالتزامها بالتوريد في الأجل المتفق عليه، وأن هذا الإخلال ألحق بالمدعية ضررا يستحق التعويض.'],
      operative: ['حكمت المحكمة علنيا ابتدائيا وحضوريا بأداء المدعى عليها لفائدة المدعية تعويضا قدره 150.000 درهم، وتحميلها المصاريف.'],
    },
  },
  {
    number: 980,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أثاث مكتبي',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة صاد واو للأثاث', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة المثال، رقم 14', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة قاف هاء للتجارة', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 88', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
      { key: 'g', side: 'GUARANTOR', personKind: 'NATURAL', name: 'السيد جيم', quality: 'كفيل متضامن', address: 'الدار البيضاء، حي المثال، رقم 5', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.defendants', litigant: true },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 300_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'LEGAL_INTEREST', dirhams: null },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
    judgment: {
      plaintiffQuality: 'تنوب عنها الأستاذة دال، بصفتها مدعية',
      defendantsQuality: 'ينوب عنهما الأستاذ هاء، بصفتهما مدعى عليهما',
      facts: [
        'تقدمت المدعية بمقال افتتاحي تعرض فيه أنها وردت للمدعى عليها الأولى أثاثا مكتبيا بقيت فواتيره دون أداء، وأن المدعى عليه الثاني كفلها في أداء ديونها، والتمست الحكم عليهما بالتضامن بأداء أصل الدين مع الفوائد القانونية والمصاريف.',
        'وأجاب المدعى عليهما بمذكرة نازعا فيها في جزء من المبلغ، وأدلى الأطراف بمستنداتهم، وحجزت القضية للمداولة.',
      ],
      reasoning: ['حيث ثبت للمحكمة من الفواتير وسندات التسليم المدلى بها أن المدعى عليها الأولى توصلت بالبضاعة ولم تثبت أداء ثمنها، وأن المدعى عليه الثاني ملزم بأدائه بحكم كفالته.'],
      operative: ['حكمت المحكمة علنيا ابتدائيا وحضوريا بأداء المدعى عليهما بالتضامن لفائدة المدعية أصل الدين مع الفوائد القانونية من تاريخ الطلب، وتحميلهما المصاريف.'],
    },
  },
  // Phase 3, lot 4ز: the two new files of the demo rapporteur (DEMO_NEW_FILES), registered and assigned, not opened.
  {
    number: 1214,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن تجهيزات مطبخ صناعي',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة باء ميم للتجهيز', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 64', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد تاء دال', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 23', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 76_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1215,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن لوازم مكتبية',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة جيم راء للوازم', quality: 'مدعية', legalForm: sa, address: 'الدار البيضاء، زنقة النموذج، رقم 17', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة كاف نون للخدمات', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 92', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 54_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'LEGAL_INTEREST', dirhams: null },
    ],
  },
  // Phase 3, شطر 5أ: the file summoned by the demo rapporteur, its envelopes ready at the notification office
  // (DEMO_SUMMONED_FILES): the plaintiff through its lawyer's account, the defendant, without a lawyer, by a bailiff.
  {
    number: 1216,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن معدات تبريد',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة لام سين للتبريد', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 31', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد فاء عين', quality: 'مدعى عليه', address: 'الدار البيضاء، حي النموذج، رقم 47', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 38_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 3, lot «سجل الأعطال والشهادة الورقية»: the file whose defendant the rapporteur orders served by the clerk
  // (art. 83), the summons dispatched by the notification clerk, its paper certificate awaited (DEMO_CLERK_SERVED_FILES).
  {
    number: 1217,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن آلات تغليف',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة صاد قاف للتغليف', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 52', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد هاء ياء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 9', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 42_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 3, شطر 5د: summoned like 1216, but its defendant has counsel: «تنفيذ» deposits its summons in the lawyer's
  // electronic account (art. 629) and opens the time to appear from the receipt notice (DEMO_SUMMONED_FILES).
  {
    number: 1218,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن مولدات كهربائية',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة ظاء غين للطاقة', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة المثال، رقم 26', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة ثاء ذال للصناعة', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 73', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 61_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 3, شطر 6أ: summoned like 1216 and dispatched by the notification clerk; its defendant, without a lawyer,
  // is served by a bailiff and no bailiff is designated: the envelope waits for the plaintiff's lawyer to designate one
  // (DEMO_BAILIFF_FILES).
  {
    number: 1219,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن معدات ورشة',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة عين فاء للمعدات', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 41', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.designating' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد سين لام', quality: 'مدعى عليه', address: 'الدار البيضاء، حي النموذج، رقم 12', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 27_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 3, شطر 6أ: like 1219, but the bailiff «السيدة شين» was designated when the file was filed (art. 87): «تنفيذ» gives
  // him the envelope of its defendant, which is in his box (DEMO_BAILIFF_FILES).
  {
    number: 1220,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن مواد بناء',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة قاف راء للإنشاءات', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 58', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.designating' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيدة ثاء كاف', quality: 'مدعى عليها', address: 'الدار البيضاء، حي المثال، رقم 36', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 33_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 3, شطر 6ب: like 1220, but its defendant is a territorial collectivity, served at its seat: the bailiff sees the
  // warning of art. 84 and cannot record a delivery without the visa (DEMO_BAILIFF_FILES).
  {
    number: 1221,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال إصلاح طرق',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة لام ميم للأشغال', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 74', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.designating' },
      { key: 'd', side: 'DEFENDANT', personKind: 'PUBLIC', publicEntityKind: 'LOCAL_AUTHORITY', name: 'جماعة المثال الترابية', quality: 'مدعى عليها', address: 'الدار البيضاء، مقر الجماعة، ساحة النموذج، رقم 1', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 48_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 3, شطر 6ج: summoned by the clerk's channel, its paper certificate filed and drawn as «تعذر التبليغ» by the
  // rapporteur: the defendant's service failed, and its card number has an entry in the simulated database of the card
  // (DEMO_FAILED_SERVICE_FILES). 1222 is the demo rapporteur's; 1223 is the browser spec's, another rapporteur's.
  {
    number: 1222,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن لوازم مكتبية',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة تاء ميم للتوريدات', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 81', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد جيم واو', quality: 'مدعى عليه', address: 'الدار البيضاء، حي النموذج، رقم 40', locality: 'casablanca', addressSource: 'DECLARED', idNumber: 'DM100222' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 18_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1223,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن مواد تنظيف',
    rapporteur: 'judge.rapporteur.third',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة خاء دال للتجهيز', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة المثال، رقم 62', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيدة زاي نون', quality: 'مدعى عليها', address: 'الدار البيضاء، حي المثال، رقم 17', locality: 'casablanca', addressSource: 'DECLARED', idNumber: 'DM100223' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 12_500 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 4, lot 4ب: in preparation, held by «القاضي ياء ضاد». The defendant, a natural person, has an identity number on the
  // case card and no counsel: a lawyer appears for him by that number («الإدلاء بالنيابة», seed-data/briefs.ts, DEMO_APPEARANCE).
  {
    number: 1224,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن شاحنات خفيفة',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة ضاد ميم للنقل', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 88', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.opposing' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد قاف تاء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي النموذج، رقم 64', locality: 'casablanca', addressSource: 'DECLARED', idNumber: 'DM100224' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 76_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 4, lot 4ب: in preparation, held by the same rapporteur; the defendant's counsel «الأستاذ هاء» has filed a brief that
  // the rapporteur has not served (seed-data/briefs.ts, DEMO_BRIEF): the rapporteur reads it «لم تبلغ بعد», the plaintiff's counsel does not.
  {
    number: 1225,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أجهزة تكييف',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة ثاء كاف للتكييف', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 95', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.opposing' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة غين نون للتجهيز', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 33', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 58_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 4, lot 4ج: in preparation, held by the same rapporteur; the defendant's brief was served to the plaintiff and the reply
  // limit granted to her has run out: «اعتبار القضية جاهزة» is offered (seed-data/briefs.ts, DEMO_EXCHANGE).
  {
    number: 1226,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن معدات تبريد',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة صاد لام للتبريد', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 77', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.opposing' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة عين ميم للتجهيز', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 54', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 64_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 4, lot 4د: 1227, ready for «الأمر بإجراء تحقيق»; its defendant benefits from legal aid (seed-data/investigations.ts).
  {
    number: 1227,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أثاث مكتبي',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة قاف زاي للأثاث', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 41', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.opposing' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد ظاء راء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 18', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 46_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // 1228: an expertise ordered, its sum charged on the plaintiff, whose deposit limit runs.
  {
    number: 1228,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء أجرة أشغال تهيئة',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة غين طاء للأشغال', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 102', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.opposing' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة ياء ثاء للعقار', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، زنقة المثال، رقم 66', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 220_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 4, lot 4هـ: the expert's space (seed-data/investigations.ts, DEMO_EXPERT_FILES): each party natural, served in its account.
  {
    number: 1229,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء أجرة أشغال صباغة',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد قاف ميم', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 29', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد صاد هاء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 39', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 58_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1230,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال كهرباء',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد باء واو', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 30', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد نون طاء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 40', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 73_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1231,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال نجارة',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد ثاء ياء', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 31', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد دال قاف', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 41', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 91_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1232,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال تبليط',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد جيم دال', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 32', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد هاء واو', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 42', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 34_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1233,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال ترصيص',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد زاي حاء', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 34', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد طاء كاف', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 44', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 47_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1234,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال بناء سور',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد لام ميم', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 36', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد نون سين', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 46', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 82_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1235,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال عزل',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد عين فاء', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 38', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد صاد قاف', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 48', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 66_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1236,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال زجاج',
    rapporteur: 'judge.rapporteur.fifth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد راء شين', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 40', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد تاء ثاء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 50', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 39_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1237,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال تهيئة',
    rapporteur: 'judge.rapporteur.sixth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد ذال شين', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 52', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'المؤسسة العمومية النموذجية للتجهيز', quality: 'مدعى عليها', legalForm: 'مؤسسة عمومية', address: 'الدار البيضاء، شارع المثال، رقم 54', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 58_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1238,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن توريد معدات',
    rapporteur: 'judge.rapporteur.sixth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد ظاء ميم', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 56', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'المؤسسة العمومية النموذجية للنقل', quality: 'مدعى عليها', legalForm: 'مؤسسة عمومية', address: 'الدار البيضاء، شارع المثال، رقم 58', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 73_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1239,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال كهرباء',
    rapporteur: 'judge.rapporteur.sixth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد غين راء', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 60', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد ضاد فاء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 62', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 44_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1240,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال حدادة',
    rapporteur: 'judge.rapporteur.sixth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد خاء لام', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 64', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing', account: 'litigant' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد زاي تاء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 66', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.service', account: 'litigant.self' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 29_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1241,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن توريد مواد بناء',
    rapporteur: 'judge.rapporteur.seventh',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد كاف شين', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 68', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.producing' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد باء ضاد', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 70', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.ordered' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 33_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1242,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن خدمات صيانة',
    rapporteur: 'judge.rapporteur.seventh',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد سين عين', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 72', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.producing' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد تاء غين', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 74', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.ordered' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 47_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1243,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال صباغة',
    rapporteur: 'judge.rapporteur.seventh',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد ياء حاء', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 76', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.producing' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد جيم ظاء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 78', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.ordered' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 26_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1244,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن توريد تجهيزات مكتبية',
    rapporteur: 'judge.rapporteur.seventh',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد هاء ذال', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 80', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.producing' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد واو صاد', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 82', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.ordered' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 54_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 4, lot 4ط: the counter and additional claims (seed-data/claims.ts).
  {
    number: 1245,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن توريد مواد تغليف',
    rapporteur: 'judge.rapporteur.eighth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد حاء كاف', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 84', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.claiming' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد ذال نون', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 86', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.countering' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 41_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1246,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال كهرباء',
    rapporteur: 'judge.rapporteur.eighth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد كاف ثاء', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 88', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.claiming' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد شين ياء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 90', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.countering' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 38_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1247,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن خدمات نقل بضائع',
    rapporteur: 'judge.rapporteur.eighth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد فاء واو', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 92', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.claiming' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد لام غين', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 94', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.countering' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 52_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 4, lot 4ي: the same company client in two files (seed-data/lawyer-office.ts).
  {
    number: 1248,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن توريد مواد غذائية',
    rapporteur: 'judge.rapporteur.ninth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة قاف نون للتوزيع', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 96', locality: 'casablanca', addressSource: 'DECLARED', idNumber: 'RC-DEMO-1248', counsel: 'lawyer.partner' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد عين راء', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 98', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 47_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1249,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن توريد أدوات مكتبية',
    rapporteur: 'judge.rapporteur.ninth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة قاف نون للتوزيع', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 96', locality: 'casablanca', addressSource: 'DECLARED', idNumber: 'RC-DEMO-1248', counsel: 'lawyer.partner' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد صاد ميم', quality: 'مدعى عليه', address: 'الدار البيضاء، حي المثال، رقم 102', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 33_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // Phase 4, lot 4ك: the tools of the spaces (seed-data/space-tools.ts).
  {
    number: 1250,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن أشغال صيانة',
    rapporteur: 'judge.rapporteur.ninth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'NATURAL', name: 'السيد دال نون', quality: 'مدع', address: 'الدار البيضاء، حي النموذج، رقم 104', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.manager' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة واو هاء للأشغال', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 106', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 86_400 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1251,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء أقساط تأمين',
    rapporteur: 'judge.rapporteur.ninth',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة ياء كاف للتأمين', quality: 'مدعية', legalForm: sa, address: 'الدار البيضاء، زنقة المثال، رقم 108', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.manager' },
      { key: 'd', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيدة ياء ألف', quality: 'مدعى عليها', address: 'الدار البيضاء، حي المثال، رقم 110', locality: 'casablanca', addressSource: 'DECLARED', account: 'litigant.aided' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 9_600 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 312,
    kind: 'APPEAL',
    // the judgment appealed is a payment under a commercial contract
    caseType: '8201',
    subject: 'استئناف حكم في أداء ثمن خدمات نقل',
    rapporteur: 'counsellor.rapporteur',
    panel: 'apFirst',
    parties: [
      { key: 'a', side: 'APPELLANT', personKind: 'LEGAL', name: 'شركة راء واو للتأمين', quality: 'مستأنفة', legalForm: sa, address: 'الرباط، شارع النموذج، رقم 6', locality: 'rabat', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.defendants' },
      { key: 'r', side: 'RESPONDENT', personKind: 'LEGAL', name: 'شركة شين دال للنقل', quality: 'مستأنف عليها', legalForm: sarl, address: 'الدار البيضاء، زنقة المثال، رقم 21', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.plaintiff' },
    ],
    claims: [{ party: 'a', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 150_000 }],
  },
  // Phase 4, lot 4ل: the model case (seed-data/model-case.ts), its defendants without counsel: the path starts at their
  // counsel's appearance.
  {
    number: 1252,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن توريدات عن ست فواتير',
    rapporteur: 'judge.rapporteur.model',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة ألف للتوريدات', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 1', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.model.plaintiff', account: 'litigant.model.alif' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة باء للصناعة', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 2', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', idNumber: 'RC-DEMO-2002', account: 'litigant.model.baa' },
      { key: 'g', side: 'GUARANTOR', personKind: 'NATURAL', name: 'السيد جيم', quality: 'كفيل متضامن', address: 'الدار البيضاء، حي المثال، رقم 5', locality: 'casablanca', addressSource: 'DECLARED', idNumber: 'DM100301', account: 'litigant.model.jim' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 486_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  // The same case after its expertise (seed-expert.ts), its defendants represented.
  {
    number: 1253,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن توريدات عن ست فواتير',
    rapporteur: 'judge.rapporteur.model',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة ألف للتوريدات', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، شارع النموذج، رقم 1', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', counsel: 'lawyer.model.plaintiff', account: 'litigant.model.alif' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة باء للصناعة', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 2', locality: 'casablanca', addressSource: 'COMMERCIAL_REGISTER', idNumber: 'RC-DEMO-2002', account: 'litigant.model.baa', counsel: 'lawyer.model.defendants' },
      { key: 'g', side: 'GUARANTOR', personKind: 'NATURAL', name: 'السيد جيم', quality: 'كفيل متضامن', address: 'الدار البيضاء، حي المثال، رقم 5', locality: 'casablanca', addressSource: 'DECLARED', idNumber: 'DM100301', account: 'litigant.model.jim', counsel: 'lawyer.model.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 486_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1254,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن توريد معدات',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة قاف راء للتوريد', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 61', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة شين تاء للمقاولات', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 62', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.defendants' },
      { key: 'd2', side: 'DEFENDANT', personKind: 'NATURAL', name: 'السيد ثاء خاء', quality: 'مدعى عليه', address: 'الدار البيضاء، زنقة المثال، رقم 63', locality: 'casablanca', addressSource: 'DECLARED' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 96_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1255,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء واجبات خدمات',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة ذال ضاد للخدمات', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 64', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة ظاء غين للتجارة', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 65', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.defendants' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 54_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
  {
    number: 1256,
    kind: 'FIRST_INSTANCE',
    caseType: '8201',
    subject: 'أداء ثمن بضاعة',
    rapporteur: 'judge.rapporteur',
    panel: 'fiFirst',
    parties: [
      { key: 'p', side: 'PLAINTIFF', personKind: 'LEGAL', name: 'شركة ألف كاف للتوزيع', quality: 'مدعية', legalForm: sarl, address: 'الدار البيضاء، زنقة النموذج، رقم 66', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.plaintiff' },
      { key: 'd', side: 'DEFENDANT', personKind: 'LEGAL', name: 'شركة باء لام للبيع', quality: 'مدعى عليها', legalForm: sarl, address: 'الدار البيضاء، شارع المثال، رقم 67', locality: 'casablanca', addressSource: 'DECLARED', counsel: 'lawyer.opposing' },
    ],
    claims: [
      { party: 'p', category: 'PRINCIPAL', nature: 'DEBT', dirhams: 38_000 },
      { party: 'p', category: 'PRINCIPAL', nature: 'COSTS', dirhams: null },
    ],
  },
];

/**
 * The hearings each demo panel holds («جدول جلسات الهيئة», Phase 3, lot 4ز): its weekdays (1 Monday to 5
 * Friday), its hour and its room, from tomorrow for the weeks given, skipping the holidays of the calendar in
 * force. The court programs them in Phase 9; until then the demo data stand for its programme (presumed).
 */
export interface DemoPanelSchedule {
  readonly panel: 'fiFirst' | 'fiSecond' | 'apFirst';
  readonly weekdays: readonly number[];
  readonly time: string;
  readonly room: string;
}

export const DEMO_HEARING_SCHEDULE: { readonly weeks: number; readonly panels: readonly DemoPanelSchedule[] } = {
  weeks: 6,
  panels: [
    { panel: 'fiFirst', weekdays: [1, 3], time: '09:30', room: 'القاعة 2' },
    { panel: 'fiSecond', weekdays: [2, 4], time: '10:30', room: 'القاعة 3' },
    { panel: 'apFirst', weekdays: [3], time: '10:00', room: 'القاعة 1' },
  ],
};

/**
 * The files of lot 4ز the president assigns to the demo rapporteur by an act of station 3, which she has
 * not opened yet («ملفات جديدة»), and the reason he gives when the rule proposes another judge (decision
 * 113). The reason is presumed, as every demo datum.
 */
export const DEMO_NEW_FILES = {
  numbers: [1214, 1215],
  judge: 'judge.rapporteur',
  reason: 'تخصص القاضية في نزاعات التوريد التجاري المعروضة على الهيئة التجارية الأولى (تعليل مفترض لبيئة العرض)',
} as const;

/**
 * The file of شطر 5أ the demo rapporteur summons through the acts of stations 2 to 4 (stamped, assigned, its
 * hearing set to the proposed one, its parties summoned), so that the notification office finds its envelopes
 * ready (seed-lot5.ts). The reason is the president's when the rule proposes another judge (decision 113).
 */
export const DEMO_SUMMONED_FILES = {
  numbers: [1216, 1218],
  judge: 'judge.rapporteur',
  reason: 'تخصص القاضية في نزاعات التوريد التجاري المعروضة على الهيئة التجارية الأولى (تعليل مفترض لبيئة العرض)',
} as const;

/**
 * The file whose defendant the demo rapporteur orders served by the clerk («الأمر بالتبليغ بطريقة أخرى», art. 83),
 * summoned like the others and then executed by the demo notification clerk, so that «شهادات ورقية منتظرة» holds
 * a file awaiting its paper certificate (seed-lot5.ts). The reason is the rapporteur's, in the signed order;
 * presumed, as every demo datum.
 */
export const DEMO_CLERK_SERVED_FILES = {
  numbers: [1217],
  judge: 'judge.rapporteur',
  clerk: 'clerk.notification',
  reason: 'تخصص القاضية في نزاعات التوريد التجاري المعروضة على الهيئة التجارية الأولى (تعليل مفترض لبيئة العرض)',
  channelReason: 'تعذر تبليغ المدعى عليه بالوسيلة العادية، فيبلغ بواسطة كتابة الضبط (تعليل مفترض لبيئة العرض)',
} as const;

/**
 * The files of شطر 6أ the demo rapporteur summons and the notification clerk dispatches, the defendant of each served
 * by a bailiff (seed-lot6.ts): the envelope of the first waits for the plaintiff's lawyer to designate a bailiff
 * (art. 87), the second goes at «تنفيذ» to the bailiff designated when it was filed, as the filing of an application
 * records it. The reason is the president's when the rule proposes another judge (decision 113); presumed, as every demo datum.
 */
export const DEMO_BAILIFF_FILES = {
  judge: 'judge.rapporteur',
  clerk: 'clerk.notification',
  /** the file whose bailiff nobody designated: its envelope waits */
  undesignated: 1219,
  /** the file whose bailiff was designated at filing, by the plaintiff's lawyer who filed it */
  designatedAtFiling: { number: 1220, bailiff: 'bailiff.second', filedBy: 'lawyer.designating' },
  /** the file whose defendant is a territorial collectivity (art. 84), its bailiff designated at filing as well */
  localAuthority: { number: 1221, bailiff: 'bailiff.second', filedBy: 'lawyer.designating' },
  reason: 'تخصص القاضية في نزاعات التوريد التجاري المعروضة على الهيئة التجارية الأولى (تعليل مفترض لبيئة العرض)',
} as const;

/**
 * The files of شطر 6ج whose defendant's service failed (seed-lot6.ts): summoned by the clerk's channel, dispatched, its
 * paper certificate filed by the notification clerk and drawn «تعذر التبليغ» by the rapporteur, so that «الاستعلام عن
 * العنوان» is open to him. The card number of each defendant has an entry in the simulated database of the card
 * (address), fictitious like every datum. 1223 is the browser spec's file, held by another rapporteur than the demo one.
 */
export const DEMO_FAILED_SERVICE_FILES = {
  clerk: 'clerk.notification',
  files: [
    { number: 1222, judge: 'judge.rapporteur' },
    { number: 1223, judge: 'judge.rapporteur.third' },
  ],
  reason: 'تخصص القاضي في نزاعات التوريد التجاري المعروضة على الهيئة التجارية الأولى (تعليل مفترض لبيئة العرض)',
  channelReason: 'تعذر تبليغ المدعى عليه بالوسيلة العادية، فيبلغ بواسطة كتابة الضبط (تعليل مفترض لبيئة العرض)',
  /** the entries of the simulated database of the national card, by card number */
  cards: [
    { key: 'DM100222', data: { address: 'الدار البيضاء، زنقة العنوان الاحتياطي، رقم 7', locality: 'casablanca' } },
    { key: 'DM100223', data: { address: 'الدار البيضاء، شارع العنوان الاحتياطي، رقم 11', locality: 'casablanca' } },
    // the model case's guarantor (tests/acceptance/model-case-filing.fixture.ts): an address other than the application's
    { key: 'DM100301', data: { address: 'الدار البيضاء، زنقة العنوان الاحتياطي، رقم 23', locality: 'casablanca' } },
  ],
} as const;

/**
 * The names the seed wrote in "caseType" before review IR-40, and the code of
 * the table each one stands for: a database seeded before then gets the code
 * in place at the next run of the seed.
 */
export const LEGACY_DEMO_CASE_TYPES: Readonly<Record<string, string>> = {
  COMMERCIAL_PAYMENT: '8201',
  COMMERCIAL_DAMAGES: '8202',
  APPEAL_COMMERCIAL: '8201',
};

/** The demo texts of deposited and generated documents (data, not code). */
export const DEMO_TEXTS = {
  applicationTitle: 'المقال الافتتاحي',
  exhibitTitle: 'الفواتير وسندات التسليم',
  briefTitle: 'مذكرة جوابية',
  appealTitle: 'مقال الاستئناف',
  summonsTitle: 'أمر بالاستدعاء وتبليغ المقال الافتتاحي',
  expertiseTitle: 'أمر بإجراء خبرة حسابية',
  judgmentTitle: 'حكم',
  nameJoiner: ' و',
  summons: 'باستدعاء الأطراف لجلسة {date}، وتبليغ نسخة من المقال الافتتاحي إلى المدعى عليه، مع الإشارة إلى وجوب تقديم مذكرات الدفاع والمستندات قبل الجلسة.',
  expertise: 'بإجراء خبرة حسابية يعهد بها إلى الخبير السيد تاء، لتحديد المبالغ المؤداة فعلا ورصيد الحساب بين الطرفين.',
  deposit: 'وبإيداع مبلغ 8.000 درهم بصندوق المحكمة من طرف المدعية داخل أجل خمسة عشر يوما من تاريخ تبليغ هذا الأمر.',
} as const;
