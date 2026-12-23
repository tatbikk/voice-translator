import 'server-only';
import { AI_FUNCTIONS, isAiFunctionCode, type AiFunctionCode, type AiFunctionDefinition } from '@mahkama/core';

// The functions as the server knows them: their definition in the core, and whether each has a current measurement. Lot 8ب reads
// the measurement from its reports; until then none has one, so none can be activated.

export interface ServerAiFunction extends AiFunctionDefinition {
  readonly measured: boolean;
}

const replaced = new Map<AiFunctionCode, Pick<ServerAiFunction, 'action' | 'measured'>>();

export function aiFunction(code: AiFunctionCode): ServerAiFunction {
  return { ...AI_FUNCTIONS[code], measured: false, ...replaced.get(code) };
}

export function findAiFunction(code: string): ServerAiFunction | null {
  return isAiFunctionCode(code) ? aiFunction(code) : null;
}

/** Tests stand for a function its lot built and measured through this function only. */
export function setAiFunctionForTests(code: AiFunctionCode, state: Pick<ServerAiFunction, 'action' | 'measured'> | null): void {
  if (state) replaced.set(code, state);
  else replaced.delete(code);
}
