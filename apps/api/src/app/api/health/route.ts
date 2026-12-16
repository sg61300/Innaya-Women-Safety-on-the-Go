// Health probe. F11: this is public and unauthenticated, so it no longer returns
// the scorer provider names (which AI vendors score frames) — that is internal
// detail an outsider should not be able to enumerate with a single curl. The
// mobile diagnostics screen (V12 / PrivacyTab) already falls back to its curated
// provider list when the response carries no `providers` array, so the "Who scores
// your frames" card is unaffected.
export async function GET() {
  return Response.json({ ok: true, ts: new Date().toISOString() });
}
