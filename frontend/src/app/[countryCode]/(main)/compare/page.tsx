import { Metadata } from "next"
import { getSiteSettings } from "@lib/data/site-settings"
import { canonicalUrl } from "@lib/util/seo-url"
import { getMmSettings } from "@modules/mm/lib"
import { getAllDevices, getSpecTemplate } from "@modules/mm/lib/devices"
import { devicesBySlugs } from "@modules/mm/lib/compare"
import MmCompare from "@modules/mm/templates/compare"

/**
 * compare.php — /compare/?d=slug-a,slug-b (noindex,nofollow like PHP).
 * Reads the query string, so it renders per request.
 */
export const dynamic = "force-dynamic"

type Props = { searchParams: Promise<{ d?: string | string[]; h?: string | string[] }> }

const slugsFrom = (sp: { d?: any; h?: any }) =>
  String((Array.isArray(sp.d) ? sp.d.join(",") : sp.d) || (Array.isArray(sp.h) ? sp.h.join(",") : sp.h) || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)

export async function generateMetadata(props: Props): Promise<Metadata> {
  const [sp, s, all, { legacy }] = await Promise.all([props.searchParams, getSiteSettings(), getAllDevices(), getMmSettings()])
  const devices = devicesBySlugs(all, slugsFrom(sp), Number(legacy.compare_max) || 4)
  const names = devices.map((d) => d.title)
  return {
    title:
      devices.length >= 2
        ? `${names.slice(0, 3).join(" vs ")} — Full Comparison`
        : s.seo_compare_title?.trim() || `Compare Mobile Phones Side by Side | ${s.site_name || ""}`,
    description:
      devices.length >= 2
        ? `Compare ${names.join(" vs ")} — price, display, chipset, camera, battery and every other specification side by side.`
        : s.seo_compare_description?.trim() ||
          "Compare any two or more mobile phones side by side — prices, specifications and the exact differences highlighted.",
    alternates: { canonical: canonicalUrl("/compare/") },
    robots: { index: false, follow: false },
  }
}

export default async function ComparePage(props: Props) {
  const [sp, all, template, { legacy }] = await Promise.all([props.searchParams, getAllDevices(), getSpecTemplate(), getMmSettings()])
  const max = Number(legacy.compare_max) || 4
  return <MmCompare all={all} devices={devicesBySlugs(all, slugsFrom(sp), max)} template={template} max={max} />
}
