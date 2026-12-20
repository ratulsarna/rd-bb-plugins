import type { RawUsageProvider } from "./usage";

export async function fetchQuota(
  url: string,
  key: string | undefined,
  normalize: (body: unknown) => RawUsageProvider,
  fetchImpl: typeof fetch,
): Promise<RawUsageProvider> {
  if (!key?.trim()) return { status: "unauthenticated" };
  try {
    const response = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${key.trim()}`, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 401 || response.status === 403) return { status: "unauthenticated" };
    if (!response.ok) return { status: "error" };
    return normalize(await response.json());
  } catch {
    return { status: "error" };
  }
}
