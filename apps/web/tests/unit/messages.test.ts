// Interface texts (contract §9, docs/glossary.md): the Arabic files are the
// reference; every label of a role, a procedural state, a notification kind and
// a space equals the approved term of the glossary letter for letter; the
// glossary's style rules hold for every Arabic text.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHECK_CODES, CLAIM_NATURE_CODES, ROLE_CODES, ROLES, assessCourtFee, type FeeRuleSet } from '@mahkama/core';
import { AR_FILES, MESSAGES } from '@/i18n/messages';
import { PAGES } from '@/server/http/page-registry';
import { ruleSourceFiles } from '@/server/rules/store';

const REPO = join(import.meta.dirname, '..', '..', '..', '..');
const ar = MESSAGES.ar;

interface GlossaryRow {
  readonly term: string;
  readonly keys: readonly string[];
}

function glossaryRows(): GlossaryRow[] {
  const rows: GlossaryRow[] = [];
  for (const line of readFileSync(join(REPO, 'docs', 'glossary.md'), 'utf8').split('\n')) {
    if (!line.startsWith('|') || line.startsWith('| ---')) continue;
    const cells = line.replace(/^\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
    const [, term, , keyCell] = cells;
    if (term === undefined || keyCell === undefined) continue;
    const keys = Array.from(keyCell.matchAll(/`([A-Za-z][\w.-]*)`/g), (m) => m[1] ?? '').filter(Boolean);
    if (keys.length > 0) rows.push({ term, keys });
  }
  return rows;
}

const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;
const placeholders = (text: string) => Array.from(text.matchAll(PLACEHOLDER), (m) => m[1]).sort();

// Arabic-Indic and Eastern Arabic-Indic digits, built from code points.
const range = (from: number, to: number) => `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`;
const INDIC_DIGITS = new RegExp(`[${range(0x660, 0x669)}${range(0x6f0, 0x6f9)}]`, 'u');

const BANNED_PHRASES = ['رائع', 'تهانينا', 'أوشكت على الانتهاء', 'مرحبا بك', 'مرحبا'];
const TECHNICAL_TERMS = /\b(OTP|2FA|MFA|session|token|CSRF|cookie|API|JSON|HTTP|URL|database|bug)\b/i;
/** Keys whose value is a language name written in that language. */
const LANGUAGE_NAME_KEYS = /^shell\.language\./;

describe('message files', () => {
  it('define each key in one Arabic file only', () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const [file, messages] of Object.entries(AR_FILES)) {
      for (const key of Object.keys(messages)) {
        const previous = seen.get(key);
        if (previous) duplicates.push(`${key} (${previous}, ${file})`);
        seen.set(key, file);
      }
    }
    expect(duplicates).toEqual([]);
  });

  it('translate into French and Tamazight only keys that exist in Arabic, with the same placeholders', () => {
    for (const locale of ['fr', 'zgh'] as const) {
      for (const [key, value] of Object.entries(MESSAGES[locale])) {
        expect(Object.hasOwn(ar, key), `${locale}: ${key}`).toBe(true);
        expect(placeholders(value), `${locale}: ${key}`).toEqual(placeholders(ar[key] ?? ''));
      }
    }
  });

  it('give every page a screen title', () => {
    for (const page of PAGES) {
      const name = page.path === '/' ? 'home' : page.path.slice(1).replaceAll('/', '-');
      expect(Object.hasOwn(ar, `screens.${name}`), page.path).toBe(true);
    }
  });

  it('name every role, and the president of an appeal court separately', () => {
    for (const code of ROLE_CODES) {
      expect(ar[`roles.${code}`], code).toBeTruthy();
      expect(ROLES[code].code).toBe(code);
    }
    expect(ar['roles.COURT_PRESIDENT_APPEAL']).toBeTruthy();
  });

  it('word every check before signature, the missing category of a public-law person included (independent review IR-01)', () => {
    for (const code of CHECK_CODES) expect(ar[`filing.check.${code}`], code).toBeTruthy();
    expect(CHECK_CODES.map(String)).toContain('PUBLIC_ENTITY_KIND_MISSING');
    // The card shows the category as a required field, and says why.
    expect(ar['filing.card.requiredField']).toContain('{label}');
    expect(ar['filing.card.publicEntityKindHint']).toBeTruthy();
  });

  it('words the check that blocks an electronic filing whose lawyer acts for no plaintiff, by the name of the box to tick (independent review IR-02)', () => {
    expect(CHECK_CODES.map(String)).toContain('FILER_REPRESENTS_NO_PLAINTIFF');
    const text = ar['filing.check.FILER_REPRESENTS_NO_PLAINTIFF'];
    expect(text).toBeTruthy();
    // The lawyer reads, in the check, the label of the box he finds on the card.
    expect(text).toContain(`«${ar['filing.card.representedByFiler'] ?? ''}»`);
  });

  it('word the basis of every line of a fee, the line of an unvalued claim included, and the mark that goes with an unsettled amount (independent review IR-04, IR-26)', () => {
    const table = ruleSourceFiles().find((f) => f.kind === 'FEES' && f.validTo === null)?.content as FeeRuleSet;
    const assessment = assessCourtFee({
      claims: [
        { nature: 'DEBT', amountCents: 5_000_000 },
        { nature: 'OTHER', amountCents: null },
      ],
      filing: 'APPEAL',
      schedule: table,
    });
    expect(assessment.lines.map((line) => line.kind)).toEqual(['PROPORTIONAL', 'SURCHARGE', 'APPEAL_SURCHARGE', 'UNVALUED_CLAIM', 'PLEADING']);
    for (const line of assessment.lines) expect(ar[line.basis], line.basis).toBeTruthy();
    // The line of an unvalued claim names the claim: every nature has its label.
    for (const nature of CLAIM_NATURE_CODES) expect(ar[`case.claims.nature.${nature}`], nature).toBeTruthy();
    expect(ar['fees.basis.unvaluedClaim']).toContain('{claim}');
    // One wording of the mark, the glossary's, for the screens and the printed receipts.
    expect(ar['common.provisionalValue']).toBe('قيمة مؤقتة غير مؤكدة');
    // The screen of the fee says what is unsettled: the rates, the way they apply, the claim without amount.
    expect(ar['filing.fee.uncertainWhy']).toMatch(/طريقة/);
    expect(ar['filing.fee.uncertainWhy']).toMatch(/غير محدد القيمة|غير المحددة القيمة/);
  });

  it('word the event every time limit runs from and what its lapse entails, in every version of the table, and the fixed notice of an unsettled date (P1-A-16, IR-05)', () => {
    interface Rule {
      code: string;
      startsFrom: string;
      effectOnExpiry: string;
    }
    const tables = ruleSourceFiles().filter((f) => f.kind === 'TIME_LIMITS');
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables) {
      for (const rule of (table.content as { rules: Rule[] }).rules) {
        expect(ar[`case.deadlines.start.${rule.startsFrom}`], `${table.version} ${rule.code} start`).toBeTruthy();
        expect(ar[`case.deadlines.effect.${rule.effectOnExpiry}`], `${table.version} ${rule.code} effect`).toBeTruthy();
        expect(ar[`case.deadlines.rule.${rule.code}`], `${table.version} ${rule.code} label`).toBeTruthy();
      }
    }
    // The notice the answer to open question 1 promises, beside every counter whose date is unsettled.
    expect(ar['case.deadlines.courtDecides']).toBe('العبرة بما تقرره المحكمة.');
  });

  it('word every kind of address the case page shows, the quality of a party, and the place of a natural person’s address on the card (independent review IR-08)', () => {
    const schema = readFileSync(join(REPO, 'apps', 'web', 'prisma', 'schema.prisma'), 'utf8');
    const block = /^enum AddressKind \{([^}]*)\}/m.exec(schema)?.[1] ?? '';
    const kinds = block.split('\n').map((line) => line.replace(/\/\/.*$/, '').trim()).filter((line) => /^[A-Z_]+$/.test(line));
    expect(kinds).toContain('RESIDENCE');
    for (const kind of kinds) expect(ar[`case.parties.address.${kind}`], kind).toBeTruthy();
    expect(ar['case.parties.quality']).toBe(ar['filing.card.quality']);
    // «الموطن» and «محل الإقامة» are two choices of the card, worded as art. 77 words them.
    expect(ar['filing.card.addressKinds.DOMICILE']).toBe('الموطن');
    expect(ar['filing.card.addressKinds.RESIDENCE']).toBe('محل الإقامة');
    expect(ar['filing.card.addressKinds.DOMICILE']).toBe(ar['case.parties.address.DOMICILE']);
    expect(ar['filing.card.addressKinds.RESIDENCE']).toBe(ar['case.parties.address.RESIDENCE']);
    // The locality of the address, from the list of the first screen, or outside the Kingdom and its country (arts. 88, 89).
    for (const key of ['filing.card.address', 'filing.card.locality', 'filing.card.localityHint', 'filing.card.abroad', 'filing.card.country']) expect(ar[key], key).toBeTruthy();
    expect(ar['filing.card.localityHint']).toMatch(/88/);
    expect(ar['filing.card.localityHint']).toMatch(/89/);
  });
});

