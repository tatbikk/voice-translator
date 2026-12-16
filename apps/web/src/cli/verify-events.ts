// Full verification of the event chain (npm run events:verify). Exit code 0
// when the chain is intact, 1 when it is broken.
import { enforceBuild } from '@/server/boot/build-info';
import { closeDb } from '@/server/db';
import { verifyEventChain } from '@/server/events/verify';
import { verifyRecordedTexts } from '@/server/briefs/text-hash';

// The build marker first, like every process (review A-15).
enforceBuild('verify-events');

const report = await verifyEventChain({ full: true });
if (report.result.ok) {
  // The verified head goes to the technical log: an anchor kept outside the database.
  console.log(
    JSON.stringify({
      level: 'info',
      msg: 'event chain intact',
      count: report.result.count,
      headSeq: report.result.head?.seq ?? 0,
      headHash: report.result.head?.hash ?? null,
    }),
  );
} else {
  console.error(
    JSON.stringify({ level: 'error', msg: 'event chain broken', brokenAtSeq: report.result.brokenAtSeq, reason: report.result.reason }),
  );
}
// F4-07: the texts of the powers and briefs kept outside the chain, against the hash their event carries.
const texts = await verifyRecordedTexts();
if (texts.mismatches.length === 0) console.log(JSON.stringify({ level: 'info', msg: 'recorded texts intact', checked: texts.checked }));
else console.error(JSON.stringify({ level: 'error', msg: 'recorded texts changed', checked: texts.checked, records: texts.mismatches }));
await closeDb();
process.exit(report.result.ok && texts.mismatches.length === 0 ? 0 : 1);
