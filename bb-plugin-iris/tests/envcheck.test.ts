import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { formatReport } from "../core/check";
import { MAX_ENVIRONMENTS, envCounts, looksSecret, readEnv } from "../core/envcheck";

const table = (input: unknown, options = {}) => Object.fromEntries(readEnv(input, options).model.rows.map((r) => [r.name, r.cells.join(" ")]));

describe("reading which settings exist", () => {
  it("reads rows with a column per environment, and leaves what a row doesn't mark unknown", () => {
    const { model, problems } = readEnv([
      { name: "A", development: "present", production: "missing", required: true, note: "Needed at start" },
      { name: "B", development: true, production: "different" },
      { name: "C", development: true },
    ]);
    expect(problems).toEqual([]);
    expect(model.environments).toEqual(["development", "production"]);
    expect(model.rows).toEqual([
      { name: "A", cells: ["present", "missing"], required: true, note: "Needed at start" },
      { name: "B", cells: ["present", "different"], required: false, note: null },
      { name: "C", cells: ["present", "unknown"], required: false, note: null },
    ]);
  });

  it("reads names per environment: lists, maps, records and text", () => {
    const want = { A: "present present", B: "present missing" };
    expect(table({ dev: ["A", "B"], prod: ["A"] })).toEqual({ B: want.B, A: want.A });
    expect(table({ dev: { A: true, B: "set" }, prod: { A: "present", B: false } })).toEqual(want);
    expect(table([{ environment: "dev", variables: ["A", "B"] }, { name: "prod", names: ["A"] }])).toEqual(want);
    expect(table({ dev: "A\nB\n", prod: '["A"]' })).toEqual(want);
    expect(table({ AA: ["dev", "prod"], BB: ["dev"] })).toEqual({ AA: want.A, BB: want.B });
    expect(table([{ name: "A", in: ["dev", "prod"] }, { name: "B", in: ["dev"] }])).toEqual(want);
  });

  it("reads the tables command-line tools print", () => {
    const listed = " name        value       environments          created\n API_URL     Encrypted   Production, Preview   2d ago\n SITE_NAME   Encrypted   Production            5d ago\n";
    expect(readEnv(listed)).toMatchObject({ problems: [], model: { environments: ["Production", "Preview"], dropped: 0 } });
    expect(table(listed)).toEqual({ SITE_NAME: "present missing", API_URL: "present present" });
    const secrets = "NAME       UPDATED\nAPI_KEY    about 2 months ago\nMAIL_FROM  2026-01-04\n";
    expect(readEnv(secrets, { environments: ["production"] })).toMatchObject({ problems: [], model: { environments: ["production"] } });
    expect(table("API_KEY\t2026-01-04T10:00:00Z\nMAIL_FROM\t2026-01-04T10:00:00Z")).toEqual({ API_KEY: "present", MAIL_FROM: "present" });
    expect(table([{ name: "API_KEY", type: "secret_text" }])).toEqual({ API_KEY: "present" });
    expect(table("| Name | Value |\n| --- | --- |\n│ API_KEY │ ******** │")).toEqual({ API_KEY: "present" });
  });

  it("puts required gaps first, then gaps, then differences", () => {
    const { model } = readEnv([{ name: "OK", dev: true }, { name: "DIFF", dev: "different" }, { name: "GAP", dev: false }, { name: "NEED", dev: false, required: true }]);
    expect(model.rows.map((r) => r.name)).toEqual(["NEED", "GAP", "DIFF", "OK"]);
    expect(envCounts(model)).toEqual({ missing: 2, requiredMissing: 1, different: 1, complete: 1 });
  });

  it("matches the environments prop to the data whatever the case", () => {
    const environments = ["Production", "Development"];
    const want = { environments, rows: [{ name: "B", cells: ["missing", "present"] }, { name: "A", cells: ["present", "present"] }] };
    for (const vars of [
      { development: ["A", "B"], production: ["A"] },
      [{ name: "A", development: true, production: true }, { name: "B", development: true, production: false }],
      [{ name: "A", in: ["DEVELOPMENT", "production"] }, { name: "B", in: ["development"] }],
      [{ environment: "development", names: ["A", "B"] }, { environment: "production", names: ["A"] }],
    ]) expect(readEnv(vars, { environments }).model, JSON.stringify(vars)).toMatchObject(want);
    // A name of its own that only the prop knows as an environment.
    expect(readEnv([{ name: "A", blue: "present", green: "missing" }], { environments: ["Blue", "Green"] }).model).toMatchObject({ environments: ["Blue", "Green"], rows: [{ cells: ["present", "missing"] }] });
    expect(readEnv({ dev: ["A"], Dev: ["B"] }).model.environments).toEqual(["dev", "Dev"]);
  });

  it("adds required names no environment has", () => {
    expect(readEnv({ dev: ["A"], prod: ["A"] }, { required: ["A", "GONE"] }).model.rows[0]).toEqual({ name: "GONE", cells: ["missing", "missing"], required: true, note: null });
  });

  it("caps environments and says how many are left out", () => {
    const many = Object.fromEntries(Array.from({ length: 15 }, (_, k) => [`env ${k}`, ["A"]]));
    const { model } = readEnv(many);
    expect(model.environments).toHaveLength(MAX_ENVIRONMENTS);
    expect(model.moreEnvironments).toBe(3);
  });

  it("says what it needs", () => {
    for (const bad of [undefined, null, 5, true]) expect(readEnv(bad).problems[0]).toMatch(/needs vars/);
  });
});

