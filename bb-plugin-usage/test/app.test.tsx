// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../app";
import { resetUsageClientCache } from "../components/use-usage";
import {
  cardOrderCalls,
  configureFakeSdk,
  emitRealtime,
  registrations,
  rpcCalls,
  savedCardOrder,
  setRealtimeConnectionState,
} from "./sdk-fake";

type Status = "ok" | "not_installed" | "unauthenticated" | "expired" | "error";

interface Pace {
  kind: "deficit" | "reserve" | "on_pace";
  percentage: number;
}

interface WindowUsage {
  label: string;
  remainingPercent: number;
  resetsAt: string | null;
  pace: Pace | null;
}

function usage({
  fetchedAt = "2026-08-09T12:00:00.000Z",
  codexStatus = "ok",
  codexRemaining = 25,
  codexPace = { kind: "deficit", percentage: 10 },
  claudeStatus = "ok",
  claudeRemaining = 80,
  claudePace = { kind: "reserve", percentage: 15 },
  zaiStatus = "ok",
  goStatus = "ok",
  antigravityStatus = "ok",
}: {
  fetchedAt?: string;
  codexStatus?: Status;
  codexRemaining?: number;
  codexPace?: Pace | null;
  claudeStatus?: Status;
  claudeRemaining?: number;
  claudePace?: Pace | null;
  zaiStatus?: Status;
  goStatus?: Status;
  antigravityStatus?: Status;
} = {}) {
  const provider = (
    id: "codex" | "claudeCode" | "zai" | "openCodeGo" | "antigravity",
    name: "Codex" | "Claude Code" | "Z.ai" | "OpenCode Go" | "Antigravity",
    status: Status,
    remainingPercent: number,
    pace: Pace | null,
  ) => ({
    id,
    name,
    status,
    accountEmail: status === "ok" && (id === "codex" || id === "claudeCode") ? `${id}@example.com` : null,
    planLabel: status === "ok" && id !== "antigravity" ? "Pro" : null,
    windows:
      status === "ok"
        ? ([
            {
              label: id === "zai" ? "5-hour" : "Weekly",
              remainingPercent,
              resetsAt: "2026-08-12T13:00:00.000Z",
              pace,
            },
          ] satisfies WindowUsage[])
        : [],
  });

  return {
    fetchedAt,
    providers: {
      codex: provider("codex", "Codex", codexStatus, codexRemaining, codexPace),
      claudeCode: [
        {
          ...provider(
            "claudeCode",
            "Claude Code",
            claudeStatus,
            claudeRemaining,
            claudePace,
          ),
          accountId: "claude",
          machines: [{ id: "server", name: "Server", status: claudeStatus }],
        },
      ],
      zai: provider("zai", "Z.ai", zaiStatus, 60, null),
      openCodeGo: provider("openCodeGo", "OpenCode Go", goStatus, 33, null),
      antigravity: provider("antigravity", "Antigravity", antigravityStatus, 98, null),
    },
  };
}

const panel = registrations.navPanels[0]!;
const Panel = panel.component;

function renderPanel() {
  return render(<Panel subPath="" />);
}

/** The percentage is split across styled spans, so read the accessible value. */
function remaining(provider: "Codex" | "Claude Code" = "Codex") {
  return screen
    .getByRole("progressbar", { name: `${provider} Weekly usage remaining` })
    .getAttribute("aria-valuenow");
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  resetUsageClientCache();
  vi.useRealTimers();
});

