import { Metadata } from "next"
import { notFound, permanentRedirect } from "next/navigation"
import { ROBOTS_INDEX, canonicalUrl } from "@lib/util/seo-url"
import { getMmSettings } from "@modules/mm/lib"
import { getAllDevices, getSpecTemplate } from "@modules/mm/lib/devices"
import { devicesBySlugs } from "@modules/mm/lib/compare"
import { resolvePairSlug } from "@modules/mm/lib/compare-pairs"
import MmCompare from "@modules/mm/templates/compare"

/** /compare/{a}-vs-{b}/ — indexable page for a curated pair (compare-pairs.ts). */
export const revalidate = 300

type Props = { params: Promise<{ pair: string }> }

export async function generateStaticParams() {
  return []
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const resolved = resolvePairSlug((await props.params).pair)
  if (!resolved) return {}
  const devices = devicesBySlugs(await getAllDevices(), resolved.pair)
  if (devices.length < 2) return {}
  const name = devices.map((d) => d.title).join(" vs ")
  const title = `${name} — Price & Specs Comparison`
  const description = `Compare ${name} in Pakistan — price, display, chipset, camera, battery and every other specification side by side.`
  const url = canonicalUrl(resolved.path)
  const images = devices.map((d) => d.thumbnail).filter((u): u is string => !!u)
  return {
    title,
    description,
    alternates: { canonical: url },
    robots: ROBOTS_INDEX,
    openGraph: { title, description, url, type: "website", images },
    twitter: { card: "summary_large_image", title, description, images: images.slice(0, 1) },
  }
}

export default async function ComparePairPage(props: Props) {
  const { pair } = await props.params
  const resolved = resolvePairSlug(pair)
  if (!resolved) notFound()
  // b-vs-a → the published a-vs-b order
  if (`/compare/${pair}/` !== resolved.path) permanentRedirect(resolved.path)
  const [all, template, { legacy }] = await Promise.all([getAllDevices(), getSpecTemplate(), getMmSettings()])
  const devices = devicesBySlugs(all, resolved.pair)
  if (devices.length < 2) notFound()
  return <MmCompare all={all} devices={devices} template={template} max={Number(legacy.compare_max) || 4} isStatic />
}
