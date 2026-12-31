// ApiExplorer: an OpenAPI 3 or Swagger 2 document as endpoints to browse. Opening a document only
// lists its operations; parameters, schemas and examples are worked out for the one that is opened,
// and $refs are followed one step at a time, so a large or circular document costs nothing extra.
import { jsonBreak } from "./data";
import { toText } from "./evaluate";

export type Json = Record<string, unknown>;

export const METHODS = ["get", "post", "put", "patch", "delete", "head", "options", "trace"] as const;

export interface Operation {
  /** "GET /pets/{id}", which is unique in a document. */
  id: string;
  method: string;
  path: string;
  summary: string;
  tag: string;
  deprecated: boolean;
  /** Lowercase text the filter looks in. */
  find: string;
  op: Json;
  /** The path's own entry, for parameters every method shares. */
  item: Json;
}

export interface ApiGroup {
  name: string;
  detail: string;
  operations: Operation[];
}

export interface ApiDoc {
  doc: Json;
  /** 2 for Swagger 2, 3 for OpenAPI 3.x. */
  major: 2 | 3;
  title: string;
  version: string;
  detail: string;
  server: string;
  groups: ApiGroup[];
  count: number;
}

export const MAX_OPERATIONS = 5000;

const rec = (v: unknown): Json | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const own = (o: Json, k: string): unknown => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

export function readApi(input: unknown): { api: ApiDoc | null; problems: string[] } {
  const fail = (why: string) => ({ api: null, problems: [why] });
  let data = input;
  if (typeof data === "string") {
    const t = data.trim();
    if (!t) return fail("spec is empty");
    if (!t.startsWith("{")) {
      if (/^(#|---|openapi\s*:|swagger\s*:|info\s*:)/m.test(t.slice(0, 2000))) return fail("this is YAML, and only JSON is read here; convert it first, e.g. npx js-yaml openapi.yaml > openapi.json");
      return fail("spec is an OpenAPI or Swagger document as JSON");
    }
    try {
      data = JSON.parse(t);
    } catch {
      return fail(`the JSON does not parse${jsonBreak(input as string)}`);
    }
  }
  const doc = rec(data);
  if (!doc) return fail("spec is an OpenAPI or Swagger document as JSON");
  const swagger = text(doc.swagger);
  const openapi = text(doc.openapi);
  const paths = rec(doc.paths);
  if (!paths) return fail(openapi || swagger ? "the document has no paths" : 'this is not an OpenAPI document: it has no "openapi" or "swagger" version and no paths');
  const major = swagger.startsWith("2") ? 2 : 3;
  const info = rec(doc.info) ?? {};
  const api: ApiDoc = { doc, major, title: text(info.title), version: text(info.version), detail: text(info.summary) || text(info.description), server: serverOf(doc, major), groups: [], count: 0 };
  const groups = new Map<string, ApiGroup>();
  const tagDetail = new Map<string, string>();
  for (const t of arr(doc.tags)) {
    const o = rec(t);
    const name = text(o?.name);
    if (!name) continue;
    tagDetail.set(name, text(o?.description));
    // Declared order first, so the list reads as its author meant it.
    groups.set(name, { name, detail: text(o?.description), operations: [] });
  }
  let total = 0;
  for (const [path, itemIn] of Object.entries(paths)) {
    const item = follow(doc, itemIn).value;
    if (!item) continue;
    for (const method of METHODS) {
      const op = rec(item[method]);
      if (!op) continue;
      if (++total > MAX_OPERATIONS) continue;
      const tag = text(arr(op.tags)[0]) || (tagDetail.size ? "Other" : firstSegment(path));
      const summary = text(op.summary) || text(op.description).split("\n")[0];
      const o: Operation = {
        id: `${method.toUpperCase()} ${path}`,
        method: method.toUpperCase(),
        path,
        summary,
        tag,
        deprecated: op.deprecated === true,
        find: `${method} ${path} ${summary} ${text(op.operationId)} ${tag}`.toLowerCase(),
        op,
        item,
      };
      let g = groups.get(tag);
      if (!g) groups.set(tag, (g = { name: tag, detail: "", operations: [] }));
      g.operations.push(o);
    }
  }
  api.groups = [...groups.values()].filter((g) => g.operations.length);
  api.count = Math.min(total, MAX_OPERATIONS);
  if (!total) return { api: null, problems: ["the document's paths have no operations"] };
  return { api, problems: total > MAX_OPERATIONS ? [`showing the first ${MAX_OPERATIONS.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} operations`] : [] };
}

function firstSegment(path: string): string {
  // "/v2/pets/{id}" belongs with pets.
  const parts = path.split("/").filter((p) => p && !p.startsWith("{"));
  return parts.find((p) => !/^(api|v\d+)$/i.test(p)) ?? parts[0] ?? "/";
}

function serverOf(doc: Json, major: 2 | 3): string {
  if (major === 2) {
    const host = text(doc.host);
    const scheme = arr(doc.schemes).map(text).find((s) => s === "https") ?? (text(arr(doc.schemes)[0]) || "https");
    return host ? `${scheme}://${host}${text(doc.basePath).replace(/\/$/, "")}` : text(doc.basePath).replace(/\/$/, "");
  }
  const s = rec(arr(doc.servers)[0]);
  const vars = rec(s?.variables) ?? {};
  return text(s?.url)
    .replace(/\{([^}]+)\}/g, (all, k: string) => text(rec(own(vars, k))?.default) || all)
    .replace(/\/$/, "");
}

/** The operations a filter leaves, by group; every word has to match somewhere. */
export function filterApi(groups: ApiGroup[], query: string): ApiGroup[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return groups;
  return groups.map((g) => ({ ...g, operations: g.operations.filter((o) => words.every((w) => o.find.includes(w))) })).filter((g) => g.operations.length);
}

// ---------- $ref ----------

export interface Followed {
  value: Json | null;
  /** The last ref followed, e.g. "#/components/schemas/Pet"; null when it was written in place. */
  ref: string | null;
  problem: string | null;
}

/** Follows a value's $ref (and refs to refs) to what it names. Other files and circles are said, not followed. */
export function follow(doc: Json, value: unknown): Followed {
  let at = rec(value);
  let ref: string | null = null;
  const seen = new Set<string>();
  while (at && typeof at.$ref === "string") {
    const next: string = at.$ref;
    if (seen.has(next)) return { value: null, ref: next, problem: `${refName(next)} only refers to itself` };
    seen.add(next);
    ref = next;
    if (!next.startsWith("#")) return { value: null, ref, problem: `${next} is in another file` };
    const found = rec(pointer(doc, next));
    if (!found) return { value: null, ref, problem: `${next} is not in this document` };
    at = found;
  }
  return { value: at, ref, problem: null };
}

function pointer(doc: Json, ref: string): unknown {
  let at: unknown = doc;
  for (const raw of ref.slice(1).split("/").slice(1)) {
    let key = raw;
    try {
      key = decodeURIComponent(raw);
    } catch {
      // A stray % is part of the name.
    }
    key = key.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(at)) at = at[Number(key)];
    else if (rec(at)) at = own(at as Json, key);
    else return undefined;
  }
  return at;
}

