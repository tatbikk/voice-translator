// docs/state-machine.md carries, between two markers, the table generated from
// the declarative file packages/core/src/procedure/transitions.ts: this test
// fails when they differ. To regenerate after a change of the table:
//   UPDATE_STATE_MACHINE_DOC=1 npx vitest run --config vitest.config.ts tests/unit/state-machine-doc.test.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AUTOMATIC_TRANSITIONS, PROCEDURE_ACTIONS, type AutomaticTransition, type Condition, type ProcedureAction } from '@mahkama/core';
import { MESSAGES } from '@/i18n/messages';

const DOC = fileURLToPath(new URL('../../../../docs/state-machine.md', import.meta.url));
const BEGIN = '<!-- BEGIN GENERATED: transitions.ts -->';
const END = '<!-- END GENERATED: transitions.ts -->';
const ar = MESSAGES.ar;

const RELATIONS: Readonly<Record<string, string>> = {
  COUNSEL: 'ينوب عن طرف',
  SUMMONS_HOLDER: 'يحمل رمز الاستدعاء',
  RAPPORTEUR: 'المقرر في الملف',
  PANEL: 'من هيئته',
  PRESIDES: 'رئيس التشكيلة التي تنظر في الملف',
  HEARING_CLERK: 'كاتب تلك التشكيلة',
  COURT_STAFF: 'من محكمته',
  PROSECUTION: 'أحيل عليها',
  COMMISSIONER: 'أحيل عليه أمام المحكمة الإدارية',
  EXPERT: 'مهمته مفتوحة',
  APPOINTED_EXPERT: 'الخبير المعين',
  FILING_EXPERT: 'خبير أودع تقريره في الملف',
  LITIGANT: 'طرف قبل التبليغ الإلكتروني',
  ADMIN_PARTY: 'إدارة طرف',
  GARNISHEE: 'المحجوز لديه',
  NEXT_SIGNER: 'حل دوره في التوقيع',
  MINUTES_SIGNER: 'ينتظر المحضر أو ملحقه توقيعه',
  MINUTES_WRITER: 'كاتب الجلسة التي لم يوقع محضرها بعد',
  MINUTES_CLERK_SIGNER: 'كاتب محضر اتخذ القرار في جلسته',
  MINUTES_CORRECTOR: 'كاتب محضر وقعاه معا',
  CASSATION_ACCREDITED: 'مقبول للترافع أمام محكمة النقض',
  AGENT: 'العون المكلف',
  PRESIDENT_DEPUTY: 'ينوب عن رئيس المحكمة بتفويض ساري',
};

/** Who an act informs (NotifyTarget). */
const NOTIFIED: Readonly<Record<string, string>> = {
  RAPPORTEUR: 'المقرر',
  RAPPORTEUR_OR_PRESIDENT: 'المقرر، أو رئيس المحكمة قبل تعيينه',
  COUNSEL: 'محامو الأطراف',
  PARTIES: 'الأطراف ومحاموهم',
  PROSECUTION_OF_COURT: 'النيابة العامة لدى المحكمة',
  REGISTRY: 'كتابة الضبط',
  FORMER_RAPPORTEUR: 'المقرر السابق',
  DESIGNATOR: 'من عين المفوض القضائي',
  DESIGNATED_BAILIFF: 'المفوض القضائي المعين',
  SERVED_ACCOUNTS: 'أصحاب الحسابات التي أودع فيها التبليغ',
  APPOINTED_EXPERT: 'الخبير المعين',
  FILING_EXPERT: 'الخبير الذي أودع التقرير',
  CASHIER: 'صندوق المحكمة',
  COURT_PRESIDENT: 'رئيس المحكمة',
  PANEL_PRESIDENT: 'رئيس الهيئة',
  EXECUTING_OFFICE: 'المكتب الذي وجه إليه الأمر',
};

/** The envelope's states an act leads to (review R4). */
const ENVELOPE_STATES: Readonly<Record<string, string>> = {
  READY: ar['case.services.status.READY'] ?? 'READY',
  IN_PROGRESS: ar['case.services.status.IN_PROGRESS'] ?? 'IN_PROGRESS',
  DONE: 'منته بشهادة التسليم',
};

/** When an awaited act awaits its holder, under its further conditions (review R3). */
function awaitedCell(action: ProcedureAction): string {
  if (!action.awaited) return '';
  const one = (c: Condition): string => ('notFact' in c ? `ما لم يثبت \`${c.notFact}\`` : 'fact' in c ? `ما دام \`${c.fact}\`` : 'anyOf' in c ? c.anyOf.map(one).join(' أو ') : JSON.stringify(c));
  const conditions = action.awaitedWhen.map(one);
  return conditions.length ? `نعم، ${conditions.join(' و')}` : 'نعم';
}

/** The three levels of the conception (decision 95). */
const LEVELS: Readonly<Record<string, string>> = {
  HUMAN_DECISION: 'قرار بشري',
  SCRIPT: 'سكريبت',
  AI_ASSIST: 'ذكاء اصطناعي مساعد',
};

const label = (key: string) => ar[key] ?? key;
const cell = (text: string) => text.replaceAll('|', '\\|');

