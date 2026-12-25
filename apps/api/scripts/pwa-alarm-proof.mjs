// Task 51 live proof L1-L6 (spec section 7). NOT RUN by the build lane.
//
// It signs in as the project test woman and does what the PWA page will do: create a journey
// at 15.0N 70.0E, mark it (PWA cases), arm and start it, send a location and a heartbeat every
// 15 s, and send `hidden` / `visible`. It sends REAL alarm messages to her guardians, so it
// refuses to run unless:
//   * --live-ok is given,
//   * her guardian list holds exactly one contact and its name equals PROOF_GUARDIAN_NAME
//     ("lane A test GUARDIAN", ledger 87), otherwise it stops before creating anything.
//
// Inputs (environment; the values come from D:/Products/secrets/innaya-qa-accounts.md by label,
// never printed): SUPABASE_URL, SUPABASE_ANON_KEY, API_BASE (the production site),
// PROOF_USER_EMAIL, PROOF_USER_PASSWORD, PROOF_GUARDIAN_NAME.
//
// Run (founder, after migration 0041 and the deploy):
//   node apps/api/scripts/pwa-alarm-proof.mjs --live-ok            all six cases side by side
//   node apps/api/scripts/pwa-alarm-proof.mjs --live-ok --case L2  one case
// Output: one line per action with the time, and the journey ids to look up afterwards.
// Clean-up (step 9): every case ends its journey the normal way where it can; at the end the
// script prints the ids. If an alarm cannot be ended the normal way, her own login sets her own
// journey to `done` (--close <journeyId>).
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

const LAT = 15.0, LNG = 70.0; // ruling Q64: live alarms only here
const TERMS_VERSION = "2026-09-03-draft1";
const args = process.argv.slice(2);
const need = (k) => { const v = process.env[k]; if (!v) { console.error(`missing env ${k}`); process.exit(2); } return v; };
const stamp = () => new Date().toISOString();
const log = (c, msg, extra = "") => console.log(`${stamp()} ${c.padEnd(3)} ${msg} ${extra}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN = 60_000;

if (!args.includes("--live-ok")) { console.error("Refusing: this sends real alarm messages. Add --live-ok."); process.exit(2); }

const supabase = createClient(need("SUPABASE_URL"), need("SUPABASE_ANON_KEY"), { auth: { persistSession: false } });
const API = need("API_BASE").replace(/\/$/, "");
const { data: auth, error: authErr } = await supabase.auth.signInWithPassword({ email: need("PROOF_USER_EMAIL"), password: need("PROOF_USER_PASSWORD") });
if (authErr || !auth?.session) { console.error("sign-in failed", authErr?.message); process.exit(1); }
const userId = auth.user.id;
const token = () => auth.session.access_token;
const post = async (path, body) => {
  const r = await fetch(`${API}${path}`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token()}` }, body: JSON.stringify(body), keepalive: true });
  return { status: r.status, text: await r.text().catch(() => "") };
};

if (args.includes("--close")) {
  const id = args[args.indexOf("--close") + 1];
  const { error } = await supabase.from("journeys").update({ status: "done" }).eq("id", id).eq("owner_id", userId);
  console.log(error ? `close failed: ${error.message}` : `closed ${id}`);
  process.exit(error ? 1 : 0);
}

// Stop condition: the guardian list must hold only the test guardian.
const { data: contacts, error: cErr } = await supabase.from("contacts").select("id, name").eq("owner_id", userId);
if (cErr) { console.error("contacts read failed", cErr.message); process.exit(1); }
if ((contacts ?? []).length !== 1 || contacts[0].name !== need("PROOF_GUARDIAN_NAME")) {
  console.error(`STOP: her guardian list holds ${(contacts ?? []).length} contact(s), not only the test guardian. Nothing created.`);
  process.exit(3);
}

