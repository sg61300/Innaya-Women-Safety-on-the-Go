import type { ProtocolEvent, ProtocolState } from "@vaira/core";
import { admin } from "./supabaseAdmin";
import { logEvent } from "./events";
import { applyEvent, type ApplyEventDeps } from "./journeyState";
import { escapeHtml, notifyGuardians, notifyNearby, sendEmail, sendPush } from "./alerts";
import { notifyContactsWebPush } from "./webPush";
import { ALARM_EXPIRY_MS, expireSilentAlarm, maybeBatteryPush } from "./monitoring";
import { signGuardianToken } from "./token";

// Task 51 (founder, ledger 57/58/91/94/96-99/105/106): the 5 and 20 minute rule for PWA
// journeys. A journey is a PWA journey when the server holds its mark (migration 0041).
// App journeys never reach this file: the timer handles them exactly as before.
// Server-only numbers (reading R2): they stand here, not in packages/core.
export const PWA_NOTICE_MS = 5 * 60_000; // quiet notice, counted from hidden
export const PWA_ALARM_MS = 20 * 60_000; // full alarm, counted from hidden
export const PWA_GAP_MS = 30_000; // no hidden message, or not calm when hidden
export const PWA_GAP_EMERGENCY_MS = 15_000;
// A heartbeat already on its way can land just after the hidden message (5.3).
export const PWA_BACK_GRACE_MS = 10_000;
export const PWA_MSG_RETRY_MS = 2 * 60_000;
export const PWA_MSG_MAX_TRIES = 3;
export const PWA_READ_TIMEOUT_MS = 3000;
// Quiet notices and "she is back" messages may use this much of one tick (5.4 step 5).
export const PWA_MSG_BUDGET_MS = 10_000;

const ALARM_ON = new Set(["CRITICAL", "CANCEL_HOLD"]);
const NOT_STARTED = new Set(["IDLE", "ARMED", "RESOLVED"]);
const EXPIRE_STATES = new Set(["EMERGENCY", "CRITICAL"]);
const GAP_LIMIT: Record<string, number> = { SAFE: PWA_GAP_MS, AMBER: PWA_GAP_MS, LATE_CHECK: PWA_GAP_MS, RESOLVED_MONITORING: PWA_GAP_MS, EMERGENCY: PWA_GAP_EMERGENCY_MS };

// One row of pwa_watch_rows() (migration 0041).
export interface PwaRow {
  journey_id: string;
  journey_status: string;
  owner_name: string | null;
  marked_at: string;
  last_visible_at: string | null;
  monitoring_started_at: string | null;
  alarm_ended_at: string | null;
  cur_state: string | null;
  cur_state_at: string | null;
  period_id: number | string | null;
  hidden_at: string | null;
  calm: boolean | null;
  visible_at: string | null;
  closed_by: string | null;
  notice_claimed_at: string | null;
  notice_tries: number | null;
  notice_sent_at: string | null;
  notice_reached: string[] | null;
  back_claimed_at: string | null;
  back_tries: number | null;
  back_sent_at: string | null;
  back_reached: string[] | null;
  alarm_during: boolean | null;
}

export interface PwaPeriod {
  id: string;
  hiddenAt: number;
  calm: boolean;
  visibleAt: number | null;
  closedBy: string | null;
  noticeClaimedAt: number | null;
  noticeTries: number;
  noticeSentAt: number | null;
  noticeReached: string[];
  backClaimedAt: number | null;
  backTries: number;
  backSentAt: number | null;
  backReached: string[];
  alarmDuring: boolean;
}

export interface PwaJourney {
  journeyId: string;
  status: string;
  name: string;
  lastVisibleAt: number | null;
  monitoringStartedAt: number | null;
  alarmEndedAt: number | null;
  curState: string | null;
  curStateAt: number | null;
  open: PwaPeriod | null;
  closed: PwaPeriod[];
}

export type PwaRead = { kind: "ok"; journeys: Map<string, PwaJourney> } | { kind: "missing" } | { kind: "failed"; error: string };

const t = (s: string | null | undefined) => (s ? new Date(s).getTime() : null);

