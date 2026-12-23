import 'server-only';
import summaryV1 from './instructions/summary.v1.json';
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
  /** how the documents sent with them are headed: by what they are and by the side that filed them, never by a name */
  readonly heading?: string;
  readonly kinds?: Readonly<Record<string, string>>;
  readonly sides?: Readonly<Record<string, string>>;
}

const LOCKED: readonly Instructions[] = [trialV1, summaryV1];

export const instructionsVersion = (ref: InstructionsRef): string => `${ref.id}.v${String(ref.version)}`;

export function lockedInstructions(ref: InstructionsRef): { readonly text: string; readonly version: string; readonly headingOf: (number: number, kind: string, side: string) => string } {
  const found = LOCKED.find((i) => i.id === ref.id && i.version === ref.version);
  if (!found) throw new Error('ai: unknown instructions');
  return {
    text: found.instructions,
    version: instructionsVersion(found),
    headingOf: (number, kind, side) => {
      const kindName = found.kinds?.[kind];
      const sideName = found.sides?.[side];
      if (found.heading === undefined || kindName === undefined || sideName === undefined) throw new Error('ai: a document these instructions do not know');
      return found.heading.replace('{number}', String(number)).replace('{kind}', kindName).replace('{side}', sideName);
    },
  };
}
