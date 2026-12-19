"use client"

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react"
import SpecSheet from "@modules/products/components/spec-sheet"
import { buildSpecGroups } from "@lib/util/spec-groups"
import {
  SpecTemplate,
  buildSpecGroupsFromTemplate,
} from "@lib/util/spec-template"
import dynamic from "next/dynamic"

/**
 * Split rich-description HTML into `parts` pieces at TOP-LEVEL block
 * boundaries only (after a closing </p>, </ul>, </h2>, </table> … at
 * nesting depth 0), so each piece is valid HTML on its own. Cut points are
 * spread evenly by length and preferably land just before a heading.
 * Returns fewer pieces when the text is too short to split.
 */
const BLOCK_TAGS = new Set([
  "p", "ul", "ol", "table", "blockquote", "figure", "h1", "h2", "h3",
  "h4", "h5", "h6", "div", "section", "pre", "hr",
])
const VOID_TAGS = new Set([
  "br", "img", "hr", "input", "meta", "link", "source", "wbr", "col", "area",
])
function splitHtmlBlocks(html: string, parts: number): string[] {
  if (parts <= 1) return [html]
  const boundaries: number[] = []
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/?)>/g
  let depth = 0
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(html))) {
    const closing = m[1] === "/"
    const name = m[2].toLowerCase()
    const selfClosing = m[3] === "/" || VOID_TAGS.has(name)
    if (selfClosing) {
      if (depth === 0 && name === "hr") boundaries.push(tagRe.lastIndex)
      continue
    }
    if (closing) {
      depth = Math.max(0, depth - 1)
      // Never cut right after a heading — it must stay with its text.
      if (depth === 0 && BLOCK_TAGS.has(name) && !/^h[1-6]$/.test(name))
        boundaries.push(tagRe.lastIndex)
    } else {
      depth++
    }
  }
  // Drop the final boundary (end of text) — nothing would follow it.
  const usable = boundaries.filter((b) => html.slice(b).trim().length > 0)
  if (usable.length === 0) return [html]

  const cuts: number[] = []
  for (let i = 1; i < parts; i++) {
    const target = (html.length * i) / parts
    // Prefer a boundary that is followed by a heading, near the target.
    let best = -1
    let bestScore = Infinity
    for (const b of usable) {
      if (cuts.length && b <= cuts[cuts.length - 1]) continue
      const beforeHeading = /^\s*<h[2-4]\b/i.test(html.slice(b, b + 20))
      const score = Math.abs(b - target) * (beforeHeading ? 0.6 : 1)
      if (score < bestScore) {
        bestScore = score
        best = b
      }
    }
    if (best > 0) cuts.push(best)
  }
  const out: string[] = []
  let prev = 0
  for (const c of cuts) {
    out.push(html.slice(prev, c))
    prev = c
  }
  out.push(html.slice(prev))
  return out.filter((x) => x.trim().length > 0)
}

const DynamicProductReviews = dynamic(() => import("@modules/products/components/product-reviews"), { ssr: false })

type Props = {
  /** Legacy single rich-description (back-compat). */
  richDescription?: string | null
  /** English rich description from `metadata.rich_description_en`. */
  richDescriptionEn?: string | null
  /** Urdu rich description from `metadata.rich_description_ur` (RTL). */
  richDescriptionUr?: string | null
  /** Plain-text fallback when no rich content is available. */
  plainDescription?: string | null
  /**
   * Raw `product.metadata.specs` JSON. When non-empty a
   * "Specifications" section appears.
   */
  specs?: any
  /**
   * Raw `product.metadata.in_the_box` (array or comma/newline separated
   * string). Rendered inside the Specifications section below the spec
   * table.
   */
  inTheBox?: any
  /** ProductReviews slot — passed as children to keep server/client clean. */
  reviewsSlot?: React.ReactNode
  productId?: string
  productTitle?: string
  /** Number to render in the Reviews nav badge. */
  reviewCount?: number
  /**
   * Optional spec template resolved from the product's primary
   * category (or its ancestors).
   */
  template?: SpecTemplate | null
  adSlot?: React.ReactNode
  similarBudgetSlot?: React.ReactNode
  similarSpecsSlot?: React.ReactNode
  sameBrandSlot?: React.ReactNode
}

type SectionKey = "specs" | "english" | "urdu" | "reviews"

