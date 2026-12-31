// Times and spans as agents and tools write them, for the bbwork components: ISO text, epoch
// seconds, ms or microseconds, "21:40", "yesterday 18:00", "2h ago", "in 15 min". Pure functions;
// a clock time is read on the clock of the machine that runs this.

const DAY = 86_400_000;
const UNIT_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: DAY, w: 7 * DAY };
const SPAN_PART = /(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)(?![a-z])/gi;

function unitOf(word: string): number {
  const w = word.toLowerCase();
  if (w === "ms" || w.startsWith("milli")) return 1;
  return UNIT_MS[w[0]] ?? 0;
}

/** "41s", "1h 30m", "90 min" or "00:01:20" in ms; a number is ms already. Null when it isn't a span. */
export function readSpan(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== "string" || v.length > 60) return null;
  const s = v.trim();
  const clock = /^(\d{1,3}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(s);
  if (clock) return (Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])) * 1000;
  let sum = 0;
  let found = false;
  const rest = s.replace(SPAN_PART, (_, n: string, unit: string) => {
    sum += Number(n) * unitOf(unit);
    found = true;
    return "";
  });
  return found && /^[\s,]*(and)?[\s,]*$/.test(rest) ? sum : null;
}

/** An instant in ms from any of the forms above; null when it can't be read (or is a "never" date like 0001-01-01). */
export function readWhen(v: unknown, now: number): number | null {
  if (v instanceof Date) return readWhen(v.getTime(), now);
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return null;
    return v < 1e11 ? v * 1000 : v > 1e14 ? Math.round(v / 1000) : v;
  }
  if (typeof v !== "string" || v.length > 80) return null;
  const s = v.trim();
  if (!s) return null;
  if (/^\d{9,17}(\.\d+)?$/.test(s)) return readWhen(Number(s), now);
  if (/^now$/i.test(s)) return now;
  const later = /^in\s+(.+)$/i.exec(s);
  if (later) {
    const span = readSpan(later[1]);
    return span === null ? null : now + span;
  }
  const span = readSpan(s.replace(/\s+ago$/i, "").replace(/^[-−]\s*/, ""));
  if (span !== null) return now - span;
  const day = /^(?:(today|yesterday)(?:\s+(?:at\s+)?)?)?(?:(\d{1,2}):(\d{2}))?$/i.exec(s);
  if (day && (day[1] || day[2])) {
    const h = Number(day[2] ?? 0);
    const m = Number(day[3] ?? 0);
    if (h > 23 || m > 59) return null;
    const d = new Date(now);
    d.setHours(h, m, 0, 0);
    // A bare clock time that is still ahead means the day before.
    if (day[1]?.toLowerCase() === "yesterday" || (!day[1] && d.getTime() > now)) d.setDate(d.getDate() - 1);
    return d.getTime();
  }
  // A plain date is that day's start here, not midnight UTC.
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (date) return new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3])).getTime();
  if (!/\d/.test(s)) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) && t > 0 ? t : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "9:40 PM", as every Iris card writes a time of day. */
export const clock12 = (hours: number, minutes: number): string => `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;

/** An instant on this machine's clock: "9:40 PM" today, "yesterday 9:40 PM", "tomorrow 9:00 AM", else "Dec 22, 9:40 PM". */
export function clockLabel(at: number, now: number): string {
  const d = new Date(at);
  const time = clock12(d.getHours(), d.getMinutes());
  const dayOf = (ms: number) => {
    const x = new Date(ms);
    return Math.round(Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / DAY);
  };
  const apart = dayOf(at) - dayOf(now);
  if (apart === 0) return time;
  if (apart === -1) return `yesterday ${time}`;
  if (apart === 1) return `tomorrow ${time}`;
  const year = d.getFullYear() === new Date(now).getFullYear() ? "" : `, ${d.getFullYear()}`;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}${year}, ${time}`;
}

/** A span in words, one or two units: "8 s", "4 min", "3 h 20 min", "2 d". */
export function spanText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 && h < 10 ? `${h} h ${min % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/** A countdown: seconds only in the last two minutes, where they matter. */
export function countdownText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 120) return `1 min ${s - 60} s`;
  return spanText(ms);
}