// A row is a mark only if it carries the mark time; anything else is ignored, so a
// journey can only ever fall back to today's (louder) rule, never to a quieter one.
function isPwaRow(r: any): r is PwaRow {
  return !!r && typeof r.journey_id === "string" && typeof r.marked_at === "string" && typeof r.journey_status === "string";
}

function toPeriod(r: PwaRow): PwaPeriod | null {
  if (r.period_id == null || !r.hidden_at) return null;
  return {
    id: String(r.period_id),
    hiddenAt: t(r.hidden_at)!,
    calm: r.calm === true,
    visibleAt: t(r.visible_at),
    closedBy: r.closed_by ?? null,
    noticeClaimedAt: t(r.notice_claimed_at),
    noticeTries: Number(r.notice_tries ?? 0),
    noticeSentAt: t(r.notice_sent_at),
    noticeReached: r.notice_reached ?? [],
    backClaimedAt: t(r.back_claimed_at),
    backTries: Number(r.back_tries ?? 0),
    backSentAt: t(r.back_sent_at),
    backReached: r.back_reached ?? [],
    alarmDuring: r.alarm_during === true,
  };
}

export function groupPwaRows(rows: unknown[]): Map<string, PwaJourney> {
  const out = new Map<string, PwaJourney>();
  for (const r of rows) {
    if (!isPwaRow(r)) continue;
    let j = out.get(r.journey_id);
    if (!j) {
      j = {
        journeyId: r.journey_id,
        status: r.journey_status,
        name: (r.owner_name ?? "").trim().split(/\s+/)[0] || "She",
        lastVisibleAt: t(r.last_visible_at),
        monitoringStartedAt: t(r.monitoring_started_at),
        alarmEndedAt: t(r.alarm_ended_at),
        curState: r.cur_state ?? null,
        curStateAt: t(r.cur_state_at),
        open: null,
        closed: [],
      };
      out.set(r.journey_id, j);
    }
    const p = toPeriod(r);
    if (!p) continue;
    if (p.visibleAt == null) j.open = p;
    else j.closed.push(p);
  }
  return out;
}

const isMissing = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "PGRST202" || e.code === "PGRST205" || e.code === "42883" || e.code === "42P01");

// Step 1 (5.4, 5.6): read the marks with a 3 s limit and one retry.
export async function readPwa(db: { rpc: (fn: string, args?: any) => any }, timeoutMs = PWA_READ_TIMEOUT_MS): Promise<PwaRead> {
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res: any = await Promise.race([
        Promise.resolve(db.rpc("pwa_watch_rows")),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`timeout after ${timeoutMs} ms`)), timeoutMs); }),
      ]);
      if (res?.error) {
        if (isMissing(res.error)) return { kind: "missing" };
        lastError = `${res.error.code ?? ""} ${res.error.message ?? ""}`.trim();
        continue;
      }
      return { kind: "ok", journeys: groupPwaRows(Array.isArray(res?.data) ? res.data : []) };
    } catch (e) {
      lastError = (e as Error)?.message ?? String(e);
    } finally {
      clearTimeout(timer);
    }
  }
  return { kind: "failed", error: lastError };
}

// What the timer sees of one marked journey in this tick.
export interface PwaView {
  state: string | null;
  lastHeartbeatAt: number | null;
  lastVisibleAt: number | null;
  monitoringStartedAt: number | null;
  stateChangedAt: number | null;
  alarmEndedAt: number | null;
  open: { hiddenAt: number; calm: boolean } | null;
}

export interface PwaDecision {
  alarm: null | "gap" | "twenty";
  noticeDue: boolean;
  // The moment the 5 and 20 minutes count from (hidden, or the end of an alarm, R8).
  base: number | null;
}

const NONE: PwaDecision = { alarm: null, noticeDue: false, base: null };

