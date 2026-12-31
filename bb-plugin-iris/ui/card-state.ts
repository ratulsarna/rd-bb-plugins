import type { CardRuntime } from "../core/program";
import { KeyedQueue } from "../shared/keyed-queue";

type State = Record<string, unknown>;
type Storage = {
  read(): Promise<State | null>;
  write(state: State): Promise<boolean>;
  report(message: string): void;
};

const operations = new KeyedQueue();

export function cardState(key: string, storage: Storage) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let pending: { snapshot: () => State; saved?: () => void } | undefined;
  let loaded = false;

  function read(apply: (state: State) => void) {
    return operations.run(key, async () => {
      let state: State | null = null;
      try {
        state = await storage.read();
        loaded = true;
      } catch {
        storage.report("Iris couldn't load this card's saved values.");
      }
      apply(state ?? {});
    });
  }

  function flush() {
    clearTimeout(timeout);
    const edit = pending;
    if (!edit) return;
    pending = undefined;
    return operations.run(key, async () => {
      if (!loaded) {
        storage.report("Iris didn't save changes because the previous values couldn't be loaded.");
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
      () => JSON.parse(JSON.stringify(runtime.snapshot())),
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
