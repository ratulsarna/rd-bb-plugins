// ApiExplorer (chunk "repo"): an OpenAPI or Swagger document to browse. Endpoints by tag with a
// filter; one opens to its parameters, body, responses and an example request to copy. It sends
// nothing. Reading lives in core/openapi.ts, one operation and one schema level at a time.

import { Chip, Glyph, Prose, Shimmer, cn, str, useEnv } from "@iris/ui";
import { useDeferredValue, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { isPendingValue } from "../../core/evaluate";
import { type ApiDoc, type ApiGroup, type ApiParam, type Operation, type SchemaField, filterApi, readApi, readOperation, readSchema, sampleOf, curlCleaned, toCurl } from "../../core/openapi";
import type { ViewProps } from "../../ui/render";
import { Chevron, FOCUS, Nothing } from "../agents-kit";
import { Problems, SECONDARY } from "../codework-kit";

/** Up to this many endpoints every group starts open. */
const OPEN_ALL = 14;
const GROUP_CAP = 40;
const ROW = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--iris-accent)]";

export function ApiExplorerView({ props, text }: ViewProps) {
  const input = props.spec !== undefined ? props.spec : text?.trim() ? text : undefined;
  const pending = isPendingValue(input);
  const read = useMemo(() => (pending || input === undefined ? null : readApi(input)), [input, pending]);
  if (pending) return <Shimmer className="h-64" />;
  if (!read) return <Nothing>No API document yet</Nothing>;
  if (!read.api) return <Problems list={read.problems} what="<ApiExplorer>" />;
  return <Explorer api={read.api} problems={read.problems} title={str(props.title)} start={str(props.open)} filter={str(props.filter)} />;
}

function Explorer({ api, problems, title, start, filter }: { api: ApiDoc; problems: string[]; title?: string; start?: string; filter?: string }) {
  const [query, setQuery] = useState(filter ?? "");
  const q = useDeferredValue(query);
  const groups = useMemo(() => filterApi(api.groups, q), [api, q]);
  const found = groups.reduce((n, g) => n + g.operations.length, 0);
  const [open, setOpen] = useState<string | null>(null);
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  // "GET /pets", "/pets" or an operationId names the endpoint shown opened.
  useEffect(() => {
    if (!start) return;
    const s = start.trim().toLowerCase();
    const hit = api.groups.flatMap((g) => g.operations).find((o) => o.id.toLowerCase() === s || o.path.toLowerCase() === s || String(o.op.operationId ?? "").toLowerCase() === s);
    if (!hit) return;
    setOpen(hit.id);
    setFolds((f) => ({ ...f, [hit.tag]: true }));
  }, [api, start]);
  const searching = q.trim() !== "";
  return (
    <div className="min-w-0">
      {problems.length ? (
        <div className="mb-2">
          <Problems list={problems} what="<ApiExplorer>" />
        </div>
      ) : null}
      <div className="mb-2 min-w-0">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="min-w-0 break-words text-[13.5px] font-semibold">{title ?? (api.title || "API")}</span>
          <span className="text-[12px] tabular-nums text-muted-foreground">
            {api.version ? `${/^v/i.test(api.version) ? "" : "v"}${api.version}, ` : ""}
            {api.count.toLocaleString("en-US")} {api.count === 1 ? "endpoint" : "endpoints"}
          </span>
        </div>
        {api.server ? <div className="font-mono text-[11.5px] text-muted-foreground [overflow-wrap:anywhere]">{api.server}</div> : null}
      </div>
      {api.count > 5 ? (
        <div className="relative mb-2">
          <Glyph name="search" size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
            }}
            placeholder="Filter by path, method or words"
            aria-label="Filter endpoints"
            style={{ paddingLeft: 36, paddingRight: 96 }}
            className="iris-field h-10 w-full min-w-0 rounded-lg bg-card text-[13px] ring-1 ring-border outline-none placeholder:text-muted-foreground focus-visible:ring-foreground/40"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[12px] tabular-nums text-muted-foreground" aria-live="polite">
            {searching ? `${found.toLocaleString("en-US")} found` : ""}
          </span>
        </div>
      ) : null}
      {found ? (
        <div className="flex min-w-0 flex-col gap-2.5">
          {groups.map((g) => (
            <Group key={g.name} api={api} group={g} open={searching || (folds[g.name] ?? (api.count <= OPEN_ALL || groups.length === 1))} fixed={searching} onFold={(v) => setFolds({ ...folds, [g.name]: v })} opened={open} onOpen={(id) => setOpen(open === id ? null : id)} />
          ))}
        </div>
      ) : (
        <Nothing>No endpoint matches "{q.trim()}"</Nothing>
      )}
    </div>
  );
}

