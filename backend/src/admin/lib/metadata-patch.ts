/**
 * Save ONLY the given metadata keys, merged server-side into the current
 * row (POST /admin/metadata-patch). Use this from every admin widget
 * instead of POSTing a whole `metadata` object: a whole-object save
 * restores other widgets' stale values (content ↔ specs wiping each other).
 *
 * `null` / "" values remove the key. Returns the fresh full metadata.
 */
export type MetadataEntity =
  | "product"
  | "product_category"
  | "product_collection"
  | "customer"

export async function patchMetadata(
  entity: MetadataEntity,
  id: string,
  set: Record<string, any>,
  unset: string[] = []
): Promise<Record<string, any>> {
  const res = await fetch(`/admin/metadata-patch`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entity, id, set, unset }),
  })
  if (!res.ok) {
    let msg = `Save failed (${res.status})`
    try {
      const j = await res.json()
      msg = j?.message || msg
    } catch {
      /* not JSON */
    }
    throw new Error(msg)
  }
  const { metadata } = await res.json()
  return (metadata || {}) as Record<string, any>
}
