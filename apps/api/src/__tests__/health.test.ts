// /api/health is a public, unauthenticated probe. F11: it must NOT leak the scorer
// provider names any more (which AI vendors score frames), so the response is just
// { ok, ts }. The mobile diagnostics screen (V12 / PrivacyTab) falls back to its
// curated provider list when no `providers` array is returned, so the card still
// renders — that fallback is a mobile concern and is covered there.
import { GET } from "@/app/api/health/route";

test("returns ok:true and an ISO timestamp", async () => {
  const res = await GET();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.ok).toBe(true);
  expect(typeof body.ts).toBe("string");
  expect(new Date(body.ts).toISOString()).toBe(body.ts);
});

test("does NOT expose provider names (F11)", async () => {
  process.env.SCORER_PROVIDERS = "groq,mistral,claude";
  const body = await (await GET()).json();
  expect(body).not.toHaveProperty("providers");
  // belt and braces: no provider name leaks through any field
  expect(JSON.stringify(body)).not.toMatch(/groq|mistral|claude/);
  delete process.env.SCORER_PROVIDERS;
});
