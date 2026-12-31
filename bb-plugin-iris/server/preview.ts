// What bb's server can tell AppPreview before it frames a page: whether the thread works on this
// machine at all, whether the address is bb itself, and (only once the person asked to load it)
// whether anything answers there and allows being framed. The server asks this machine only, by
// its fixed names, and hands back four yes-or-no answers: never a status, a header or a body.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { type PreviewLook, allowsFraming, isBbItself, loopbackTarget, readAddress } from "../core/preview";
import type { Files } from "./files";

const TIMEOUT_MS = 4000;
/** As many as a browser follows, so no redirect the frame would take goes unseen. */
const MAX_REDIRECTS = 20;
/** The connection was refused: nothing listens there. Anything else (a self-signed certificate, a slow page) stays unknown. */
const NOBODY = new Set(["ECONNREFUSED", "ENOTFOUND", "EADDRNOTAVAIL"]);

const quietly = <T,>(read: () => T): T | null => {
  try {
    return read() ?? null;
  } catch {
    return null;
  }
};

export function createPreview(deps: { bb: BbPluginApi; files: Pick<Files, "threadRoots">; fetch?: typeof fetch; timeoutMs?: number }) {
  const { bb, files } = deps;
  const ask = deps.fetch ?? fetch;

  async function sameMachine(threadId: string): Promise<boolean | null> {
    try {
      const [roots, config] = await Promise.all([files.threadRoots(threadId), bb.sdk.system.config()]);
      const at = roots.workspace?.hostId ?? roots.storage?.hostId;
      return at && config.primaryHostId ? at === "local" || at === config.primaryHostId : null;
    } catch {
      return null;
    }
  }

  /** bb's own addresses. Reading them throws before the server listens. */
  const own = (url: URL) => [quietly(() => bb.server.loopbackBaseUrl), quietly(() => bb.server.experimental_appUrl)].some((at) => !!at && isBbItself(url, { page: at }));

  async function reach(start: URL, page: string): Promise<Pick<PreviewLook, "answers" | "frames">> {
    let url = start;
    const signal = AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let r: Response;
      try {
        r = await ask(url, { redirect: "manual", credentials: "omit", headers: { accept: "text/html,*/*" }, signal });
      } catch (cause) {
        const code = ((cause as { cause?: { code?: unknown } } | null)?.cause?.code ?? "") as string;
        return { answers: NOBODY.has(code) ? false : hop > 0 ? true : null, frames: null };
      }
      void r.body?.cancel().catch(() => undefined);
      const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
      if (!to) return { answers: true, frames: allowsFraming(r.headers, [page]) };
      const next = quietly(() => loopbackTarget(new URL(to, url).href));
      // A redirect away from this machine, or to bb, is not followed.
      if (!next) return { answers: true, frames: null };
      if (own(next)) return { answers: true, frames: false };
      url = next;
    }
    return { answers: true, frames: null };
  }

  return {
    async look(input: { threadId: string; url: string; page: string; load: boolean }): Promise<PreviewLook> {
      const address = readAddress(input.url);
      const here = await sameMachine(input.threadId);
      const isOwn = address.ok && own(address.url);
      const target = loopbackTarget(input.url);
      const asks = input.load && target && !isOwn && here !== false;
      return { sameMachine: here, own: isOwn, ...(asks ? await reach(target, input.page) : { answers: null, frames: null }) };
    },
  };
}
