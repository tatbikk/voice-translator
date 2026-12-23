import 'server-only';
import { AI_FUNCTIONS, isAiFunctionCode, type AiFunctionCode, type AiFunctionDefinition } from '@mahkama/core';

// The functions as the server knows them: their definition in the core. Whether each has a standing measurement is read from its
// reports (measurement-state.ts).

export interface ServerAiFunction extends AiFunctionDefinition {
  /** what a test says of its measurement, in place of the reports; null everywhere else */
  readonly measured: boolean | null;
}

const replaced = new Map<AiFunctionCode, Partial<Pick<ServerAiFunction, 'action' | 'measured'>>>();

export function aiFunction(code: AiFunctionCode): ServerAiFunction {
  return { ...AI_FUNCTIONS[code], measured: null, ...replaced.get(code) };
}

export function findAiFunction(code: string): ServerAiFunction | null {
  return isAiFunctionCode(code) ? aiFunction(code) : null;
}

/** Tests stand for a function its lot built or measured through this function only. */
export function setAiFunctionForTests(code: AiFunctionCode, state: Partial<Pick<ServerAiFunction, 'action' | 'measured'>> | null): void {
  if (state) replaced.set(code, state);
  else replaced.delete(code);
}
