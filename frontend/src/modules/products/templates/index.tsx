import React, { Suspense } from "react"

import ImageGalleryBridge from "@modules/products/components/image-gallery/gallery-bridge"
import ProductLcpImage from "@modules/products/components/product-lcp-image"
import ProductActions from "@modules/products/components/product-actions"
import ProductOnboardingCta from "@modules/products/components/product-onboarding-cta"
import ProductTabs from "@modules/products/components/product-tabs"
import ProductPreview from "@modules/products/components/product-preview"
import ProductInfo from "@modules/products/templates/product-info"
import { listProducts } from "@lib/data/products"
import { getSimilarBudgetProducts, getSimilarSpecsProducts, getSameBrandProducts } from "@lib/util/product"
import { notFound } from "next/navigation"
import { HttpTypes } from "@medusajs/types"
import { getBaseURL } from "@lib/util/env"
import { getProductReviewStats, getProductReviewsForJsonLd } from "@lib/data/reviews"
import { getBrandForProduct, getBrandByHandle } from "@lib/data/brands"
import { buildAltMap } from "@lib/data/cdn-meta"
import { buildSpecMap } from "@lib/util/spec-groups"
import { getPreorderState } from "@lib/util/preorder"
import { getProductPrice } from "@lib/util/get-product-price"
import { getProductPath } from "@lib/util/product"
import { canonicalUrl } from "@lib/util/seo-url"
import { isForSale } from "@lib/util/for-sale"

import LazyGoogleAd from "@modules/common/components/google-ad/lazy-google-ad"
import dynamic from "next/dynamic"

const FrequentlyBoughtTogether = dynamic(
  () => import("@modules/products/components/frequently-bought-together")
)
import { slimProductForClient } from "@lib/util/slim-product"
import ProductDescriptionTabs from "@modules/products/components/product-description-tabs"
import ProsCons from "@modules/products/components/pros-cons"
import ProductViewTracker from "@modules/analytics/product-view-tracker"
import BundleCard from "@modules/products/components/bundle-card"
import PreorderBanner from "@modules/products/components/preorder-banner"
import { getBundlesForProduct } from "@lib/data/bundles"
import { getFirstResolvedTemplate } from "@lib/data/spec-templates"
import { getSiteSettings, resolveProductCardAspectClass } from "@lib/data/site-settings"

type ProductTemplateProps = {
  product: HttpTypes.StoreProduct
  region: HttpTypes.StoreRegion
  countryCode: string
  images: HttpTypes.StoreProductImage[]
}

function variantInStock(v: any): boolean {
  if (v?.allow_backorder) return true
  if (v?.manage_inventory === false) return true
  return typeof v?.inventory_quantity === "number" && v.inventory_quantity > 0
}

/**
 * Schema.org availability — only claims InStock when it is actually true.
 * A product switched off for online sale (metadata.for_sale = false) is a
 * price/spec listing, not a stock claim, so availability is omitted
 * entirely rather than asserting InStock (or a false OutOfStock).
 */
function resolveAvailability(
  product: HttpTypes.StoreProduct,
  variant?: any
): string | undefined {
  // Pre-order takes precedence — once the admin flips
  // `metadata.preorder_open` on (and `launch_date` is in the future),
  // surface a PreOrder availability to Google instead of OutOfStock.
  const pre = getPreorderState(product.metadata)
  if (pre.isPreorder) return "https://schema.org/PreOrder"
  if (!isForSale(product.metadata as any)) return undefined

  const available = variant
    ? variantInStock(variant)
    : (product.variants ?? []).some(variantInStock)
  return available
    ? "https://schema.org/InStock"
    : "https://schema.org/OutOfStock"
}

