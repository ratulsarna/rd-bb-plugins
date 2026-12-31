// Components drawn by chunks/repo.tsx: work and what it waits on, sizes, a diff to review, history
// as lanes and an API from its spec. Data logic lives in core/workgraph.ts, treemap.ts,
// diffreview.ts, gitgraph.ts and openapi.ts.
import { type ComponentSpec, component, p } from "./spec";

export const REPO: readonly ComponentSpec[] = [
  component({
    name: "WorkGraph",
    group: "Planning",
    summary: "Tasks and what they wait on: what can start now, what blocks what and the longest chain left with its total. Ready and blocked are worked out from the dependencies; circles and unknown ids are named.",
    props: {
      tasks: p.any("after holds the ids or titles it waits on; estimate like \"2h\", \"3d\" or a number in unit", { required: true, shape: "{id, title, state?: done|running|ready|blocked|failed, owner?, estimate?, after?: [ids], note?}[]" }),
      unit: p.str('What bare numbers in estimate mean: "h", "d", "points"', { def: "h" }),
      view: p.oneOf(["auto", "list"], "auto draws up to 40 tasks as a graph and lists more, or on a phone", { def: "auto" }),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Checkout redesign" icon="workflow">
<WorkGraph tasks={[
  { id: "spec", title: "Agree the flow", state: "done", owner: "Ada", estimate: "4h" },
  { id: "api", title: "Cart API", state: "done", owner: "Lin", estimate: "1d", after: ["spec"] },
  { id: "form", title: "Payment form", state: "running", owner: "Sam", estimate: "1d", after: ["spec"] },
  { id: "copy", title: "Error messages", owner: "Ada", estimate: "3h", after: ["spec"] },
  { id: "tax", title: "Tax and totals", owner: "Lin", estimate: "6h", after: ["api"] },
  { id: "e2e", title: "End-to-end tests", estimate: "1d", after: ["form", "tax"] },
  { id: "ship", title: "Release to everyone", estimate: "2h", after: ["e2e", "copy"] },
]} />
</Card>`,
    aliases: ["TaskGraph", "Dependencies", "TaskDependencies", "CriticalPath", "WorkPlan"],
    heavy: true,
  }),
  component({
    name: "Treemap",
    group: "Data",
    summary: "Sizes as nested boxes to zoom into: disk use, a bundle, a repository. Reads {name, size, children}, rows of {path, size}, du text and an esbuild metafile. With select the person ticks items and sees their total; it deletes nothing.",
    props: {
      sizes: p.any("Nested or flat sizes in bytes (or \"12 MB\"), the text of du -k or du -h, or load() of an esbuild metafile. A row may carry group (a category) or before or change (colors by growth)", { required: true }),
      select: p.bool("Tick boxes to choose items", { def: false }),
      bind: p.bind("State holding the chosen paths as a list; turns select on", { required: false }),
      format: p.fmt("How sizes read", { def: "bytes" }),
      height: p.num("Map height in px"),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="What the bundle is made of" icon="package">
<Treemap sizes={[
  { path: "node_modules/react-dom", size: 131400 }, { path: "node_modules/date-fns", size: 78200 },
  { path: "node_modules/zod", size: 57100 }, { path: "node_modules/clsx", size: 900 },
  { path: "src/editor/toolbar.tsx", size: 24800 }, { path: "src/editor/canvas.tsx", size: 61300 }, { path: "src/editor/history.ts", size: 12600 },
  { path: "src/pages/settings.tsx", size: 18900 }, { path: "src/pages/home.tsx", size: 15200 }, { path: "src/pages/billing.tsx", size: 9700 },
  { path: "assets/icons.svg", size: 42000 }, { path: "assets/fonts.css", size: 6400 },
]} />
</Card>`,
    aliases: ["DiskUsage", "BundleSize", "SizeMap", "TreeMap", "BundleAnalyzer"],
    heavy: true,
  }),
  component({
    name: "DiffReview",
    group: "Review",
    summary:
      "A change the person reviews: comments on any line or range, accept or reject per hunk, one overall note. A button puts a precise summary (file:line, the line quoted, the comment, what was rejected) in the composer, or answers in an iris_ask picker. It changes no files.",
    props: {
      patch: p.str("A unified diff, e.g. load(path, {raw: true}); or put it between the tags. Without one it shows this thread's own changes"),
      path: p.any("Files, folders or globs of this thread's changes to review; with patch, the name of a diff that has none"),
      target: p.str('Without patch: "uncommitted" or a commit sha; default the branch against its base'),
      bind: p.bind("State holding the review: {comments: [{file, line, end, side, quote, note}], rejected, undecided, note, summary}; start it as {}", { required: false }),
      title: p.str("Caption"),
    },
    children: "raw",
    childrenDoc: "A unified diff",
    example: `<Card title="Round discounts to the cent" icon="git-compare">
<DiffReview patch={\`diff --git a/src/cart.ts b/src/cart.ts
--- a/src/cart.ts
+++ b/src/cart.ts
@@ -12,6 +12,7 @@ export function total(cart: Cart): number {
   const subtotal = sum(cart.items);
-  const discount = cart.coupon ? subtotal * cart.coupon.rate : 0;
+  const rate = cart.coupon?.rate ?? 0;
+  const discount = Math.round(subtotal * rate);
   const shipping = shippingFor(cart);
   return subtotal - discount + shipping;
 }
@@ -31,4 +32,4 @@ export function shippingFor(cart: Cart): number {
   if (!cart.items.length) return 0;
-  return cart.total > 5000 ? 0 : 499;
+  return sum(cart.items) >= 5000 ? 0 : 499;
 }
\`} />
</Card>`,
    aliases: ["ReviewDiff", "CodeReview", "PatchReview", "ReviewChanges"],
    heavy: true,
  }),
  component({
    name: "GitGraph",
    group: "Project",
    summary: "History as lanes: branches, merges and tags, how far each branch is ahead and behind, and which are not merged. Without commits it reads the project's checked-out branches live. A commit opens to its detail and id.",
    props: {
      commits: p.any("Rows, or the text of git log --all --date-order --pretty=format:'%H%x09%P%x09%an%x09%aI%x09%D%x09%s'. Omit for this project", { shape: "{sha, parents: [sha], subject, author?, at?, refs?: [\"HEAD -> main\", \"tag: v1\"]}[]" }),
      base: p.str("The branch others are measured against; default main or master"),
      limit: p.num("Commits shown before Show more", { def: 30 }),
      title: p.str("Caption"),
    },
    children: "none",
    example: `<Card title="Where the branches stand" icon="git-fork">
<GitGraph commits={[
  { sha: "9c1d2ab4", parents: ["7e40f13c"], subject: "Highlight matches in results", author: "Ada", at: "2026-11-06T15:20:00Z", refs: ["HEAD -> feature/search"] },
  { sha: "b27f6e01", parents: ["4d88c512", "c03a7be9"], subject: "Merge fix/empty-cart", author: "Lin", at: "2026-11-06T13:05:00Z", refs: ["main"] },
  { sha: "e5512f7a", parents: ["1fa09be3"], subject: "Try a sidebar layout", author: "Sam", at: "2026-11-06T11:40:00Z", refs: ["spike/sidebar"] },
  { sha: "7e40f13c", parents: ["4d88c512"], subject: "Add the search index", author: "Ada", at: "2026-11-06T10:12:00Z" },
  { sha: "c03a7be9", parents: ["4d88c512"], subject: "Fix the total on empty carts", author: "Lin", at: "2026-11-06T09:30:00Z" },
  { sha: "4d88c512", parents: ["1fa09be3"], subject: "Release 2.3.0", author: "Lin", at: "2026-11-05T17:00:00Z", refs: ["tag: v2.3.0"] },
  { sha: "1fa09be3", parents: ["88e1c0d5"], subject: "Faster cold start", author: "Sam", at: "2026-11-05T09:45:00Z" },
]} />
</Card>`,
    aliases: ["BranchGraph", "CommitGraph", "GitHistory", "Branches"],
    heavy: true,
  }),
  component({
    name: "ApiExplorer",
    group: "API",
    summary: "An API from its OpenAPI 3 or Swagger 2 document (JSON): endpoints by tag with a filter; each opens to its parameters, body, responses, schemas as a tree and an example curl to copy. It sends no requests.",
    props: {
      spec: p.any("load() of the openapi.json, or the document inline. YAML has to be converted to JSON first", { required: true }),
      open: p.str('Endpoint shown opened: "GET /pets", a path or an operationId'),
      filter: p.str("Starting filter text"),
      title: p.str("Caption; default the document's title"),
    },
    children: "none",
    example: `<Card title="Bookings API" icon="webhook">
<ApiExplorer open="POST /bookings" spec={{
  openapi: "3.1.0", info: { title: "Bookings", version: "2.4" }, servers: [{ url: "https://api.example.com/v2" }],
  security: [{ token: [] }],
  tags: [{ name: "Bookings", description: "Reserve and change stays" }, { name: "Rooms" }],
  paths: {
    "/bookings": {
      get: { tags: ["Bookings"], summary: "List bookings", parameters: [{ name: "status", in: "query", schema: { type: "string", enum: ["held", "confirmed", "canceled"] } }], responses: { 200: { description: "A page of bookings", content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/Booking" } } } } } } },
      post: { tags: ["Bookings"], summary: "Hold a room", requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/NewBooking" } } } }, responses: { 201: { description: "The held booking", content: { "application/json": { schema: { $ref: "#/components/schemas/Booking" } } } }, 409: { description: "The room is taken" } } },
    },
    "/bookings/{id}": { delete: { tags: ["Bookings"], summary: "Cancel a booking", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { 204: { description: "Canceled" } } } },
    "/rooms": { get: { tags: ["Rooms"], summary: "Find free rooms", parameters: [{ name: "from", in: "query", required: true, schema: { type: "string", format: "date" } }], responses: { 200: { description: "Free rooms" } } } },
  },
  components: {
    securitySchemes: { token: { type: "http", scheme: "bearer" } },
    schemas: {
      NewBooking: { type: "object", required: ["roomId", "from", "nights"], properties: { roomId: { type: "string", example: "rm_204" }, from: { type: "string", format: "date" }, nights: { type: "integer", minimum: 1, maximum: 28 }, note: { type: "string", maxLength: 200 } } },
      Booking: { allOf: [{ $ref: "#/components/schemas/NewBooking" }, { type: "object", required: ["id"], properties: { id: { type: "string" }, status: { type: "string", enum: ["held", "confirmed", "canceled"] } } }] },
    },
  },
}} />
</Card>`,
    aliases: ["OpenApi", "Swagger", "ApiDocs", "ApiReference", "Endpoints"],
    heavy: true,
  }),
];
