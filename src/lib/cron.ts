/** Five-field cron expressions (minute hour day-of-month month day-of-week) in the server's time zone. */
const FIELDS = [['minute', 0, 59], ['hour', 0, 23], ['day of month', 1, 31], ['month', 1, 12], ['day of week', 0, 7]] as const;

function parseField(text: string, [name, min, max]: (typeof FIELDS)[number]): Set<number> {
  const values = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    const step = Number(m?.[3] ?? 1);
    const from = Number(m?.[1] ?? min);
    const to = m?.[1] === undefined ? max : Number(m[2] ?? (m[3] ? max : from));
    if (!m || step < 1 || from < min || to > max || from > to) throw new Error(`"${part}" is not valid for ${name} (${min}-${max})`);
    for (let v = from; v <= to; v += step) values.add(name === 'day of week' ? v % 7 : v);
  }
  return values;
}

export function parseCron(expression: string) {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error('A schedule needs five fields: minute, hour, day of month, month, day of week');
  const [minutes, hours, days, months, weekdays] = parts.map((p, i) => parseField(p, FIELDS[i]));
  // As in cron: when both day fields are restricted, either one is enough.
  const either = !parts[2].startsWith('*') && !parts[4].startsWith('*');
  const dayMatches = (d: Date) => (either ? days.has(d.getDate()) || weekdays.has(d.getDay()) : days.has(d.getDate()) && weekdays.has(d.getDay()));
  return { minutes, hours, months, dayMatches };
}

/** The first matching minute after `from`. */
export function nextRun(expression: string, from = new Date()): Date {
  const { minutes, hours, months, dayMatches } = parseCron(expression);
  const t = new Date(from);
  t.setSeconds(0, 0);
  t.setMinutes(t.getMinutes() + 1);
  const end = from.getTime() + 5 * 366 * 86_400_000;
  while (t.getTime() < end) {
    if (!months.has(t.getMonth() + 1)) {
      t.setMonth(t.getMonth() + 1, 1);
      t.setHours(0, 0, 0, 0);
    } else if (!dayMatches(t)) {
      t.setDate(t.getDate() + 1);
      t.setHours(0, 0, 0, 0);
    } else if (!hours.has(t.getHours())) t.setHours(t.getHours() + 1, 0, 0, 0);
    else if (!minutes.has(t.getMinutes())) t.setMinutes(t.getMinutes() + 1);
    else return t;
  }
  throw new Error('This schedule never runs');
}
