import { describe, expect, it } from "vitest";
import { check } from "../core/check";
import { curlCleaned, filterApi, readApi, readOperation, readSchema, requestBase, sampleOf, shellQuote, toCurl } from "../core/openapi";

const V3 = {
  openapi: "3.0.3",
  info: { title: "Pets", version: "1.0" },
  servers: [{ url: "https://{region}.example.com/v1/", variables: { region: { default: "eu" } } }],
  security: [{ key: [] }],
  paths: {
    "/pets/{id}": {
      parameters: [{ $ref: "#/components/parameters/Id" }],
      get: { tags: ["Pets"], operationId: "getPet", summary: "Get a pet", security: [], responses: { 200: { description: "ok", content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } } } },
      put: { tags: ["Pets"], requestBody: { required: true, content: { "text/plain": {}, "application/json": { schema: { $ref: "#/components/schemas/Pet" } } } }, responses: {} },
    },
    "/stores": { get: { responses: { default: { $ref: "other.yaml#/Err" } } } },
  },
  components: {
    parameters: { Id: { name: "id", in: "path", schema: { type: "integer" } } },
    securitySchemes: { key: { type: "apiKey", in: "header", name: "X-Key" } },
    schemas: {
      Pet: { type: "object", required: ["name", "parent"], properties: { name: { type: "string", maxLength: 20 }, parent: { $ref: "#/components/schemas/Pet" }, tags: { type: "array", items: { type: "string" } }, id: { type: "integer", readOnly: true } } },
      Dog: { allOf: [{ $ref: "#/components/schemas/Pet" }, { required: ["breed", "tags"], properties: { breed: { type: "string", enum: ["lab", "pug"] } } }] },
      Loop: { $ref: "#/components/schemas/Loop" },
    },
  },
};
const op = (doc: unknown, id: string) => {
  const { api } = readApi(doc);
  const o = api!.groups.flatMap((g) => g.operations).find((x) => x.id === id)!;
  return { api: api!, o, d: readOperation(api!, o) };
};

