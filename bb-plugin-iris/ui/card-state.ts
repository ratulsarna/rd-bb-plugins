import type { CardRuntime } from "../core/program";
import { MAX_STATE_KEY, MAX_STATE_READS } from "../core/cards";
import { KeyedQueue } from "../shared/keyed-queue";

type State = Record<string, unknown>;
type Storage = {
  read(): Promise<State | null>;
  write(state: State): Promise<boolean>;
  report(message: string): void;
};

const operations = new KeyedQueue();

let batch: { keys: string[]; result: Promise<(State | null)[]> } | undefined;

export function readCardState(key: string, load: (keys: string[]) => Promise<(State | null)[]>) {
  if (!key || key.length > MAX_STATE_KEY) return Promise.reject(new Error("Invalid card state key"));
  if (!batch) {
    const keys: string[] = [];
    const result = Promise.resolve().then(async () => {
      if (batch?.keys === keys) batch = undefined;
      const states = await load(keys);
      if (states.length !== keys.length) throw new Error("Incomplete card state response");
      return states;
    });
    batch = { keys, result };
  }
  const index = batch.keys.push(key) - 1;
  const { result } = batch;
  if (batch.keys.length === MAX_STATE_READS) batch = undefined;
  return result.then((states) => states[index]);
}

export function cardState(key: string, storage: Storage) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let pending: { snapshot: () => State; saved?: () => void } | undefined;
  let retry: ((state: State) => void) | undefined;

  async function load(apply: (state: State) => void) {
    let state: State | null;
    try {
      state = await storage.read();
    } catch {
      retry = apply;
      storage.report("Iris couldn’t load the saved values. Reconnect and edit again to retry.");
      return false;
    }
    retry = undefined;
    apply(state ?? {});
    return true;
  }

  function read(apply: (state: State) => void) {
    return operations.run(key, () => load(apply));
  }

  function flush() {
    clearTimeout(timeout);
    const edit = pending;
    if (!edit) return;
    pending = undefined;
    return operations.run(key, async () => {
      if (retry && !(await load(retry))) {
        pending ??= edit;
        return;
      }
      try {
        if (await storage.write(edit.snapshot())) {
          edit.saved?.();
          return;
        }
      } catch {
        storage.report("Iris couldn't save these changes. Check your connection and try again.");
        return;
      }
      storage.report("Iris couldn't save this card. Its data may be too large.");
    });
  }

  function save(snapshot: () => State, saved?: () => void) {
    pending = { snapshot, saved };
    clearTimeout(timeout);
    timeout = setTimeout(flush, 500);
  }

  return { read, save, flush };
}

export function bindInputs(runtime: CardRuntime, store: ReturnType<typeof cardState>) {
  const edited = new Set<string>();
  let reset = false;
  let revision = 0;
  const unsubscribe = runtime.subscribe((edit) => {
    if (!edit) return;
    if ("name" in edit) edited.add(edit.name);
    else reset = true;
    const current = ++revision;
    store.save(
      () => JSON.parse(JSON.stringify({ ...runtime.options.saved, ...runtime.snapshot() })),
      () => {
        if (current !== revision) return;
        edited.clear();
        reset = false;
      },
    );
  });

  function restore() {
    return store.read((state) => {
      if (reset) return;
      runtime.options.saved = state;
      let changed = false;
      for (const [key, value] of Object.entries(state)) {
        if (edited.has(key) || (!runtime.hasState(key) && !key.startsWith("@"))) continue;
        if (Object.is(runtime.getState(key), value)) continue;
        runtime.state.set(key, value);
        changed = true;
      }
      if (changed) runtime.update(runtime.program);
    });
  }

  void restore();
  return {
    restore,
    disconnect() {
      unsubscribe();
      return store.flush();
    },
  };
}
