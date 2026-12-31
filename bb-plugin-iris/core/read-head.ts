// Reads only the start of a response body: enough for a file's header (an SVG's
// opening tag) without downloading the whole file. Cancels the rest.

/** Most bytes read from a file only to find its size. */
export const HEAD_BYTES = 8192;

export async function readHead(r: Response, max = HEAD_BYTES): Promise<string> {
  if (!r.body) return (await r.text()).slice(0, max);
  const reader = r.body.getReader();
  const buf = new Uint8Array(max);
  let n = 0;
  try {
    while (n < max) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const take = Math.min(value.length, max - n);
      buf.set(value.subarray(0, take), n);
      n += take;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  // A multi-byte character cut at the end decodes as a replacement character, which no size attribute needs.
  return new TextDecoder().decode(buf.subarray(0, n));
}
