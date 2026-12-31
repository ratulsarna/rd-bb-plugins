import { calculatePace, type Clock, type Pace } from "./pace";

export type ProviderStatus =
  "ok" | "not_installed" | "unauthenticated" | "expired" | "error" | "offline";

export interface UsageWindow {
  label: string;
  remainingPercent: number;
  resetsAt: string | null;
  pace: Pace | null;
}

export type ProviderId = keyof typeof PROVIDER_NAMES;

export interface UsageProvider<Id extends ProviderId> {
  id: Id;
  name: (typeof PROVIDER_NAMES)[Id];
  status: ProviderStatus;
  accountEmail: string | null;
  planLabel: string | null;
  windows: UsageWindow[];
}

export interface UsageMachine {
  id: string;
  name: string;
  status: ProviderStatus;
}

export interface ClaudeAccount extends UsageProvider<"claudeCode"> {
  accountId: string;
  machines: UsageMachine[];
}

export interface RawClaudeMachine {
  id: string;
  name: string;
  primary: boolean;
  usage: RawUsageProvider;
}

export interface RawUsageSnapshot {
  providers: RawUsageResponse;
  claudeMachines: RawClaudeMachine[];
}

export interface UsageResponse {
  fetchedAt: string;
  providers: {
    codex: UsageProvider<"codex">;
    claudeCode: ClaudeAccount[];
    zai: UsageProvider<"zai">;
    openCodeGo: UsageProvider<"openCodeGo">;
    antigravity: UsageProvider<"antigravity">;
  };
}

export interface RawUsageWindow {
  label: string;
  usedPercent: number;
  resetsAt: string | null;
}

export interface RawUsageProvider {
  status: string;
  accountKey?: string | null;
  accountEmail?: string | null;
  planLabel?: string | null;
  windows?: readonly RawUsageWindow[];
}

export type RawUsageResponse = Partial<Record<string, RawUsageProvider>>;

export const USAGE_CACHE_TTL_MS = 60_000;
export const USAGE_REQUEST_TIMEOUT_MS = 35_000;

export const PROVIDER_NAMES = {
  codex: "Codex",
  claudeCode: "Claude Code",
  zai: "Z.ai",
  openCodeGo: "OpenCode Go",
  antigravity: "Antigravity",
} as const;

const PROVIDER_STATUSES = new Set<ProviderStatus>([
  "ok",
  "not_installed",
  "unauthenticated",
  "expired",
  "error",
  "offline",
]);

const optionalString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

export function remainingPercent(usedPercent: number): number {
  const remaining = Math.round(100 - usedPercent);
  if (Number.isNaN(remaining)) return 0;
  if (remaining === Number.POSITIVE_INFINITY) return 100;
  if (remaining === Number.NEGATIVE_INFINITY) return 0;
  return Math.min(100, Math.max(0, remaining));
}

function normalizeResetTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function normalizeProvider<Id extends ProviderId>(
  id: Id,
  rawValue: RawUsageProvider | undefined,
  clock: Clock,
): UsageProvider<Id> {
  const raw = rawValue ?? { status: "not_installed" };
  const status = PROVIDER_STATUSES.has(raw.status as ProviderStatus)
    ? (raw.status as ProviderStatus)
    : "error";
  const windows =
    status === "ok" && Array.isArray(raw.windows)
      ? raw.windows.map((window) => {
          const resetsAt = normalizeResetTime(window.resetsAt);
          return {
            label: window.label,
            remainingPercent: remainingPercent(window.usedPercent),
            resetsAt,
            pace: calculatePace(
              {
                providerId: id,
                label: window.label,
                usedPercent: window.usedPercent,
                resetsAt,
              },
              clock,
            ),
          };
        })
      : [];

  return {
    id,
    name: PROVIDER_NAMES[id],
    status,
    accountEmail: optionalString(raw.accountEmail),
    planLabel: optionalString(raw.planLabel),
    windows,
  };
}

export function normalizeUsage(
  snapshot: RawUsageSnapshot,
  clock: Clock = () => new Date(),
): UsageResponse {
  const now = clock();
  const fixedClock = () => now;
  const raw = snapshot.providers;
  const accounts = new Map<string, ClaudeAccount>();
  // Only use email to join a missing key when it identifies one known account.
  const keysByEmail = new Map<string, Set<string>>();
  for (const { usage } of snapshot.claudeMachines) {
    const email = usage.accountEmail?.trim().toLowerCase();
    if (email && usage.accountKey) {
      const keys = keysByEmail.get(email) ?? new Set<string>();
      keys.add(usage.accountKey);
      keysByEmail.set(email, keys);
    }
  }
  for (const machine of snapshot.claudeMachines) {
    if (machine.usage.status === "not_installed") continue;
    const provider = normalizeProvider("claudeCode", machine.usage, fixedClock);
    const email = provider.accountEmail?.trim().toLowerCase();
    const keys = email ? keysByEmail.get(email) : undefined;
    const key =
      machine.usage.accountKey || (keys?.size === 1 ? [...keys][0] : undefined);
    const accountId = key
      ? `account:${key}`
      : email
        ? `email:${email}`
        : `host:${machine.id}`;
    const previous = accounts.get(accountId);
    const machines = [
      ...(previous?.machines ?? []),
      {
        id: machine.id,
        name: machine.name,
        status: provider.status,
      },
    ];
    // A failed login on one machine must not replace a working quota reading.
    accounts.set(accountId, {
      ...(previous?.status === "ok" ? previous : provider),
      accountId,
      machines,
    });
  }

  return {
    fetchedAt: now.toISOString(),
    providers: {
      codex: normalizeProvider("codex", raw.codex, fixedClock),
      claudeCode: [...accounts.values()],
      zai: normalizeProvider("zai", raw.zai, fixedClock),
      openCodeGo: normalizeProvider("openCodeGo", raw.openCodeGo, fixedClock),
      antigravity: normalizeProvider("antigravity", raw.antigravity, fixedClock),
    },
  };
}

