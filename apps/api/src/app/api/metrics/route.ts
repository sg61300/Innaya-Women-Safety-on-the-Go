import { createHash } from "crypto";
import { z } from "zod";
import { admin } from "@/lib/supabaseAdmin";
import { trackOne } from "@/lib/mixpanel";
import { rateLimit, clientIp } from "@/lib/rateLimit";

// F2: this public, unauthenticated endpoint inserts an events row (and mirrors a
// Mixpanel event) on every call, so without a limit an outsider can fill the table
// and run up Mixpanel cost. Shared per-IP limit: 20 records per IP per hour
// (founder 2026-12-06 "20 per hour"; this is website-visit counting only). Over
// the limit → 429, no row, no Mixpanel. F5: cap the request body at 8 KB so a huge
// JSON body cannot exhaust memory before validation (→ 413).
const RATE_LIMIT = 20;
const WINDOW_SECONDS = 60 * 60;
const MAX_BODY_BYTES = 8 * 1024;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// Server-side sink for site (non-journey) funnel events. It records
// products_opened (the collection open, m6/m8 denominator) and product_viewed (a
// detail-page open). The site posts a beacon on page open; the row is written
// server-side so there is no APK dependency, and Mixpanel is mirrored
// fire-and-forget.
//
// Allowlist the accepted types so a public endpoint cannot write arbitrary event
// rows. distinct_id is the signed-in user or an anonymous per-browser visitor id.

const TYPES = ["products_opened", "product_viewed"] as const;

const Body = z.object({
  type: z.enum(TYPES),
  user_id: z.string().trim().uuid().optional(),
  visitor_id: z.string().trim().max(64).optional(),
  // R64: site events carry the product slug and tier so the metrics views can
  // attribute demand. Both optional: the collection page has no single product,
  // and a detail view has a product slug but no chosen tier.
  product: z.string().trim().max(64).optional(),
  tier: z.string().trim().max(32).optional(),
  props: z.record(z.unknown()).optional(),
});

export async function POST(req: Request) {
  // Per-IP shared limit first, so an abusive IP is rejected before any body work.
  const key = `metrics:${sha256(clientIp(req))}`;
  const rl = await rateLimit(key, RATE_LIMIT, WINDOW_SECONDS);
  if (!rl.allowed) {
    return Response.json({ ok: false, error: "rate_limited" }, { status: 429 });
  }

  // Body-size cap (F5): read the raw text and reject anything over 8 KB before
  // parsing, so a huge body cannot exhaust memory. A normal beacon is a few hundred
  // bytes.
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
    return Response.json({ ok: false, error: "payload_too_large" }, { status: 413 });
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return Response.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const d = parsed.data;
  const props = {
    ...(d.props ?? {}),
    visitor_id: d.visitor_id ?? null,
    product: d.product ?? null,
    tier: d.tier ?? null,
  };

  try {
    const { data: evt, error } = await admin()
      .from("events")
      .insert({ type: d.type, user_id: d.user_id ?? null, payload: props })
      .select("id")
      .single();
    if (error) {
      console.error("[metrics] insert failed", (error as { code?: string }).code ?? "unknown");
      return Response.json({ ok: false, error: "server_error" }, { status: 500 });
    }
    void trackOne({
      event: d.type,
      distinctId: d.user_id ?? d.visitor_id ?? null,
      insertId: (evt as { id?: string } | null)?.id?.toString() ?? null,
      props,
    });
    return Response.json({ ok: true });
  } catch (e) {
    console.error("[metrics]", e instanceof Error ? e.message : "error");
    return Response.json({ ok: false, error: "server_error" }, { status: 500 });
  }
}
