import { POLL_WAIT_MS, type Block, type News } from "./wire.js";

/** The bridge asks again within seconds; this much silence means it is gone. */
const ABANDONED_MS = 60_000;

/** What happens in one council turn, in order, kept until the bridge has fetched it. */
export class Turn {
  readonly id = crypto.randomUUID();
  readonly startedAt = Date.now();
  private readonly abort = new AbortController();
  readonly signal = this.abort.signal;
  private readonly log: News[] = [];
  private wake: () => void = () => undefined;
  private over = false;
  private abandoned = setTimeout(() => this.stop(), ABANDONED_MS);

  private readonly messages: Block[][];
  private cutIn = new AbortController();
  private closed = false;

  constructor(first: Block[]) {
    this.messages = [first];
  }

  /** Say something while the round is going. False once it has wound up. */
  add(blocks: Block[], cutsIn: boolean): boolean {
    if (this.closed || this.over) return false;
    this.messages.push(blocks);
    if (cutsIn) this.cutIn.abort();
    return true;
  }

  /** The next message to talk about. After `undefined` the turn takes no more. */
  next(): Block[] | undefined {
    const message = this.messages.shift();
    this.closed = message === undefined;
    if (this.messages.length === 0) this.cutIn = new AbortController();
    return message;
  }

  /** Aborted while a person is waiting for the talk about the current message to end. */
  get movedOn(): AbortSignal {
    return this.cutIn.signal;
  }

  push(news: News): void {
    if (this.over) return;
    this.over = news.type === "done";
    if (this.over) clearTimeout(this.abandoned);
    this.log.push(news);
    this.wake();
  }

  stop(): void {
    this.push({ type: "done", status: "interrupted" });
    this.abort.abort();
  }

  async after(cursor: number, signal: AbortSignal): Promise<News[]> {
    if (!this.over) {
      clearTimeout(this.abandoned);
      this.abandoned = setTimeout(() => this.stop(), ABANDONED_MS);
    }
    if (this.log.length <= cursor && !signal.aborted) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, POLL_WAIT_MS);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
        signal.addEventListener("abort", this.wake, { once: true });
      });
    }
    return this.log.slice(cursor);
  }
}
