"use client";
import { useEffect, useState } from "react";

// First-visit explanation of the guardian page (founder 2026-11-21 "Both",
// "First open, replay button"). Shown open on the first visit per browser
// (localStorage) until "Got it"; afterwards a small "What is this page?" button
// shows it again. During a live alarm, a vote card or the end-alarm card it is
// always a closed <details> placed below those cards and the status, so it
// never pushes a safety action down. Plain copy, true to what this page does.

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

const box = { margin: 16, padding: 16, border: "1px solid #d1d5db", borderRadius: 12, background: "#fff" } as const;
const text = { font: "15px/1.5 system-ui", color: "#374151", margin: "0 0 8px" } as const;

function Lines() {
  return (
    <ul data-testid="guardian-intro-lines" style={{ margin: "0 0 4px", paddingLeft: 20 }}>
      {INTRO_LINES.map((l) => (
        <li key={l} style={text}>{l}</li>
      ))}
    </ul>
  );
}

export function IntroView({ mode, onDone, onAgain }: { mode: IntroMode; onDone: () => void; onAgain: () => void }) {
  if (mode === "pending") return null;
  if (mode === "collapsed")
    return (
      // Bottom margin keeps the box clear of the fixed mobile call bar (.g-sticky)
      // when scrolled to the end of the page.
      <details data-testid="guardian-intro" data-mode="collapsed" style={{ ...box, marginBottom: 160 }}>
        <summary style={{ font: "600 15px system-ui", color: "#1f2937", cursor: "pointer", minHeight: 24 }}>{INTRO_AGAIN}</summary>
        <div style={{ marginTop: 12 }}><Lines /></div>
      </details>
    );
  if (mode === "link")
    return (
      <div data-testid="guardian-intro" data-mode="link" style={{ margin: "8px 16px" }}>
        <button type="button" onClick={onAgain} style={{ minHeight: 44, padding: "10px 0", font: "600 15px system-ui", color: "#1f2937", background: "none", border: 0, textDecoration: "underline", cursor: "pointer" }}>
          {INTRO_AGAIN}
        </button>
      </div>
    );
  return (
    <section data-testid="guardian-intro" data-mode="open" aria-labelledby="guardian-intro-title" style={box}>
      <h2 id="guardian-intro-title" style={{ font: "700 18px system-ui", color: "#111827", margin: "0 0 10px" }}>{INTRO_TITLE}</h2>
      <Lines />
      <button type="button" data-testid="guardian-intro-done" onClick={onDone} style={{ width: "100%", minHeight: 48, padding: 12, font: "700 16px system-ui", color: "#fff", background: "#1f2937", border: 0, borderRadius: 8, cursor: "pointer" }}>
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