/** New / Used / Refurbished from the variant's title or option values. */
function resolveCondition(variant?: any): string {
  const text = [
    variant?.title,
    ...((variant?.options ?? []) as any[]).map((o) => o?.value),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
  if (/refurb/.test(text)) return "https://schema.org/RefurbishedCondition"
  if (/\bused\b|second[\s-]?hand|open[\s-]?box/.test(text))
    return "https://schema.org/UsedCondition"
  return "https://schema.org/NewCondition"
}

/**
 * Parse video entries from product.metadata.videos.
 *
 * Supports two formats:
 *   1. Array of objects: [{ url: "https://...", poster: "https://..." }]
 *   2. Array of strings: ["https://cdn.example.com/video.mp4"]
 *   3. Comma-separated string: "https://a.mp4, https://b.mp4"
 */
function parseProductVideos(
  raw: any
): { url: string; poster?: string }[] | undefined {
  if (!raw) return undefined

  // Already an array
  if (Array.isArray(raw)) {
    return raw
      .map((item: any) => {
        if (typeof item === "string" && item.trim()) {
          return { url: item.trim() }
        }
        if (item && typeof item === "object" && item.url) {
          return { url: item.url, poster: item.poster || undefined }
        }
        return null
      })
      .filter(Boolean) as { url: string; poster?: string }[]
  }

  // JSON string
  if (typeof raw === "string") {
    const trimmed = raw.trim()
    // Try JSON parse
    if (trimmed.startsWith("[")) {
      try {
        return parseProductVideos(JSON.parse(trimmed))
      } catch {}
    }
    // Comma-separated URLs
    return trimmed
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean)
      .map((url) => ({ url }))
  }

  return undefined
}