function Group({ api, group: g, open, fixed, onFold, opened, onOpen }: { api: ApiDoc; group: ApiGroup; open: boolean; fixed: boolean; onFold: (v: boolean) => void; opened: string | null; onOpen: (id: string) => void }) {
  const [cap, setCap] = useState(GROUP_CAP);
  const shown = open ? g.operations.filter((o, k) => k < cap || o.id === opened) : [];
  return (
    <section className="min-w-0" aria-label={g.name}>
      <button type="button" disabled={fixed} onClick={() => onFold(!open)} aria-expanded={open} className={cn("iris-hit flex w-full min-w-0 items-baseline gap-1.5 rounded-md py-0.5 text-left disabled:cursor-default", FOCUS)}>
        <Chevron open={open} className="translate-y-0.5" />
        <span className="min-w-0 break-words text-[13px] font-medium">{g.name}</span>
        <span className="text-[12px] tabular-nums text-muted-foreground">{g.operations.length.toLocaleString("en-US")}</span>
        {g.detail ? <span className="min-w-0 flex-1 break-words text-[12px] text-muted-foreground">{g.detail.split("\n")[0].slice(0, 140)}</span> : null}
      </button>
      {shown.length ? (
        <ul className="mt-1 overflow-hidden rounded-[10px] ring-1 ring-border [&>li+li]:border-t [&>li+li]:border-border">
          {shown.map((o) => (
            <li key={o.id} className="min-w-0">
              <Endpoint o={o} open={opened === o.id} onToggle={() => onOpen(o.id)} />
              {opened === o.id ? <Detail api={api} o={o} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {open && g.operations.length > cap ? (
        <button type="button" onClick={() => setCap(cap + 200)} className={cn("iris-hit mt-1 rounded-md px-1 text-[12px] text-muted-foreground hover:text-foreground", FOCUS)}>
          Show {Math.min(200, g.operations.length - cap).toLocaleString("en-US")} more of {(g.operations.length - cap).toLocaleString("en-US")} hidden
        </button>
      ) : null}
    </section>
  );
}

function Endpoint({ o, open, onToggle }: { o: Operation; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} style={{ minHeight: 40 }} className={cn("flex w-full min-w-0 items-start gap-2 px-2.5 py-2.5 text-left hover:bg-state-hover", open && "bg-muted/40", ROW)}>
      <span className="w-[52px] shrink-0 font-mono text-[11px] font-semibold leading-5 text-muted-foreground">{o.method}</span>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">
        <span className={cn("min-w-0 font-mono text-[12.5px] leading-5 [overflow-wrap:anywhere]", o.deprecated && "text-muted-foreground line-through")}>
          <Path path={o.path} />
        </span>
        <span className="min-w-0 break-words text-[12.5px] leading-5 text-muted-foreground">
          {o.summary}
          {o.deprecated ? <span>{o.summary ? ", " : ""}deprecated</span> : null}
        </span>
      </span>
      <Chevron open={open} className="mt-1" />
    </button>
  );
}

/** A path that may break after a slash, its {parameters} set apart. */
function Path({ path }: { path: string }) {
  return (
    <>
      {path.split(/(\{[^}]*\}|\/)/).map((p, k) =>
        p === "/" ? (
          <span key={k}>
            /<wbr />
          </span>
        ) : p.startsWith("{") ? (
          <span key={k} className="text-muted-foreground">
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  );
}

const PLACE: Record<string, string> = { path: "in the path", query: "in the query", header: "header", cookie: "cookie" };

function Detail({ api, o }: { api: ApiDoc; o: Operation }) {
  const env = useEnv();
  const { palette } = env;
  const d = useMemo(() => readOperation(api, o), [api, o]);
  const curl = useMemo(() => toCurl(api, o, d), [api, o, d]);
  const cleaned = useMemo(() => curlCleaned(api, o, d), [api, o, d]);
  const [status, setStatus] = useState<string | null>(null);
  const responses = d.responses;
  const chosen = responses.find((r) => r.status === status) ?? responses.find((r) => /^2/.test(r.status)) ?? responses[0];
  const tone = (s: string) => (/^2/.test(s) ? palette.tone.good : /^[45]/.test(s) ? palette.tone.bad : "var(--muted-foreground)");
  const sample = useMemo(() => (chosen?.schema !== undefined ? sampleOf(api.doc, chosen.schema) : undefined), [api, chosen]);
  return (
    <div className="flex min-w-0 flex-col gap-4 border-t border-border px-3 py-3">
      {d.detail ? <Prose text={d.detail} className="text-[13px] text-muted-foreground" /> : null}
      {d.auth.length ? (
        <p className="flex min-w-0 items-start gap-1.5 text-[12.5px] leading-snug text-muted-foreground">
          <Glyph name="lock" size={13} className="mt-0.5" />
          <span className="min-w-0 break-words">Needs {d.auth.map((a) => a.name).join(" and ")}</span>
        </p>
      ) : null}
      {d.params.length ? (
        <Part title="Parameters">
          <ul className="min-w-0 [&>li+li]:border-t [&>li+li]:border-border">
            {d.params.map((p) => (
              <li key={`${p.in}:${p.name}`} className="min-w-0 py-1.5">
                <Param doc={api.doc} p={p} />
              </li>
            ))}
          </ul>
        </Part>
      ) : null}
      {d.body ? (
        <Part title="Request body" note={[d.body.type, d.body.required ? "required" : "optional"].filter(Boolean).join(", ")}>
          {d.body.detail ? <p className="mb-1 break-words text-[12.5px] text-muted-foreground">{d.body.detail}</p> : null}
          <Schema doc={api.doc} schema={d.body.schema} />
        </Part>
      ) : null}
      {responses.length ? (
        <Part title="Responses">
          <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label="Response status">
            {responses.map((r) => (
              <button key={r.status} type="button" aria-pressed={r === chosen} onClick={() => setStatus(r.status)} className={cn("iris-hit inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-mono text-[12px] tabular-nums ring-1 ring-border hover:bg-state-hover", r === chosen ? "bg-state-hover font-semibold" : "text-muted-foreground", FOCUS)}>
                <span aria-hidden className="size-1.5 rounded-full" style={{ background: tone(r.status) }} />
                {r.status}
              </button>
            ))}
          </div>
          {chosen ? (
            <div className="mt-2 min-w-0">
              <p className="break-words text-[12.5px] text-muted-foreground">{[chosen.detail, chosen.type].filter(Boolean).join(" · ") || "No description"}</p>
              {chosen.schema !== undefined ? <Schema doc={api.doc} schema={chosen.schema} /> : null}
              {sample !== undefined && sample !== null && typeof sample === "object" ? <Fold label="Example response" text={JSON.stringify(sample, null, 2)} /> : null}
            </div>
          ) : null}
        </Part>
      ) : null}
      <Part
        title="Example request"
        right={
          <button type="button" onClick={() => env.perform([{ $iris: "action", kind: "copy", args: [curl] }])} className={cn("iris-hit", SECONDARY, "h-7 px-2.5 text-[12px]")}>
            <Glyph name="copy" size={12} />
            Copy curl
          </button>
        }
      >
        <pre className="whitespace-pre-wrap rounded-lg bg-muted/50 px-2.5 py-2 font-mono text-[11.5px] leading-[1.55] [overflow-wrap:anywhere]">{curl}</pre>
        {cleaned ? <p className="mt-1.5 text-[12px] text-muted-foreground">The document hides unseen characters in this request. They are left out here.</p> : null}
      </Part>
      {d.problems.length ? <p className="break-words text-[12px] text-muted-foreground">Not shown: {[...new Set(d.problems)].slice(0, 4).join("; ")}</p> : null}
    </div>
  );
}

function Part({ title, note, right, children }: { title: string; note?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="mb-1 flex min-w-0 flex-wrap items-center gap-x-2">
        <h4 className="text-[12.5px] font-semibold">{title}</h4>
        {note ? <span className="min-w-0 text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{note}</span> : null}
        {right ? <span className="ml-auto">{right}</span> : null}
      </div>
      {children}
    </section>
  );
}

function Fold({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1.5 min-w-0">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={cn("iris-hit flex items-center gap-1 rounded text-[12px] text-muted-foreground hover:text-foreground", FOCUS)}>
        <Chevron open={open} />
        {label}
      </button>
      {open ? <pre className="mt-1 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted/50 px-2.5 py-2 font-mono text-[11.5px] leading-[1.55] [overflow-wrap:anywhere]">{text}</pre> : null}
    </div>
  );
}

function Param({ doc, p }: { doc: ApiDoc["doc"]; p: ApiParam }) {
  const s = useMemo(() => readSchema(doc, p.schema), [doc, p.schema]);
  const rules = [...s.rules, ...(p.example !== undefined ? [`for example ${typeof p.example === "string" ? p.example : JSON.stringify(p.example)}`] : [])];
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12.5px]">
        <span className={cn("min-w-0 font-mono font-medium [overflow-wrap:anywhere]", p.deprecated && "line-through")}>{p.name}</span>
        <span className="text-[12px] text-muted-foreground">{s.type}</span>
        <span className="text-[12px] text-muted-foreground">{PLACE[p.in] ?? p.in}</span>
        {p.required ? <Required /> : null}
        {p.deprecated ? <span className="text-[12px] text-muted-foreground">deprecated</span> : null}
      </div>
      {p.detail || s.detail ? <div className="break-words text-[12.5px] leading-snug text-muted-foreground">{p.detail || s.detail}</div> : null}
      {rules.length ? <Rules rules={rules} /> : null}
      {s.problem ? <div className="break-words text-[12px] text-muted-foreground">{s.problem}</div> : null}
    </div>
  );
}

const Required = () => <Chip>required</Chip>;
const Rules = ({ rules }: { rules: string[] }) => <div className="text-[12px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{rules.join(" · ")}</div>;

/** A schema as a tree. Each level is read when it opens; one that holds itself stops there and says so. */
function Schema({ doc, schema }: { doc: ApiDoc["doc"]; schema: unknown }) {
  const s = useMemo(() => readSchema(doc, schema), [doc, schema]);
  if (schema === undefined) return <p className="text-[12.5px] text-muted-foreground">No schema given</p>;
  return (
    <div className="mt-1 min-w-0">
      <div className="min-w-0 text-[12.5px]">
        <span className="font-medium [overflow-wrap:anywhere]">{s.type}</span>
        {s.detail ? <span className="break-words text-muted-foreground"> {s.detail}</span> : null}
      </div>
      {s.rules.length ? <Rules rules={s.rules} /> : null}
      {s.problem ? <div className="break-words text-[12px] text-muted-foreground">{s.problem}</div> : null}
      <Fields doc={doc} fields={s.fields} trail={s.ref ? [s.ref] : []} depth={0} />
    </div>
  );
}

function Fields({ doc, fields, trail, depth }: { doc: ApiDoc["doc"]; fields: SchemaField[]; trail: string[]; depth: number }) {
  if (!fields.length) return null;
  return (
    <ul className={cn("min-w-0", depth > 0 && "ml-1.5 border-l border-border pl-3")}>
      {fields.map((f, k) => (
        <Field key={`${f.name}:${k}`} doc={doc} field={f} trail={trail} depth={depth} />
      ))}
    </ul>
  );
}

function Field({ doc, field: f, trail, depth }: { doc: ApiDoc["doc"]; field: SchemaField; trail: string[]; depth: number }) {
  const id = useId();
  const s = useMemo(() => readSchema(doc, f.schema), [doc, f.schema]);
  const again = s.ref !== null && trail.includes(s.ref);
  const can = s.fields.length > 0 && !again;
  // A list's one entry opens with it: "each item" alone says nothing.
  const [open, setOpen] = useState(f.name === "each item" && depth < 3);
  const line = (
    <span className="min-w-0 flex-1">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[12.5px] leading-5">
        <span className={cn("min-w-0 font-mono font-medium [overflow-wrap:anywhere]", s.deprecated && "line-through")}>{f.name}</span>
        <span className="min-w-0 text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{s.type}</span>
        {f.required ? <Required /> : null}
        {s.access ? <span className="text-[12px] text-muted-foreground">{s.access}</span> : null}
        {s.deprecated ? <span className="text-[12px] text-muted-foreground">deprecated</span> : null}
        {again ? <span className="text-[12px] text-muted-foreground">same shape as above</span> : null}
      </span>
      {s.detail ? <span className="block break-words text-[12.5px] leading-snug text-muted-foreground">{s.detail}</span> : null}
      {s.rules.length ? <Rules rules={s.rules} /> : null}
      {s.problem ? <span className="block break-words text-[12px] text-muted-foreground">{s.problem}</span> : null}
    </span>
  );
  return (
    <li className="min-w-0">
      {can ? (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={id} className={cn("iris-hit flex w-full min-w-0 items-start gap-1 rounded py-1 text-left hover:bg-state-hover", FOCUS)}>
          <Chevron open={open} className="mt-1" />
          {line}
        </button>
      ) : (
        <div className="flex min-w-0 items-start gap-1 py-1">
          <span className="w-[13px] shrink-0" />
          {line}
        </div>
      )}
      {can && open ? (
        <div id={id}>
          <Fields doc={doc} fields={s.fields} trail={s.ref ? [...trail, s.ref] : trail} depth={depth + 1} />
        </div>
      ) : null}
    </li>
  );
}