// The rule (5.4a, 5.4b, R8, R9). Pure: the clock and the rows come in.
export function pwaDecide(v: PwaView, now: number): PwaDecision {
  const s = v.state;
  if (!s || NOT_STARTED.has(s) || ALARM_ON.has(s)) return NONE;
  const limit = GAP_LIMIT[s];
  if (!limit) return NONE;
  if (v.open) {
    // R8: an alarm ended while the page stays hidden makes the journey calm again,
    // counted from the end of that alarm.
    const rebased = v.alarmEndedAt != null && v.alarmEndedAt > v.open.hiddenAt;
    if (v.open.calm || rebased) {
      const base = rebased ? v.alarmEndedAt! : v.open.hiddenAt;
      const away = now - base;
      if (away >= PWA_ALARM_MS) return { alarm: "twenty", noticeDue: false, base };
      // No quiet notice once an EMERGENCY has reached every contact (5.4b).
      return { alarm: null, noticeDue: away >= PWA_NOTICE_MS && s !== "EMERGENCY", base };
    }
    // Not calm when hidden: today's limits from the last sign of life (ledger 96).
  }
  const signs = Math.max(v.lastHeartbeatAt ?? 0, v.lastVisibleAt ?? 0);
  // R9: an alarm ended during this silence: the same silence raises no second alarm.
  // The 30 s rule is back with her next sign of life.
  if (!v.open && v.alarmEndedAt != null && signs <= v.alarmEndedAt) return NONE;
  const from = Math.max(signs, v.monitoringStartedAt ?? v.stateChangedAt ?? 0);
  if (!from) return NONE;
  return now - from > limit ? { alarm: "gap", noticeDue: false, base: null } : NONE;
}