describe('glossary', () => {
  const rows = glossaryRows();

  it('is parsed', () => {
    expect(rows.length).toBeGreaterThan(100);
  });

  it('fixes the label of every role, state, notification kind and space, letter for letter', () => {
    const governed = /^(roles|states|notificationKinds|spaces)\./;
    const checked = rows.flatMap((row) => row.keys.filter((k) => governed.test(k)).map((key) => ({ key, term: row.term })));
    expect(checked.length).toBeGreaterThan(40);
    for (const { key, term } of checked) {
      expect(ar[key], key).toBe(term);
    }
  });

  it('is respected by every other key already in use', () => {
    for (const row of rows) {
      for (const key of row.keys) {
        const value = ar[key];
        // Keys of later phases are not in the files yet; templates carry placeholders.
        if (value === undefined || value.includes('{')) continue;
        expect(value, key).toBe(row.term);
      }
    }
  });
});

describe('the abandoned terms of the glossary (decision 111: one word for each concept)', () => {
  // Every row's last column names the words the glossary leaves for its term. A
  // phrase of two words or more (or one with a colon) is a word of its own, so no
  // message may use it, whatever the bracket after it says: a bracket gives the
  // reason, the source or the other concept the phrase keeps, and a phrase kept
  // for another concept is allowed only in the contexts reviewed below. Single
  // words are left out: they are ordinary words elsewhere («الحساب», «الرئيس»),
  // and so are the «… وحده» entries, which forbid a word alone.
  //
  // Before the search the text is normalized (no vowel marks, no tatweel, single
  // spaces), and the approved terms that contain the phrase are masked
  // («القاضي المكلف» inside «القاضي المكلف بالقضية»). A phrase counts as a word
  // when no letter touches it, save up to two attached particles before it
  // (و، ب، ل، ف، ك), and «لل» for «ال» after the preposition.
  const normalize = (text: string) =>
    text
      .replace(/[\u200b-\u200f\u2066-\u2069]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/\u0640/g, '')
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[\u0622\u0623\u0625]/g, '\u0627');
  const cells = readFileSync(join(REPO, 'docs', 'glossary.md'), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('|') && !line.startsWith('| ---'))
    .map((line) => line.replace(/^\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim()))
    .filter((row) => row.length >= 5);
  const approved = [...new Set(cells.map((row) => normalize(row[1] ?? '')).filter((term) => term.length > 2))];
  const abandoned = cells.flatMap((row) => {
    // Commas inside a bracket belong to the bracket.
    const column = (row[4] ?? '').replace(/\([^)]*\)/g, (bracket) => bracket.replace(/[،,؛]/g, ' '));
    // What follows the first «؛» outside a bracket is a note on the column, not an abandoned word.
    return (column.split('؛')[0] ?? '')
      .split(/[،,]/)
      .map((part) => part.replace(/\([^)]*\)/g, ''))
      // A phrase in guillemets is the guillemets' content: what follows them qualifies it («…» معرفا).
      .map((part) => /«[^»]+»/.exec(part)?.[0] ?? part)
      .map((part) => normalize(part.replace(/[«»]/g, '').trim()))
      .filter((w) => (w.includes(' ') || w.includes(':')) && !/ وحد(ه|ها)$/.test(w) && w !== '—')
      .map((word) => ({ word, term: normalize(row[1] ?? '') }));
  });
  const LETTER = /[ء-يٱ-ۓA-Za-z0-9]/u;
  const PARTICLES = 'وبلفك';
  const forms = (word: string) => (word.startsWith('ال') ? [word, `لل${word.slice(2)}`] : [word]);
  /** Whether `word` occurs in `text` as a word of its own. */
  const occurs = (text: string, word: string): boolean => {
    for (const form of forms(word)) {
      for (let at = text.indexOf(form); at >= 0; at = text.indexOf(form, at + 1)) {
        let start = at;
        for (let n = 0; n < 2 && start > 0 && PARTICLES.includes(text[start - 1] ?? ''); n += 1) start -= 1;
        const before = [at, start].some((s) => s === 0 || !LETTER.test(text[s - 1] ?? ''));
        const end = at + form.length;
        const after = end >= text.length || !LETTER.test(text[end] ?? '');
        if (before && after) return true;
      }
    }
    return false;
  };
  const mask = (text: string, longer: string) => {
    let out = text;
    for (const form of forms(longer)) out = out.split(form).join('\u0000'.repeat(form.length));
    return out;
  };
  // The contexts in which a phrase the glossary leaves names another concept,
  // reviewed one by one; masked before the search, wherever they occur.
  const OTHER_CONCEPT_CONTEXTS: Readonly<Record<string, readonly string[]>> = {
    // the signing code, for which the glossary keeps the word (row «رمز التأكيد»)
    'الرمز السري': ['الرمز السري للتوقيع'],
    // another actor of art. 605
    'الوكيل القضائي': ['الوكيل القضائي للجماعات الترابية'],
    // the bailiff's record of enforcement, another document than the certificate of service
    'محضر التبليغ': ['محضر التبليغ والإعذار'],
  };
  // The messages that use a phrase for another concept, reviewed one by one: the phrase, masked in that message only.
  const OTHER_CONCEPT_KEYS: Readonly<Record<string, string>> = {
    // the signing code refused, the code the glossary keeps the word for
    'errors.SIGNING_SECRET_INVALID': 'الرمز السري',
    // where the number of the file is printed, not the state «في التبليغ» of a file
    'track.hint': 'في الاستدعاء',
    // typing the new password a second time when activating an account, not «إعادة التحقق من الهوية»
    'activate.passwordConfirm': 'تأكيد كلمة السر',
    // a notification not yet read, paired with «مقروء»; «لم يفتح بعد» is the state of a new file
    'notifications.unread': 'غير مقروء',
    // the platform unavailable for a moment, not an AI function left without a model
    'errors.UNAVAILABLE': 'الخدمة غير متاحة',
    // the panel's deliberation, a space inside «فضاء رئيس الهيئة وأعضائها»
    'actions.case.deliberation.open.label': 'فضاء المداولة',
  };
  const contextsOf = new Map(Object.entries(OTHER_CONCEPT_CONTEXTS).map(([word, contexts]) => [normalize(word), contexts.map(normalize)]));
  const keyExceptions = new Map(Object.entries(OTHER_CONCEPT_KEYS).map(([key, word]) => [key, normalize(word)]));
  const containing = new Map(abandoned.map(({ word }) => [word, approved.filter((a) => a !== word && a.includes(word))]));

  it('lists abandoned phrases, and finds one written with particles, «لل», before a comma, with a vowel mark or a tatweel', () => {
    expect(abandoned.length).toBeGreaterThan(300);
    expect(occurs(normalize('يطلع عليه رئيس المحكمة ونائبه المفوض وحدهما'), 'نائبه المفوض')).toBe(true);
    expect(occurs(normalize('ويتسلم فيه المفوض الملكي، أمام القضاء'), 'المفوض الملكي')).toBe(true);
    expect(occurs(normalize('الرأي المكتوب للمفوض الملكي'), 'المفوض الملكي')).toBe(true);
    expect(occurs(normalize('وبنائبه المفوض'), 'نائبه المفوض')).toBe(true);
    expect(occurs(normalize('تفتح دعوىً جديـدة'), 'دعوى جديدة')).toBe(true);
    expect(occurs(normalize('القاضي المكلفون'), 'القاضي المكلف')).toBe(false);
    expect(abandoned.some((a) => a.word === 'كلمة المرور')).toBe(true);
    expect(abandoned.some((a) => a.word === 'الطلب غير محدد القيمة')).toBe(true);
    expect(occurs(normalize('كلمة\u200c المرور'), normalize('كلمة المرور'))).toBe(true);
    expect(occurs(normalize('كلمة\nالمرور'), 'كلمة المرور')).toBe(true);
    expect(occurs(normalize('إشعار التوصل'), normalize('اشعار التوصل'))).toBe(true);
  });

  it('are used by no message', () => {
    const found: string[] = [];
    for (const [key, value] of Object.entries(ar)) {
      const text = normalize(value);
      for (const { word, term } of abandoned) {
        let masked = text;
        for (const longer of containing.get(word) ?? []) masked = mask(masked, longer);
        for (const context of contextsOf.get(word) ?? []) masked = mask(masked, context);
        if (keyExceptions.get(key) === word) masked = masked.split(word).join('\u0000'.repeat(word.length));
        if (occurs(masked, word)) found.push(`${key}: «${word}» → «${term}»`);
      }
    }
    expect(found).toEqual([]);
  });

  it('keep each reviewed exception where it names', () => {
    for (const [key, word] of Object.entries(OTHER_CONCEPT_KEYS)) expect(ar[key], key).toContain(word);
    for (const [word, contexts] of Object.entries(OTHER_CONCEPT_CONTEXTS)) {
      expect(abandoned.some((a) => a.word === normalize(word)), word).toBe(true);
      for (const context of contexts) expect(Object.values(ar).some((v) => v.includes(context)), context).toBe(true);
    }
  });

  it('say «بصندوق المحكمة», never «بالصندوق» (glossary, «الأداء بصندوق المحكمة»; art. 119)', () => {
    expect(Object.entries(ar).filter(([, v]) => /(^|[^ء-ي])بالصندوق/u.test(v)).map(([k]) => k)).toEqual([]);
  });

  it('word the two causes of a failed service as «تعذر التبليغ» with its cause (decision 105)', () => {
    expect(ar['case.services.status.FAILED_UNKNOWN']?.startsWith('تعذر التبليغ')).toBe(true);
    expect(ar['case.services.status.FAILED_MOVED']?.startsWith('تعذر التبليغ')).toBe(true);
  });

  it('name the tab of the notifications of a file as the glossary names the notifications', () => {
    expect(ar['case.tabs.notifications']).toBe('الإشعارات');
  });
});

