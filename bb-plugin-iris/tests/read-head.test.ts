import { describe, expect, it } from "vitest";
import { HEAD_BYTES, readHead } from "../core/read-head";

function streamed(total: number, chunk = 1000) {
  let sent = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (sent >= total) return c.close();
      const n = Math.min(chunk, total - sent);
      c.enqueue(new TextEncoder().encode("a".repeat(n)));
      sent += n;
    },
    cancel() {
      cancelled = true;
    },
  });
  return { res: new Response(body), read: () => sent, cancelled: () => cancelled };
}

describe("readHead", () => {
  it("reads at most 8 KB of a huge file and cancels the rest", async () => {
    const s = streamed(50_000_000);
    const text = await readHead(s.res);
    expect(text.length).toBe(HEAD_BYTES);
    expect(s.read()).toBeLessThan(HEAD_BYTES + 2000);
    expect(s.cancelled()).toBe(true);
  });

  it("returns a short file whole", async () => {
    expect(await readHead(new Response('<svg width="10" height="20"></svg>'))).toBe('<svg width="10" height="20"></svg>');
    expect(await readHead(new Response(""))).toBe("");
  });
});
