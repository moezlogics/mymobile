/**
 * Selling toggle — `product.metadata.for_sale` (admin "Selling" widget).
 *
 * Same rule as the PDP purchase controls (product-actions): a product is
 * sellable unless the flag is explicitly `false` / "false". Keeping cards,
 * cross-sells and Frequently-Bought-Together on the same rule means a
 * product never shows "Add to Cart" on one surface and not on another.
 */
export function isForSale(
  metadata: Record<string, unknown> | null | undefined
): boolean {
  const v = metadata?.for_sale
  return v !== false && v !== "false"
}
