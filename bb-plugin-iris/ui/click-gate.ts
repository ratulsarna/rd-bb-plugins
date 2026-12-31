// Decides whether a request from an iris-app or iris-react frame (insert, copy,
// open a link, answer a picker directly) follows a fresh click inside that frame.
//
// The browser gives the parent no event for a click inside a frame, so the
// frame's bridge reports one: it runs before any of the page's code, hands the
// parent a private MessagePort, and sends a note over it on every trusted
// click (isTrusted can't be forged, and the page never gets the port; a click
// from the keyboard counts only after a real click or Tab inside the frame).
// Then:
// - a request needs an unused click report from that same frame within an
//   activation's lifetime, with no input in bb's own window since (focus and
//   the window's activation aren't checked here: the frame runs in its own
//   process, so the parent learns of them only after the report arrives);
// - each click pays for one request, and every new click pays for one more, so
//   a person can copy two rows in a row while a page can't fire a dozen
//   requests off one click.
// A frame whose port never arrived falls back to the old inference: no input in
// bb's own window for as long as an activation lives, and at most one request
// per 400 ms. A frame that reloaded itself keeps its dead port and is refused.
// Pure state and a clock, so tests drive it directly; ui/app-frame.tsx wires it.

export type Gate = "ok" | "unsupported" | "no-click" | "spent";

/** Browsers keep a user activation alive about five seconds. */
export const HOST_GESTURE_MS = 5500;
const FALLBACK_GAP_MS = 400;

export interface GateInput<F> {
  /** navigator.userActivation.isActive, or null where the browser lacks the API (fallback only). */
  active: boolean | null;
  /** The frame asking is the focused element (fallback only). */
  focused: boolean;
  frame: F;
}

interface FrameState {
  /** When its bridge last reported a trusted click or key press. */
  inputAt: number;
  /** That report already paid for a request. */
  used: boolean;
}

export class ClickGate<F extends object> {
  private lastHostGesture = -Infinity;
  private lastFallback = -Infinity;
  private readonly frames = new WeakMap<F, FrameState>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Input in bb's own window that grants an activation: a mouse press, a finished tap, a key that types. */
  hostGesture(): void {
    this.lastHostGesture = this.now();
  }

  /** The frame's bridge handed over its port: from now on only its click reports count for it. */
  reporting(frame: F): void {
    if (!this.frames.has(frame)) this.frames.set(frame, { inputAt: -Infinity, used: true });
  }

  /** The frame stopped reporting (its page was replaced). */
  forget(frame: F): void {
    this.frames.delete(frame);
  }

  /** The frame's bridge saw a trusted click or key press inside it. */
  frameInput(frame: F): void {
    const s = this.frames.get(frame);
    if (!s) return;
    s.inputAt = this.now();
    s.used = false;
  }

  /** Checks a request and, when it may go, uses up the click behind it. */
  check({ active, focused, frame }: GateInput<F>): Gate {
    const t = this.now();
    const s = this.frames.get(frame);
    if (s) {
      // A click in bb after the one in the frame takes the frame's click back.
      if (t - s.inputAt > HOST_GESTURE_MS || s.inputAt < this.lastHostGesture) return "no-click";
      if (s.used) return "spent";
      s.used = true;
      return "ok";
    }
    if (active === null) return "unsupported";
    if (!focused || !active) return "no-click";
    if (t - this.lastHostGesture < HOST_GESTURE_MS) return "no-click";
    if (t - this.lastFallback < FALLBACK_GAP_MS) return "spent";
    this.lastFallback = t;
    return "ok";
  }
}
