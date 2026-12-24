import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"

/**
 * POST /admin/metadata-patch
 *
 * Atomic, partial metadata update for admin widgets.
 *
 * Why: every admin widget (SEO/content, specs, selling, videos, FBT …)
 * used to load `metadata` once, then on save send that WHOLE snapshot back
 * with its own fields changed. Saving content and then specs made the
 * second save restore the first widget's OLD values — "content save karo
 * to specs ur jatay hain, specs save karo to content". This route only
 * touches the keys a widget actually owns, merged into the CURRENT row in
 * a single SQL statement, so widgets can never overwrite each other.
 *
 * Body: {
 *   entity: "product" | "product_category" | "product_collection" | "customer"
 *   id:     string
 *   set?:   Record<string, any>   // keys to write; null / "" → key removed
 *   unset?: string[]              // keys to remove
 * }
 * → { metadata }  (the full, fresh metadata after the patch)
 */

const ENTITIES: Record<string, { table: string; event: string }> = {
  product: { table: "product", event: "product.updated" },
  product_category: { table: "product_category", event: "product-category.updated" },
  product_collection: { table: "product_collection", event: "product-collection.updated" },
  customer: { table: "customer", event: "customer.updated" },
}

const MAX_BYTES = 2 * 1024 * 1024
const KEY_RE = /^[A-Za-z0-9_.:-]{1,100}$/

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = (req.body || {}) as {
    entity?: string
    id?: string
    set?: Record<string, any>
    unset?: string[]
  }
  const cfg = ENTITIES[String(body.entity || "")]
  const id = String(body.id || "").trim()
  if (!cfg || !id) {
    return res.status(400).json({ message: "entity and id are required" })
  }

  const set: Record<string, any> = {}
  const unset = new Set<string>()
  for (const k of Array.isArray(body.unset) ? body.unset : []) {
    if (typeof k === "string" && KEY_RE.test(k)) unset.add(k)
  }
  if (body.set && typeof body.set === "object" && !Array.isArray(body.set)) {
    for (const [k, v] of Object.entries(body.set)) {
      if (!KEY_RE.test(k)) {
        return res.status(400).json({ message: `Invalid metadata key: ${k}` })
      }
      if (v === undefined) continue
      if (v === null || (typeof v === "string" && v.trim() === "")) {
        unset.add(k)
      } else {
        set[k] = v
        unset.delete(k)
      }
    }
  }
  if (!Object.keys(set).length && !unset.size) {
    return res.status(400).json({ message: "Nothing to update" })
  }

  const json = JSON.stringify(set)
  if (Buffer.byteLength(json, "utf8") > MAX_BYTES) {
    return res.status(413).json({ message: "Metadata patch too large" })
  }

  const pg: any = req.scope.resolve("__pg_connection__")
  // One statement: merge into the row as it is NOW (not as the widget saw
  // it at page load), drop removed keys, bump updated_at (sitemap lastmod).
  const result = await pg.raw(
    `UPDATE "${cfg.table}"
        SET metadata = (COALESCE(metadata, '{}'::jsonb) || ?::jsonb) - ?::text[],
            updated_at = now()
      WHERE id = ? AND deleted_at IS NULL
  RETURNING metadata`,
    [json, Array.from(unset), id]
  )
  const row = result?.rows?.[0]
  if (!row) {
    return res.status(404).json({ message: `${body.entity} ${id} not found` })
  }

  // Same event Medusa emits on a normal edit → storefront revalidation,
  // auto-push, etc. keep working. Never fail the save because of it.
  try {
    const eventBus = req.scope.resolve(Modules.EVENT_BUS) as any
    await eventBus.emit({ name: cfg.event, data: { id } })
  } catch (e: any) {
    req.scope.resolve("logger").warn(`[metadata-patch] emit failed: ${e?.message || e}`)
  }

  return res.json({ metadata: row.metadata || {} })
}
