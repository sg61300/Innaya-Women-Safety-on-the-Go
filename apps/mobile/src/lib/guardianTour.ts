// When the guardian intro may start by itself (founder 2026-11-21 "First open,
// replay button"). Pure so it is unit-tested. Safety first: never over the
// request sheet, never off the trustees screen (a push may have opened a
// monitor / SOS / confirm screen), and never while someone she protects is in
// an alarm or needs a check.
export const GUARDIAN_TOUR_ROUTES = ["/trustees", "/profile"];
// Calm protocol states (core ProtocolState). Anything else, or an unknown state,
// blocks the auto-start: AMBER, LATE_CHECK, EMERGENCY, CRITICAL, CANCEL_HOLD,
// RESOLVED_MONITORING.
const CALM = new Set(["IDLE", "idle", "ARMED", "SAFE", "RESOLVED"]);

export function canAutoStartGuardianTour(o: {
  seen: boolean;
  requestOpen: boolean;
  pathname: string;
  trusteeStates: (string | null | undefined)[];
}): boolean {
  if (o.seen || o.requestOpen) return false;
  if (o.pathname !== "/trustees") return false;
  return o.trusteeStates.every((s) => s == null || CALM.has(s));
}

// The running guardian intro is hidden (not marked seen) when the guardian
// leaves its screens or the request sheet opens.
export function shouldDismissGuardianTour(o: { pathname: string; requestOpen: boolean }): boolean {
  return o.requestOpen || !GUARDIAN_TOUR_ROUTES.includes(o.pathname);
}
