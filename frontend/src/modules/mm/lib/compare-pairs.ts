/**
 * Hand-picked comparisons that get a static, indexable URL:
 *   /compare/{a}-vs-{b}/
 *
 * Only pairs listed here exist as pages; every other combination stays on
 * /compare/?d=a,b (noindex + blocked in robots.txt). Keep published pairs in
 * the list: removing one turns an indexed URL into a 404.
 */
export const COMPARE_PAIRS: [string, string][] = [
  ["redmi-note-15", "infinix-hot-70-pro"],
  ["infinix-hot-70-pro", "infinix-note-50-pro"],
  ["vivo-v70-lite", "infinix-hot-70-pro"],
  ["infinix-hot-70", "infinix-hot-50-pro"],
  ["infinix-hot-70", "samsung-galaxy-a08"],
  ["realme-c100i", "infinix-hot-70"],
  ["infinix-smart-20", "vivo-y04"],
  ["infinix-smart-20", "tecno-spark-20"],
  ["infinix-smart-20", "infinix-smart-10-plus"],
  ["vivo-v80-lite", "infinix-note-60-pro"],
  ["google-pixel-8", "google-pixel-8a"],
  ["google-pixel-6a", "google-pixel-7a"],
  ["google-pixel-7-pro", "google-pixel-8-pro"],
  ["google-pixel-6", "google-pixel-6a"],
  ["infinix-hot-50-pro-plus", "tecno-spark-20-pro-plus"],
  ["samsung-galaxy-a16", "infinix-hot-50-pro-plus"],
  ["infinix-note-50-pro", "tecno-camon-50-pro"],
  ["vivo-y05e", "realme-c100i"],
  ["realme-c100", "vivo-v70-lite"],
  ["infinix-hot-40-pro", "infinix-hot-50-pro"],
]

const pairPath = ([a, b]: [string, string]) => `/compare/${a}-vs-${b}/`

/** The curated pair for these two handles in its published order, if any. */
const findPair = (a: string, b: string) =>
  COMPARE_PAIRS.find(([x, y]) => (x === a && y === b) || (x === b && y === a))

/** Static URL for a curated pair, the ?d= tool URL for anything else. */
export function comparePath(a: string, b: string): string {
  const pair = findPair(a, b)
  return pair ? pairPath(pair) : `/compare/?d=${a},${b}`
}

/** "{a}-vs-{b}" → curated pair and its canonical path (null when not curated). */
export function resolvePairSlug(slug: string): { pair: [string, string]; path: string } | null {
  const parts = slug.toLowerCase().split("-vs-")
  if (parts.length !== 2) return null
  const pair = findPair(parts[0], parts[1])
  return pair ? { pair, path: pairPath(pair) } : null
}

/** Curated pairs whose phones are both in the published catalog. */
export function curatedPairs<T extends { handle: string }>(all: T[]): [T, T][] {
  const byHandle = new Map(all.map((d) => [d.handle, d]))
  return COMPARE_PAIRS.flatMap(([a, b]) => {
    const x = byHandle.get(a)
    const y = byHandle.get(b)
    return x && y ? [[x, y] as [T, T]] : []
  })
}