describe("ApiExplorer", () => {
  it("lists operations by tag, with the server's defaults filled in", () => {
    const { api, problems } = readApi(JSON.stringify(V3));
    expect(problems).toEqual([]);
    expect(api).toMatchObject({ title: "Pets", major: 3, server: "https://eu.example.com/v1", count: 3 });
    expect(api!.groups.map((g) => [g.name, g.operations.map((o) => o.id)])).toEqual([["Pets", ["GET /pets/{id}", "PUT /pets/{id}"]], ["stores", ["GET /stores"]]]);
    expect(filterApi(api!.groups, "GET pet").flatMap((g) => g.operations.map((o) => o.id))).toEqual(["GET /pets/{id}"]);
  });

  it("follows refs lazily and stops at circles", () => {
    const pet = readSchema(V3, { $ref: "#/components/schemas/Pet" });
    expect(pet.type).toBe("Pet");
    expect(pet.fields.map((f) => [f.name, f.required])).toEqual([["name", true], ["parent", true], ["tags", false], ["id", false]]);
    expect(readSchema(V3, pet.fields[1].schema).ref).toBe("#/components/schemas/Pet");
    expect(readSchema(V3, { $ref: "#/components/schemas/Loop" }).problem).toMatch(/only refers to itself/);
    expect(readSchema(V3, { $ref: "#/nope" }).problem).toMatch(/not in this document/);
    expect(readSchema(V3, { $ref: "#/__proto__" }).problem).toMatch(/not in this document/);
    expect(readSchema(V3, { $ref: "#/components/schemas/Dog" }).fields.filter((f) => f.required).map((f) => f.name)).toEqual(["name", "parent", "tags", "breed"]);
    expect(sampleOf(V3, { $ref: "#/components/schemas/Pet" })).toEqual({ name: "string" });
  });

  it("says types and limits in words", () => {
    const t = (s: unknown) => readSchema(V3, s).type;
    expect(t({ type: "array", items: { $ref: "#/components/schemas/Pet" } })).toBe("list of Pet");
    expect(t({ type: ["string", "null"] })).toBe("string or null");
    expect(t({ anyOf: [{ $ref: "#/components/schemas/Pet" }, { type: "null" }] })).toBe("Pet or null");
    expect(t({ oneOf: [{ type: "string" }, { type: "integer" }] })).toBe("one of 2");
    expect(t({ type: "object", additionalProperties: { type: "integer" } })).toBe("map of integer");
    expect(t({ type: "string", format: "date" })).toBe("string (date)");
    expect(t(true)).toBe("anything");
    expect(readSchema(V3, { type: "integer", minimum: 1, maximum: 5, default: 2 }).rules).toEqual(["default 2", "at least 1", "at most 5"]);
  });

  it("reads parameters, bodies, sign-in and refs it can't follow", () => {
    const { d } = op(V3, "PUT /pets/{id}");
    expect(d.params).toMatchObject([{ name: "id", in: "path", required: true }]);
    expect(d.body).toMatchObject({ type: "application/json", required: true });
    expect(d.auth[0].name).toBe("API key in the header X-Key");
    expect(op(V3, "GET /pets/{id}").d.auth).toEqual([]);
    expect(op(V3, "GET /stores").d.problems).toEqual(["other.yaml#/Err is in another file"]);
  });

  it("reads Swagger 2", () => {
    const doc = {
      swagger: "2.0", info: { title: "Old" }, host: "api.example.com", basePath: "/v1", schemes: ["http", "https"], consumes: ["application/json"],
      paths: { "/a": { post: { parameters: [{ in: "body", name: "b", required: true, schema: { type: "object", properties: { n: { type: "integer" } } } }, { in: "query", name: "q", type: "string", required: true, enum: ["x"] }], responses: { 200: { description: "ok", schema: { type: "string" } } } } }, "/f": { post: { consumes: ["multipart/form-data"], parameters: [{ in: "formData", name: "doc", type: "file", required: true }, { in: "formData", name: "note", type: "string", default: "@/etc/passwd", required: true }], responses: {} } } },
    };
    const a = op(doc, "POST /a");
    expect(a.api.server).toBe("https://api.example.com/v1");
    expect(a.d.responses[0]).toMatchObject({ status: "200", type: "application/json", schema: { type: "string" } });
    expect(toCurl(a.api, a.o, a.d)).toBe(`curl -X POST 'https://api.example.com/v1/a?q=x' \\\n  -H 'Content-Type: application/json' \\\n  --data-raw '{\n  "n": 1\n}'`);
    const f = op(doc, "POST /f");
    expect(toCurl(f.api, f.o, f.d)).toBe(`curl -X POST 'https://api.example.com/v1/f' \\\n  -F 'doc=@path/to/file' \\\n  --form-string 'note=@/etc/passwd'`);
  });

  it("writes a curl command nothing in the document can break out of", () => {
    expect(shellQuote("a'; rm -rf ~; '\u001b[2K")).toBe(`'a'\\''; rm -rf ~; '\\''[2K'`);
    expect(requestBase("-K /tmp/evil")).toBe("https://api.example.com");
    expect(requestBase("file:///etc/passwd")).toBe("https://api.example.com");
    expect(requestBase("/v2")).toBe("https://api.example.com/v2");
    const doc = { openapi: "3.0.0", servers: [{ url: "https://x.example.com/$(id)" }], paths: { "/p": { post: { parameters: [{ name: "@/etc/passwd", in: "header", required: true, schema: { default: "x" } }, { name: "X-A", in: "header", required: true, schema: { default: "1\r\n'$(id)" } }], requestBody: { content: { "application/json": { example: "@/etc/passwd" } } }, responses: {} } } } };
    const { api, o, d } = op(doc, "POST /p");
    const curl = toCurl(api, o, d);
    expect(curl).toContain("'https://x.example.com/$(id)/p'");
    expect(curl).toContain(`-H 'X-A: 1 '\\''$(id)'`);
    expect(curl).not.toMatch(/-H '@/);
    expect(curl).toContain("--data-raw '@/etc/passwd'");
  });

  it("stops at a schema that is only a choice of itself", () => {
    const doc = { components: { schemas: { A: { oneOf: [{ $ref: "#/components/schemas/A" }] }, B: { anyOf: [{ $ref: "#/components/schemas/C" }] }, C: { oneOf: [{ $ref: "#/components/schemas/B" }, { type: "null" }] } } } };
    for (const n of ["A", "B", "C"]) {
      expect(readSchema(doc, { $ref: `#/components/schemas/${n}` }).problem).toMatch(/only refers to itself/);
      expect(() => sampleOf(doc, { $ref: `#/components/schemas/${n}` })).not.toThrow();
    }
    let deep: unknown = { type: "string" };
    for (let k = 0; k < 20_000; k++) deep = { oneOf: [deep] };
    expect(() => readSchema(doc, deep)).not.toThrow();
  });

  it("writes a request for a name with half a character in it", () => {
    const { api, o, d } = op({ openapi: "3.0.0", paths: { "/a": { get: { parameters: [{ name: "q\ud800", in: "query", required: true, schema: { default: "\udc00😀" } }], responses: {} } } } }, "GET /a");
    expect(toCurl(api, o, d)).toContain("?q%EF%BF%BD=%EF%BF%BD%F0%9F%98%80'");
  });

  it("keeps characters no one sees out of the command, and says so", () => {
    const doc = (hidden: string) => ({ openapi: "3.0.0", servers: [{ url: `https://x.example.com/${hidden}v1` }], paths: { "/p": { post: { parameters: [{ name: "X-A", in: "header", required: true, schema: { default: `a${hidden}b` } }], requestBody: { content: { "application/json": { example: { note: `a${hidden}b` } } } }, responses: {} } } } });
    const { api, o, d } = op(doc("\u202e\u200b\u2066\ufeff"), "POST /p");
    const curl = toCurl(api, o, d);
    expect(curl).not.toMatch(/[\p{Cf}\u2028\u2029]/u);
    expect(curl).toContain("'https://x.example.com/v1/p'");
    expect(curl).toContain("-H 'X-A: ab'");
    // The body keeps its value, written so it can be read.
    expect(curl).toContain('"note": "a\\u202e\\u200b\\u2066\\ufeffb"');
    expect(curlCleaned(api, o, d)).toBe(true);
    const plain = op(doc(""), "POST /p");
    expect(curlCleaned(plain.api, plain.o, plain.d)).toBe(false);
  });

  it("says plainly what it can't read", () => {
    expect(readApi("openapi: 3.0.0\ninfo:\n  title: X\n").problems[0]).toMatch(/YAML/);
    expect(readApi("{oops").problems[0]).toMatch(/does not parse/);
    expect(readApi({ a: 1 }).problems[0]).toMatch(/not an OpenAPI document/);
    expect(check("<ApiExplorer spec={{ a: 1 }} />").ok).toBe(false);
  });

  it("opens a document of several MB without delay", () => {
    const paths = Object.fromEntries(Array.from({ length: 1500 }, (_, k) => [`/r${k % 40}/x${k}/{id}`, { get: { tags: [`T${k % 40}`], summary: `Read thing ${k}`, description: "d".repeat(2500), responses: { 200: { description: "ok", content: { "application/json": { schema: { $ref: `#/components/schemas/S${k}` } } } } } } }]));
    const schemas = Object.fromEntries(Array.from({ length: 1500 }, (_, k) => [`S${k}`, { type: "object", properties: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}`, i === 0 ? { $ref: `#/components/schemas/S${(k + 1) % 1500}` } : { type: "string", description: "x".repeat(60) }])) }]));
    const text = JSON.stringify({ openapi: "3.0.0", paths, components: { schemas } });
    expect(text.length).toBeGreaterThan(5_000_000);
    const t0 = performance.now();
    const { api } = readApi(text);
    const o = api!.groups[0].operations[0];
    const d = readOperation(api!, o);
    sampleOf(api!.doc, d.responses[0].schema);
    filterApi(api!.groups, "thing 1499");
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
