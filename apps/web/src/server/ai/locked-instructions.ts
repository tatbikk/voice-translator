import 'server-only';
import trialV1 from './instructions/trial.v1.json';

// The instructions the layer may send (Phase 8, lot 8أ; review R8A-4): each a numbered file of the repository, locked by its hash
// (tests/architecture/ai-layer.test.ts). A caller names one; no text of a file, of a user or of the code stands for it. A lot adds
// its files here.

export interface InstructionsRef {
  readonly id: string;
  readonly version: number;
}
interface Instructions extends InstructionsRef {
  readonly instructions: string;
}

const LOCKED: readonly Instructions[] = [trialV1];

export function lockedInstructions(ref: InstructionsRef): { readonly text: string; readonly version: string } {
  const found = LOCKED.find((i) => i.id === ref.id && i.version === ref.version);
  if (!found) throw new Error('ai: unknown instructions');
  return { text: found.instructions, version: `${found.id}.v${String(found.version)}` };
}
