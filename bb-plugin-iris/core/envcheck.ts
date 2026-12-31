// EnvCheck's model: which settings exist in which environment. Names only, by construction: this
// module is the one door between what a block carries and what the card holds, and nothing that
// could be a value passes it. A cell is one of four words, a name must read as a variable's name,
// and a note that might quote a value is left out. What was dropped is counted, never kept.

export type EnvState = "present" | "missing" | "different" | "unknown";

export interface EnvRow {
  name: string;
  /** One per environment, in the model's order. */
  cells: EnvState[];
  required: boolean;
  note: string | null;
}

export interface EnvModel {
  environments: string[];
  rows: EnvRow[];
  /** How many values, notes and unreadable names were left out. */
  dropped: number;
  /** Environments past the cap. */
  moreEnvironments: number;
}

export const MAX_ENVIRONMENTS = 12;
export const MAX_VARS = 5000;

const WORDS: Record<string, EnvState> = {
  present: "present", set: "present", ok: "present", yes: "present", true: "present", exists: "present", configured: "present", defined: "present", found: "present", available: "present", same: "present", match: "present", matches: "present", on: "present", "1": "present",
  missing: "missing", unset: "missing", no: "missing", false: "missing", absent: "missing", none: "missing", null: "missing", undefined: "missing", empty: "missing", "not set": "missing", not_set: "missing", "-": "missing", off: "missing", "0": "missing", "": "missing",
  different: "different", differs: "different", diff: "different", mismatch: "different", changed: "different", drift: "different", stale: "different", outdated: "different",
  unknown: "unknown", "?": "unknown", "not checked": "unknown", unchecked: "unknown", "n/a": "unknown",
};
/** Words that say "there is one" or "there is none" but are also everyday values; beside real values they count as values. */
const AMBIGUOUS = new Set(["true", "false", "yes", "no", "on", "off", "1", "0", "none", "null", "ok", "same", "undefined"]);
/** What tools print in place of a value. */
const MASK = /^(\*+|\u2022+|x{3,}|<?\[?\(?(encrypted|redacted|hidden|masked|sensitive|secret|secret_text|secret_key|plain_text|plain|encrypted value|sealed)\)?\]?>?)$/i;

/** Whether one word could be a credential: known prefixes, long runs mixing letters and digits, hashes and ids. */
export function looksSecret(word: string): boolean {
  if (/^(sk|pk|rk|whsec|ghp|gho|ghu|ghs|ghr|github_pat|glpat|xox[a-z]|npm|pypi|shpat|shpss|dop_v1|hf|key|tok|token)[-_][A-Za-z0-9_-]{12,}$/.test(word) && /\d/.test(word)) return true;
  if (/^(AKIA|ASIA|AIza|ya29|eyJ|SG\.)/.test(word) && word.length >= 16) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(word)) return true;
  return word.split(/[_.\-/+=]/).some((part) => (part.length >= 16 && /\d/.test(part) && /[a-z]/i.test(part)) || (part.length >= 10 && /\d/.test(part) && /[a-z]/.test(part) && /[A-Z]/.test(part)) || part.length > 40);
}

/** Everything one reading leaves out. Values stay in here only long enough to check the notes against them. */
class Sieve {
  dropped = 0;
  /** Names whose value was in the input, for the message to the agent. */
  readonly from = new Set<string>();
  private readonly values = new Set<string>();

  value(v: unknown, name?: string | null) {
    this.dropped++;
    if (name) this.from.add(name);
    const walk = (x: unknown, depth: number) => {
      // NODE_ENV=production must not make a column named production suspect.
      if (typeof x === "string" && x.trim().length >= 3 && !ENV_WORD.test(x.trim())) this.values.add(x.trim().toLowerCase());
      else if (typeof x === "number" && Math.abs(x) >= 100) this.values.add(String(x));
      else if (x && typeof x === "object" && depth < 4) for (const y of Object.values(x)) walk(y, depth + 1);
    };
    walk(v, 0);
  }

