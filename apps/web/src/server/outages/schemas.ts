import { z } from 'zod';
import { stripInvisible } from '@mahkama/core';

// The bodies of «تسجيل عطب», «إنهاء العطب» and «تسجيل مرجع البلاغ» (lot «سجل الأعطال والشهادة الورقية»).
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

export const RecordOutageBody = z.strictObject({ startedAt: instant, endedAt: instant.optional() });
export const EndOutageBody = z.strictObject({ endedAt: instant });
/** The reference of the official bulletin (art. 639, third paragraph): no invisible or direction mark (review P2-S-11). */
export const BulletinBody = z.strictObject({ reference: z.string().transform(stripInvisible).pipe(z.string().trim().min(1).max(120)) });