// Every way a value has reached a card like this one. None may survive the reading, in any field.
// Credential look-alikes are put together here, so the repository holds no string shaped like a key.
const fake = (prefix: string, body = "9xQ2mR7tB4kZ") => `${prefix}${body}${body}`;
describe("a value never gets through", () => {
  const SECRETS = ["hunter2", fake("sk_live_"), "postgres://app:pw123456@db.internal/x", "correct-horse", fake("MII"), "5432"];
  const [pw, key, dsn, words, pem, port] = SECRETS;
  const cases: [string, unknown, object?][] = [
    ["NAME=value in a list", [`DB_PASSWORD=${pw}`, `API_KEY=${key}`]],
    ["NAME=value as the row's name", [{ name: `API_KEY=${key}`, production: "present" }]],
    ["values in an environment's map", { dev: { DB_PASSWORD: pw, DATABASE_URL: dsn, PORT: 5432 }, prod: { DB_PASSWORD: words } }],
    ["values in cells", [{ name: "DB_PASSWORD", dev: pw, prod: words }, { name: "PORT", dev: 5432 }]],
    ["a flat dump", { DB_PASSWORD: pw, API_KEY: key, DATABASE_URL: dsn }],
    ["a value field", [{ name: "DB_PASSWORD", value: pw, dev: true }, { key: "API_KEY", value: key, target: ["production"] }]],
    ["a value field with a state", { dev: { DB_PASSWORD: { value: pw, status: "present" } } }],
    ["a nested object", { dev: { DB: { password: pw, url: dsn } } }],
    [".env text", `# db\nDB_PASSWORD=${pw}\nexport API_KEY="${key}"\nDATABASE_URL='${dsn}'\nEMPTY=\n`],
    [".env text per environment", { dev: `DB_PASSWORD=${pw}`, prod: `DB_PASSWORD: ${words}` }],
    ["a certificate over many lines", `CERT="-----BEGIN PRIVATE KEY-----\n${pem}\nabcd\nhunter2\n-----END PRIVATE KEY-----"\nA_NAME=x\n`],
    ["an unquoted certificate", `CERT=-----BEGIN PRIVATE KEY-----\n${pem}\nhunter2\n-----END PRIVATE KEY-----\n`],
    ["a quoted value over lines", `NOTE_TEXT="first\nhunter2\ncorrect-horse"\nB_NAME=1`],
    ["bare values among names", ["API_KEY", key, `X_KEY=${pw}`, pw]],
    ["a listing with values", `API_KEY   ${key}\nDB_PASSWORD  ${words}`],
    ["a table with values", `NAME  VALUE\nAPI_KEY  ${key}\nDB_PASSWORD  ${words}`],
    ["the note", [{ name: "DB_PASSWORD", dev: true, note: `password is ${words}` }, { name: "B", dev: true, note: `Use ${key}` }, { name: "C", dev: true, note: `defaults to "${words}"` }, { name: "D", dev: true, note: dsn }, { name: "E", dev: true, note: `it was ${pw} before` }]],
    ["a note that repeats a dropped value", [{ name: "DB_PASSWORD", dev: words, note: `The old ${words} one` }]],
    ["an environment's name", { [`prod ${key}`]: ["A"], [`x=${pw}`]: ["A"] }],
    ["the caption", ["A"], { title: `Token ${key}` }],
    ["the environments prop", ["A"], { environments: [dsn] }],
    ["the required prop", ["A"], { required: [`DB_PASSWORD=${pw}`, key] }],
    ["JSON as text", JSON.stringify({ dev: { DB_PASSWORD: pw, API_KEY: key } })],
  ];

  it.each(cases)("%s", (_, vars, options = {}) => {
    const read = readEnv(vars, options);
    const out = JSON.stringify(read);
    for (const s of SECRETS) expect(out).not.toContain(s);
    expect(read.model.dropped).toBeGreaterThan(0);
    expect(read.problems.join()).toMatch(/values are never shown/);
  });

  it("still says the setting is there", () => {
    expect(table({ dev: { DB_PASSWORD: pw, DEBUG: "false", EMPTY: "" } })).toEqual({ DB_PASSWORD: "present", DEBUG: "present", EMPTY: "missing" });
  });

  it("keeps a state word an agent wrote beside someone else's value", () => {
    expect(table([{ name: "A_KEY", dev: key, prod: "missing" }])).toEqual({ A_KEY: "present missing" });
  });

  it("does not take ordinary words and dates for secrets", () => {
    const { model, problems } = readEnv([{ name: "OAUTH2_CLIENT_ID", production: "missing", note: "Rotated on 2026-01-04 for OAuth2, see the runbook" }, { name: "AWS_S3_BUCKET", production: true }], { title: "Release 2.4.1" });
    expect(problems).toEqual([]);
    expect(model.rows.map((r) => r.name)).toEqual(["OAUTH2_CLIENT_ID", "AWS_S3_BUCKET"]);
    expect(model.rows[0].note).toContain("runbook");
  });

  it("does not hide a column because a setting's value names it", () => {
    expect(readEnv({ production: { NODE_ENV: "production" }, staging: { NODE_ENV: "production" } }).model.environments).toEqual(["production", "staging"]);
  });

  it("knows a credential from a name", () => {
    for (const s of [fake("AKIA", "7EXAMPLE"), fake("ghp_"), "3f2504e0-4f89-11d3-9a0c-0305e82c3301", "d41d8cd98f00b204e9800998ecf8427e"]) expect(looksSecret(s), s).toBe(true);
    for (const s of ["NEXT_PUBLIC_SUPABASE_ANON_KEY", "API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "SHA256_SALT", "db.host"]) expect(looksSecret(s), s).toBe(false);
  });

  it("makes iris_check fail the block without repeating the value", () => {
    const report = check(`<EnvCheck vars={["API_KEY=${key}"]} />`);
    expect(report.ok).toBe(false);
    const said = formatReport(report);
    expect(said).toMatch(/API_KEY.*values are never shown/);
    expect(said).not.toContain(key);
  });

  const files = (path: string, error: string) => ({ preloaded: new Map([[path, { ok: false as const, error }]]) });
  it.each<[string, string, object?]>([
    ["the caption", `<EnvCheck title="Token ${key}" vars={["API_KEY"]} />`],
    ["a plain word in the caption", `<EnvCheck title="password: hunter2" vars={["API_KEY"]} />`],
    ["a spread", `<EnvCheck {...{ title: "${key}", value: "hunter2", status: "${words}", rows: ["${dsn}"] }} vars={["API_KEY"]} />`],
    ["an alias of the component", `<EnvVars title="${key}" vars={["API_KEY"]} />`],
    ["its children", `<EnvCheck vars={["API_KEY"]}>DB_PASSWORD=hunter2 {"${key}"}</EnvCheck>`],
    ["an element in a prop", `<EnvCheck title={<Text>hunter2</Text>} vars={["API_KEY"]} />`],
    ["a value without quotes", `<EnvCheck vars={{ dev: { DB_PASSWORD: hunter2 } }} />`],
    ["a field read from nothing", `<EnvCheck vars={null.hunter2} />`],
    ["a prop's name", `<EnvCheck ${key} vars={["API_KEY"]} />`],
    ["an empty field", `<let env={{ hunter2: 1 }} />\n<EnvCheck vars={env.nothing} />`],
    ["a card around it", `<Card title="Uses ${key}"><EnvCheck vars={["API_KEY"]} /></Card>`],
    ["a picker beside it", `<state pick="${key}" />\n<Segmented bind="pick" options={["${key}", "b"]} />\n<EnvCheck vars={["API_KEY"]} />\n<Text>{pick == "${key}" ? pick.x.y : ""}</Text>`],
    ["a JSON error that quotes the file", `<EnvCheck vars={load("prod.json")} />`, files("prod.json", `prod.json is not valid JSON: Unexpected token 'D', "DB_PASSWORD=hunter2\nX=${key}" is not valid JSON`)],
    ["a JSON error in a let", `<let env={load("prod.json")} />\n<EnvCheck vars={env} />\n<Text>{env.a}</Text>`, files("prod.json", `prod.json is not valid JSON: Unexpected token 'D', "DB_PASSWORD=hunter2" is not valid JSON`)],
    ["values in a loaded file", `<EnvCheck title={load("prod.json").DB_PASSWORD} vars={load("prod.json")} />`, { preloaded: new Map([["prod.json", { ok: true as const, value: { DB_PASSWORD: pw, API_KEY: key, URL: dsn } }]]) }],
  ])("iris_check never repeats it from %s", (_, block, options = {}) => {
    const said = formatReport(check(block, options));
    for (const s of SECRETS.slice(0, 5)) expect(said).not.toContain(s);
    expect(said).toContain("EnvCheck");
  });

  it("iris_check still says what is wrong", () => {
    expect(formatReport(check(`<EnvCheck vars={[API_KEY]} />`))).toMatch(/Error at line 1:\d+: <EnvCheck vars>: a name in it is not defined: put setting names in quotes/);
    expect(formatReport(check(`<EnvCheck vars={load("prod.json")} />`, files("prod.json", "prod.json is not valid JSON: Unexpected token"))).trim()).toMatch(/<EnvCheck vars>: load\("prod.json"\): prod.json is not valid JSON/);
    expect(check(`<Card title="A"><EnvCheck vars={["API_KEY"]} /></Card>`)).toMatchObject({ ok: true, outline: "Card (title: A)\n  EnvCheck" });
  });
});