/**
 * Sequential product detail sections with sticky navigation.
 *
 * All sections (Specifications, Description, اردو, Reviews) render
 * sequentially on one page. A sticky navigation bar at the top
 * highlights the current section and clicking a nav item smooth-scrolls
 * to that section.
 *
 * Uses IntersectionObserver to track which section is in view and
 * highlight the corresponding nav item.
 */
export default function ProductDescriptionTabs({
  richDescription,
  richDescriptionEn,
  richDescriptionUr,
  plainDescription,
  specs,
  inTheBox,
  reviewsSlot,
  reviewCount,
  template,
  adSlot,
  similarBudgetSlot,
  similarSpecsSlot,
  sameBrandSlot,
  productId,
  productTitle,
}: Props) {
  // Rich HTML descriptions (mymobile.pk import, admin editor) can also
  // arrive in `plainDescription` — treat those as rich HTML too.
  const englishHtml =
    (richDescriptionEn ?? richDescription)?.trim() ||
    (plainDescription && /<[a-z][\s\S]*>/i.test(plainDescription)
      ? plainDescription.trim()
      : null)
  const urduHtml = richDescriptionUr?.trim() || null
  const hasEnglish = !!(englishHtml || plainDescription)
  const hasUrdu = !!urduHtml

  // Related-phone rows (Similar Price / Similar Specs / More from Brand)
  // are woven INTO the description text — not between spec tables, which
  // used to scatter the specification sheet across the page.
  const relatedSlots = [similarBudgetSlot, similarSpecsSlot, sameBrandSlot].filter(
    Boolean
  ) as React.ReactNode[]
  const englishParts = useMemo(
    () =>
      englishHtml ? splitHtmlBlocks(englishHtml, relatedSlots.length + 1) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [englishHtml, relatedSlots.length]
  )
  // Slots that found no gap inside the text are shown after it.
  const leftoverSlots = englishHtml
    ? relatedSlots.slice(Math.max(0, englishParts.length - 1))
    : relatedSlots

  const specGroups = useMemo(
    () =>
      template
        ? buildSpecGroupsFromTemplate(specs, template)
        : buildSpecGroups(specs),
    [specs, template]
  )
  const hasInTheBox = useMemo(() => {
    if (!inTheBox) return false
    if (Array.isArray(inTheBox)) return inTheBox.length > 0
    if (typeof inTheBox === "string") return inTheBox.trim().length > 0
    return false
  }, [inTheBox])
  const hasSpecs = specGroups.length > 0 || hasInTheBox

  // Build list of visible sections
  const sections = useMemo(() => {
    const s: { key: SectionKey; label: string; lang?: string }[] = []
    if (hasSpecs) s.push({ key: "specs", label: "Specifications" })
    if (hasEnglish) s.push({ key: "english", label: "Description" })
    if (hasUrdu) s.push({ key: "urdu", label: "اردو", lang: "ur" })
    s.push({ key: "reviews", label: "Reviews" })
    return s
  }, [hasSpecs, hasEnglish, hasUrdu])

  const [activeSection, setActiveSection] = useState<SectionKey>(
    sections[0]?.key || "reviews"
  )
  const [headerHeight, setHeaderHeight] = useState(0)

  const navRef = useRef<HTMLDivElement>(null)
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const isScrollingRef = useRef(false)

  // Measure the sticky site header height so our nav sticks below it
  useEffect(() => {
    const header = document.getElementById("header")
    if (!header) return

    const measure = () => setHeaderHeight(header.offsetHeight)
    measure()

    const ro = new ResizeObserver(measure)
    ro.observe(header)
    return () => ro.disconnect()
  }, [])

  // Assign a ref to a section
  const setSectionRef = useCallback(
    (key: string) => (el: HTMLDivElement | null) => {
      sectionRefs.current[key] = el
    },
    []
  )

  // Total offset = header + nav bar
  const totalOffset = headerHeight + (navRef.current?.offsetHeight || 44)

  // Track active section via IntersectionObserver
  useEffect(() => {
    const observers: IntersectionObserver[] = []
    const visibleSections = new Map<string, number>()

    for (const section of sections) {
      const el = sectionRefs.current[section.key]
      if (!el) continue

      const observer = new IntersectionObserver(
        ([entry]) => {
          if (isScrollingRef.current) return

          if (entry.isIntersecting) {
            visibleSections.set(section.key, entry.intersectionRatio)
          } else {
            visibleSections.delete(section.key)
          }

          // Pick the section with highest intersection ratio, or fall
          // back to document order if ratios are equal
          if (visibleSections.size > 0) {
            let best: string | null = null
            let bestRatio = -1
            for (const s of sections) {
              const ratio = visibleSections.get(s.key)
              if (ratio !== undefined && ratio >= bestRatio) {
                // For equal ratios, prefer the first one in document order
                if (ratio > bestRatio || best === null) {
                  best = s.key
                  bestRatio = ratio
                }
              }
            }
            if (best) setActiveSection(best as SectionKey)
          }
        },
        {
          rootMargin: `-${totalOffset + 20}px 0px -60% 0px`,
          threshold: [0, 0.1, 0.25, 0.5],
        }
      )
      observer.observe(el)
      observers.push(observer)
    }

    return () => observers.forEach((o) => o.disconnect())
  }, [sections])

  // Handle hash-based navigation (#reviews, #spec-row-*)
  useEffect(() => {
    const handleHashChange = () => {
      if (window.location.hash === "#reviews") {
        scrollToSection("reviews")
      } else if (window.location.hash.startsWith("#spec-row-")) {
        const targetId = window.location.hash.substring(1)
        setTimeout(() => {
          const el = document.getElementById(targetId)
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "nearest" })
            el.classList.add("bg-primary/5")
            setTimeout(() => el.classList.remove("bg-primary/5"), 1500)
          }
        }, 120)
      }
    }

    if (
      window.location.hash === "#reviews" ||
      window.location.hash.startsWith("#spec-row-")
    ) {
      handleHashChange()
    }
    window.addEventListener("hashchange", handleHashChange)

    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement
      const link = target.closest('a[href="#reviews"]')
      if (link) {
        e.preventDefault()
        scrollToSection("reviews")
        return
      }

      const specLink = target.closest('a[href^="#spec-row-"]')
      if (specLink) {
        e.preventDefault()
        const href = specLink.getAttribute("href")
        const targetId = href ? href.substring(1) : ""
        setTimeout(() => {
          const el = document.getElementById(targetId)
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "nearest" })
            el.classList.add("bg-primary/5")
            setTimeout(() => el.classList.remove("bg-primary/5"), 1500)
          }
        }, 120)
      }
    }

    document.addEventListener("click", handleClick)
    return () => {
      window.removeEventListener("hashchange", handleHashChange)
      document.removeEventListener("click", handleClick)
    }
  }, [])

  const scrollToSection = (key: string) => {
    const el = sectionRefs.current[key]
    if (!el) return

    isScrollingRef.current = true
    setActiveSection(key as SectionKey)

    // Account for sticky header + sticky nav bar height
    const header = document.getElementById("header")
    const hHeight = header?.offsetHeight || 0
    const navHeight = navRef.current?.offsetHeight || 44
    const y = el.getBoundingClientRect().top + window.scrollY - hHeight - navHeight - 8

    window.scrollTo({ top: y, behavior: "smooth" })

    // Re-enable observer tracking after scroll settles
    setTimeout(() => {
      isScrollingRef.current = false
    }, 800)
  }

  const navBtnCls = (isActive: boolean) =>
    `relative px-4 py-2.5 text-[13.5px] whitespace-nowrap transition-colors ${
      isActive
        ? "text-black font-bold"
        : "text-black/70 hover:text-black font-medium"
    }`

  return (
    <div className="w-full">
      {/* Sticky navigation bar — sticks below the site header */}
      <div
        ref={navRef}
        className="sticky z-30 bg-white/95 backdrop-blur-sm border-b border-line shadow-[0_2px_8px_rgba(0,0,0,0.06)] transition-shadow duration-200"
        style={{ top: `${headerHeight}px` }}
        role="navigation"
        aria-label="Product sections"
      >
        <div
          className="flex items-center gap-0 overflow-x-auto"
          style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
        >
          {sections.map((s) => (
            <button
              key={s.key}
              onClick={() => scrollToSection(s.key)}
              className={navBtnCls(activeSection === s.key)}
              {...(s.lang ? { lang: s.lang } : {})}
            >
              {s.label}
              {s.key === "reviews" &&
                typeof reviewCount === "number" &&
                reviewCount > 0 && (
                  <span className="ml-1.5 inline-flex items-center justify-center h-[18px] min-w-[18px] px-1 rounded-full bg-primary/10 text-primary text-[10px] font-bold">
                    {reviewCount}
                  </span>
                )}
              {activeSection === s.key && (
                <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-black rounded-full" />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* All sections rendered sequentially */}
      <div className="flex flex-col">
        {/* Specifications */}
        {hasSpecs && (
          <div
            ref={setSectionRef("specs")}
            id="section-specs"
            className="pt-6 pb-8 scroll-mt-20"
          >
            <h2 className="text-[15px] md:text-base font-bold text-black mb-4 flex items-center gap-2">
              <i className="ph-bold ph-list-dashes text-primary text-[18px]" aria-hidden />
              Specifications
            </h2>
            <SpecSheet
              specs={specs}
              inTheBox={inTheBox}
              template={template}
              adSlot={adSlot}
            />
          </div>
        )}

        {/* Description — English */}
        {hasEnglish && (
          <div
            ref={setSectionRef("english")}
            id="section-description"
            className="pt-6 pb-8 border-t border-line/50 scroll-mt-20"
          >
            <h2 className="text-[15px] md:text-base font-bold text-black mb-4 flex items-center gap-2">
              <i className="ph-bold ph-article text-primary text-[18px]" aria-hidden />
              Description
            </h2>
            <div
              lang="en"
              className="prose prose-sm max-w-none text-ink/80 leading-relaxed prose-strong:font-semibold prose-headings:font-semibold"
            >
              {englishHtml ? (
                englishParts.map((part, i) => (
                  <React.Fragment key={i}>
                    <div dangerouslySetInnerHTML={{ __html: part }} />
                    {i < englishParts.length - 1 && relatedSlots[i] && (
                      <div className="not-prose my-4">{relatedSlots[i]}</div>
                    )}
                  </React.Fragment>
                ))
              ) : (
                <p className="whitespace-pre-line">{plainDescription}</p>
              )}
            </div>
            {leftoverSlots.length > 0 && (
              <div className="flex flex-col gap-2 mt-4">
                {leftoverSlots.map((slot, i) => (
                  <div key={i}>{slot}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* No description at all → related phones sit after the specs. */}
        {!hasEnglish && relatedSlots.length > 0 && (
          <div className="flex flex-col gap-2 pb-6">
            {relatedSlots.map((slot, i) => (
              <div key={i}>{slot}</div>
            ))}
          </div>
        )}

        {/* Description — Urdu */}
        {hasUrdu && (
          <div
            ref={setSectionRef("urdu")}
            id="section-urdu"
            className="pt-6 pb-8 border-t border-line/50 scroll-mt-20"
          >
            <h2
              className="text-[15px] md:text-base font-bold text-black mb-4 flex items-center gap-2"
              lang="ur"
              dir="rtl"
            >
              <i className="ph-bold ph-article text-primary text-[18px]" aria-hidden />
              اردو تفصیل
            </h2>
            <div
              lang="ur"
              dir="rtl"
              className="prose prose-sm max-w-none text-ink/80 leading-loose font-[400] text-right prose-strong:font-semibold prose-headings:font-semibold"
            >
              <div dangerouslySetInnerHTML={{ __html: urduHtml! }} />
            </div>
          </div>
        )}

        {/* Reviews */}
        <div
          ref={setSectionRef("reviews")}
          id="section-reviews"
          className="pt-6 pb-8 border-t border-line/50 scroll-mt-20"
        >
          <h2 className="text-[15px] md:text-base font-bold text-black mb-4 flex items-center gap-2">
            <i className="ph-bold ph-star text-primary text-[18px]" aria-hidden />
            Reviews
            {typeof reviewCount === "number" && reviewCount > 0 && (
              <span className="inline-flex items-center justify-center h-[22px] min-w-[22px] px-1.5 rounded-full bg-primary/10 text-primary text-[11px] font-bold">
                {reviewCount}
              </span>
            )}
          </h2>
          {reviewsSlot || (productId && (
            <DynamicProductReviews productId={productId} productTitle={productTitle} />
          ))}
        </div>
      </div>
    </div>
  )
}