export const refName = (ref: string): string => ref.split("/").pop()!.replace(/~1/g, "/").replace(/~0/g, "~");

// ---------- schemas ----------

export interface SchemaField {
  /** Property name; "" for the schema itself, "[]" for a list's items, or the part of a oneOf. */
  name: string;
  required: boolean;
  schema: unknown;
}

export interface SchemaInfo {
  /** "string", "Pet", "list of Pet", "string or null", "one of 3". */
  type: string;
  /** The ref this came from, to notice a schema inside itself. */
  ref: string | null;
  detail: string;
  /** "one of: a, b", "at most 80 characters", "default 20". */
  rules: string[];
  deprecated: boolean;
  access: "read only" | "write only" | null;
  /** What opens under it. */
  fields: SchemaField[];
  problem: string | null;
}

const MAX_FIELDS = 300;

/** One schema, one level deep. Fields hold their schemas unread. */
export function readSchema(doc: Json, input: unknown, through: readonly string[] = []): SchemaInfo {
  const info: SchemaInfo = { type: "anything", ref: null, detail: "", rules: [], deprecated: false, access: null, fields: [], problem: null };
  if (input === false) return { ...info, type: "nothing" };
  const f = follow(doc, input);
  info.ref = f.ref;
  if (f.problem) return { ...info, type: f.ref ? refName(f.ref) : "unknown", problem: f.problem };
  if (f.ref && through.includes(f.ref)) return { ...info, type: refName(f.ref), problem: `${refName(f.ref)} only refers to itself` };
  const s = f.value;
  if (!s) return info;
  info.detail = text(s.description) || text(s.title);
  info.deprecated = s.deprecated === true;
  info.access = s.readOnly === true ? "read only" : s.writeOnly === true ? "write only" : null;

  const types = (Array.isArray(s.type) ? s.type.map(text) : [text(s.type)]).filter(Boolean);
  const nullable = s.nullable === true || types.includes("null") || arr(s.anyOf ?? s.oneOf).some((x) => text(rec(x)?.type) === "null");
  const base = types.filter((t) => t !== "null");
  const variants = arr(s.oneOf ?? s.anyOf).filter((x) => text(rec(x)?.type) !== "null");
  let name = "";
  if (arr(s.allOf).length || rec(s.properties)) {
    const parts = mergeParts(doc, s, new Set(f.ref ? [f.ref] : []));
    info.fields = [...parts.fields.values()];
    if (parts.problem) info.problem = parts.problem;
    name = "object";
  }
  if (variants.length) {
    // One shape and null is that shape, not a choice.
    if (variants.length === 1 && !info.fields.length && through.length < 50) {
      const only = readSchema(doc, variants[0], [...through, f.ref ?? ""]);
      return { ...only, type: nullable ? `${only.type} or null` : only.type, detail: info.detail || only.detail };
    }
    name = name ? `${name}, ${variants.length} variants` : `one of ${variants.length}`;
    info.fields.push(...variants.map((v, k) => ({ name: `option ${k + 1}`, required: false, schema: v })));
  } else if (base.includes("array") || s.items !== undefined) {
    const item = readShallow(doc, s.items);
    name = `list of ${item.name}`;
    // A list opens to what one item holds; a list of plain values has nothing to open.
    if (item.opens) info.fields = [{ name: "each item", required: false, schema: s.items }];
  } else if (!name) {
    name = base.join(" or ") || (Array.isArray(s.enum) || s.const !== undefined ? "value" : s.additionalProperties !== undefined ? "object" : "anything");
  }
  const extra = s.additionalProperties;
  if (rec(extra) && Object.keys(rec(extra)!).length) {
    const v = readShallow(doc, extra);
    if (!info.fields.length) name = `map of ${v.name}`;
    if (v.opens || info.fields.length) info.fields.push({ name: "any other key", required: false, schema: extra });
  }
  const format = text(s.format);
  if (format && base.length) name = `${name} (${format})`;
  if (f.ref && !variants.length && (name === "object" || !name.startsWith("list"))) name = name === "object" ? refName(f.ref) : `${refName(f.ref)}, ${name}`;
  info.type = nullable && !/ or null$/.test(name) ? `${name} or null` : name;

  if (Array.isArray(s.enum)) {
    const vals = s.enum.filter((v) => v !== null).map((v) => (typeof v === "string" ? v : JSON.stringify(v)));
    info.rules.push(vals.length > 12 ? `one of: ${vals.slice(0, 12).join(", ")} and ${vals.length - 12} more` : `one of: ${vals.join(", ")}`);
  }
  if (s.const !== undefined) info.rules.push(`always ${JSON.stringify(s.const)}`);
  if (s.default !== undefined) info.rules.push(`default ${short(s.default)}`);
  const n = (k: string) => (typeof s[k] === "number" ? (s[k] as number).toLocaleString("en-US") : null);
  if (n("minimum")) info.rules.push(`${s.exclusiveMinimum === true ? "more than" : "at least"} ${n("minimum")}`);
  if (n("exclusiveMinimum")) info.rules.push(`more than ${n("exclusiveMinimum")}`);
  if (n("maximum")) info.rules.push(`${s.exclusiveMaximum === true ? "less than" : "at most"} ${n("maximum")}`);
  if (n("exclusiveMaximum")) info.rules.push(`less than ${n("exclusiveMaximum")}`);
  if (n("minLength")) info.rules.push(`at least ${n("minLength")} characters`);
  if (n("maxLength")) info.rules.push(`at most ${n("maxLength")} characters`);
  if (n("minItems")) info.rules.push(`at least ${n("minItems")} items`);
  if (n("maxItems")) info.rules.push(`at most ${n("maxItems")} items`);
  if (text(s.pattern)) info.rules.push(`matches ${text(s.pattern).slice(0, 80)}`);
  if (s.uniqueItems === true) info.rules.push("no repeats");
  if (info.fields.length > MAX_FIELDS) {
    info.rules.push(`${(info.fields.length - MAX_FIELDS).toLocaleString("en-US")} more fields not listed`);
    info.fields = info.fields.slice(0, MAX_FIELDS);
  }
  return info;
}

