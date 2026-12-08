// The screens of «دعوى جديدة» in their order. On the electronic channel the
// lawyer signs on screen 5, «فحص المقال والتوقيع», before «أداء الرسوم القضائية»
// on screen 6, whose success registers the file (decision 115). On paper the
// counter payment comes first and the clerk's «المصادقة على البطاقة وتسليم
// الوصل» registers the file (decisions 59 and 60). A plain module: the wizard
// and the payment page read it alike.

export const ELECTRONIC_STEPS = ['court', 'application', 'card', 'documents', 'sign', 'fee'] as const;
export const PAPER_STEPS = ['court', 'application', 'card', 'documents', 'fee', 'sign'] as const;

export type StepKey = (typeof ELECTRONIC_STEPS)[number];

export const stepKeys = (channel: 'ELECTRONIC' | 'PAPER'): readonly StepKey[] => (channel === 'PAPER' ? PAPER_STEPS : ELECTRONIC_STEPS);

/** The screen's number, as the address `?step=` and the list of screens give it (from 1). */
export const stepNumber = (channel: 'ELECTRONIC' | 'PAPER', key: StepKey): number => stepKeys(channel).indexOf(key) + 1;

/** The title of a screen: the paper filing's last screen keeps its own. */
export const stepTitleKey = (channel: 'ELECTRONIC' | 'PAPER', key: StepKey): string => (channel === 'PAPER' && key === 'sign' ? 'filing.steps.paperSign' : `filing.steps.${key}`);