async function newJourney(c) {
  const geo = `POINT(${LNG} ${LAT})`;
  const { data, error } = await supabase.from("journeys").insert({
    owner_id: userId, from_label: `Task 51 proof ${c}`, to_label: "Test point 15.0N 70.0E", from_geo: geo, to_geo: geo,
    start_at: stamp(), eta_seconds: 3600, mode: "walk", are_you_safe_word_hash: "task51-proof", selfie_url: "", status: "monitoring", consent_version: TERMS_VERSION,
  }).select("id").single();
  if (error) throw new Error(`journey insert failed: ${error.message}`);
  log(c, "journey", data.id);
  return data.id;
}
const pageId = randomUUID();
let counter = 0;
const presence = async (c, journeyId, kind) => { const r = await post("/api/pwa-presence", { journeyId, kind, pageId: `${pageId}-${c}`, counter: ++counter }); log(c, `presence ${kind}`, `${r.status} ${r.text}`); return r; };
const event = async (c, journeyId, ev) => { const r = await post("/api/journey-state", { journeyId, event: ev }); log(c, `event ${ev.type}`, String(r.status)); return r; };
async function beat(journeyId) {
  await supabase.from("locations").insert({ journey_id: journeyId, lat: LAT, lng: LNG, accuracy: 10 });
  await supabase.from("heartbeats").insert({ journey_id: journeyId, battery: 0.8, battery_low: false });
}
function beater(journeyId) { let on = true; (async () => { while (on) { await beat(journeyId); await sleep(15_000); } })(); return () => { on = false; }; }

async function start(c, pwa) {
  const id = await newJourney(c);
  await post("/api/monitoring", { action: "request", journeyId: id });
  if (pwa) { const r = await presence(c, id, "start"); if (r.status !== 200) throw new Error(`mark refused ${r.status}`); }
  await event(c, id, { type: "ARM" });
  await event(c, id, { type: "MONITOR_START" });
  return id;
}

const CASES = {
  // L1 app journey (not marked): heartbeats stop -> full alarm 30-60 s; archived after 15 min.
  async L1() { const id = await start("L1", false); const stop = beater(id); await sleep(60_000); stop(); log("L1", "heartbeats stopped"); return id; },
  // L2 PWA, back in time: hidden, visible at 7 min -> notice 5:00-5:30, "she is back", no alarm.
  async L2() { const id = await start("L2", true); const stop = beater(id); await sleep(60_000); stop(); await presence("L2", id, "hidden"); await sleep(7 * MIN); await presence("L2", id, "visible"); await beat(id); const s2 = beater(id); await sleep(2 * MIN); s2(); return id; },
  // L3 PWA, stays away: hidden; at 8 min "Check on her"; notice 5 min, alarm 20 min, "stays on" ~15 min later.
  async L3() { const id = await start("L3", true); const stop = beater(id); await sleep(60_000); stop(); await presence("L3", id, "hidden"); await sleep(8 * MIN); log("L3", "founder: press 'Check on her' on the guardian phone now (8 min)"); return id; },
  // L4 PWA, no hidden message: heartbeats stop -> full alarm 30-60 s.
  async L4() { const id = await start("L4", true); const stop = beater(id); await sleep(60_000); stop(); log("L4", "heartbeats stopped, no hidden message"); return id; },
  // L5 PWA, AMBER then hidden -> full alarm 30-60 s.
  async L5() { const id = await start("L5", true); const stop = beater(id); await sleep(30_000); await event("L5", id, { type: "SCORE", score: 1 }); stop(); await presence("L5", id, "hidden"); return id; },
  // L6 PWA, no sign of life: start, send nothing -> full alarm 30-60 s after the start.
  async L6() { return start("L6", true); },
};

const only = args.includes("--case") ? [args[args.indexOf("--case") + 1]] : Object.keys(CASES);
const ids = await Promise.all(only.map((c) => CASES[c]().then((id) => [c, id], (e) => { log(c, "FAILED", e.message); return [c, null]; })));
console.log("journey ids (look up events, alerts, journey_state and status for each):");
for (const [c, id] of ids) console.log(`  ${c} ${id}`);
console.log("Watch the timer log; end each test alarm the normal way (cancel, guardian Safe, end) or --close <id>.");