describe("usage panel", () => {
  it("fills bars in the remaining direction and exposes progress values", async () => {
    vi.setSystemTime(new Date("2026-08-09T12:00:00.000Z"));
    configureFakeSdk({ getUsage: () => usage() });
    renderPanel();

    const codexBar = await screen.findByRole("progressbar", {
      name: "Codex Weekly usage remaining",
    });
    expect(codexBar.getAttribute("aria-valuemin")).toBe("0");
    expect(codexBar.getAttribute("aria-valuemax")).toBe("100");
    expect(codexBar.getAttribute("aria-valuenow")).toBe("25");
    expect(
      (codexBar.querySelector("[data-usage-fill]") as HTMLElement).style.width,
    ).toBe("25%");
    expect(
      (codexBar.querySelector("[data-expected-remaining]") as HTMLElement).style
        .left,
    ).toBe("35%");

    const claudeBar = screen.getByRole("progressbar", {
      name: "Claude Code Weekly usage remaining",
    });
    expect(
      (claudeBar.querySelector("[data-usage-fill]") as HTMLElement).style.width,
    ).toBe("80%");
    expect(
      (claudeBar.querySelector("[data-expected-remaining]") as HTMLElement)
        .style.left,
    ).toBe("65%");
    expect(screen.getByText("+10% deficit")).toBeTruthy();
    expect(screen.getByText("15% reserve")).toBeTruthy();
    expect(screen.getAllByText("resets in 3d 1h")).toHaveLength(5);
    expect(screen.getByRole("progressbar", { name: "OpenCode Go Weekly usage remaining" })
      .getAttribute("aria-valuenow")).toBe("33");
    expect(screen.getByRole("progressbar", { name: "Antigravity Weekly usage remaining" })
      .getAttribute("aria-valuenow")).toBe("98");
    expect(document.querySelector("time")).toBeNull();
  });

  it("shows separate account cards with unique labels and all deduplicated machine names", async () => {
    const data = usage();
    data.providers.claudeCode[0]!.machines.push({
      id: "laptop",
      name: "Laptop",
      status: "ok",
    });
    data.providers.claudeCode.push({
      ...data.providers.claudeCode[0]!,
      accountId: "other",
      accountEmail: "other@example.com",
      status: "expired",
      windows: [],
      machines: [{ id: "work", name: "Work", status: "expired" }],
    });
    configureFakeSdk({ getUsage: () => data });
    renderPanel();
    await screen.findByText("other@example.com");
    const headings = screen.getAllByRole("heading", { name: "Claude Code" });
    expect(headings).toHaveLength(2);
    expect(new Set(headings.map((heading) => heading.id)).size).toBe(2);
    expect(screen.getByText("Server, Laptop")).toBeTruthy();
    expect(
      within(headings[0]!.closest("article")!)
        .getByRole("progressbar")
        .getAttribute("aria-valuenow"),
    ).toBe("80");
    expect(
      within(headings[1]!.closest("article")!).queryByRole("progressbar"),
    ).toBeNull();
  });

  it("keeps a healthy provider usable when the other provider fails", async () => {
    configureFakeSdk({
      getUsage: () => usage({ codexStatus: "error", claudeRemaining: 72 }),
    });
    renderPanel();

    expect(
      await screen.findByText(
        "Couldn’t read Codex usage right now. Try refresh.",
      ),
    ).toBeTruthy();
    const claude = screen
      .getByRole("heading", { name: "Claude Code" })
      .closest("article");
    expect(claude).not.toBeNull();
    expect(
      within(claude as HTMLElement)
        .getByRole("progressbar")
        .getAttribute("aria-valuenow"),
    ).toBe("72");
  });

  it("tells the user where the Z.ai key goes when none is configured", async () => {
    configureFakeSdk({
      getUsage: () => usage({ zaiStatus: "unauthenticated" }),
    });
    renderPanel();

    expect(
      await screen.findByText(
        "Add your Z.ai API key in this plugin’s settings, then reload the plugin.",
      ),
    ).toBeTruthy();
    expect(remaining()).toBe("25");
  });

  it("keeps the other cards visible when Go needs a Pi login", async () => {
    configureFakeSdk({ getUsage: () => usage({ goStatus: "unauthenticated" }) });
    renderPanel();
    const go = within(await screen.findByRole("article", { name: "OpenCode Go" }));
    expect(go.getByText(/API key.*Pi on the BB server/)).toBeTruthy();
    expect(go.queryByRole("progressbar")).toBeNull();
    expect(remaining()).toBe("25");
  });

  it("names the machines to use as a fallback for expired Claude usage", async () => {
    configureFakeSdk({
      getUsage: () => usage({ claudeStatus: "expired" }),
    });
    renderPanel();

    expect(
      await screen.findByText(
        "Claude Code usage session expired. Click Refresh. If that still fails, open Claude Code on one of the listed machines.",
      ),
    ).toBeTruthy();
  });

  it("ignores a stale response after a realtime refetch finishes", async () => {
    const oldest = deferred<ReturnType<typeof usage>>();
    const newest = deferred<ReturnType<typeof usage>>();
    let call = 0;
    configureFakeSdk({
      getUsage: () => (++call === 1 ? oldest.promise : newest.promise),
    });
    renderPanel();

    await waitFor(() => expect(rpcCalls).toHaveLength(1));
    act(() => emitRealtime("usage-updated"));
    await waitFor(() => expect(rpcCalls).toHaveLength(2));

    await act(async () => newest.resolve(usage({ codexRemaining: 91 })));
    await waitFor(() => expect(remaining()).toBe("91"));

    await act(async () => oldest.resolve(usage({ codexRemaining: 8 })));
    expect(remaining()).toBe("91");
  });

  it("refreshes automatically every 180 seconds while mounted", async () => {
    vi.useFakeTimers();
    configureFakeSdk({ getUsage: () => usage() });
    renderPanel();
    await act(async () => undefined);
    expect(rpcCalls).toHaveLength(1);

    await act(async () => {
      vi.advanceTimersByTime(180_000);
    });
    expect(rpcCalls).toHaveLength(2);
    expect(rpcCalls[1]).toEqual({ method: "getUsage", input: {} });
  });

  it("refetches after the realtime connection recovers", async () => {
    configureFakeSdk({ getUsage: () => usage() });
    renderPanel();
    await waitFor(() => expect(rpcCalls).toHaveLength(1));

    act(() => setRealtimeConnectionState("reconnecting"));
    act(() => setRealtimeConnectionState("connected"));

    await waitFor(() => expect(rpcCalls).toHaveLength(2));
    expect(rpcCalls[1]).toEqual({ method: "getUsage", input: {} });
  });

  it("uses a forced refresh and disables the header button while pending", async () => {
    const manual = deferred<ReturnType<typeof usage>>();
    let call = 0;
    configureFakeSdk({
      getUsage: () => (++call === 1 ? usage() : manual.promise),
    });
    const Header = panel.headerContent;
    if (!Header) throw new Error("Usage header was not registered");
    render(<Header subPath="" />);

    const button = await screen.findByRole("button", { name: "Refresh" });
    fireEvent.click(button);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.textContent).toBe("Refreshing…");
    expect(rpcCalls[1]).toEqual({
      method: "getUsage",
      input: { refresh: true },
    });

    await act(async () => manual.resolve(usage({ codexRemaining: 99 })));
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(button.textContent).toBe("Refresh");
  });

  it("updates the open panel after a manual refresh without realtime", async () => {
    configureFakeSdk({
      getUsage: (input) =>
        (input as { refresh?: boolean }).refresh
          ? usage({ codexRemaining: 99 })
          : usage({ codexRemaining: 25 }),
    });
    renderPanel();
    const Header = panel.headerContent;
    if (!Header) throw new Error("Usage header was not registered");
    render(<Header subPath="" />);

    await waitFor(() => expect(remaining()).toBe("25"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(remaining()).toBe("99"));
  });

  it("rejects an old manual response after the panel gets newer data", async () => {
    const manual = deferred<ReturnType<typeof usage>>();
    let ordinaryCalls = 0;
    configureFakeSdk({
      getUsage: (input) => {
        if ((input as { refresh?: boolean }).refresh) return manual.promise;
        ordinaryCalls += 1;
        return ordinaryCalls <= 2
          ? usage({ codexRemaining: 25 })
          : usage({
              fetchedAt: "2026-08-09T12:02:00.000Z",
              codexRemaining: 91,
            });
      },
    });
    renderPanel();
    const Header = panel.headerContent;
    if (!Header) throw new Error("Usage header was not registered");
    render(<Header subPath="" />);

    await waitFor(() => expect(remaining()).toBe("25"));
    await waitFor(() => expect(rpcCalls).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(rpcCalls).toHaveLength(3));

    act(() => emitRealtime("usage-updated"));
    await waitFor(() => expect(remaining()).toBe("91"));

    await act(async () =>
      manual.resolve(
        usage({
          fetchedAt: "2026-08-09T12:01:00.000Z",
          codexRemaining: 50,
        }),
      ),
    );
    expect(remaining()).toBe("91");
  });

  it("clears a manual failure after the next automatic update", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-09T12:00:00.000Z"));
    let ordinaryCalls = 0;
    configureFakeSdk({
      getUsage: (input) => {
        if ((input as { refresh?: boolean }).refresh) {
          throw new Error("offline");
        }
        ordinaryCalls += 1;
        return usage({
          fetchedAt:
            ordinaryCalls === 1
              ? "2026-08-09T12:00:00.000Z"
              : "2026-08-09T12:03:00.000Z",
        });
      },
    });
    const Header = panel.headerContent;
    if (!Header) throw new Error("Usage header was not registered");
    render(<Header subPath="" />);

    await act(async () => undefined);
    const button = screen.getByRole("button", { name: "Refresh" });
    await act(async () => fireEvent.click(button));

    expect(screen.getByText(/Update failed/)).toBeTruthy();
    expect(button.textContent).toBe("Refresh");

    await act(async () => vi.advanceTimersByTimeAsync(180_000));
    expect(screen.queryByText(/Update failed/)).toBeNull();
    expect(screen.getByText("Just now")).toBeTruthy();
  });

  it("renders cached data immediately on remount without flashing the skeleton", async () => {
    configureFakeSdk({ getUsage: () => usage({ codexRemaining: 42 }) });
    const first = renderPanel();
    await waitFor(() => expect(remaining()).toBe("42"));
    first.unmount();

    const pending = deferred<ReturnType<typeof usage>>();
    configureFakeSdk({ getUsage: () => pending.promise });
    renderPanel();
    expect(remaining()).toBe("42");
    expect(screen.queryByRole("status", { name: "Loading usage" })).toBeNull();
  });
});

