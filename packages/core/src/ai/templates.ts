import type { AiFunctionCode } from './functions';
import { SUMMARY_SCHEMA } from './summary';

// The template each function fills (review R8B-3): a closed list of the core, so that no request carries a template of its own, whose
// descriptions could hold a text. A lot adds its own here.
export const AI_TEMPLATES: Readonly<Partial<Record<AiFunctionCode, Readonly<Record<string, unknown>>>>> = { SUMMARY: SUMMARY_SCHEMA };
