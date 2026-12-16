// Robots scoping (founder ruling 2026-09-24 campaign; replaces the earlier
// blanket block). The public campaign page "/" and the products site "/products*"
// are indexable with OG/Twitter cards. Everything else stays out of search: the
// per-path X-Robots-Tag header below (via next.config headers()), plus
// public/robots.txt and per-page <meta name="robots"> are the three layers.
// Kept in its own module so the header rules are unit-testable without importing
// next.config.
export const ROBOTS_TAG = "noindex, nofollow, noarchive";

export type HeaderRule = { source: string; headers: { key: string; value: string }[] };

// Paths that must NOT be indexed. "/" and "/products*" are deliberately absent so
// they carry no X-Robots-Tag and remain indexable. Order does not matter — Next
// applies every matching rule; only these prefixes match, so the public pages are
// never tagged.
export const NOINDEX_SOURCES = [
  "/api/:path*",
  "/g/:path*",
  "/download/:path*",
  "/tester-terms",
  "/tester-terms/:path*",
];

export function securityHeaders(): HeaderRule[] {
  const robots = { key: "X-Robots-Tag", value: ROBOTS_TAG };
  return NOINDEX_SOURCES.map((source) => ({ source, headers: [robots] }));
}

// F7: baseline security headers for every route. The site had only HSTS (Vercel
// default); this adds clickjacking, MIME-sniffing, referrer and permissions
// protection, plus a Content-Security-Policy in REPORT-ONLY mode.
//
// Report-only is deliberate (step one): the browser reports violations but blocks
// nothing, so turning it on cannot break the campaign or products pages. The
// policy allows 'unsafe-inline'/'unsafe-eval' because Next's hydration injects
// inline scripts and styles; it is tightened to an enforced policy in a later task
// once the report stream is clean. frame-ancestors 'none' + X-Frame-Options DENY
// stop the pages (including guardian /g links, which are opened standalone, never
// embedded) being framed for click-jacking.
export const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

export function globalSecurityHeaders(): HeaderRule[] {
  return [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy-Report-Only", value: CSP_REPORT_ONLY },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        {
          key: "Permissions-Policy",
          value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
        },
      ],
    },
  ];
}
