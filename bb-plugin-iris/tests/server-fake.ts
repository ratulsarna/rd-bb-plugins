// A stand-in for the bb plugin API, enough to run Iris's server parts in tests: an in-memory KV,
// threads and files served from real folders, and every registration captured.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import Database from "better-sqlite3";
import type { BbPluginApi } from "@get-bb/plugin-sdk";

export interface FakeThread {
  id: string;
  projectId: string;
  parentThreadId?: string | null;
  visibility?: "visible" | "hidden";
  deletedAt?: number | null;
  archivedAt?: number | null;
  title?: string;
  environment?: { id: string; path: string; hostId: string } | null;
  storage?: string | null;
}

export interface Fake {
  bb: BbPluginApi;
  kv: Map<string, unknown>;
  threads: Map<string, FakeThread>;
  calls: { method: string; args: unknown }[];
  tools: Map<string, { name: string; description: string; parameters: unknown; instructions?: string; execute: (input: unknown, ctx: unknown) => Promise<unknown> }>;
  rpc: Map<string, (input: unknown, ctx?: unknown) => unknown>;
  routes: Map<string, (c: unknown) => unknown>;
  services: Map<string, { start(signal: AbortSignal): Promise<void> }>;
  published: { channel: string; payload: unknown }[];
  configure: ((context: unknown) => { tools: string[]; skills: string[]; instructions?: string }) | null;
  settingsListeners: ((next: Record<string, unknown>, prev: Record<string, unknown>) => void)[];
  /** What the plugin wrote to its settings with experimental_set. */
  settingsWrites: Record<string, unknown>[];
  eventListeners: Map<string, ((payload: unknown) => unknown)[]>;
  /** Deliver a fake bb lifecycle event (e.g. "thread.archived") and await its listeners. */
  emit(event: string, payload: unknown): Promise<void>;
  /** Replace an sdk method: path like "threads.get". */
  override(method: string, fn: (args: never) => unknown): void;
}

function listFiles(dir: string, limit: number): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string) => {
    for (const name of readdirSync(d)) {
      if (out.length >= limit) return;
      const full = path.join(d, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full, rel ? `${rel}/${name}` : name);
      else out.push(rel ? `${rel}/${name}` : name);
    }
  };
  walk(dir, "");
  return out;
}