function holders(action: ProcedureAction): string {
  return action.holders
    .map((h) => {
      const roles = h.roles.map((r) => label(`roles.${r}`)).join('، ');
      const relations = h.relations.map((r) => RELATIONS[r] ?? r).join('، ');
      return relations ? `${roles} (${relations})` : roles;
    })
    .join('؛ ');
}

/**
 * What the act does besides its next status (independent review IR-10): the facts
 * it establishes and those it ends, the limits it opens, meets and closes (applied
 * by the applier, decision 73), the document it adds to the file and who it informs.
 */
function effects(action: ProcedureAction | AutomaticTransition): string {
  const limits = (codes: readonly string[]) => codes.map((c) => label(`case.deadlines.rule.${c}`)).join('، ');
  const facts = (codes: readonly string[]) => codes.map((f) => `\`${f}\``).join('، ');
  return [
    action.sets.length ? `يثبت ${facts(action.sets)}` : '',
    action.setsParty.length ? `يثبت للطرف ${facts(action.setsParty)}` : '',
    action.clears.length ? `ينهي ${facts(action.clears)}` : '',
    'clearsParty' in action && action.clearsParty.length ? `ينهي للطرف الذي بلغ لجلسة أخرى ${facts(action.clearsParty)}` : '',
    action.opens.length ? `يفتح ${limits(action.opens)}` : '',
    action.meets.length ? `يتم داخل ${limits(action.meets)}` : '',
    action.closes.length ? `يقفل ${limits(action.closes)}` : '',
    action.files ? `يضم ${label(`case.docType.${action.files}`)}` : '',
    // What an automatic transition records outside the file (lot 4هـ): the roll is the hearing's, not a document of the file.
    'records' in action && action.records.includes('HEARING_ROLL') ? 'يدون نسخة جديدة من جدول كل جلسة تغيرت، بملفاتها مرتبة وبصمتها' : '',
    // What an act on an envelope does to it (review R4).
    'envelopeNext' in action && action.envelopeNext ? `ينقل الطي إلى «${ENVELOPE_STATES[action.envelopeNext] ?? action.envelopeNext}»` : '',
    'setsEnvelope' in action && action.setsEnvelope.length ? `يثبت للطي ${facts(action.setsEnvelope)}` : '',
    'releasesAgent' in action && action.releasesAgent ? 'يعيد الطي دون مفوضه إلى من عينه' : '',
    action.notifies.length ? `يخبر ${action.notifies.map((n) => NOTIFIED[n] ?? n).join('، ')}` : '',
  ]
    .filter((part) => part !== '')
    .join('؛ ');
}

function render(): string {
  const rows = PROCEDURE_ACTIONS.map((a) =>
    [
      label(`actions.${a.code}.label`),
      `\`${a.code}\``,
      String(a.station),
      a.statuses.map((s) => label(`states.${s}`)).join('، '),
      holders(a),
      a.signature ? (a.reasonRequired ? 'نعم، معللا' : 'نعم') : '',
      awaitedCell(a),
      a.nextStatus ? label(`states.${a.nextStatus}`) : '',
      effects(a),
      LEVELS[a.level] ?? a.level,
      a.articles.length ? `م ${a.articles.join(' و')}` : '',
    ]
      .map(cell)
      .join(' | '),
  );
  return [
    BEGIN,
    '',
    '| الزر | الرمز | المحطة | الحالات | من يملكه | التوقيع | ينتظر | الحالة الموالية | الآثار | المستوى | السند |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| ${r} |`),
    '',
    // The automatic transitions (IR-48, IR-51): applied by the single applier after the acts named, when their condition holds.
    '| الانتقال الآلي | الرمز | المحطة | الحالات | بعد | الحالة الموالية | الآثار | السند |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...AUTOMATIC_TRANSITIONS.map(
      (t) =>
        `| ${[
          label(`actions.${t.code}.label`),
          `\`${t.code}\``,
          String(t.station),
          t.statuses.map((x) => label(`states.${x}`)).join('، '),
          t.after.map((c) => label(`actions.${c}.label`)).join('، '),
          t.nextStatus ? label(`states.${t.nextStatus}`) : '',
          effects(t),
          t.articles.length ? `م ${t.articles.join(' و')}` : '',
        ]
          .map(cell)
          .join(' | ')} |`,
    ),
    '',
    END,
  ].join('\n');
}

describe('docs/state-machine.md follows transitions.ts', () => {
  it('the generated table is up to date', () => {
    const doc = readFileSync(DOC, 'utf8');
    const start = doc.indexOf(BEGIN);
    const end = doc.indexOf(END);
    const expected = render();
    if (process.env.UPDATE_STATE_MACHINE_DOC === '1') {
      const next =
        start >= 0 && end > start
          ? doc.slice(0, start) + expected + doc.slice(end + END.length)
          : `${doc.trimEnd()}\n\n## الجدول المولد من الملف التصريحي\n\n${expected}\n`;
      writeFileSync(DOC, next);
      return;
    }
    expect(start, 'the generated block is missing').toBeGreaterThanOrEqual(0);
    expect(doc.slice(start, end + END.length)).toBe(expected);
  });
});