  /** Free text (a note, an environment, the caption), or null when any part of it might be a value. */
  text(raw: unknown, max: number): string | null {
    if (typeof raw !== "string") return null;
    const t = raw.replace(/\s+/g, " ").trim();
    if (!t) return null;
    const low = t.toLowerCase();
    const quoted = /(\b(is|was|to|as|of|be)|[=:])\s*["'`\u201c\u2018][^"'`]+/i;
    const told = /\b(value|password|secret|token|passphrase|credential)s?\s*(is|was|=|:)\s*\S/i;
    const mixed = t.split(/[\s,;:()[\]/_\-."'`]+/).some((w) => w.length >= 6 && /\d/.test(w) && /[a-z]/i.test(w) && !/^(oauth\d|base\d+|sha\d+|node\d+|python\d+|http\d|postgres\d+|windows\d+|\d+(px|ms|days?|hours?|min))$/i.test(w));
    if (/[A-Za-z_][\w.-]*\s*=\s*\S/.test(t) || /:\/\//.test(t) || quoted.test(t) || told.test(t) || mixed || t.split(/\s+/).some(looksSecret) || [...this.values].some((v) => low.includes(v))) {
      this.dropped++;
      return null;
    }
    return t.length > max ? `${t.slice(0, max - 3)}...` : t;
  }
}

/** Beside real values, only a conventional NAME counts as a name, so a stray line of a value never does. */
function variableName(raw: string, strict: boolean): string | null {
  const name = raw.trim();
  if (!(strict ? /^[A-Z_][A-Z0-9_]{1,79}$/ : /^[A-Za-z_][A-Za-z0-9_.-]{0,79}$/).test(name)) return null;
  return looksSecret(name) ? null : name;
}

type Cells = Map<string, EnvState>;
interface Entry {
  name: string;
  state: EnvState;
  /** Environments the line itself names. */
  environments?: string[];
  required?: boolean;
  note?: unknown;
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const word = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

const NAME_KEYS = ["name", "key", "variable", "var"] as const;
const LIST_KEYS = ["names", "variables", "vars", "keys", "secrets", "settings"] as const;
const WHERE_KEYS = ["in", "environments", "envs", "target", "targets", "presentIn", "present_in", "setIn"] as const;
const ENV_WORD = /^(local|dev|develop|development|test|testing|ci|qa|uat|sandbox|preview|canary|staging|stage|beta|prod|production|live|main)([-_ ].*)?$/i;

/** A cell from whatever marks it. A string that is no state word is a value: it says "present", and is dropped. */
function readState(v: unknown, sieve: Sieve, name: string, amongValues: boolean): EnvState {
  if (v === true) return "present";
  if (v === false || v == null) return "missing";
  if (typeof v === "string") {
    const w = v.trim().toLowerCase();
    if (!w) return "missing";
    if (MASK.test(w)) return "present";
    const known = Object.hasOwn(WORDS, w) ? WORDS[w] : undefined;
    if (known && !(amongValues && AMBIGUOUS.has(w))) return known;
    sieve.value(v, name);
    return "present";
  }
  const o = obj(v);
  if (o) {
    const mark = o.state ?? o.status ?? o.present ?? o.set ?? o.exists ?? o.configured;
    if (hasValue(o.value)) sieve.value(o.value, name);
    else if (mark === undefined && Object.values(o).some((x) => x != null && x !== "")) sieve.value(o, name);
    return mark === undefined ? "present" : readState(mark, sieve, name, false);
  }
  sieve.value(v, name);
  return "present";
}

const hasValue = (v: unknown) => v != null && v !== "" && typeof v !== "boolean" && !(typeof v === "string" && MASK.test(v.trim()));
const isValueWord = (v: unknown) => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !MASK.test(v.trim()) && !Object.hasOwn(WORDS, v.trim().toLowerCase()));

/** Lines after a NAME that only describe it: dates, ages, digests, scopes. */
const HARMLESS_REST = /^(\d{4}-\d\d-\d\d\S*|about .* ago|.*\bago|[0-9a-f]{8,64}|(repository|organization|environment|selected|all|private)\b.*|encrypted\b.*|deployed|staged)(\s|$)/i;

/** Names from text: a names-only listing, a tool's table, or an .env file whose values are dropped as it is read. */
function readText(text: string, sieve: Sieve): Entry[] {
  // Values may run over several lines (a quoted key, a certificate): those lines never reach a name.
  const lines: string[] = [];
  let open: string | null = null;
  let block = false;
  for (const raw of text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/).slice(0, MAX_VARS * 4)) {
    if (block) {
      if (/-----END /.test(raw)) block = false;
      continue;
    }
    if (open) {
      if (raw.includes(open)) open = null;
      continue;
    }
    const value = /^\s*(?:export\s+)?[\w.-]+\s*[=:]\s*(.*)$/.exec(raw)?.[1] ?? "";
    const quote = /^(["'`])/.exec(value)?.[1];
    if (/-----BEGIN /.test(raw)) block = !/-----END /.test(raw);
    if (quote && !block && !value.slice(1).includes(quote)) open = quote;
    if (block && !/[=:]/.test(raw.split("-----BEGIN ")[0])) {
      sieve.dropped++;
      continue;
    }
    lines.push(raw);
  }
  const strict = lines.some((l) => /^\s*(?:export\s+)?[\w.-]+\s*(=\s*\S|:\s+\S)/.test(l));
  const out: Entry[] = [];
  let table = false;
  for (const raw of lines) {
    const line = raw.replace(/^[\s│|>*\u2022-]+/, "").replace(/[\s│|]+$/, "");
    if (!line || line.startsWith("#") || /^[─━═┌└├+\-=\s]+$/.test(line)) continue;
    if (/^(name|key|variable)\s*([│|\t]|\s{2,}|$)/i.test(line)) {
      // Dates and owners are fine to skip over. A VALUE column holds what must be dropped and said.
      table = !/\bvalues?\b/i.test(line);
      continue;
    }
    const m = /^(?:export\s+)?([^\s=:│|]+)\s*([=:│|]?)\s*(.*)$/.exec(line);
    if (!m) continue;
    const name = variableName(m[1], strict && m[2] !== "│" && m[2] !== "|");
    const rest = m[3].trim();
    if (!name) {
      // A sentence around a listing ("Environment Variables found in project") is neither a name nor a value.
      if (m[2] === "=" || looksSecret(m[1]) || !rest) sieve.dropped++;
      continue;
    }
    if (m[2] === "=" || m[2] === ":") {
      const bare = rest.replace(/^(["'`])(.*)\1$/, "$2");
      if (hasValue(bare)) sieve.value(bare, name);
      out.push({ name, state: m[2] === "=" || bare ? "present" : "missing" });
      continue;
    }
    const w = rest.toLowerCase();
    const environments = [...new Set(rest.split(/\s{2,}|\t|[│|]/).filter((c) => c.split(/\s*,\s*/).every((x) => /^(production|preview|development|staging)$/i.test(x.trim()))).flatMap((c) => c.split(/\s*,\s*/).map((x) => x.trim())))];
    if (!table && rest && !environments.length && !Object.hasOwn(WORDS, w) && !HARMLESS_REST.test(rest)) {
      // "Two words of prose" carries no variable; NAME and something unknown carries one, and the rest is dropped.
      if (!/^[A-Z_][A-Z0-9_]+$/.test(name)) continue;
      sieve.value(rest, name);
    }
    out.push({ name, state: !table && Object.hasOwn(WORDS, w) && rest ? WORDS[w] : "present", ...(environments.length ? { environments } : {}) });
  }
  return out;
}

const nameOf = (o: Record<string, unknown>): string | null => {
  for (const k of NAME_KEYS) if (word(o[k])) return word(o[k]);
  return null;
};

/** One environment's settings: a list of names, a map by name, or a tool's text. */
function readNames(input: unknown, sieve: Sieve): Entry[] {
  if (typeof input === "string") return fromJson(input, (v) => readNames(v, sieve)) ?? readText(input, sieve);
  if (Array.isArray(input)) {
    const strict = input.some((x) => typeof x === "string" && (/=/.test(x) || looksSecret(x)));
    return input.slice(0, MAX_VARS).flatMap((x): Entry[] => {
      if (typeof x === "string") {
        const [head, ...tail] = x.replace(/^\s*export\s+/, "").split("=");
        const name = variableName(head, strict);
        if (!name) return sieve.dropped++, [];
        if (tail.length && hasValue(tail.join("="))) sieve.value(tail.join("="), name);
        return [{ name, state: "present" }];
      }
      const o = obj(x);
      const name = o && nameOf(o) ? variableName(nameOf(o)!, false) : null;
      if (!o || !name) return o || x == null ? [] : (sieve.dropped++, []);
      if (hasValue(o.value)) sieve.value(o.value, name);
      const mark = o.state ?? o.status ?? o.present ?? o.set ?? o.exists;
      return [{ name, state: mark === undefined ? "present" : readState(mark, sieve, name, false), required: o.required === true, note: o.note ?? o.description ?? o.comment }];
    });
  }
  const o = obj(input);
  if (!o) return [];
  for (const k of LIST_KEYS) if (o[k] && typeof o[k] === "object") return readNames(o[k], sieve);
  const amongValues = Object.values(o).some(isValueWord);
  return Object.entries(o).slice(0, MAX_VARS).flatMap(([k, v]): Entry[] => {
    const name = variableName(k, false);
    if (!name) return sieve.dropped++, [];
    return [{ name, state: readState(v, sieve, name, amongValues), required: obj(v)?.required === true, note: obj(v)?.note }];
  });
}

function fromJson<T>(text: string, read: (v: unknown) => T): T | null {
  if (!/^\s*[[{]/.test(text)) return null;
  try {
    return read(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * Reads: rows ({name, development: "present", production: "missing", required?, note?}), names per
 * environment ({development: ["API_URL"], production: "text of a names-only listing"}), or one
 * environment's list. options.environments orders (and, for one list, names) the columns.
 */
export function readEnv(input: unknown, options: { environments?: unknown; required?: unknown; title?: unknown } = {}): { model: EnvModel; title: string | null; problems: string[] } {
  const sieve = new Sieve();
  const table = new Map<string, { cells: Cells; required: boolean; notes: unknown[]; explicit: boolean }>();
  const seen: string[] = [];
  const given = (Array.isArray(options.environments) ? options.environments : options.environments != null ? [options.environments] : []).map((e) => word(obj(e)?.name ?? e)).filter((e): e is string => !!e);
  // "Production" in the environments prop and "production" in the data are one column, headed as the prop writes it.
  const column = (name: string): string => (given.includes(name) ? name : (given.find((g) => g.toLowerCase() === name.toLowerCase()) ?? name));
  const environment = (raw: string): string => {
    const key = column(raw.trim());
    if (!seen.includes(key)) seen.push(key);
    return key;
  };
  const row = (name: string) => {
    let r = table.get(name);
    if (!r && table.size < MAX_VARS) table.set(name, (r = { cells: new Map(), required: false, notes: [], explicit: false }));
    return r;
  };
  const add = (env: string, entries: Entry[]) => {
    for (const e of entries) {
      const r = row(e.name);
      if (!r) return;
      for (const at of e.environments ?? [env]) r.cells.set(environment(at), e.state);
      r.required ||= e.required === true;
      if (e.note != null) r.notes.push(e.note);
    }
  };
  const single = given.length === 1 ? given[0] : "Environment";
  const alone = (entries: Entry[]) => {
    if (entries.some((e) => !e.environments)) environment(single);
    add(single, entries);
  };

  const rowsOf = (list: Record<string, unknown>[]) => {
    // A key is an environment when it is named as one, reads like one, or some row marks it with a state.
    const known = new Set(given);
    for (const o of list) for (const [k, v] of Object.entries(o)) if (!RESERVED.has(k) && (given.includes(column(k)) || ENV_WORD.test(k) || typeof v === "boolean" || (typeof v === "string" && ["present", "missing", "different", "set", "unset"].includes(v.trim().toLowerCase())))) known.add(k);
    const amongValues = list.some((o) => [...known].some((k) => isValueWord(o[k])));
    for (const o of list.slice(0, MAX_VARS)) {
      const raw = nameOf(o)!;
      const [head, ...tail] = raw.split("=");
      const name = variableName(head, false);
      if (!name) {
        sieve.dropped++;
        continue;
      }
      if (tail.length && hasValue(tail.join("="))) sieve.value(tail.join("="), name);
      if (hasValue(o.value)) sieve.value(o.value, name);
      const r = row(name);
      if (!r) break;
      r.required ||= o.required === true;
      const note = o.note ?? o.notes ?? o.description ?? o.comment;
      if (note != null) r.notes.push(note);
      const where = WHERE_KEYS.map((k) => o[k]).find((v) => v && typeof v === "object") ?? (word(o.target) ? [o.target] : undefined);
      if (Array.isArray(where)) for (const e of where) word(e) && r.cells.set(environment(word(e)!), "present");
      else if (where) for (const [e, v] of Object.entries(where as object)) (r.cells.set(environment(e), readState(v, sieve, name, false)), (r.explicit = true));
      for (const [key, state] of [["missing", "missing"], ["missingIn", "missing"], ["different", "different"], ["differentIn", "different"]] as const) if (Array.isArray(o[key])) for (const e of o[key] as unknown[]) word(e) && r.cells.set(environment(word(e)!), state);
      for (const k of Object.keys(o)) if (known.has(k) && !RESERVED.has(k)) (r.cells.set(environment(k), readState(o[k], sieve, name, amongValues)), (r.explicit = true));
    }
  };

  const read = (v: unknown, depth = 0): boolean => {
    if (typeof v === "string") {
      if (fromJson(v, (x) => read(x, depth + 1))) return true;
      alone(readText(v, sieve));
      return true;
    }
    if (Array.isArray(v)) {
      const objects = v.map(obj).filter((o): o is Record<string, unknown> => !!o);
      const perEnv = objects.filter((o) => LIST_KEYS.some((k) => o[k] && typeof o[k] === "object") && (word(o.environment) || word(o.env) || word(o.name)));
      if (perEnv.length && perEnv.length === objects.length) {
        for (const o of perEnv) add(environment(word(o.environment) ?? word(o.env) ?? word(o.name)!), readNames(o, sieve));
        return true;
      }
      const named = objects.filter(nameOf);
      const marks = named.some((o) => WHERE_KEYS.some((k) => o[k] != null) || Object.keys(o).some((k) => given.includes(column(k)) || (!RESERVED.has(k) && ENV_WORD.test(k)) || k === "missing" || k === "missingIn" || (!RESERVED.has(k) && typeof o[k] === "boolean")));
      if (named.length && marks) rowsOf(named);
      else alone(readNames(v, sieve));
      return true;
    }
    const o = obj(v);
    if (!o) return false;
    const keys = Object.keys(o);
    if (depth < 3) for (const k of ["rows", "items", "environments", "envs", ...LIST_KEYS]) if (keys.length <= 3 && o[k] && typeof o[k] === "object" && !(Array.isArray(o[k]) && (o[k] as unknown[]).length === 0)) return read(o[k], depth + 1);
    const values = Object.values(o);
    const conventional = keys.length > 0 && keys.every((k) => /^[A-Z_][A-Z0-9_]*$/.test(k)) && !keys.some((k) => given.includes(column(k)) || ENV_WORD.test(k));
    if (values.every((x) => x === null || typeof x !== "object") && (conventional || !keys.some((k) => given.includes(column(k)) || ENV_WORD.test(k)))) {
      // A flat map: one environment's names (and, if someone passed a real .env, its values, which are dropped).
      alone(readNames(o, sieve));
      return true;
    }
    if (conventional) {
      rowsOf(Object.entries(o).map(([name, x]) => (Array.isArray(x) ? { name, in: x } : { ...(obj(x) ?? { state: x }), name })));
      return true;
    }
    for (const [env, x] of Object.entries(o)) {
      environment(env);
      add(env, readNames(x, sieve));
    }
    return true;
  };
  const readable = read(input);

  const need = options.required;
  if (Array.isArray(need)) {
    for (const n of need) {
      const name = typeof n === "string" ? variableName(n.split("=")[0], false) : null;
      const r = name ? row(name) : null;
      if (r) r.required = true;
      else sieve.dropped++;
    }
  } else if (need === true) for (const r of table.values()) r.required = true;

  const order = [...given.filter((g) => seen.includes(g) || given.length > 1 || !table.size), ...seen.filter((s) => !given.includes(s))];
  const shown = order.slice(0, MAX_ENVIRONMENTS);
  // Labels are checked last, when every value in the input is known.
  const environments = shown.map((e, k) => sieve.text(e, 40) ?? `Environment ${k + 1}`);
  const rows: EnvRow[] = [...table].map(([name, r]) => ({
    name,
    // Listed for some environments and not for this one: missing. A row that marks each one itself leaves the rest unknown.
    cells: shown.map((e) => r.cells.get(e) ?? (r.explicit ? "unknown" : "missing")),
    required: r.required,
    note: r.notes.map((n) => sieve.text(n, 200)).filter(Boolean).join(" ") || null,
  }));
  const rank = (r: EnvRow) => (r.cells.includes("missing") ? (r.required ? 0 : 1) : r.cells.includes("different") ? (r.required ? 2 : 3) : r.cells.includes("unknown") ? 4 : 5);
  rows.sort((a, b) => rank(a) - rank(b));
  const title = sieve.text(options.title, 160);

  const problems: string[] = [];
  const empty = Array.isArray(input) && !input.length;
  if (!empty && (!readable || (!rows.length && !sieve.dropped && !shown.length))) problems.push("needs vars: rows of {name, development: \"present\", production: \"missing\"}, or names per environment ({development: [\"API_URL\"], production: []})");
  if (sieve.dropped) {
    const from = [...sieve.from];
    problems.push(`was given what looks like values${from.length ? ` (for ${from.slice(0, 5).join(", ")}${from.length > 5 ? ` and ${from.length - 5} more` : ""})` : ""}: values are never shown, and must not be in the block at all. Pass names only, with present, missing or different for each environment`);
  }
  return { model: { environments, rows, dropped: sieve.dropped, moreEnvironments: order.length - shown.length }, title, problems };
}

const RESERVED = new Set<string>([...NAME_KEYS, ...WHERE_KEYS, "required", "note", "notes", "description", "comment", "value", "type", "id", "missing", "missingIn", "different", "differentIn", "state", "status", "present", "set", "exists", "configured", "digest", "createdAt", "updatedAt", "created_at", "updated_at", "configurationId", "gitBranch", "visibility", "system", "optional", "secret"]);

export function envCounts(model: EnvModel): { missing: number; requiredMissing: number; different: number; complete: number } {
  const has = (r: EnvRow, s: EnvState) => r.cells.includes(s);
  return {
    missing: model.rows.filter((r) => has(r, "missing")).length,
    requiredMissing: model.rows.filter((r) => r.required && has(r, "missing")).length,
    different: model.rows.filter((r) => has(r, "different")).length,
    complete: model.rows.filter((r) => r.cells.every((c) => c === "present")).length,
  };
}