export function fakeBb(opts: { pluginId?: string; settings?: Record<string, unknown> } = {}): Fake {
  const kv = new Map<string, unknown>();
  const threads = new Map<string, FakeThread>();
  const calls: Fake["calls"] = [];
  const tools: Fake["tools"] = new Map();
  const rpc: Fake["rpc"] = new Map();
  const routes: Fake["routes"] = new Map();
  const services: Fake["services"] = new Map();
  const published: Fake["published"] = [];
  const settingsListeners: Fake["settingsListeners"] = [];
  const settingsWrites: Fake["settingsWrites"] = [];
  const eventListeners: Fake["eventListeners"] = new Map();
  const fake = { configure: null } as { configure: Fake["configure"] };

  const notFound = () => Object.assign(new Error("not found"), { status: 404 });
  const threadRow = (t: FakeThread) => ({
    id: t.id,
    projectId: t.projectId,
    parentThreadId: t.parentThreadId ?? null,
    visibility: t.visibility ?? "visible",
    deletedAt: t.deletedAt ?? null,
    archivedAt: t.archivedAt ?? null,
    title: t.title ?? t.id,
    titleFallback: null,
    environmentId: t.environment?.id ?? null,
  });

  const sdk: Record<string, Record<string, (args: never) => unknown>> = {
    threads: {
      get: async (args: { threadId: string; include?: string }) => {
        const t = threads.get(args.threadId);
        if (!t) throw notFound();
        return { ...threadRow(t), ...(args.include === "environment" ? { environment: t.environment ?? null } : {}) };
      },
      storageLocation: async (args: { threadId: string }) => {
        const t = threads.get(args.threadId);
        if (!t?.storage) throw notFound();
        return { storageRootPath: t.storage, hostId: "host_local" };
      },
      list: async (args: { threadIds?: string[] }) => (args.threadIds ?? [...threads.keys()]).map((id) => threads.get(id)).filter((t): t is FakeThread => !!t).map(threadRow),
      markUnread: async () => undefined,
    },
    files: {
      read: async (args: { path: string }) => {
        let buf: Buffer;
        try {
          buf = readFileSync(args.path);
        } catch {
          throw notFound();
        }
        const text = buf.toString("utf8");
        const binary = text.includes("�");
        return { path: args.path, content: binary ? buf.toString("base64") : text, contentEncoding: binary ? "base64" : "utf8", sizeBytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex") };
      },
      list: async (args: { path: string; limit?: number }) => {
        try {
          return { files: listFiles(args.path, args.limit ?? 400).map((p) => ({ path: p, name: path.basename(p) })), truncated: false };
        } catch {
          throw notFound();
        }
      },
      createPreview: async (args: { rootPath: string }) => ({ baseUrl: `http://preview/${encodeURIComponent(args.rootPath)}`, expiresAtMs: Date.now() + 3_600_000 }),
    },
    plugins: { callRpc: async () => ({}), list: async () => [] },
    terminals: { list: async () => ({ sessions: [] }), output: async () => ({ chunks: [] }) },
    system: { usageLimits: async () => ({}), config: async () => ({ primaryHostId: "host_local" }) },
    hosts: { list: async () => [] },
    environments: { list: async () => [] },
  };
  // Every sdk call is recorded, through whatever implementation it has now.
  const sdkProxy = new Proxy(sdk, {
    get(target, area: string) {
      const group = target[area] ?? {};
      return new Proxy(group, {
        get(g, method: string) {
          if (method === "events") return { list: async (args: unknown) => (calls.push({ method: "threads.events.list", args }), []) };
          if (method === "queuedMessages") return { list: async () => [] };
          // threads.interactions.list, replaceable with override("threads.interactionsList", fn).
          if (method === "interactions")
            return {
              list: async (args: unknown) => {
                calls.push({ method: "threads.interactions.list", args });
                const fn = g.interactionsList;
                return fn ? fn(args as never) : [];
              },
            };
          const fn = g[method];
          return (args: unknown) => {
            calls.push({ method: `${area}.${method}`, args });
            if (!fn) throw new Error(`fake sdk has no ${area}.${method}`);
            return fn(args as never);
          };
        },
      });
    },
  });

  const bb = {
    pluginId: opts.pluginId ?? "iris",
    settings: {
      define: () => ({
        get: async () => ({ stance: "eager", rollout: "everywhere", workers: "reports", skipPlugins: "", webLookups: true, ...opts.settings }),
        onChange: (fn: Fake["settingsListeners"][number]) => settingsListeners.push(fn),
        experimental_set: async (values: Record<string, unknown>) => void settingsWrites.push(values),
      }),
    },
    storage: {
      kv: {
        get: async (k: string) => (kv.has(k) ? structuredClone(kv.get(k)) : undefined),
        set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)),
        delete: async (k: string) => void kv.delete(k),
        list: async (prefix = "") => [...kv.keys()].filter((k) => k.startsWith(prefix)),
      },
      database: () => new Database(":memory:"),
      migrate: (db: Database.Database, statements: string[]) => statements.forEach((s) => db.exec(s)),
    },
    rpc: {
      register: (_contract: unknown, handlers: Record<string, (input: unknown, ctx?: unknown) => unknown>) => {
        for (const [name, fn] of Object.entries(handlers)) rpc.set(name, fn);
      },
    },
    http: { route: (method: string, route: string, handler: (c: unknown) => unknown) => void routes.set(`${method} ${route}`, handler) },
    cli: { register: () => undefined },
    log: { info: () => undefined, warn: () => undefined },
    background: { service: (name: string, s: { start(signal: AbortSignal): Promise<void> }) => void services.set(name, s) },
    realtime: { publish: (channel: string, payload: unknown) => void published.push({ channel, payload }) },
    events: {
      on: (event: string, fn: (payload: unknown) => unknown) => {
        const list = eventListeners.get(event) ?? [];
        list.push(fn);
        eventListeners.set(event, list);
      },
    },
    agents: {
      registerTool: (t: Fake["tools"] extends Map<string, infer V> ? V : never) => void tools.set(t.name, t),
      configure: (fn: Fake["configure"]) => void (fake.configure = fn),
      contributeInstructions: () => {
        throw new Error("Iris passes instructions through configure");
      },
    },
    server: { loopbackBaseUrl: "" },
    ui: { requestInput: async () => ({ status: "submitted", value: { pick: "B" } }) },
    sdk: sdkProxy,
  } as unknown as BbPluginApi;

  return {
    bb,
    kv,
    threads,
    calls,
    tools,
    rpc,
    routes,
    services,
    published,
    get configure() {
      return fake.configure;
    },
    settingsListeners,
    settingsWrites,
    eventListeners,
    async emit(event, payload) {
      for (const fn of eventListeners.get(event) ?? []) await fn(payload);
    },
    override(method, fn) {
      const [area, name] = method.split(".");
      sdk[area] ??= {};
      sdk[area][name] = fn as (args: never) => unknown;
    },
  };
}

/** A promise you settle by hand. */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}