describe("card order", () => {
  const cardNames = () =>
    screen.getAllByRole("article").map((card) => within(card).getByRole("heading", { level: 2 }).textContent);

  /** jsdom lays nothing out; stack the cards with these heights and 16px gaps so the keyboard can move between them. */
  function stackCards(heights = [180, 180, 180, 180, 180]) {
    const original = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const index = Array.from(document.querySelectorAll("[data-usage-card]")).indexOf(this);
      if (index < 0) return original.call(this);
      const top = heights.slice(0, index).reduce((sum, height) => sum + height + 16, 0);
      const height = heights[index]!;
      return { x: 0, y: top, top, left: 0, width: 300, height, bottom: top + height, right: 300, toJSON() {} } as DOMRect;
    });
  }

  async function dragDown(name: string, steps = 1) {
    const handle = screen.getByRole("button", { name: new RegExp(`^Move ${name}`) });
    // dnd-kit measures the cards a frame after the drag starts.
    const frame = () => act(() => new Promise((done) => setTimeout(done, 50)));
    handle.focus();
    fireEvent.keyDown(handle, { code: "Space" });
    await frame();
    for (let step = 0; step < steps; step += 1) {
      fireEvent.keyDown(handle, { code: "ArrowDown" });
      await frame();
    }
    fireEvent.keyDown(handle, { code: "Space" });
    await frame();
  }

  afterEach(() => vi.restoreAllMocks());

  it("shows the saved order, with a new account after the saved cards", async () => {
    const data = usage();
    data.providers.claudeCode.push({ ...data.providers.claudeCode[0]!, accountId: "new", accountEmail: "new@example.com" });
    configureFakeSdk({ getUsage: () => data });
    savedCardOrder.order = ["claudeCode:claude", "zai", "codex"];
    renderPanel();
    await waitFor(() => expect(cardNames()).toEqual(["Claude Code", "Z.ai", "Codex", "Claude Code", "OpenCode Go", "Antigravity"]));
    expect(within(screen.getAllByRole("article")[3]!).getByText("new@example.com")).toBeTruthy();
  });

  it("saves a dragged card's new place for every device", async () => {
    configureFakeSdk({ getUsage: () => usage() });
    renderPanel();
    await waitFor(() => expect(cardNames()).toEqual(["Codex", "Z.ai", "Claude Code", "OpenCode Go", "Antigravity"]));
    stackCards();
    await dragDown("Codex");
    await waitFor(() => expect(cardNames()).toEqual(["Z.ai", "Codex", "Claude Code", "OpenCode Go", "Antigravity"]));
    expect(savedCardOrder.order).toEqual(["zai", "codex", "claudeCode:claude", "openCodeGo", "antigravity"]);
  });

  it("moves a tall card down past a short one with the keyboard, and a drop without a step saves nothing", async () => {
    configureFakeSdk({ getUsage: () => usage() });
    savedCardOrder.order = ["claudeCode:claude", "codex", "zai"];
    renderPanel();
    await waitFor(() => expect(cardNames()).toEqual(["Claude Code", "Codex", "Z.ai", "OpenCode Go", "Antigravity"]));
    stackCards([547, 131, 131, 250, 180]);
    await dragDown("Claude Code", 0);
    expect(cardOrderCalls.filter((call) => call.method === "setCardOrder")).toHaveLength(0);
    await dragDown("Claude Code", 2);
    await waitFor(() => expect(cardNames()).toEqual(["Codex", "Z.ai", "Claude Code", "OpenCode Go", "Antigravity"]));
    await dragDown("Codex", 5);
    await waitFor(() => expect(cardNames()).toEqual(["Z.ai", "Claude Code", "OpenCode Go", "Antigravity", "Codex"]));
  });

  it("goes back to the saved order when a save fails", async () => {
    configureFakeSdk({ getUsage: () => usage() });
    savedCardOrder.failSave = true;
    renderPanel();
    await waitFor(() => expect(cardNames()).toEqual(["Codex", "Z.ai", "Claude Code", "OpenCode Go", "Antigravity"]));
    stackCards();
    await dragDown("Codex");
    await waitFor(() => expect(cardOrderCalls.filter((call) => call.method === "getCardOrder")).toHaveLength(2));
    expect(cardNames()).toEqual(["Codex", "Z.ai", "Claude Code", "OpenCode Go", "Antigravity"]);
  });

  it("follows an order saved on another device", async () => {
    configureFakeSdk({ getUsage: () => usage() });
    renderPanel();
    await waitFor(() => expect(cardNames()).toEqual(["Codex", "Z.ai", "Claude Code", "OpenCode Go", "Antigravity"]));
    savedCardOrder.order = ["zai", "claudeCode:claude", "openCodeGo", "antigravity", "codex"];
    await act(async () => emitRealtime("card-order"));
    await waitFor(() => expect(cardNames()).toEqual(["Z.ai", "Claude Code", "OpenCode Go", "Antigravity", "Codex"]));
  });
});
