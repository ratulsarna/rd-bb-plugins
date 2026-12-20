import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { fetchQuota } from "./fetch-quota";
import type { RawUsageProvider } from "./usage";

const USAGE_URL = "https://opencode.ai/inference/go/v1/usage";
const meter = z.object({
  status: z.enum(["ok", "rate-limited"]),
  percent: z.number().int().min(0).max(100),
  resetsAt: z.iso.datetime({ offset: true }),
});
const response = z.object({
  usage: z.object({ rolling: meter, weekly: meter, monthly: meter }),
});

function normalizeGoUsage(body: unknown): RawUsageProvider {
  const { rolling, weekly, monthly } = response.parse(body).usage;
  const window = (label: string, entry: z.infer<typeof meter>) => ({
    label,
    usedPercent: entry.status === "rate-limited" ? 100 : entry.percent,
    resetsAt: entry.resetsAt,
  });
  return {
    status: "ok",
    windows: [window("5-hour", rolling), window("Weekly", weekly), window("Monthly", monthly)],
  };
}

export async function fetchOpenCodeGoUsage(
  fetchImpl: typeof fetch = fetch,
): Promise<RawUsageProvider> {
  try {
    const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
    const auth = JSON.parse(await readFile(join(agentDir, "auth.json"), "utf8"));
    const go = auth?.["opencode-go"];
    // Pi also accepts shell commands and environment references. Only use a literal Go key.
    if (go?.type !== "api_key" || typeof go.key !== "string" || !/^oc_\S+$/.test(go.key.trim())) {
      return { status: "unauthenticated" };
    }
    return fetchQuota(USAGE_URL, go.key, normalizeGoUsage, fetchImpl);
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === "ENOENT" ? "unauthenticated" : "error" };
  }
}
