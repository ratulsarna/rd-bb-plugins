// How a Status card orders its rows and sums them up: what needs the reader first (blocked, off
// track, at risk, waiting), then work in flight, then work not started, and done last. A one-line
// roll-up counts each status, so an eleven-row card says where it stands before the first row.

/** A status as written ("On track", "on_track", "Not started") in its canonical form ("on-track"). */
export function statusKey(v: unknown): string {
  return String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
}

/** Where each status sorts: lower first. A status Iris does not know sorts with work in flight. */
const RANK: Record<string, number> = { blocked: 0, "off-track": 0, "at-risk": 1, waiting: 2, "on-track": 3, "not-started": 4, done: 5 };
const UNKNOWN_RANK = 3;

/** The rows in reading order: what needs attention first, done last, the given order kept inside each status. */
export function orderStatus<T extends { status?: unknown }>(items: readonly T[], order: "status" | "given" = "status"): T[] {
  if (order === "given") return [...items];
  return items
    .map((item, k) => ({ item, k, rank: RANK[statusKey(item.status)] ?? UNKNOWN_RANK }))
    .sort((a, b) => a.rank - b.rank || a.k - b.k)
    .map((e) => e.item);
}

/** The order the roll-up names statuses in: progress first, the blockers last, where the eye lands. */
const ROLLUP_ORDER = ["done", "on-track", "at-risk", "off-track", "waiting", "not-started", "blocked"];
export const STATUS_LABEL: Record<string, string> = { "on-track": "On track", "at-risk": "At risk", "off-track": "Off track", blocked: "Blocked", waiting: "Waiting", "not-started": "Not started", done: "Done" };

/** Each status with its count, in roll-up order; statuses Iris does not know follow in the order they first appear. */
export function statusCounts(items: readonly { status?: unknown }[]): { key: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const it of items) {
    const key = statusKey(it.status);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!labels.has(key)) labels.set(key, STATUS_LABEL[key] ?? String(it.status).trim());
  }
  const known = ROLLUP_ORDER.filter((k) => counts.has(k));
  const rest = [...counts.keys()].filter((k) => !ROLLUP_ORDER.includes(k));
  return [...known, ...rest].map((key) => ({ key, label: labels.get(key) ?? key, count: counts.get(key) ?? 0 }));
}

/** A roll-up only pays off past three rows; three rows read at a glance already. */
export const ROLLUP_MIN_ROWS = 4;

/** The roll-up as one line of text: "4 done, 3 on track, 2 not started, 2 blocked". */
export function statusRollup(items: readonly { status?: unknown }[]): string | null {
  if (items.length < ROLLUP_MIN_ROWS) return null;
  const parts = statusCounts(items);
  if (!parts.length) return null;
  return parts.map((p) => `${p.count} ${p.label.toLowerCase()}`).join(", ");
}