const ProductTemplate = async ({
  product,
  region,
  countryCode,
  images,
}: ProductTemplateProps) => {
  if (!product || !product.id) {
    return notFound()
  }

  const firstVariantPrice =
    product.variants?.[0]?.calculated_price?.calculated_amount
  const currency =
    product.variants?.[0]?.calculated_price?.currency_code ||
    region.currency_code

  const primaryCategory = product.categories?.[0]

  const [stats, brand, reviews, bundles, altMap, specTemplateResult, settings, allProductsResult] =
    await Promise.all([
      getProductReviewStats(product.id).catch(() => null),
      getBrandForProduct(product.id).catch(() => null),
      getProductReviewsForJsonLd(product.id, 10).catch(() => []),
      getBundlesForProduct(
        product.id,
        currency || region.currency_code,
        region.id
      ).catch(() => []),
      // Resolve CDN-generated alt text for every product image so each
      // gallery <img> carries a real description instead of "Product image 1"
      buildAltMap(
        (images || []).filter((i) => !!i?.url) as Array<{ url: string }>,
        product.title || "Product image"
      ).catch(() => ({} as Record<string, string>)),
      // Resolve the spec template for the product's first category
      // that has one (walking parent chains server-side). Falls back
      // to `null` when no category in the product's category list
      // has a template configured â€” the storefront then uses the
      // heuristic spec grouping (back-compat with legacy products).
      getFirstResolvedTemplate(
        (product.categories || []).map((c: any) => c?.id)
      ).catch(() => ({ template: null, source_name: null })),
      getSiteSettings().catch(() => ({})),
      listProducts({
        queryParams: {
          limit: 24,
          ...(primaryCategory?.id ? { category_id: [primaryCategory.id] } : {}),
        } as any,
        countryCode,
      }).catch(() => ({ response: { products: [] } })),
    ])

  const aspectRatioClass = resolveProductCardAspectClass(settings || {})

  // ONE slim copy of the product for ALL client components. Passing the
  // full product (with 11KB+ rich descriptions in metadata) to
  // ProductActions/ProductTabs serialized it 3Ã— into the flight payload â€”
  // measured ~42KB of duplicate JSON on every PDP response. Sharing the
  // same object reference also lets React dedupe it across the mobile +
  // desktop layout instances.
  const clientProduct = slimProductForClient(product)

  // ?v_id=â€¦ narrows the gallery to a variant's images CLIENT-side (an ISR
  // page cannot read the query string server-side).
  const variantImageIds: Record<string, string[]> = {}
  for (const v of product.variants ?? []) {
    const ids = ((v as any).images ?? [])
      .map((i: any) => i?.id)
      .filter(Boolean)
    if (ids.length > 0) variantImageIds[v.id] = ids
  }

  const whatsappNumber = (settings as any).whatsapp_number?.trim() || undefined
  const whatsappBuyNowEnabled =
    (settings as any).whatsapp_buy_now_enabled !== "false"

  const galleryVideos = parseProductVideos((product.metadata as any)?.videos)
  const galleryAltFallback = product.title || "Product image"
  const lcpImageUrl =
    (images || []).find((i) => !!i?.url)?.url || product.thumbnail || null
  const lcpImageAlt =
    (lcpImageUrl && altMap?.[lcpImageUrl]) || galleryAltFallback

  const galleryFallback = lcpImageUrl ? (
    <ProductLcpImage
      src={lcpImageUrl}
      alt={lcpImageAlt}
      aspectRatioClass={aspectRatioClass}
    />
  ) : (
    <div
      className={`${aspectRatioClass} w-full bg-surface rounded-[var(--radius-card)]`}
      aria-hidden
    />
  )

  // Server-rendered stand-in for the (client) buy box: keeps the price in
  // the initial HTML for crawlers while ProductActions hydrates.
  const cheapest = getProductPrice({ product }).cheapestPrice
  const actionsFallback = (
    <div className="min-h-[120px]">
      {cheapest?.calculated_price && (
        <p className="text-[26px] font-extrabold text-black">
          {cheapest.calculated_price}
        </p>
      )}
    </div>
  )

  const makeGalleryNode = (withPriority: boolean) => (
    <Suspense fallback={galleryFallback}>
      <ImageGalleryBridge
        images={images}
        videos={galleryVideos}
        altMap={altMap}
        altFallback={galleryAltFallback}
        aspectRatioClass={aspectRatioClass}
        variantImageIds={variantImageIds}
        priority={withPriority}
      />
    </Suspense>
  )

  let allProducts: any[] = allProductsResult.response.products || []

  // Fallback: if category has very few products, fetch from general store to ensure recommendations are rendered (cap at 24 to keep TTFB fast)
  if (allProducts.length < 5) {
    const backupResult = await listProducts({
      queryParams: { limit: 24 } as any,
      countryCode,
    }).catch(() => ({ response: { products: [] } }))
    const backupProducts = backupResult.response.products || []
    const seen = new Set(allProducts.map((p) => p.id))
    for (const p of backupProducts) {
      if (!seen.has(p.id)) {
        allProducts.push(p)
      }
    }
  }

  const similarBudget = getSimilarBudgetProducts(product, allProducts, 6)
  const similarSpecs = getSimilarSpecsProducts(product, allProducts, 6)

  const brandHandle = (brand?.handle || product.metadata?.brand) as string | undefined
  let brandProducts: any[] = []
  if (brandHandle) {
    try {
      const brandData = await getBrandByHandle(brandHandle).catch(() => null)
      if (brandData && brandData.product_ids?.length > 0) {
        const targetIds = brandData.product_ids.filter((id) => id !== product.id).slice(0, 6)
        if (targetIds.length > 0) {
          const brandProductsResult = await listProducts({
            queryParams: {
              id: targetIds,
              limit: targetIds.length,
            } as any,
            countryCode,
          }).catch(() => null)
          brandProducts = brandProductsResult?.response?.products || []
        }
      }
    } catch (e) {
      console.error("Failed to fetch brand products dynamically:", e)
    }
  }

  const sameBrand = brandProducts.length > 0
    ? brandProducts
    : getSameBrandProducts(product, allProducts, brandHandle, 6)

  const renderInlineSection = (title: string, productsList: any[]) => {
    if (!productsList || productsList.length === 0) return null

    return (
      <div className="flex flex-col gap-1.5 md:gap-3 my-1.5 md:my-4 related-products-section">
        <div className="flex items-center gap-2 border-b border-line pb-1 md:pb-1.5">
          <h4 className="text-[12.5px] md:text-[13px] font-extrabold text-primary uppercase tracking-wider">
            {title}
          </h4>
        </div>
        <ul className="grid grid-cols-4 small:grid-cols-6 medium:grid-cols-8 gap-2 md:gap-4">
          {productsList.map((p, index) => (
            <li key={p.id} className={index >= 4 ? "hidden medium:block" : ""}>
              <ProductPreview region={region} product={p} aspectClass={aspectRatioClass} />
            </li>
          ))}
        </ul>
      </div>
    )
  }

  // First variant carries the canonical SKU / barcode / dimensions.
  // Medusa exposes weight (g), length / width / height (cm) natively
  // on variants â€” we map them into the GS1-style schema fields.
  const v0: any = product.variants?.[0] || {}
  const meta: any = product.metadata || {}

  // GTIN / MPN â€” Merchant Center scoring depends heavily on these.
  // Accept them from metadata (`gtin`, `gtin13`, `mpn`) and fall back
  // to the variant `barcode` field for the GTIN (most common in our
  // admin workflow).
  const gtin: string | undefined =
    meta.gtin13 || meta.gtin || v0.barcode || undefined
  const mpn: string | undefined = meta.mpn || meta.model || undefined

  // Schema.org dimensions use QuantitativeValue with unitCode UN/CEFACT
  // codes: KGM = kg, CMT = cm. Convert gramsâ†’kg for weight.
  const dim = (raw: any, unitCode: string) => {
    const n = typeof raw === "number" ? raw : parseFloat(raw)
    if (!Number.isFinite(n) || n <= 0) return undefined
    return { "@type": "QuantitativeValue", value: n, unitCode }
  }
  const weight = v0.weight ? dim(v0.weight / 1000, "KGM") : undefined
  const width = dim(v0.width, "CMT")
  const height = dim(v0.height, "CMT")
  const depth = dim(v0.length, "CMT")

  // Optional warranty (months) â€” expressed as WarrantyPromise.
  const warrantyMonths = (() => {
    const m =
      meta.warranty_months ??
      (typeof meta.specs?.warranty_months !== "undefined"
        ? meta.specs.warranty_months
        : undefined)
    const n = typeof m === "number" ? m : parseInt(String(m || ""), 10)
    return Number.isFinite(n) && n > 0 ? n : undefined
  })()

  const productUrl = canonicalUrl(getProductPath(product, brand))
  const sellerRef = { "@id": `${getBaseURL()}/#organization` }

  // Try to find a valid price from the cheapest variant or metadata specs.
  const cheapestPriceObj = getProductPrice({ product }).cheapestPrice
  const cheapestPriceAmount = cheapestPriceObj?.calculated_price_number

  const metadataPriceRaw = (product.metadata as any)?.specs?.price_rs
  const parsedMetadataPrice = (() => {
    if (!metadataPriceRaw) return undefined
    // Extract numbers from string, e.g., "Rs. 85,000" -> 85000
    const num = parseFloat(String(metadataPriceRaw).replace(/[^0-9.]/g, ""))
    return Number.isFinite(num) && num > 0 ? num : undefined
  })()

  const resolvedPrice = firstVariantPrice || cheapestPriceAmount || parsedMetadataPrice

  // Offer block â€” enriched with seller, priceValidUntil, return
  // policy, and shipping details so Merchant Center can render the
  // product without a feed.
  const priceValidUntil = (() => {
    // Use launch_date when in pre-order; otherwise project a 1-year
    // window from today so Google doesn't flag the price as stale.
    const pre = getPreorderState(product.metadata)
    if (pre.isPreorder && pre.launchDate) return pre.launchDate.toISOString()
    const d = new Date()
    d.setFullYear(d.getFullYear() + 1)
    return d.toISOString().slice(0, 10)
  })()

  const offer: Record<string, any> | undefined = resolvedPrice
    ? {
        "@type": "Offer",
        priceCurrency: (currency || "usd").toUpperCase(),
        price: resolvedPrice,
        url: productUrl,
        availability: resolveAvailability(product),
        itemCondition: resolveCondition(product.variants?.[0]),
        priceValidUntil,
        seller: sellerRef,
        // 7-day easy returns â€” mirrors the TrustBadges promise.
        hasMerchantReturnPolicy: {
          "@type": "MerchantReturnPolicy",
          applicableCountry: "PK",
          returnPolicyCategory:
            "https://schema.org/MerchantReturnFiniteReturnWindow",
          merchantReturnDays: 7,
          returnMethod: "https://schema.org/ReturnByMail",
          returnFees: "https://schema.org/FreeReturn",
        },
        // Free shipping over Rs. 3,000 â€” mirrors the active TrustBadge.
        shippingDetails: {
          "@type": "OfferShippingDetails",
          shippingRate: {
            "@type": "MonetaryAmount",
            value: 0,
            currency: (currency || "PKR").toUpperCase(),
          },
          shippingDestination: {
            "@type": "DefinedRegion",
            addressCountry: "PK",
          },
          deliveryTime: {
            "@type": "ShippingDeliveryTime",
            handlingTime: {
              "@type": "QuantitativeValue",
              minValue: 0,
              maxValue: 1,
              unitCode: "DAY",
            },
            transitTime: {
              "@type": "QuantitativeValue",
              minValue: 2,
              maxValue: 5,
              unitCode: "DAY",
            },
          },
        },
      }
    : undefined

  const ldjson: Record<string, any> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    description: product.description || product.subtitle || undefined,
    image: images?.map((i) => i.url).filter(Boolean) || [],
    sku: v0.sku || undefined,
    ...(gtin && { gtin13: gtin, gtin }),
    ...(mpn && { mpn }),
    ...(meta.model && { model: meta.model }),
    ...(meta.color && { color: meta.color }),
    ...(meta.material && { material: meta.material }),
    ...(weight && { weight }),
    ...(width && { width }),
    ...(height && { height }),
    ...(depth && { depth }),
    ...(meta.google_product_category && {
      category: meta.google_product_category,
    }),
    ...(warrantyMonths && {
      hasWarrantyPromise: {
        "@type": "WarrantyPromise",
        durationOfWarranty: {
          "@type": "QuantitativeValue",
          value: warrantyMonths,
          unitCode: "MON",
        },
        warrantyScope: "https://schema.org/PartsAndLaborWarranty",
      },
    }),
    brand: brand
      ? { "@type": "Brand", name: brand.name }
      : product.collection?.title
      ? { "@type": "Brand", name: product.collection.title }
      : undefined,
    offers: (() => {
      // One Offer per priced variant (e.g. PTA / Non-PTA, storage sizes,
      // New / Used) so each gets its own price, condition and stock —
      // instead of a single offer that blends them.
      const variants = (product.variants ?? []) as any[]
      if (!offer || variants.length < 2) return offer
      const perVariant = variants
        .map((v) => {
          const amount = v?.calculated_price?.calculated_amount
          if (typeof amount !== "number" || amount <= 0) return null
          const o: Record<string, any> = {
            ...offer,
            name: v.title || undefined,
            sku: v.sku || undefined,
            price: amount,
            availability: resolveAvailability(product, v),
            itemCondition: resolveCondition(v),
          }
          if (!o.availability) delete o.availability
          return o
        })
        .filter(Boolean)
      return perVariant.length > 1 ? perVariant : offer
    })(),
    mainEntityOfPage: {
      "@type": "WebPage",
      "@id": productUrl,
      ...(product.created_at && { datePublished: new Date(product.created_at).toISOString() }),
      ...(product.updated_at && { dateModified: new Date(product.updated_at).toISOString() }),
    },
  }

  // additionalProperty â€” surfaces structured specs to Google Shopping
  // and Merchant Listings, which display them as bullet rows on the
  // search result snippet. Maps directly from metadata.specs.
  const specMap = buildSpecMap((product.metadata as any)?.specs)
  const specEntries = Object.values(specMap)
  if (specEntries.length > 0) {
    ldjson.additionalProperty = specEntries.map((s) => ({
      "@type": "PropertyValue",
      name: s.label,
      value: s.value,
    }))
  }

  // Pre-order release date â€” Google honours `releaseDate` for
  // PreOrder availability so the badge can show "Available from".
  // `priceValidUntil` was already aligned to the launch date above.
  const preorder = getPreorderState(product.metadata)
  if (preorder.isPreorder && preorder.launchDate) {
    ldjson.releaseDate = preorder.launchDate.toISOString()
  }

  // Ratings/reviews are emitted ONLY when they are REAL. Google's rich-
  // result requirement ("offers, review, OR aggregateRating") is already
  // satisfied by `offers` above, so we do NOT fabricate a rating/review
  // when none exist â€” fake/self-serving reviews violate Google's policy
  // and risk a structured-data manual action.
  if (stats && stats.reviewCount > 0) {
    ldjson.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: stats.averageRating.toFixed(1),
      reviewCount: stats.reviewCount,
      bestRating: "5",
      worstRating: "1",
    }
  }

  // Per-review entries for rich snippets â€” only when real reviews exist.
  if (reviews && reviews.length > 0) {
    ldjson.review = reviews.map((r) => {
      const customerName = r.customer?.first_name
        ? `${r.customer.first_name} ${r.customer.last_name || ""}`.trim()
        : null
      const authorName = customerName || r.guest_name || "Anonymous"
      return {
        "@type": "Review",
        reviewRating: {
          "@type": "Rating",
          ratingValue: r.rating,
          bestRating: "5",
          worstRating: "1",
        },
        author: { "@type": "Person", name: authorName },
        reviewBody: r.content,
        datePublished: r.created_at,
      }
    })
  }

  return (
    <>
      {lcpImageUrl && (() => {
        // Build the same srcset the <ProductLcpImage> component uses so the
        // browser treats the preloaded resource as the SAME as the <img>'s
        // src â€” otherwise it fetches them as two separate resources (one for
        // the preload, one for the img). imagesrcset + imagesizes is the
        // correct way to preload responsive images per web.dev/preload-critical-assets.
        const isOptimizable =
          !lcpImageUrl.startsWith("data:") &&
          (lcpImageUrl.startsWith("/") ||
            lcpImageUrl.startsWith("https://cdn.mymobile.pk") ||
            lcpImageUrl.startsWith("http://localhost"))

        const imgSrcSet = isOptimizable
          ? [640, 828, 1080]
              .map((w) => {
                const p = new URLSearchParams({ url: lcpImageUrl, w: String(w), q: "75" })
                return `/_next/image?${p.toString()} ${w}w`
              })
              .join(", ")
          : undefined

        return (
          <link
            rel="preload"
            as="image"
            href={lcpImageUrl}
            // @ts-expect-error â€” imagesrcset / imagesizes are valid but not yet in React's types
            imagesrcset={imgSrcSet}
            imagesizes="(min-width: 1024px) 40vw, 50vw"
            fetchPriority="high"
          />
        )
      })()}

      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(ldjson) }}
      />

      <ProductViewTracker
        productId={product.id}
        productTitle={product.title || ""}
        category={product.categories?.[0]?.name}
        price={firstVariantPrice ?? undefined}
        currency={currency}
      />

      {/* Top breadcrumb â€” always rendered above the gallery so the user
          sees the path even before the page settles. */}
      <div className="container-anvogue pt-2 md:pt-4">
        <ProductInfo product={product} mode="top" />
      </div>

      <div
        className="container-anvogue pt-1 pb-4 md:py-4"
        data-testid="product-container"
      >
        {/* Mobile Layout (lg:hidden) */}
        <div className="lg:hidden">
          {/* Title Row */}
          <div className="mb-1.5">
            <ProductInfo product={product} mode="title-only" />
          </div>

          {/* 50/50 Side-by-Side Gallery & Specs */}
          <div className="grid grid-cols-2 gap-1.5 mb-2 items-start">
            <div className="min-w-0">
              {makeGalleryNode(true)}
              <ProductInfo product={product} mode="brand-only" />
            </div>
            <div className="min-w-0 flex flex-col gap-2">
              <ProductInfo product={product} mode="specs-only" />
            </div>
          </div>

          {/* Mobile Actions Stack */}
          <div className="flex flex-col gap-3.5 mb-6">
            <PreorderBanner metadata={clientProduct.metadata} />
            <ProductOnboardingCta />
            {/* useSearchParams() inside → own Suspense boundary so the rest of
                the page stays server-rendered (ISR) and status codes stay exact. */}
            <Suspense fallback={actionsFallback}>
              <ProductActions
                product={clientProduct}
                region={region}
                whatsappNumber={whatsappNumber}
                whatsappBuyNowEnabled={whatsappBuyNowEnabled}
              />
            </Suspense>
            {bundles && bundles.length > 0 && (
              <BundleCard bundles={bundles} />
            )}
            <ProductTabs product={clientProduct} />
          </div>
        </div>

        {/* Desktop Layout (hidden lg:grid)

            The gallery column is CAPPED, not fractional. A fractional
            column inherits the container width, and this store's theme
            sets --container-width to 100%, so on a 1920px monitor the
            gallery grew to ~900px — a phone photo rendered nearly a metre
            tall, which is what made the page look wrong on desktop while
            being fine on mobile. 430px is about as large as a phone render
            stays meaningful; the info column takes whatever is left, so
            the layout now looks the same at 1024px and at 2560px. */}
        {/* Gallery no longer gets the larger share. A phone photo gains
            nothing past a certain size, and on a wide/full-width
            container the old 1.15fr column blew the image up to ~1000px
            while the buy box sat cramped beside it. Giving the info
            column the edge keeps the image at a natural size and puts
            price/CTA/specs — what the shopper actually reads — in more
            room. */}
        <div className="hidden lg:grid lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] gap-3 lg:gap-6 lg:items-start lg:max-w-[1040px]">
          {/* Gallery â€” left column */}
          <div className="w-full">
            {makeGalleryNode(false)}
          </div>

          {/* Info / actions â€” right column */}
          <div className="w-full">
            <div className="flex flex-col gap-3.5 lg:sticky lg:top-20 self-start">
              {/* Desktop only: title + featured specs in right column */}
              <ProductInfo product={product} mode="main" />

              {/* Pre-order banner â€” self-renders nothing unless
                  metadata.preorder_open is set and launch_date is in
                  the future. Placed above the CTA so the countdown
                  reads naturally before the price/buttons. */}
              <PreorderBanner metadata={clientProduct.metadata} />

              <ProductOnboardingCta />

              <Suspense fallback={actionsFallback}>
                <ProductActions
                  product={clientProduct}
                  region={region}
                  whatsappNumber={whatsappNumber}
                  whatsappBuyNowEnabled={whatsappBuyNowEnabled}
                />
              </Suspense>

              {bundles && bundles.length > 0 && (
                <BundleCard bundles={bundles} />
              )}

              <ProductTabs product={clientProduct} />
            </div>
          </div>
        </div>
      </div>

      {/* AdSense slot between main product view and description */}
      <div className="container-anvogue my-4 md:my-6">
        <LazyGoogleAd />
      </div>

      {/* Pros & Cons (mymobile.pk device content) */}
      <div className="container-anvogue my-6 md:my-8">
        <ProsCons metadata={product.metadata as any} title={product.title} />
      </div>

      {/* Description + Reviews — sequential layout with sticky nav */}
      <div id="reviews" className="container-anvogue my-6 md:my-10 scroll-mt-16">
        <ProductDescriptionTabs
          richDescription={(product.metadata as any)?.rich_description || null}
          richDescriptionEn={(product.metadata as any)?.rich_description_en || null}
          richDescriptionUr={(product.metadata as any)?.rich_description_ur || null}
          plainDescription={product.description || product.subtitle || null}
          specs={{
            ...(product.metadata as any)?.specs,
            price_rs: (product.metadata as any)?.specs?.price_rs || getProductPrice({ product }).cheapestPrice?.calculated_price || undefined
          }}
          inTheBox={(product.metadata as any)?.in_the_box}
          reviewCount={stats?.reviewCount}
          template={specTemplateResult?.template ?? null}
          productId={product.id}
          productTitle={product.title}
          adSlot={<LazyGoogleAd />}
          similarBudgetSlot={renderInlineSection("Similar Price", similarBudget)}
          similarSpecsSlot={renderInlineSection("Similar Specs", similarSpecs)}
          sameBrandSlot={renderInlineSection(`More from ${brand?.name || "Brand"}`, sameBrand)}
        />
      </div>

      {/* Frequently Bought Together */}
      <Suspense fallback={null}>
        <FrequentlyBoughtTogether product={product} countryCode={countryCode} />
      </Suspense>

      {/* Bottom AdSense slot */}
      <div className="container-anvogue my-6 md:my-8">
        <LazyGoogleAd />
      </div>
    </>
  )
}

export default ProductTemplate
