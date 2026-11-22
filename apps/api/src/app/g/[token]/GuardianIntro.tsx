"use client";
import { useEffect, useState } from "react";

// First-visit explanation of the guardian page (founder 2026-11-21 "Both",
// "First open, replay button"). Shown open on the first visit per browser
// (localStorage) until "Got it"; afterwards a small "What is this page?" button
// shows it again. Founder 2026-11-21 "Below status": in the calm state it sits
// below her name and status. During a live alarm, a vote card or the end-alarm
// card it is always a closed <details> at the end of the page, below those cards
// and the status, so it never pushes a safety action down. Plain copy, true to
// what this page does.

export const INTRO_SEEN_KEY = "innaya.guardianIntroSeen";

export type IntroMode = "pending" | "open" | "link" | "collapsed";

// pending = not yet known on the client (renders nothing, so server and first
// client render match). urgent always wins.
export function introMode({ urgent, seen }: { urgent: boolean; seen: boolean | null }): IntroMode {
  if (urgent) return "collapsed";
  if (seen === null) return "pending";
  return seen ? "link" : "open";
}

export const INTRO_TITLE = "What this page is";
export const INTRO_LINES = [
  "She added you as one of her guardians. This page shows her journey while it is active and updates by itself.",
  "The coloured bar shows her status. Her camera stays private; masked frames appear only in an emergency.",
  "If she asks to cancel an alarm, a card appears at the top. Say she is safe only if you are sure. End an alarm only after you have spoken to her yourself.",
  "Use the buttons at the bottom to call her or 112. If you see Turn on alerts, tap it so this browser can tell you when something changes.",
  "This link is private and works for 24 hours. Please do not forward it.",
];
export const INTRO_AGAIN = "What is this page?";

// Founder 2026-11-21 "Match the dark page": the explanation is rendered inside
// the guardian page shell and uses its own classes and tokens (.g-card, .g-h2,
// .g-btn--ghost, --ink / --muted / --card, the page fonts and radius), so it
// follows the page in its dark scheme (and its light scheme). Styles live in
// GuardianStyle (GuardianStatus.tsx), next to the rest of the page.
function Lines() {
  return (
    <ul data-testid="guardian-intro-lines" className="g-intro__lines">
      {INTRO_LINES.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

export function IntroView({ mode, onDone, onAgain }: { mode: IntroMode; onDone: () => void; onAgain: () => void }) {
  if (mode === "pending") return null;
  if (mode === "collapsed")
    return (
      <details data-testid="guardian-intro" data-mode="collapsed" className="g-card g-intro">
        <summary className="g-intro__summary">{INTRO_AGAIN}</summary>
        <div className="g-intro__body"><Lines /></div>
      </details>
    );
  if (mode === "link")
    return (
      <div data-testid="guardian-intro" data-mode="link" className="g-intro g-intro--link">
        <button type="button" onClick={onAgain} className="g-intro__again">
          {INTRO_AGAIN}
        </button>
      </div>
    );
  return (
    <section data-testid="guardian-intro" data-mode="open" aria-labelledby="guardian-intro-title" className="g-card g-intro">
      <h2 id="guardian-intro-title" className="g-h2">{INTRO_TITLE}</h2>
      <Lines />
      <button type="button" data-testid="guardian-intro-done" onClick={onDone} className="g-btn g-btn--ghost g-intro__done">
        Got it
      </button>
    </section>
  );
}

export function GuardianIntro({ urgent }: { urgent: boolean }) {
  const [seen, setSeen] = useState<boolean | null>(null);

  useEffect(() => {
    let v: string | null = "1";
    try {
      v = window.localStorage.getItem(INTRO_SEEN_KEY);
    } catch {
      // Storage blocked (private mode): treat as seen so the page never nags.
    }
    setSeen(!!v);
  }, []);

  const onDone = () => {
    try {
      window.localStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      /* best effort */
    }
    setSeen(true);
  };

  return <IntroView mode={introMode({ urgent, seen })} onDone={onDone} onAgain={() => setSeen(false)} />;
}
