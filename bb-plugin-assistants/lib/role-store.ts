import type { Database } from "better-sqlite3";
import { choice, modelSettings, type Choice, type ModelSettings, type Role } from "./role-models";

export const ROLE_MIGRATION = `CREATE TABLE assistant_models (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1), settings TEXT NOT NULL
)`;

export const REMOVE_CODER = `UPDATE assistant_models SET settings = json_set(
  json_remove(settings, '$.defaults.coder'),
  '$.revision', json_extract(settings, '$.revision') + 1,
  '$.overrides', json((
    SELECT json_group_object(key, json_remove(value, '$.coder'))
    FROM json_each(settings, '$.overrides')
    WHERE json_remove(value, '$.coder') <> '{}'
  ))
)`;

export function createRoleStore(db: Database) {
  const read = db.prepare("SELECT settings FROM assistant_models WHERE singleton = 1").pluck();
  const write = db.prepare("INSERT OR REPLACE INTO assistant_models VALUES (1, ?)");
  function get(): ModelSettings {
    const stored = read.get() as string | undefined;
    if (stored !== undefined) return modelSettings.parse(JSON.parse(stored));
    const initial = modelSettings.parse({
      revision: 0,
      defaults: {
        oracle: { providerId: "codex", model: "gpt-6.2-sol", reasoningLevel: "high" },
        complex: { providerId: "pi", model: "opencode-go/deepseek-v4.1-flash", reasoningLevel: "high" },
        workhorse: { providerId: "pi", model: "zai/glm-5.3-flash", reasoningLevel: "high" },
        qa: { providerId: "codex", model: "gpt-6.1-terra", reasoningLevel: "high" },
        first: { providerId: "codex", model: "gpt-6.1-sol", reasoningLevel: "high" },
        second: { providerId: "claude-code", model: "claude-opus-5-6", reasoningLevel: "medium" },
        shape: { providerId: "claude-code", model: "claude-sonnet-5-6", reasoningLevel: "high" },
        comment: { providerId: "pi", model: "opencode-go/deepseek-v4.1-flash", reasoningLevel: "high" },
      },
      overrides: {},
    });
    write.run(JSON.stringify(initial));
    return initial;
  }
  const commit = (input: ModelSettings) => {
    const next = modelSettings.parse(input);
    for (const [id, overrides] of Object.entries(next.overrides)) {
      if (!Object.keys(overrides).length) delete next.overrides[id];
    }
    next.revision++;
    write.run(JSON.stringify(next));
    return next;
  };
  const save = db.transaction((input: ModelSettings) => {
    const next = modelSettings.parse(input);
    if (next.revision !== get().revision) throw new Error("Assistant models changed elsewhere. Reload before saving.");
    return commit(next);
  });
  const setChoice = db.transaction((identity: string | null, role: Role, value: Choice) => {
    const next = structuredClone(get());
    const parsed = choice.parse(value);
    if (identity === null) next.defaults[role] = parsed;
    else next.overrides[identity] = { ...next.overrides[identity], [role]: parsed };
    return commit(next);
  });
  const clearOverride = db.transaction((identity: string, role: Role) => {
    const next = structuredClone(get());
    const overrides = next.overrides[identity];
    if (!overrides || !(role in overrides)) return next;
    delete overrides[role];
    if (!Object.keys(overrides).length) delete next.overrides[identity];
    return commit(next);
  });
  return { get, save, setChoice, clearOverride };
}