export function fetchUsageLimits(
  usageLimits: (args: { signal: AbortSignal }) => Promise<RawUsageResponse>,
  timeoutSignal: (milliseconds: number) => AbortSignal = AbortSignal.timeout,
): Promise<RawUsageResponse> {
  return usageLimits({ signal: timeoutSignal(USAGE_REQUEST_TIMEOUT_MS) });
}

export function createUsageService(options: {
  fetchUsage: () => Promise<RawUsageSnapshot>;
  recoverClaudeCredentials?: () => Promise<void>;
  publishUsageUpdated: (payload: { fetchedAt: string }) => void;
  loadCached?: () => Promise<UsageResponse | null>;
  saveCached?: (value: UsageResponse) => Promise<void>;
  clock?: Clock;
}) {
  const clock = options.clock ?? (() => new Date());
  let cached: { value: UsageResponse; cachedAtMs: number } | null = null;
  let hydrated = !options.loadCached;
  let hydratePromise: Promise<void> | null = null;
  let disposed = false;
  let inFlight: {
    promise: Promise<UsageResponse>;
    refreshRequested: boolean;
    publishOnSettle: boolean;
  } | null = null;

  function hydrate(): Promise<void> {
    if (hydrated) return Promise.resolve();
    if (!hydratePromise) {
      hydratePromise = Promise.resolve()
        .then(() => options.loadCached?.() ?? null)
        .then((saved) => {
          if (!saved || cached) return;
          const cachedAtMs = Date.parse(saved.fetchedAt);
          if (Number.isFinite(cachedAtMs)) {
            cached = { value: saved, cachedAtMs };
          }
        })
        .catch(() => undefined)
        .finally(() => {
          hydrated = true;
          hydratePromise = null;
        });
    }
    return hydratePromise;
  }

  function startFetch({
    refresh,
    publishOnSettle,
  }: {
    refresh: boolean;
    publishOnSettle: boolean;
  }): Promise<UsageResponse> {
    if (inFlight) {
      if (refresh) inFlight.refreshRequested = true;
      if (refresh || publishOnSettle) inFlight.publishOnSettle = true;
      return inFlight.promise;
    }

    const request = {
      promise: Promise.resolve(null as never) as Promise<UsageResponse>,
      refreshRequested: refresh,
      publishOnSettle: refresh || publishOnSettle,
    };
    request.promise = options.fetchUsage().then(async (firstRaw) => {
      let raw = firstRaw;
      const shouldRecover =
        request.refreshRequested &&
        firstRaw.claudeMachines.some(
          (machine) => machine.primary && machine.usage.status === "expired",
        );

      if (shouldRecover) {
        try {
          await options.recoverClaudeCredentials?.();
        } catch {
          // Claude owns its credentials. A failed probe must not hide Codex.
        }

        try {
          raw = await options.fetchUsage();
        } catch {
          raw = firstRaw;
        }
      }

      const value = normalizeUsage(raw, clock);
      cached = { value, cachedAtMs: Date.parse(value.fetchedAt) };
      if (!disposed) {
        void Promise.resolve(options.saveCached?.(value)).catch(() => undefined);
        if (request.publishOnSettle) {
          options.publishUsageUpdated({ fetchedAt: value.fetchedAt });
        }
      }
      return value;
    });
    inFlight = request;
    void request.promise.then(
      () => {
        if (inFlight === request) inFlight = null;
      },
      () => {
        if (inFlight === request) inFlight = null;
      },
    );

    return request.promise;
  }

  function getUsage(input: { refresh?: boolean }): Promise<UsageResponse> {
    const refresh = input.refresh === true;

    if (refresh) {
      return startFetch({ refresh: true, publishOnSettle: true });
    }

    if (hydrated) {
      if (cached) {
        const nowMs = clock().getTime();
        if (nowMs - cached.cachedAtMs >= USAGE_CACHE_TTL_MS) {
          void startFetch({ refresh: false, publishOnSettle: true }).catch(
            () => undefined,
          );
        }
        return Promise.resolve(cached.value);
      }
      return startFetch({ refresh: false, publishOnSettle: false });
    }

    return hydrate().then(() => {
      if (cached) {
        const nowMs = clock().getTime();
        if (nowMs - cached.cachedAtMs >= USAGE_CACHE_TTL_MS) {
          void startFetch({ refresh: false, publishOnSettle: true }).catch(
            () => undefined,
          );
        }
        return cached.value;
      }
      return startFetch({ refresh: false, publishOnSettle: false });
    });
  }

  function warm(): Promise<void> {
    return hydrate().then(() => {
      if (disposed) return;
      const nowMs = clock().getTime();
      if (!cached || nowMs - cached.cachedAtMs >= USAGE_CACHE_TTL_MS) {
        void startFetch({ refresh: false, publishOnSettle: true }).catch(
          () => undefined,
        );
      }
    });
  }

  function dispose() {
    disposed = true;
  }

  return { getUsage, warm, dispose };
}
