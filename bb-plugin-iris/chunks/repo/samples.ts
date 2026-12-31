// What DiffReview and GitGraph show in the gallery, where no thread exists to read. Marked as a sample on screen.

export const SAMPLE_DIFF = `diff --git a/src/cart.ts b/src/cart.ts
--- a/src/cart.ts
+++ b/src/cart.ts
@@ -12,7 +12,8 @@ export function total(cart: Cart): number {
   const subtotal = sum(cart.items);
-  const discount = cart.coupon ? subtotal * cart.coupon.rate : 0;
+  const rate = cart.coupon?.rate ?? 0;
+  const discount = Math.round(subtotal * rate);
   const shipping = shippingFor(cart);
   return subtotal - discount + shipping;
 }
`;

const at = (day: number, hour: number) => Date.UTC(2026, 10, day, hour);

export const SAMPLE_GRAPH = {
  branch: "feature/search",
  base: "main",
  commits: [
    { sha: "9c1d2ab", parents: ["7e40f13"], subject: "Highlight matches in results", author: "Ada", at: at(6, 15), refs: ["HEAD -> feature/search"] },
    { sha: "b27f6e0", parents: ["4d88c51"], subject: "Fix the cart total on empty carts", author: "Lin", at: at(6, 13), refs: ["main"] },
    { sha: "7e40f13", parents: ["4d88c51"], subject: "Add the search index", author: "Ada", at: at(6, 10), refs: [] },
    { sha: "4d88c51", parents: ["1fa09be"], subject: "Release 2.3.0", author: "Lin", at: at(5, 17), refs: ["tag: v2.3.0"] },
    { sha: "1fa09be", parents: [], subject: "Faster cold start", author: "Sam", at: at(5, 9), refs: [] },
  ],
};
