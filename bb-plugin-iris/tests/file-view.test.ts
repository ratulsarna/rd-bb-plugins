// Modified for Ratul's Iris fork. See NOTICE.
import { expect, it } from "vitest";
import { fileCardTarget } from "../core/file-view";

const workspace = { kind: "workspace", environmentId: "env_1", threadId: "thr_1" } as const;

it("leaves data files and files outside the thread’s workspace to BB", () => {
  expect(fileCardTarget("a.json", workspace, "env_1")).toBeNull();
  expect(fileCardTarget("a.iris", { ...workspace, threadId: null }, "env_1")).toBeNull();
  expect(fileCardTarget("a.iris", workspace, "env_2")).toBeNull();
  expect(fileCardTarget("a.iris", { ...workspace, kind: "host" }, "env_1")).toBeNull();
  expect(fileCardTarget("a.iris", { ...workspace, experimental_hostId: "host_2" }, "env_1")).toBeNull();
});

it("resolves thread storage and isolates inputs for identical paths", () => {
  const local = fileCardTarget("a.iris", workspace, "env_1");
  const other = fileCardTarget("a.iris", { ...workspace, threadId: "thr_2" }, "env_1");
  const storage = fileCardTarget("/a.iris", { ...workspace, kind: "thread-storage" }, null);
  expect(local?.file).toBe("a.iris");
  expect(storage?.file).toBe("$BB_THREAD_STORAGE/a.iris");
  expect(other?.stateKey).not.toBe(local?.stateKey);
  expect(storage?.stateKey).not.toBe(local?.stateKey);
});