const short = (v: unknown): string => {
  const s = typeof v === "string" ? `"${v}"` : (JSON.stringify(v) ?? "");
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
};

/** A schema's name for "list of ...", and whether it has fields of its own. Reads no fields. */
function readShallow(doc: Json, input: unknown, depth = 0): { name: string; opens: boolean } {
  const f = follow(doc, input);
  const s = f.value;
  if (!s) return { name: f.ref ? refName(f.ref) : "anything", opens: false };
  const opens = !!(rec(s.properties) || arr(s.allOf).length || arr(s.oneOf ?? s.anyOf).length || s.items !== undefined || (rec(s.additionalProperties) && Object.keys(rec(s.additionalProperties)!).length));
  if (f.ref) return { name: refName(f.ref), opens };
  if ((text(s.type) === "array" || s.items !== undefined) && depth < 4) {
    const item = readShallow(doc, s.items, depth + 1);
    return { name: `lists of ${item.name}`, opens: item.opens };
  }
  const t = (Array.isArray(s.type) ? s.type.map(text).filter((x) => x !== "null").join(" or ") : text(s.type)) || (opens ? "object" : "anything");
  return { name: text(s.format) && !opens ? `${t} (${text(s.format)})` : t, opens };
}

/** A schema's properties with those of everything in its allOf, each part once. */
function mergeParts(doc: Json, s: Json, seen: Set<string>, out = { fields: new Map<string, SchemaField>(), problem: null as string | null }) {
  for (const part of arr(s.allOf)) {
    const f = follow(doc, part);
    if (f.ref) {
      if (seen.has(f.ref)) continue;
      seen.add(f.ref);
    }
    if (f.value) mergeParts(doc, f.value, seen, out);
    else if (f.problem) out.problem ??= f.problem;
  }
  const required = new Set(arr(s.required).map(text));
  for (const [name, schema] of Object.entries(rec(s.properties) ?? {})) out.fields.set(name, { name, required: required.has(name) || out.fields.get(name)?.required === true, schema });
  // A part may require what another part describes.
  for (const r of required) if (out.fields.has(r)) out.fields.get(r)!.required = true;
  return out;
}