describe('style of the Arabic texts', () => {
  const entries = Object.entries(ar);

  it('has no exclamation mark and no emoji', () => {
    for (const [key, value] of entries) {
      expect(value.includes('!') || value.includes('¡'), key).toBe(false);
      expect(/\p{Extended_Pictographic}/u.test(value), key).toBe(false);
    }
  });

  it('has no friendly or commercial phrase', () => {
    for (const [key, value] of entries) {
      for (const phrase of BANNED_PHRASES) expect(value.includes(phrase), `${key}: ${phrase}`).toBe(false);
    }
  });

  it('has no technical term and no Latin text outside language names', () => {
    for (const [key, value] of entries) {
      if (LANGUAGE_NAME_KEYS.test(key)) continue;
      const text = value.replace(PLACEHOLDER, '');
      expect(TECHNICAL_TERMS.test(text), key).toBe(false);
      expect(/[A-Za-z]/.test(text), key).toBe(false);
    }
  });

  it('writes numbers with Latin digits', () => {
    for (const [key, value] of entries) expect(INDIC_DIGITS.test(value), key).toBe(false);
  });

  it('refers to articles of this law, never to the repealed "فصل"', () => {
    for (const [key, value] of entries) expect(/الفصل\s+\d/.test(value), key).toBe(false);
  });
});
