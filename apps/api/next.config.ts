import type { NextConfig } from "next";
import { securityHeaders, globalSecurityHeaders } from "./src/lib/securityHeaders";

const nextConfig: NextConfig = {
  transpilePackages: ["@vaira/core"],
  // Crawler block (founder 2026-09-24): X-Robots-Tag on the private/functional
  // routes, plus the F7 baseline security headers (CSP report-only, frame/MIME/
  // referrer/permissions) on every route. Humans are unaffected. See
  // src/lib/securityHeaders.ts.
  async headers() {
    return [...globalSecurityHeaders(), ...securityHeaders()];
  },
};

export default nextConfig;