// ---------- one operation ----------

export interface ApiParam {
  name: string;
  /** path, query, header, cookie. */
  in: string;
  required: boolean;
  deprecated: boolean;
  detail: string;
  schema: unknown;
  example: unknown;
}

export interface ApiBody {
  type: string;
  required: boolean;
  detail: string;
  schema: unknown;
  example: unknown;
}

export interface ApiResponse {
  status: string;
  detail: string;
  type: string;
  schema: unknown;
}

export interface OperationDetail {
  detail: string;
  params: ApiParam[];
  body: ApiBody | null;
  responses: ApiResponse[];
  /** How it is signed in, in words; empty when open. */
  auth: { name: string; header: string | null; query: string | null }[];
  problems: string[];
}

/** The media type to show: JSON when offered. */
function mainContent(content: Json | null): { type: string; media: Json } | null {
  if (!content) return null;
  const types = Object.keys(content);
  const type = types.find((t) => /^application\/json\b/i.test(t)) ?? types.find((t) => /\bjson\b|\+json/i.test(t)) ?? types[0];
  return type ? { type, media: rec(content[type]) ?? {} } : null;
}

function exampleOf(doc: Json, o: Json): unknown {
  if (o.example !== undefined) return o.example;
  const examples = o.examples;
  const first = Array.isArray(examples) ? examples[0] : rec(examples) ? Object.values(examples as Json)[0] : undefined;
  if (first === undefined) return undefined;
  const v = follow(doc, first).value;
  return v && "value" in v ? v.value : Array.isArray(examples) ? first : undefined;
}

