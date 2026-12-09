// A date and time typed in Morocco (the value of a datetime-local field), as the instant it names. The zone is
// Africa/Casablanca, whose offset changes in Ramadan, so the offset is read from the zone rather than assumed.

const ZONE = 'Africa/Casablanca';

const parts = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** The offset of Morocco from UTC at an instant, in minutes. */
function offsetMinutes(instantMs: number): number {
  const seconds = Math.floor(instantMs / 1000) * 1000;
  const get = (type: string) => Number(parts.formatToParts(new Date(seconds)).find((p) => p.type === type)?.value ?? '0');
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - seconds) / 60_000);
}

/** «2026-12-09T14:30» typed in Morocco → ISO instant, or null when it is not a complete date and time. */
export function moroccoLocalToIso(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number) as [number, number, number, number, number];
  const local = Date.UTC(year, month - 1, day, hour, minute);
  const first = local - offsetMinutes(local - 3_600_000) * 60_000;
  const instant = local - offsetMinutes(first) * 60_000;
  return new Date(instant).toISOString();
}

/** An instant as a datetime-local value typed in Morocco, «2026-12-09T14:30» (the minute it falls in). */
export function isoToMoroccoLocal(instantMs: number): string {
  const get = (type: string) => parts.formatToParts(new Date(instantMs)).find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}
