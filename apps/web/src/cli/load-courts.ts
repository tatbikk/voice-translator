// The release step that loads the judicial map in force into the courts (decision 134): server/courts/load.ts holds
// the loading and its rules; this file reads the owner's connection and reports.
import { z } from 'zod';
import { JudicialMapRefused, loadJudicialMap } from '@/server/courts/load';
import { closeDb } from '@/server/db';

const env = z.object({ MIGRATION_DATABASE_URL: z.string().min(1) }).safeParse(process.env);
if (!env.success) {
  console.error(JSON.stringify({ level: 'error', msg: 'load-courts refused', code: 'NO_OWNER_CONNECTION' }));
  process.exitCode = 1;
} else {
  try {
    const result = await loadJudicialMap(env.data.MIGRATION_DATABASE_URL);
    console.log(JSON.stringify({ level: 'info', msg: 'courts ready', ...result }));
  } catch (error) {
    if (!(error instanceof JudicialMapRefused)) throw error;
    console.error(JSON.stringify({ level: 'error', msg: 'load-courts refused', code: error.code, ...error.fields }));
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}