export function readOperation(api: ApiDoc, o: Operation): OperationDetail {
  const { doc, major } = api;
  const out: OperationDetail = { detail: text(o.op.description), params: [], body: null, responses: [], auth: [], problems: [] };
  if (out.detail === o.summary) out.detail = "";
  const params = new Map<string, Json>();
  for (const raw of [...arr(o.item.parameters), ...arr(o.op.parameters)]) {
    const f = follow(doc, raw);
    if (!f.value) {
      if (f.problem) out.problems.push(f.problem);
      continue;
    }
    // The operation's own parameter replaces the path's.
    params.set(`${text(f.value.in)}:${text(f.value.name)}`, f.value);
  }
  const form: Json[] = [];
  for (const p of params.values()) {
    const where = text(p.in);
    if (major === 2 && where === "body") {
      out.body = { type: text(arr(o.op.consumes ?? doc.consumes)[0]) || "application/json", required: p.required === true, detail: text(p.description), schema: p.schema, example: undefined };
      continue;
    }
    if (major === 2 && where === "formData") {
      form.push(p);
      continue;
    }
    const content = mainContent(rec(p.content));
    // Swagger 2 writes the type on the parameter itself.
    const schema = p.schema ?? content?.media.schema ?? (major === 2 ? p : {});
    out.params.push({ name: text(p.name), in: where, required: p.required === true || where === "path", deprecated: p.deprecated === true, detail: text(p.description), schema: major === 2 && schema === p ? { ...p, description: undefined, required: undefined } : schema, example: exampleOf(doc, p) });
  }
  if (form.length) {
    out.body = {
      type: form.some((p) => text(p.type) === "file") ? "multipart/form-data" : text(arr(o.op.consumes ?? doc.consumes)[0]) || "application/x-www-form-urlencoded",
      required: form.some((p) => p.required === true),
      detail: "",
      schema: { type: "object", required: form.filter((p) => p.required === true).map((p) => text(p.name)), properties: Object.fromEntries(form.map((p) => [text(p.name), { ...p, required: undefined }])) },
      example: undefined,
    };
  }
  const rank: Record<string, number> = { path: 0, query: 1, header: 2, cookie: 3 };
  out.params.sort((a, b) => (rank[a.in] ?? 9) - (rank[b.in] ?? 9) || Number(b.required) - Number(a.required));

  if (major === 3 && o.op.requestBody !== undefined) {
    const f = follow(doc, o.op.requestBody);
    if (f.problem) out.problems.push(f.problem);
    const c = mainContent(rec(f.value?.content));
    if (f.value) out.body = { type: c?.type ?? "", required: f.value.required === true, detail: text(f.value.description), schema: c?.media.schema, example: c ? exampleOf(doc, c.media) : undefined };
  }
  for (const [status, raw] of Object.entries(rec(o.op.responses) ?? {})) {
    const f = follow(doc, raw);
    if (f.problem) out.problems.push(f.problem);
    const c = major === 3 ? mainContent(rec(f.value?.content)) : null;
    out.responses.push({ status, detail: text(f.value?.description), type: c?.type ?? (major === 2 && f.value?.schema ? (text(arr(o.op.produces ?? doc.produces)[0]) || "application/json") : ""), schema: major === 2 ? f.value?.schema : c?.media.schema });
  }
  out.responses.sort((a, b) => a.status.localeCompare(b.status));

  const schemes = rec(major === 2 ? doc.securityDefinitions : rec(doc.components)?.securitySchemes) ?? {};
  // An empty requirement among them means signing in is optional; the first real one is shown.
  const need = rec(arr(o.op.security ?? doc.security).find((x) => rec(x) && Object.keys(x as Json).length)) ?? {};
  for (const name of Object.keys(need)) {
    const s = follow(doc, own(schemes, name)).value;
    const type = text(s?.type).toLowerCase();
    if (type === "apikey") {
      const where = text(s?.in);
      out.auth.push({ name: `API key in the ${where === "query" ? "query" : where === "cookie" ? "cookie" : "header"} ${text(s?.name)}`, header: where === "query" ? null : where === "cookie" ? `Cookie: ${text(s?.name)}=$API_KEY` : `${text(s?.name)}: $API_KEY`, query: where === "query" ? text(s?.name) : null });
    } else if (type === "basic" || (type === "http" && text(s?.scheme).toLowerCase() === "basic")) out.auth.push({ name: "user name and password", header: "Authorization: Basic $CREDENTIALS", query: null });
    else out.auth.push({ name: type === "oauth2" ? "OAuth 2 token" : type === "openidconnect" ? "OpenID Connect token" : "bearer token", header: "Authorization: Bearer $TOKEN", query: null });
  }
  return out;
}