// ---- texts (4.2), India time like the existing messages ----
export const hhmmIst = (msAt: number) => new Date(msAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
export function quietNoticeText(name: string, hiddenAt: number) {
  return {
    title: `${name}'s page has gone quiet`,
    body: `Her INNAYA web page has not been on screen since ${hhmmIst(hiddenAt)}. This can be a call or a locked phone. If she does not come back, a full alarm goes out at ${hhmmIst(hiddenAt + PWA_ALARM_MS)}. You can call her now.`,
  };
}
export function backText(name: string, backAt: number) {
  return { title: `${name} is back`, body: `Her INNAYA web page is on screen again since ${hhmmIst(backAt)}.` };
}
// The 20 min alarm keeps today's title ("Urgent: she needs help", journeyState COPY).
export const TWENTY_MIN_ALARM_BODY = "No response from her for 20 minutes. You see her last known location. Please act now.";

// ---- injectable dependencies (mirrors journeyState / monitoring) ----
export interface PwaDeps {
  db: ReturnType<typeof admin>;
  applyEvent: (journeyId: string, ev: ProtocolEvent, actor: string, deps?: ApplyEventDeps) => Promise<unknown>;
  expireSilentAlarm: typeof expireSilentAlarm;
  maybeBatteryPush: typeof maybeBatteryPush;
  sendPush: typeof sendPush;
  sendEmail: typeof sendEmail;
  notifyContactsWebPush: typeof notifyContactsWebPush;
  logEvent: typeof logEvent;
  // The fan-out deps for the 20 min alarm: today's sender with the 20 min text.
  twentyDeps: () => ApplyEventDeps | undefined;
  appBaseUrl: () => string | undefined;
}

export const realPwaDeps = (): PwaDeps => ({
  db: admin(),
  applyEvent: (j, ev, actor, d) => applyEvent(j, ev, actor, d),
  expireSilentAlarm,
  maybeBatteryPush,
  sendPush,
  sendEmail,
  notifyContactsWebPush,
  logEvent,
  twentyDeps: () => ({
    db: admin(),
    logEvent,
    notifyGuardians: (journeyId, state, title, body) => notifyGuardians(journeyId, state, title, state === "CRITICAL" ? TWENTY_MIN_ALARM_BODY : body),
    notifyNearby,
  }),
  appBaseUrl: () => process.env.APP_BASE_URL,
});

// The deadman snapshot row (monitoring_snapshot, migration 0024).
export interface SnapRow {
  journey_id: string;
  state: string | null;
  last_heartbeat_at: string | null;
  battery_low?: boolean;
  battery?: number | null;
  last_frame_at?: string | null;
  state_changed_at?: string | null;
}

export interface PwaMessageJob {
  kind: "notice" | "back";
  journeyId: string;
  name: string;
  state: string;
  period: PwaPeriod;
  at: number; // hidden (or rebased) time for a notice; return time for "back"
}

export interface PwaStepResult {
  escalated: boolean;
  stillOn: boolean;
  jobs: PwaMessageJob[];
}

const iso = (ms: number) => new Date(ms).toISOString();

// Step 3 for one marked journey in `monitoring`.
export async function pwaJourneyStep(r: SnapRow, pj: PwaJourney, now: number, deps: PwaDeps): Promise<PwaStepResult> {
  const { db } = deps;
  const out: PwaStepResult = { escalated: false, stillOn: false, jobs: [] };
  const state = r.state;
  const hbAt = t(r.last_heartbeat_at);
  let lastVisibleAt = pj.lastVisibleAt;
  let open = pj.open;

  // 5.3: a heartbeat stored more than 10 s after the hidden time means she is back.
  if (open && hbAt != null && hbAt > open.hiddenAt + PWA_BACK_GRACE_MS) {
    await db.from("pwa_hidden_periods").update({ visible_at: iso(hbAt), closed_by: "heartbeat" }).eq("id", open.id).is("visible_at", null);
    const closed = { ...open, visibleAt: hbAt, closedBy: "heartbeat" };
    pj.closed.push(closed);
    lastVisibleAt = Math.max(lastVisibleAt ?? 0, hbAt);
    open = null;
  }

  // R8: an alarm ended while the page is still hidden: the old period closes (no "she is
  // back" for it) and a calm one starts at the end of that alarm.
  if (open && state && !ALARM_ON.has(state) && pj.alarmEndedAt != null && pj.alarmEndedAt > open.hiddenAt) {
    await db.from("pwa_hidden_periods").update({ visible_at: iso(pj.alarmEndedAt), closed_by: "alarm_end" }).eq("id", open.id).is("visible_at", null);
    const { data: ins, error } = await db.from("pwa_hidden_periods").insert({ journey_id: pj.journeyId, hidden_at: iso(pj.alarmEndedAt), calm: true }).select("id").maybeSingle();
    if (error && (error as any).code !== "23505") throw new Error(`rebase failed: ${error.message}`);
    // No new row = another tick made it at the same moment; the next tick reads that row.
    open = ins?.id == null ? null : {
      id: String(ins.id), hiddenAt: pj.alarmEndedAt, calm: true, visibleAt: null, closedBy: null,
      noticeClaimedAt: null, noticeTries: 0, noticeSentAt: null, noticeReached: [],
      backClaimedAt: null, backTries: 0, backSentAt: null, backReached: [], alarmDuring: false,
    };
    await deps.logEvent({ journeyId: pj.journeyId, type: "pwa_period_rebased", payload: { at: iso(pj.alarmEndedAt) } });
  }

  const d = pwaDecide({
    state,
    lastHeartbeatAt: hbAt,
    lastVisibleAt,
    monitoringStartedAt: pj.monitoringStartedAt,
    stateChangedAt: t(r.state_changed_at ?? null),
    alarmEndedAt: pj.alarmEndedAt,
    open: open ? { hiddenAt: open.hiddenAt, calm: open.calm } : null,
  }, now);

  if (d.alarm) {
    console.log("[deadman:pwa] full alarm", pj.journeyId, d.alarm, state);
    await deps.logEvent({ journeyId: pj.journeyId, type: "pwa_alarm", payload: { rule: d.alarm === "twenty" ? "20min_hidden" : "30s_silence", state, base: d.base ? iso(d.base) : null } });
    await deps.applyEvent(pj.journeyId, { type: "HEARTBEAT_GAP" }, "server_deadman", d.alarm === "twenty" ? deps.twentyDeps() : undefined);
    out.escalated = true;
  } else if (state && EXPIRE_STATES.has(state) && r.state_changed_at) {
    // A PWA alarm never closes from silence (ledger 98): after 15 min of silence the
    // guardians are told once that the alarm stays on, and the status stays.
    const lastSignal = Math.max(hbAt ?? 0, t(r.last_frame_at ?? null) ?? 0, t(r.state_changed_at)!, lastVisibleAt ?? 0);
    if (now - lastSignal >= ALARM_EXPIRY_MS) {
      await deps.expireSilentAlarm(pj.journeyId, lastSignal || null, now, undefined, { neverArchive: true });
      out.stillOn = true;
    }
  }

  // Battery notices as today; a low battery changes nothing in the rule above (R4).
  if (r.battery != null) await deps.maybeBatteryPush(pj.journeyId, Math.round(r.battery * 100), state ?? undefined);

  if (!d.alarm && d.noticeDue && open && d.base != null && noticeClaimable(open, now)) {
    out.jobs.push({ kind: "notice", journeyId: pj.journeyId, name: pj.name, state: state!, period: open, at: d.base });
  }
  return out;
}

function noticeClaimable(p: PwaPeriod, now: number) {
  return p.noticeSentAt == null && p.noticeTries < PWA_MSG_MAX_TRIES && (p.noticeClaimedAt == null || now - p.noticeClaimedAt >= PWA_MSG_RETRY_MS);
}
function backClaimable(p: PwaPeriod, now: number) {
  return p.backSentAt == null && p.backTries < PWA_MSG_MAX_TRIES && (p.backClaimedAt == null || now - p.backClaimedAt >= PWA_MSG_RETRY_MS);
}

// "She is back" jobs (ledger 99): the quiet notice was sent, she came back (or ended the
// journey), and no alarm is on or was raised while she was away. Returns periods that
// will never need the message, so they can be closed off.
export function backJobs(pj: PwaJourney, now: number): { jobs: PwaMessageJob[]; notNeeded: PwaPeriod[] } {
  const jobs: PwaMessageJob[] = [];
  const notNeeded: PwaPeriod[] = [];
  const ended = pj.status !== "monitoring";
  const candidates = [...pj.closed, ...(ended && pj.open ? [pj.open] : [])];
  for (const p of candidates) {
    if (p.noticeSentAt == null || p.backSentAt != null || p.closedBy === "alarm_end") continue;
    if (p.alarmDuring || (pj.curState && ALARM_ON.has(pj.curState)) || !p.noticeReached.length) { notNeeded.push(p); continue; }
    if (!backClaimable(p, now)) continue;
    const at = p.visibleAt ?? pj.curStateAt ?? now;
    jobs.push({ kind: "back", journeyId: pj.journeyId, name: pj.name, state: pj.curState ?? "SAFE", period: p, at });
  }
  return { jobs, notNeeded };
}

interface SendResult { reached: string[]; failed: string[]; unreachable: string[]; asked: string[]; everyone: string[] }

// One message to the given guardians by every channel they have (5.5). Never rejects.
// Sends that have not finished by `deadline` count as failed and are tried again later.
export async function sendToGuardians(job: PwaMessageJob, recipients: string[] | null, exclude: string[], deadline: number, deps: PwaDeps): Promise<SendResult> {
  const { db } = deps;
  const { data: rows, error: aErr } = await db.from("monitoring_assignments").select("contact_id, response").eq("journey_id", job.journeyId);
  if (aErr) throw new Error(`assignments read failed: ${aErr.message}`);
  const responseOf = new Map(((rows ?? []) as { contact_id: string; response: string | null }[]).map((a) => [a.contact_id, a.response]));
  const everyone = recipients ?? [...responseOf.keys()];
  const asked = everyone.filter((id) => !exclude.includes(id));
  if (!asked.length) return { reached: [], failed: [], unreachable: [], asked, everyone };
  const { data: cs, error: cErr } = await db.from("contacts").select("id, email, linked_user_id").in("id", asked);
  if (cErr) throw new Error(`contacts read failed: ${cErr.message}`);
  const contacts = (cs ?? []) as { id: string; email: string | null; linked_user_id: string | null }[];
  const linked = contacts.map((c) => c.linked_user_id).filter(Boolean) as string[];
  const { data: profs } = linked.length ? await db.from("profiles").select("id, expo_push_token").in("id", linked) : { data: [] as any[] };
  const tokenFor = new Map(((profs ?? []) as any[]).map((p) => [p.id as string, p.expo_push_token as string | null]));
  const tokenOf = (c: { linked_user_id: string | null }) => (c.linked_user_id ? tokenFor.get(c.linked_user_id) ?? null : null);

  const { title, body } = job.kind === "notice" ? quietNoticeText(job.name, job.at) : backText(job.name, job.at);
  const kind = job.kind === "notice" ? "pwa_page_quiet" : "pwa_page_back";
  // A tap opens the monitor screen only for a guardian who accepted; that screen refuses
  // the others (T20), so their tap just opens the app.
  const accepted = contacts.filter((c) => tokenOf(c) && responseOf.get(c.id) === "accept");
  const others = contacts.filter((c) => tokenOf(c) && responseOf.get(c.id) !== "accept");
  const jobs: [string, Promise<unknown>][] = [];
  if (accepted.length) jobs.push(["app:accepted", deps.sendPush(accepted.map((c) => tokenOf(c)!), title, body, { journeyId: job.journeyId, state: job.state, kind })]);
  if (others.length) jobs.push(["app:others", deps.sendPush(others.map((c) => tokenOf(c)!), title, body, { kind })]);
  const base = deps.appBaseUrl();
  for (const c of contacts) {
    if (!c.email) continue;
    const link = `${base}/g/${signGuardianToken(job.journeyId, c.id)}`;
    jobs.push([`email:${c.id}`, deps.sendEmail([c.email], title, `<p>${escapeHtml(body)}</p><p><a href="${link}">Open live status</a></p>`)]);
  }
  jobs.push(["web", deps.notifyContactsWebPush(job.journeyId, contacts.map((c) => c.id), title, body)]);

  const done = new Map<string, unknown>();
  const all = Promise.all(jobs.map(([label, p]) => p.then(
    (r) => { if (r !== false) done.set(label, r); },
    (e) => console.error("[deadman:pwa] send failed", label, (e as Error)?.message),
  )));
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([all, new Promise((res) => { timer = setTimeout(res, Math.max(0, deadline - Date.now())); })]);
  clearTimeout(timer);

  const web = (done.get("web") as { sent?: string[]; failed?: string[] } | undefined) ?? { sent: [], failed: [] };
  const webSent = new Set(web.sent ?? []);
  const webFailed = new Set(web.failed ?? []);
  const reached: string[] = [];
  const failed: string[] = [];
  const unreachable: string[] = [];
  const channelRows: { recipient: string; channel: string }[] = [];
  for (const c of contacts) {
    const tok = tokenOf(c);
    const appOk = !!tok && done.has(responseOf.get(c.id) === "accept" ? "app:accepted" : "app:others");
    const mailOk = !!c.email && done.has(`email:${c.id}`);
    const webOk = webSent.has(c.id);
    if (appOk || webOk) channelRows.push({ recipient: c.id, channel: "push" });
    if (mailOk) channelRows.push({ recipient: c.id, channel: "email" });
    if (appOk || mailOk || webOk) reached.push(c.id);
    else if (tok || c.email || webFailed.has(c.id) || !done.has("web")) failed.push(c.id);
    else unreachable.push(c.id);
  }
  // A contact row that no longer exists cannot be reached either.
  for (const id of asked) if (!contacts.some((c) => c.id === id)) unreachable.push(id);
  for (const id of unreachable) console.warn("[deadman:pwa] pwa_notice_unreachable", { journeyId: job.journeyId, contactId: id, kind: job.kind });
  if (channelRows.length) {
    const { error } = await db.from("alerts").insert(channelRows.map((x) => ({ journey_id: job.journeyId, recipient: x.recipient, channel: x.channel, state: job.state })));
    if (error) console.error("[deadman:pwa] alerts insert failed", error.message);
  }
  return { reached, failed, unreachable, asked, everyone };
}

const P = { notice: { claimed: "notice_claimed_at", tries: "notice_tries", sent: "notice_sent_at", reached: "notice_reached" }, back: { claimed: "back_claimed_at", tries: "back_tries", sent: "back_sent_at", reached: "back_reached" } } as const;

// Step 5: due quiet notices and "she is back" messages, each once (5.5). A tick claims the
// period in one conditional update; two ticks at once: only one gets it.
export async function pwaMessagesTick(jobs: PwaMessageJob[], notNeeded: { journeyId: string; period: PwaPeriod }[], now: number, deps: PwaDeps, budgetMs = PWA_MSG_BUDGET_MS): Promise<{ notices: number; backs: number; deferred: number }> {
  const { db } = deps;
  const deadline = Date.now() + budgetMs;
  let notices = 0;
  let backs = 0;
  let deferred = 0;
  for (const n of notNeeded) {
    await db.from("pwa_hidden_periods").update({ back_sent_at: iso(now) }).eq("id", n.period.id).is("back_sent_at", null);
    await deps.logEvent({ journeyId: n.journeyId, type: "pwa_back_not_needed", payload: { period: n.period.id } });
  }
  for (const job of jobs) {
    if (Date.now() >= deadline) { deferred++; continue; } // the rest goes out on the next tick
    try {
      const c = P[job.kind];
      const tries = job.kind === "notice" ? job.period.noticeTries : job.period.backTries;
      const sentBefore = job.kind === "notice" ? job.period.noticeReached : job.period.backReached;
      if (tries >= PWA_MSG_MAX_TRIES) continue; // at most 3 tries
      const { data: claim } = await db.from("pwa_hidden_periods")
        .update({ [c.claimed]: iso(now), [c.tries]: tries + 1 })
        .eq("id", job.period.id).eq(c.tries, tries).is(c.sent, null).select("id");
      if (!Array.isArray(claim) || claim.length !== 1) continue; // another tick has it
      // The first try goes to everyone asked (notice) or told (back); a retry only to
      // those not reached yet.
      const recipients = job.kind === "back" ? job.period.noticeReached : null;
      const res = await sendToGuardians(job, recipients, sentBefore, deadline, deps);
      if (job.kind === "notice" && !res.everyone.length) {
        console.warn("[deadman:pwa] pwa_notice_nobody_asked", { journeyId: job.journeyId });
        await deps.logEvent({ journeyId: job.journeyId, type: "pwa_notice_nobody_asked", payload: { period: job.period.id } });
      }
      const reached = [...new Set([...sentBefore, ...res.reached])];
      const allDone = res.failed.length === 0;
      await db.from("pwa_hidden_periods").update({ [c.reached]: reached, ...(allDone ? { [c.sent]: iso(now) } : {}) }).eq("id", job.period.id);
      await deps.logEvent({ journeyId: job.journeyId, type: job.kind === "notice" ? "pwa_notice_sent" : "pwa_back_sent", payload: { period: job.period.id, reached: res.reached, failed: res.failed, unreachable: res.unreachable, try: tries + 1 } });
      if (!allDone) {
        console.error("[deadman:pwa] guardians not reached", job.journeyId, job.kind, res.failed);
        if (tries + 1 >= PWA_MSG_MAX_TRIES) await deps.logEvent({ journeyId: job.journeyId, type: "alert_failed", payload: { fanout: `pwa_${job.kind}`, notTold: res.failed } });
      }
      if (job.kind === "notice") notices++; else backs++;
    } catch (e) {
      console.error("[deadman:pwa] message failed", job.journeyId, job.kind, (e as Error)?.message);
    }
  }
  return { notices, backs, deferred };
}

// For the route: the "back" work of journeys that are not in this tick's snapshot
// (she came back and ended the journey before the next tick).
export function collectBackWork(journeys: Map<string, PwaJourney>, now: number) {
  const jobs: PwaMessageJob[] = [];
  const notNeeded: { journeyId: string; period: PwaPeriod }[] = [];
  for (const pj of journeys.values()) {
    const b = backJobs(pj, now);
    jobs.push(...b.jobs);
    notNeeded.push(...b.notNeeded.map((period) => ({ journeyId: pj.journeyId, period })));
  }
  return { jobs, notNeeded };
}

export type { ProtocolState };
