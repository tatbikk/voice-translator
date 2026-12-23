// The one running delegation of the demo data (Phase 4, lot 4ي), written by the platform itself (delegateAssistant), with its
// event. Once: a delegation the owner or a visitor ended is not granted again.
import { delegateAssistant } from '@/server/office/service';
import { sha256Hex } from '@/server/auth/tokens';
import { getDb } from '@/server/db';
import { DEMO_OFFICE_FILES as F } from './seed-data/lawyer-office';
import { actingAs } from './seed-lot5';

/** Returns how many delegations it granted. */
export async function seedDemoAssistant(): Promise<number> {
  const lawyer = await actingAs(F.delegation.lawyer, 'LAWYER');
  const assistant = await actingAs(F.delegation.assistant, 'LAWYER_ASSISTANT');
  const known = await getDb().assistantDelegation.count({ where: { lawyerAssignmentId: lawyer.subject.roleAssignmentId, assistantAssignmentId: assistant.subject.roleAssignmentId } });
  if (known > 0) return 0;
  const outcome = await delegateAssistant(lawyer.subject, assistant.subject.roleAssignmentId, lawyer.actor, sha256Hex('demo-seed'));
  if (!outcome.ok) throw new Error(`seed-lawyer-office: the delegation was refused (${outcome.refusal})`);
  return 1;
}