// ---------- examples ----------

/** A small, valid-looking value for a schema: its own example or default first, required and plain fields otherwise. */
export function sampleOf(doc: Json, input: unknown, seen: readonly string[] = [], budget = { left: 400 }): unknown {
  if (--budget.left < 0) return null;
  const f = follow(doc, input);
  const s = f.value;
  if (!s) return null;
  if (f.ref && seen.includes(f.ref)) return undefined;
  const trail = f.ref ? [...seen, f.ref] : seen;
  if (s.example !== undefined) return s.example;
  if (Array.isArray(s.examples) && s.examples.length) return s.examples[0];
  if (s.default !== undefined) return s.default;
  if (s.const !== undefined) return s.const;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  const variants = arr(s.oneOf ?? s.anyOf).filter((x) => text(rec(x)?.type) !== "null");
  if (arr(s.allOf).length || rec(s.properties)) {
    const { fields } = mergeParts(doc, s, new Set(trail));
    const out: Json = {};
    const list = [...fields.values()];
    const needed = list.some((x) => x.required);
    for (const x of list.slice(0, 60)) {
      const inner = follow(doc, x.schema).value;
      // The server fills read-only fields; a request example shows what must be sent.
      if (inner?.readOnly === true || (needed && !x.required)) continue;
      const v = sampleOf(doc, x.schema, trail, budget);
      if (v !== undefined) Object.defineProperty(out, x.name, { value: v, enumerable: true, configurable: true, writable: true });
    }
    return out;
  }
  if (variants.length) return sampleOf(doc, variants[0], trail, budget);
  const type = (Array.isArray(s.type) ? s.type.map(text) : [text(s.type)]).find((t) => t && t !== "null") ?? "";
  if (type === "array" || s.items !== undefined) {
    const v = trail.length > 12 ? undefined : sampleOf(doc, s.items, trail, budget);
    return v === undefined ? [] : [v];
  }
  if (type === "integer" || type === "number") return typeof s.minimum === "number" ? s.minimum : 1;
  if (type === "boolean") return true;
  if (type === "object") return {};
  const by: Record<string, string> = { "date-time": "2026-01-15T09:30:00Z", date: "2026-01-15", time: "09:30:00", email: "ada@example.com", uuid: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", uri: "https://example.com", url: "https://example.com", binary: "(file)", ipv4: "192.0.2.1", password: "secret" };
  return by[text(s.format)] ?? (type === "file" ? "(file)" : "string");
}

/** Characters no one sees: directional marks, zero-width ones, blank fillers. In a command they hide what it says. */
const UNSEEN = /[\p{Cf}\u034f\u115f\u1160\u17b4\u17b5\u2028\u2029\u3164\uffa0]/gu;

/** encodeURIComponent throws on half a surrogate pair. */
const uri = (s: string) => encodeURIComponent(s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd"));

/** JSON for a request body, with unseen characters written as escapes: the same value, in plain sight. */
const visibleJson = (v: unknown) => JSON.stringify(v, null, 2).replace(UNSEEN, (c) => [...Array(c.length).keys()].map((k) => `\\u${c.charCodeAt(k).toString(16).padStart(4, "0")}`).join(""));

/** Quoted for a POSIX shell: nothing in a document can end the quotes, and no control or unseen character gets through. */
export function shellQuote(s: string): string {
  // eslint-disable-next-line no-control-regex
  return `'${s.replace(UNSEEN, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "").replace(/'/g, "'\\''")}'`;
}

/** A header name a request can carry. curl reads "-H @name" as a file, so nothing else gets through. */
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

/** Where requests go: an http(s) address, never something curl would read as an option or a file. */
export function requestBase(server: string): string {
  if (/^https?:\/\/[^\s]+$/i.test(server)) return server;
  return `https://api.example.com${/^\/[^\s/][^\s]*$/.test(server) ? server : ""}`;
}

/** Whether the command leaves out unseen characters the document has: the card says so. */
export function curlCleaned(api: ApiDoc, o: Operation, d: OperationDetail): boolean {
  let found = false;
  toCurl(api, o, d, () => (found = true));
  return found;
}

/** A header with its $NAME left for the shell to fill in: only a plain variable goes outside single quotes. */
function headerArg(h: string, shellQuote: (s: string) => string): string {
  const m = /^(.*?)(\$[A-Z_]+)$/.exec(h.replace(/[\r\n]+/g, " "));
  return m ? `${shellQuote(m[1])}"${m[2]}"` : shellQuote(h.replace(/[\r\n]+/g, " "));
}

const scalar = (v: unknown): string => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** The operation as a curl command, with the parameters and body it needs filled in with examples. */
export function toCurl(api: ApiDoc, o: Operation, d: OperationDetail, onUnseen?: () => void): string {
  const quote = (s: string) => {
    if (s.search(UNSEEN) >= 0) onUnseen?.();
    return shellQuote(s);
  };
  const value = (p: ApiParam) => (p.example !== undefined ? p.example : sampleOf(api.doc, p.schema));
  const at = (where: string) => d.params.filter((p) => p.in === where && p.required);
  let path = o.path;
  for (const p of at("path")) {
    const v = value(p);
    // A made-up "string" in a path helps no one; its own name says what goes there.
    path = path.split(`{${p.name}}`).join(v === undefined || v === "string" ? `{${p.name}}` : uri(scalar(v)));
  }
  const query = at("query").map((p) => `${uri(p.name)}=${uri(scalar(value(p)))}`);
  // Before the server is checked: a hidden space in it must not swap it for the example one.
  if (api.server.search(UNSEEN) >= 0) onUnseen?.();
  let url = `${requestBase(api.server.replace(UNSEEN, ""))}${path.startsWith("/") ? "" : "/"}${path}`;
  if (query.length) url += `${url.includes("?") ? "&" : "?"}${query.join("&")}`;
  const keyInQuery = d.auth.find((a) => a.query);
  const lines = [`curl${o.method === "GET" ? "" : o.method === "HEAD" ? " --head" : ` -X ${o.method}`} ${keyInQuery ? `${quote(`${url}${url.includes("?") ? "&" : "?"}${uri(keyInQuery.query!)}=`)}"$API_KEY"` : quote(url)}`];
  // Braces and brackets are patterns to curl unless told otherwise.
  if (/[{}[\]]/.test(url)) lines[0] = lines[0].replace(/^curl/, "curl --globoff");
  for (const a of d.auth) if (a.header && HEADER_NAME.test(a.header.split(":")[0])) lines.push(`-H ${headerArg(a.header, quote)}`);
  for (const p of at("header")) if (HEADER_NAME.test(p.name)) lines.push(`-H ${quote(`${p.name}: ${scalar(value(p))}`.replace(/[\r\n]+/g, " "))}`);
  if (d.body && o.method !== "GET" && o.method !== "HEAD") {
    const sample = d.body.example !== undefined ? d.body.example : sampleOf(api.doc, d.body.schema);
    if (/multipart\/form-data|x-www-form-urlencoded/i.test(d.body.type)) {
      // -F reads "name=@path" as a file to send; only our own placeholder may ask for that.
      const multipart = /multipart/i.test(d.body.type);
      const schema = follow(api.doc, d.body.schema).value;
      for (const [k, v] of Object.entries(rec(sample) ?? {})) {
        const field = follow(api.doc, own(rec(schema?.properties) ?? {}, k)).value;
        const isFile = multipart && /^[\w.[\]-]+$/.test(k) && (text(field?.type) === "file" || text(field?.format) === "binary");
        lines.push(isFile ? `-F ${quote(`${k}=@path/to/file`)}` : `${multipart ? "--form-string" : "--data-urlencode"} ${quote(`${k}=${scalar(v)}`)}`);
      }
    } else if (sample !== undefined && sample !== null) {
      lines.push(`-H ${quote(`Content-Type: ${(d.body.type || "application/json").replace(/[\r\n]+/g, " ")}`)}`);
      // --data-raw, because -d reads a value that starts with @ as a file.
      lines.push(`--data-raw ${quote(typeof sample === "string" ? sample : visibleJson(sample))}`);
    }
  }
  return lines.join(" \\\n  ");
}
