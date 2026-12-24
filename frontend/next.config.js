const checkEnvVariables = require("./check-env-variables")

checkEnvVariables()

/**
 * Medusa Cloud-related environment variables
 */
const S3_HOSTNAME = process.env.MEDUSA_CLOUD_S3_HOSTNAME
const S3_PATHNAME = process.env.MEDUSA_CLOUD_S3_PATHNAME

/**
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  reactStrictMode: true,
  trailingSlash: true,
  // Don't advertise the framework (minor hardening) + keep gzip on origin.
  poweredByHeader: false,
  compress: true,
  // Tree-shake big "barrel" packages so importing one helper/icon doesn't
  // pull the whole library into the shared bundle (cuts unused JS).
  experimental: {
    // `inlineCss` was REMOVED on purpose (Jul 2026). Measured on the live
    // PDP it inlined ~204KB of CSS into <head> AND duplicated the same
    // ~201KB inside the RSC flight payload â€” ~405KB (48%) of every single
    // HTML response was CSS, re-downloaded on every page view with zero
    // browser caching. External stylesheets are cached once (immutable)
    // and served from Cloudflare, which is far cheaper than the saved
    // round-trip.
    // Client-side router cache. Without this (Next 15 default = 0s for
    // dynamic pages) EVERY navigation â€” even going BACK to a page you
    // just saw â€” re-renders on the server and shows the skeleton again.
    // With it, pages visited in the last N seconds are served instantly
    // from the in-browser cache, which is what makes navigation feel
    // like a native app. Prices/stock can be up to 60s stale during a
    // session â€” acceptable for this store.
    staleTimes: {
      dynamic: 60,
      static: 300,
    },
    // Route-specific CSS chunks instead of one big shared stylesheet â€” each
    // page only loads the CSS it actually needs (smaller, faster first
    // paint). Same setting our fast sister-site foodiespakistan uses.
    cssChunking: "strict",
    optimizePackageImports: [
      "lucide-react",
      "lodash",
      "@medusajs/icons",
      "@medusajs/ui",
      "@headlessui/react",
      "react-country-flag",
      "yet-another-react-lightbox",
    ],
  },
  logging: {
    fetches: {
      fullUrl: true,
    },
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    // Serve optimized images INLINE (display in browser) instead of Next's
    // default `attachment` â€” which forced a DOWNLOAD when an image was
    // opened in a new tab. Safe: we only optimize our own product images
    // from our own CDN, not arbitrary user uploads.
    contentDispositionType: "inline",
    // Allowed `quality` values for /_next/image. IMPORTANT: any `quality`
    // prop NOT in this list makes the optimizer return HTTP 400 â†’ a BROKEN
    // image (this exact footgun blanked the mobile PDP main image when a
    // component used q=80). Keep this permissive so no quality value can
    // break an image.
    qualities: [50, 60, 70, 75, 80, 85, 90, 95, 100],
    // WebP ONLY â€” AVIF dropped on purpose. This origin is a single VPS
    // that ALSO runs the backend + CDN, and Next resizes images on-demand
    // with sharp. AVIF encoding costs 5-10Ã— the CPU of WebP, so rapid
    // navigation (each PDP = gallery + thumbs + related + FBT images)
    // generated a burst of expensive AVIF jobs that saturated the CPU and
    // queued the actual SSR page renders behind them â€” the exact "stuck
    // skeleton after 6-7 pages, worst on PDP" symptom. WebP is ~smaller
    // than the JPEG/PNG source and decodes everywhere; the tiny size
    // difference vs AVIF is irrelevant once Cloudflare caches the result.
    formats: ["image/webp"],
    // Every <Image> with a `vw` sizes hint emits a srcset candidate for
    // EACH width in deviceSizes + imageSizes. Measured on the live home
    // page that came to 107KB of srcset attributes — 24% of the whole HTML
    // document — because 14 candidates were generated per image across 89
    // images. Trimming near-duplicate widths (750/1200, and the tiny
    // 16/48/96 steps) drops that to 9 candidates for no visible quality
    // change: the gaps that remain are within a normal DPR step. It also
    // means fewer distinct resize jobs on the origin and a higher CDN
    // hit-rate, since every extra width is another cold sharp encode.
    deviceSizes: [640, 828, 1080, 1920],
    imageSizes: [32, 64, 128, 256, 384],
    minimumCacheTTL: 60 * 60 * 24 * 30,
    remotePatterns: [
      // This store's production CDN â€” explicit so optimization works even
      // if NEXT_PUBLIC_CDN_URL isn't present at build time.
      { protocol: "https", hostname: "cdn.mymobile.pk" },
      { protocol: "https", hostname: "cdnlive.mymobile.pk" },
      // Legacy absolute image URLs that may survive in old content.
      { protocol: "https", hostname: "mymobile.pk" },
      {
        protocol: "http",
        hostname: "localhost",
      },
      {
        // Self-hosted CDN (development)
        protocol: "http",
        hostname: "localhost",
        port: "3061",
      },
      {
        protocol: "https",
        hostname: "medusa-public-images.s3.eu-west-1.amazonaws.com",
      },
      {
        protocol: "https",
        hostname: "medusa-server-testing.s3.amazonaws.com",
      },
      {
        protocol: "https",
        hostname: "medusa-server-testing.s3.us-east-1.amazonaws.com",
      },
      ...(S3_HOSTNAME && S3_PATHNAME
        ? [
            {
              protocol: "https",
              hostname: S3_HOSTNAME,
              pathname: S3_PATHNAME,
            },
          ]
        : []),
      // Self-hosted CDN (production) â€” add your CDN domain here
      ...(process.env.NEXT_PUBLIC_CDN_URL
        ? [
            {
              protocol: new URL(process.env.NEXT_PUBLIC_CDN_URL).protocol.replace(":", ""),
              hostname: new URL(process.env.NEXT_PUBLIC_CDN_URL).hostname,
            },
          ]
        : []),
    ],
    dangerouslyAllowSVG: true,
  },
  /**
   * The `/account/setup` onboarding wizard was retired in May 2026 in
   * favour of inline "finish your profile" nudges on the dashboard.
   * The page used to live at `src/app/[countryCode]/(main)/account/
   * @dashboard/setup/page.tsx`, but since it sat inside a parallel
   * route slot (`@dashboard`), calling `redirect()` from it during
   * static prerender crashed Next.js with
   * `Cannot read properties of undefined (reading 'entryCSSFiles')`.
   *
   * Doing the redirect at the framework level (here) avoids the slot
   * prerender path entirely. Any old bookmark or email link still
   * lands the shopper on the account dashboard.
   */
  /**
   * Baseline security headers for every storefront response.
   *
   * Deliberately conservative â€” no Content-Security-Policy here, since
   * a wrong CSP silently breaks inline scripts / analytics / payment
   * widgets. Add CSP at the nginx layer once it can be tested against
   * the live page. These headers are all safe with the current app.
   */
  /**
   * Legacy mymobile.pk media URLs keep answering 200 at the same address:
   *   /images/{file}      → CDN uploads/images/{file}   (originals + -w200/-w400)
   *   /cache/img/{file}   → CDN uploads/cache/img/{file} (PHP resized thumbs)
   * In production nginx serves both straight from the CDN upload dir (faster);
   * this rewrite is the fallback so the URLs work on any deployment.
   */
  async rewrites() {
    const cdn = (process.env.CDN_INTERNAL_URL || process.env.NEXT_PUBLIC_CDN_URL || "http://127.0.0.1:3101").replace(/\/+$/, "")
    return {
      beforeFiles: [
        { source: "/images/:path*", destination: `${cdn}/uploads/images/:path*` },
        { source: "/cache/img/:path*", destination: `${cdn}/uploads/cache/img/:path*` },
      ],
    }
  },
  async headers() {
    return [
      {
        // Self-hosted icon fonts â€” versioned-by-path, safe to cache
        // forever (browser + Cloudflare). Saves ~460KB on repeat visits.
        source: "/icons/phosphor/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        // Leaflet marker icons â€” static assets, never change (pinned to
        // leaflet@1.9.4 in package.json). Long cache avoids re-downloading
        // the 3 small PNGs on every checkout session.
        source: "/leaflet-images/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },

      {
        source: "/:path*",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ]
  },
  async redirects() {
    return [
      // Retired /account/setup wizard â€” points old links at the
      // dashboard instead of crashing the parallel-slot prerender.
      {
        source: "/account/setup",
        destination: "/account",
        permanent: true,
      },
      {
        source: "/account/setup/",
        destination: "/account/",
        permanent: true,
      },
      {
        source: "/:country([a-z]{2})/account/setup",
        destination: "/:country/account",
        permanent: true,
      },
      {
        source: "/:country([a-z]{2})/account/setup/",
        destination: "/:country/account/",
        permanent: true,
      },
      // The standalone /search page was removed in favour of the
      // inline SmartSearchBar overlay. Doing the redirect at the
      // framework level (instead of `redirect()` inside a server
      // component) keeps the build path simpler and avoids any
      // chance of the same prerender crash class biting a future
      // refactor.
      {
        source: "/search",
        destination: "/",
        permanent: true,
      },
      {
        source: "/search/",
        destination: "/",
        permanent: true,
      },
      // ── mymobile.pk legacy URL contract (PHP nginx rewrites + router.php) ──
      // statusCode 301 (not Next's default 308) to match the old site exactly.
      { source: "/index.php", destination: "/", statusCode: 301 },
      { source: "/home.php", destination: "/", statusCode: 301 },
      { source: "/categories.php", destination: "/categories/", statusCode: 301 },
      // /mobiles/ is retired (→ home) except as the search-results page (?q=)
      { source: "/mobiles/", missing: [{ type: "query", key: "q" }], destination: "/", statusCode: 301 },
      { source: "/products/", destination: "/", statusCode: 301 },
      { source: "/devices.php", destination: "/", statusCode: 301 },
      { source: "/brands.php", destination: "/brands/", statusCode: 301 },
      { source: "/compare.php", destination: "/compare/", statusCode: 301 },
      { source: "/blog.php", destination: "/blog/", statusCode: 301 },
      { source: "/blog/search/", destination: "/", statusCode: 302 },
      // Misspelled slugs, renamed Dec 2026 (every prefix that used to resolve).
      { source: "/:prefix/redmi-notes-12s/", destination: "/products/redmi-note-12s/", statusCode: 301 },
      { source: "/redmi-notes-12s/", destination: "/products/redmi-note-12s/", statusCode: 301 },
      { source: "/blog/:category/inifnix-hot-70-pro-vs-tecno-camon-50-pro/", destination: "/blog/news/infinix-hot-70-pro-vs-tecno-camon-50-pro/", statusCode: 301 },
      { source: "/blog/inifnix-hot-70-pro-vs-tecno-camon-50-pro/", destination: "/blog/news/infinix-hot-70-pro-vs-tecno-camon-50-pro/", statusCode: 301 },
      { source: "/inifnix-hot-70-pro-vs-tecno-camon-50-pro/", destination: "/blog/news/infinix-hot-70-pro-vs-tecno-camon-50-pro/", statusCode: 301 },
      { source: "/device/:slug/", destination: "/products/:slug/", statusCode: 301 },
      { source: "/tag/:slug/", destination: "/blog/tag/:slug/", statusCode: 301 },
      { source: "/author/:slug/", destination: "/blog/author/:slug/", statusCode: 301 },
      // *.php?slug=… query-string URLs are redirected in middleware.ts (Next
      // redirects would carry the old query string onto the new URL).
      // Retired admin panel — never index.
      { source: "/newlogin/:path*", destination: "/", statusCode: 301 },
      {
        source: "/:country([a-z]{2})/search",
        destination: "/:country",
        permanent: true,
      },
      {
        source: "/:country([a-z]{2})/search/",
        destination: "/:country/",
        permanent: true,
      },
    ]
  },
}

module.exports = nextConfig
