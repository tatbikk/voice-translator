import type { CureActionCondition, CureGround, CurePriorProcedure } from '@mahkama/core';

// The ready text of «إنذار بتصحيح المسطرة» (decision 124), composed from its grounds by a script: the
// server reads the pieces from the message files and the file's data, the window composes them as the
// judge ticks the grounds, and the act composes them again to know whether the judge kept the text. One
// function for the three, so that the text the window shows is the one the act compares.

/** The pieces of the ready text, already in the words of the message files and the party names. */
export interface CureTextParts {
  /** ground STATEMENTS: its intro and one line per defect of the checklist */
  readonly statements: string;
  /** ground UNSIGNED */
  readonly unsigned: string;
  /** ground ACTION_CONDITIONS, with {conditions} where the conditions named go */
  readonly conditions: string;
  readonly conditionNames: Readonly<Record<CureActionCondition, string>>;
  /** between two conditions, and before the last one */
  readonly separator: string;
  readonly lastSeparator: string;
  /** ground PRIOR_PROCEDURE, by procedure; OTHER_LAW with {text} where the procedure the judge names goes */
  readonly prior: Readonly<Record<CurePriorProcedure, string>>;
  /** ground OTHER, with {text} where the judge's ground goes */
  readonly other: string;
}

export interface CureTextChoice {
  readonly grounds: readonly CureGround[];
  readonly conditions: readonly CureActionCondition[];
  readonly priorProcedure: CurePriorProcedure | null;
  /** the procedure another law requires, as the judge names it (review of the grounds, C-2) */
  readonly priorLaw: string;
  readonly otherGround: string;
}

/** The order of the core's list, whatever the order of the ticks. */
const ORDER: readonly CureGround[] = ['STATEMENTS', 'UNSIGNED', 'ACTION_CONDITIONS', 'PRIOR_PROCEDURE', 'OTHER'];
const CONDITION_ORDER: readonly CureActionCondition[] = ['CAPACITY', 'STANDING', 'INTEREST', 'AUTHORIZATION'];

function joined(parts: CureTextParts, conditions: readonly CureActionCondition[]): string {
  const names = CONDITION_ORDER.filter((c) => conditions.includes(c)).map((c) => parts.conditionNames[c]);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(parts.separator)}${parts.lastSeparator}${names[names.length - 1] ?? ''}`;
}

/** The ready text for the grounds chosen: one block per ground, in the order of the list. */
export function composeCureText(parts: CureTextParts, choice: CureTextChoice): string {
  const blocks: string[] = [];
  for (const ground of ORDER.filter((g) => choice.grounds.includes(g))) {
    if (ground === 'STATEMENTS') blocks.push(parts.statements);
    else if (ground === 'UNSIGNED') blocks.push(parts.unsigned);
    else if (ground === 'ACTION_CONDITIONS') blocks.push(parts.conditions.replace('{conditions}', () => joined(parts, choice.conditions)));
    else if (ground === 'PRIOR_PROCEDURE') {
      if (choice.priorProcedure) blocks.push(parts.prior[choice.priorProcedure].replace('{text}', () => choice.priorLaw.trim()));
    } else blocks.push(parts.other.replace('{text}', () => choice.otherGround.trim()));
  }
  return blocks.join('\n');
}
