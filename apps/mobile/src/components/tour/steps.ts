// The 11 spotlight-tour steps in walk order across four screens. Copy lives in
// i18n (en.json `tour.<id>.tag|title|body`); each step names a target id that a
// <TourTarget id="…"> on the owning screen registers so the overlay can measure
// it. Order and emoji/tag/tip reproduce the prototype (Design/02 §4.3).
export type TourRoute =
  | "/(user)/home"
  | "/(user)/regions"
  | "/(user)/journey/new"
  | "/(user)/simulate"
  | "/(guardian)/trustees"
  | "/(guardian)/profile";

export type TourStep = {
  id: string;
  route: TourRoute;
  targetId: string;
  emoji: string;
  tagKey: string;
  titleKey: string;
  bodyKey: string;
  tip: "above" | "below";
};

const step = (id: string, route: TourRoute, emoji: string, tip: "above" | "below"): TourStep => ({
  id,
  route,
  targetId: id,
  emoji,
  tagKey: `tour.${id}.tag`,
  titleKey: `tour.${id}.title`,
  bodyKey: `tour.${id}.body`,
  tip,
});

export const TOUR_STEPS: TourStep[] = [
  step("ring", "/(user)/home", "🌸", "below"),
  step("quickActions", "/(user)/home", "👋", "above"),
  step("journeyCard", "/(user)/home", "🗺️", "above"),
  step("tourButton", "/(user)/home", "❓", "below"),
  step("sos", "/(user)/home", "🆘", "above"),
  step("regionsMap", "/(user)/regions", "⚠️", "below"),
  step("regionCards", "/(user)/regions", "📋", "above"),
  step("route", "/(user)/journey/new", "📍", "below"),
  step("cityGps", "/(user)/journey/new", "📡", "below"),
  step("safeWord", "/(user)/journey/new", "🔑", "above"),
  step("simulate", "/(user)/simulate", "🎯", "below"),
  // No Guardians step: the guardian side gets its own separate intro (founder
  // 2026-11-17 "guardians app can have their own separate intro."). The tour.guardians
  // copy stays in i18n for that intro.
];

// Guardian intro (founder 2026-11-21 "Both", "First open, replay button"): its
// own steps, seen key and Help button on the guardian side; the user tour above
// is untouched. Copy lives in i18n `tour.<id>.*` and only describes what the
// guardian screens do today. Steps with targetId "none" have no on-screen
// target (the request sheet and the live view only exist during a journey), so
// the card shows centred.
const gstep = (id: string, route: TourRoute, targetId: string, emoji: string, tip: "above" | "below"): TourStep => ({
  ...step(id, route, emoji, tip),
  targetId,
});

export const GUARDIAN_TOUR_STEPS: TourStep[] = [
  gstep("gTrustees", "/(guardian)/trustees", "guardianList", "👥", "below"),
  gstep("gRequest", "/(guardian)/trustees", "none", "🙋", "below"),
  gstep("gLive", "/(guardian)/trustees", "none", "📍", "below"),
  gstep("gSos", "/(guardian)/trustees", "sos", "🆘", "above"),
  gstep("gLoud", "/(guardian)/profile", "guardianLoud", "🔔", "below"),
  gstep("gHelp", "/(guardian)/trustees", "guardianHelp", "❓", "below"),
];

export type TourKind = "user" | "guardian";
export const TOURS: Record<TourKind, { steps: TourStep[]; seenKey: string }> = {
  user: { steps: TOUR_STEPS, seenKey: "vaira.tourSeen" },
  guardian: { steps: GUARDIAN_TOUR_STEPS, seenKey: "vaira.guardianTourSeen" },
};
