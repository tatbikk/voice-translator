import type { ActionCode } from '../actions';
import type { AiCapability } from './providers';

// The functions of the AI layer built on what stands today (docs/phases/phase-8.md, «القسم الأول»; conception, the spaces of
// each actor). Each is an assistance a human confirms (AI_ASSIST), never a decision. A function names the action that opens it
// once its lot is built; until then (null) it can be neither used nor activated, and appears in no space.

export const AI_FUNCTION_CODES = [
  // 8ب, 8ج, 8هـ, 8و: the judge's tools
  'SUMMARY',
  'LEGAL_LINKS',
  'ASK_FILE',
  'FILE_CHECK',
  'BRIEF_ANALYSIS',
  'CURE_WARNING',
  // 8ز, 8ح: the filing and the lawyer
  'FILING_CARD',
  'FILING_CHECK',
  'EXHIBIT_KIND',
  'CASE_TYPE',
  'LAWYER_FILE',
  // 8ط, 8ي, 8ك
  'RELATED_FILES',
  'TRANSLATION',
  'CLAIMS_MAP',
  'FACTS_TIMELINE',
  'EXPERT_COMPARISON',
  'PRESIDENT_SUMMARY',
  'PROSECUTION_SUMMARY',
  // 8د, 8ل: other capabilities than text
  'TEXT_EXTRACTION',
  'DICTATION',
  'READ_ALOUD',
] as const;
export type AiFunctionCode = (typeof AI_FUNCTION_CODES)[number];

export interface AiFunctionDefinition {
  readonly code: AiFunctionCode;
  readonly capability: AiCapability;
  /** the action that opens the function on a file; null while its lot is not built */
  readonly action: ActionCode | null;
}

const OTHER_CAPABILITY: Partial<Record<AiFunctionCode, AiCapability>> = { TEXT_EXTRACTION: 'DOCUMENT_READING', DICTATION: 'TRANSCRIPTION', READ_ALOUD: 'SPEECH' };

/** The functions whose lot is built, by the action that opens each. */
const BUILT: Partial<Record<AiFunctionCode, ActionCode>> = { SUMMARY: 'case.ai.summary' };

export const AI_FUNCTIONS = Object.fromEntries(
  AI_FUNCTION_CODES.map((code): [AiFunctionCode, AiFunctionDefinition] => [code, { code, capability: OTHER_CAPABILITY[code] ?? 'TEXT', action: BUILT[code] ?? null }]),
) as Readonly<Record<AiFunctionCode, AiFunctionDefinition>>;

export function isAiFunctionCode(value: unknown): value is AiFunctionCode {
  return typeof value === 'string' && (AI_FUNCTION_CODES as readonly string[]).includes(value);
}

export type ActivationRefusal = 'AI_FUNCTION_NOT_READY' | 'AI_FUNCTION_NOT_MEASURED' | 'AI_FUNCTION_NOT_ASSIGNED';

/** Why a function may not be activated in a court (the prompt: never before the report of its trial), or null. */
export function activationRefusal(input: { readonly fn: AiFunctionDefinition; readonly measured: boolean; readonly assigned: boolean }): ActivationRefusal | null {
  if (input.fn.action === null) return 'AI_FUNCTION_NOT_READY';
  if (!input.measured) return 'AI_FUNCTION_NOT_MEASURED';
  return input.assigned ? null : 'AI_FUNCTION_NOT_ASSIGNED';
}
