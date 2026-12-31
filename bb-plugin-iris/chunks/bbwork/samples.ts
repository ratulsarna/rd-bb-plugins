// What the bbwork components draw where no thread exists (bb's gallery, the website), marked as sample data there.
const now = Date.now();
const ago = (min: number) => now - min * 60_000;
const pr = (n: number) => `https://github.com/acme/shop/pull/${n}`;

export const samplePrs = {
  prs: [
    { number: 418, title: "Keep the cart after sign-in", url: pr(418), author: "rowan", state: "open", base: "main", head: "cart-merge", createdAt: ago(1500), updatedAt: ago(24), labels: ["checkout"], review: "review_required", mergeability: "mergeable", checks: { passed: 9, failed: 2, pending: 0, failing: [{ name: "e2e / checkout", url: "https://github.com/acme/shop/actions/runs/1" }, { name: "unit / cart", url: "https://github.com/acme/shop/actions/runs/2" }] } },
    { number: 415, title: "Faster product search", url: pr(415), author: "sam", state: "open", base: "main", head: "search-index", createdAt: ago(4400), updatedAt: ago(90), review: "approved", mergeability: "mergeable", checks: { passed: 11 } },
    { number: 419, title: "Show delivery dates in the order email", url: pr(419), author: "rowan", state: "open", base: "main", head: "delivery-dates", createdAt: ago(130), updatedAt: ago(12), review: "review_required", mergeability: "mergeable", checks: { passed: 11 } },
    { number: 420, title: "Try the new payment sheet", url: pr(420), author: "kit", state: "draft", base: "main", head: "payment-sheet", createdAt: ago(300), updatedAt: ago(40), mergeability: "mergeable", checks: { passed: 4, pending: 3, running: ["e2e", "build", "lint"] } },
    { number: 411, title: "Remove the old coupon table", url: pr(411), author: "sam", state: "merged", base: "main", head: "drop-coupons", createdAt: ago(7000), endedAt: ago(200), checks: { passed: 11 } },
  ],
  more: false,
  note: null,
};

export const sampleSince = {
  since: ago(170),
  basis: "last-visit",
  items: [
    { kind: "waiting", title: "Which regions get the new checkout first?", detail: "Checkout rollout", at: ago(38), threadId: "thr_sample1" },
    { kind: "waiting", title: "Run npm run migrate -- --env staging", detail: "Coupon cleanup", at: ago(12), threadId: "thr_sample2" },
    { kind: "failed", title: "Import supplier prices", at: ago(55), threadId: "thr_sample3" },
    { kind: "landed", title: "Keep the cart after sign-in", detail: "#418 by rowan", at: ago(20), href: pr(418) },
    { kind: "landed", title: "Faster product search", detail: "#415 by sam", at: ago(64), href: pr(415) },
    { kind: "landed", title: "Remove the old coupon table", detail: "#411 by sam", at: ago(118), href: pr(411) },
    { kind: "landed", title: "Pin the image resizer", detail: "#409 by kit", at: ago(140), href: pr(409) },
    { kind: "landed", title: "Sort sizes in the filter", detail: "#407 by rowan", at: ago(156), href: pr(407) },
    { kind: "finished", title: "Audit alt text on product pages", at: ago(70), threadId: "thr_sample4" },
    { kind: "running", title: "Rewrite the order emails", at: ago(26), threadId: "thr_sample5" },
  ],
  notes: [],
};

export const sampleInbox = [
  { kind: "question", title: "Which regions get the new checkout first?", threadId: "thr_sample1", threadTitle: "Checkout rollout", project: "Shop", since: ago(196) },
  { kind: "approval", title: "Run npm run migrate -- --env staging", threadId: "thr_sample2", threadTitle: "Coupon cleanup", project: "Shop", since: ago(47) },
  { kind: "plan", title: "Approve the plan", threadId: "thr_sample6", threadTitle: "Split the docs into guides", project: "Docs", since: ago(18) },
  { kind: "picker", title: "Pick a cover for the release notes", threadId: "thr_sample7", threadTitle: "Release notes", project: "Docs", since: ago(4) },
];
