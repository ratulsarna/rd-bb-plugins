import { execFile } from "node:child_process";
import { z } from "zod";
import type { RawUsageProvider, RawUsageWindow } from "./usage";

const AGY_TIMEOUT_MS = 15_000;
const AGY_MAX_BUFFER = 256 * 1024;

const bucketSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  window: z.string().optional(),
  remaining_fraction: z.number().min(0).max(1),
  reset_time: z.string().optional().nullable(),
});

const groupSchema = z.object({
  name: z.string(),
  buckets: z.array(bucketSchema),
});

const usageCommandSchema = z.object({
  status: z.string(),
  command: z
    .object({
      name: z.string().optional(),
      data: z
        .object({
          groups: z.array(groupSchema),
        })
        .optional(),
    })
    .optional(),
  error: z.string().optional(),
  response: z.string().optional(),
});

export type RunAgyUsage = () => Promise<{ stdout: string; stderr: string }>;

function defaultRunAgyUsage(): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      "agy",
      ["usage", "--json"],
      {
        timeout: AGY_TIMEOUT_MS,
        maxBuffer: AGY_MAX_BUFFER,
        env: process.env,
      },
      (error, stdout, stderr) => {
        if (error) {
          const enriched = error as NodeJS.ErrnoException & {
            stdout?: string;
            stderr?: string;
          };
          enriched.stdout = stdout;
          enriched.stderr = stderr;
          reject(enriched);
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

function classifyFailure(text: string): "unauthenticated" | "expired" | "error" {
  if (/\bexpired\b/i.test(text)) return "expired";
  if (
    /\b(?:not\s+logged\s+in|not\s+signed\s+in|unauthenticated|sign\s+in|login\s+required|no\s+credentials)\b/i.test(
      text,
    )
  ) {
    return "unauthenticated";
  }
  return "error";
}

function bucketKind(bucket: z.infer<typeof bucketSchema>): "5h" | "weekly" | null {
  const window = bucket.window?.trim().toLowerCase() ?? "";
  const id = bucket.id.trim().toLowerCase();
  if (window === "5h" || id.endsWith("-5h")) return "5h";
  if (window === "weekly" || id.endsWith("-weekly")) return "weekly";
  return null;
}

function toWindow(label: string, bucket: z.infer<typeof bucketSchema>): RawUsageWindow {
  const usedPercent = Math.min(100, Math.max(0, (1 - bucket.remaining_fraction) * 100));
  const resetsAt =
    typeof bucket.reset_time === "string" && bucket.reset_time.trim().length > 0
      ? bucket.reset_time.trim()
      : null;
  return { label, usedPercent, resetsAt };
}

export function normalizeAntigravityUsage(rawStdout: string): RawUsageProvider {
  const parsed = usageCommandSchema.safeParse(JSON.parse(rawStdout));
  if (!parsed.success) return { status: "error" };

  if (parsed.data.status.toUpperCase() !== "SUCCESS") {
    const detail = `${parsed.data.error ?? ""} ${parsed.data.response ?? ""}`;
    return { status: classifyFailure(detail) };
  }

  const groups = parsed.data.command?.data?.groups ?? [];
  const geminiGroup =
    groups.find((group) => /\bgemini\b/i.test(group.name)) ??
    groups.find((group) =>
      group.buckets.some((bucket) => bucket.id.toLowerCase().startsWith("gemini-")),
    );

  if (!geminiGroup) return { status: "error" };

  let fiveHour: RawUsageWindow | null = null;
  let weekly: RawUsageWindow | null = null;

  for (const bucket of geminiGroup.buckets) {
    const kind = bucketKind(bucket);
    if (kind === "5h" && !fiveHour) fiveHour = toWindow("5-hour", bucket);
    if (kind === "weekly" && !weekly) weekly = toWindow("Weekly", bucket);
  }

  const windows = [fiveHour, weekly].filter(
    (window): window is RawUsageWindow => window !== null,
  );
  return { status: "ok", windows };
}

export async function fetchAntigravityUsage(
  runAgyUsage: RunAgyUsage = defaultRunAgyUsage,
): Promise<RawUsageProvider> {
  try {
    const { stdout } = await runAgyUsage();
    return normalizeAntigravityUsage(stdout);
  } catch (error) {
    const err = error as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
    };
    if (err.code === "ENOENT") return { status: "not_installed" };
    const detail = `${err.message ?? ""} ${err.stderr ?? ""} ${err.stdout ?? ""}`;
    return { status: classifyFailure(detail) };
  }
}
