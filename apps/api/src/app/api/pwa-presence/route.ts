import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { admin } from "@/lib/supabaseAdmin";

// Task 51 (spec 5.1, 5.2): the PWA page marks its journey as a PWA journey ("start"),
// and tells the server when it leaves the screen ("hidden") and comes back ("visible").
// Only the owner may call it. All rules run in one database function (migration 0041)
// so two messages at the same moment cannot open two hidden periods. The server's clock
// is used, never the phone's.
const Body = z.object({
  journeyId: z.string().uuid(),
  kind: z.enum(["start", "hidden", "visible"]),
  pageId: z.string().min(8).max(64),
  counter: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  pageWrong: z.boolean().optional(),
});

const STATUS: Record<string, number> = {
  ok: 200,
  unchanged: 200,
  stale: 200,
  forbidden: 403,
  not_marked: 409,
  refused: 409,
  bad_request: 400,
};

export async function POST(req: Request) {
  try {
    const user = await requireUser(req);
    let body: z.infer<typeof Body>;
    try {
      body = Body.parse(await req.json());
    } catch {
      return new Response("bad request", { status: 400 });
    }
    const { data, error } = await admin().rpc("pwa_presence", {
      p_journey_id: body.journeyId,
      p_user_id: user.id,
      p_kind: body.kind,
      p_page_id: body.pageId,
      p_counter: body.counter,
      p_page_wrong: body.pageWrong ?? false,
    });
    if (error) {
      console.error("[pwa-presence] failed", { journeyId: body.journeyId, kind: body.kind, error: error.message });
      return new Response("error", { status: 500 });
    }
    const result = typeof data === "string" ? data : "";
    const status = STATUS[result];
    if (!status) {
      console.error("[pwa-presence] unknown result", { journeyId: body.journeyId, kind: body.kind, result });
      return new Response("error", { status: 500 });
    }
    console.log("[pwa-presence]", { journeyId: body.journeyId, kind: body.kind, result });
    return Response.json({ result }, { status });
  } catch (e) {
    if (e instanceof Response) return e;
    console.error("[pwa-presence]", (e as Error)?.message ?? e);
    return new Response("error", { status: 500 });
  }
}
