import { SubmitButton } from "./SubmitButton";

// ADR-043 guardian cancel-request card. Server-rendered, the only client JS greys Safe at its
// deadline on a page left open: the two votes are plain POST forms to /api/cancel-request/<id>/vote?t=<voteToken> (the
// route reads urlencoded form bodies and returns an HTML acknowledgement). There
// is no "turn the siren on" control — a guardian cannot start the siren (founder
// ruling), only say Safe / Not safe.
// Founder 2026-11-22 "Restyle to dark": the card uses the guardian page tokens (.g-vote in
// GuardianStyle, GuardianStatus.tsx), always the app's dark style (founder 2026-11-25). Styling
// only: text, order, buttons, form posts and the Safe deadline are unchanged.
export function CancelRequestCard({
  requestId,
  method,
  mediaUrl,
  voteToken,
  resolved,
  verdict,
  readOnly = false,
  safeClosed = false,
  safeUntil,
  closed = false,
}: {
  requestId: string;
  method: "word" | "photo" | "video";
  mediaUrl: string | null;
  voteToken: string;
  resolved: boolean;
  verdict: string | null;
  readOnly?: boolean;
  safeClosed?: boolean; // Fix AD round 2: past the group's window + 5 min, Safe is greyed
  safeUntil?: number; // that moment, so an open page greys it without a refresh
  closed?: boolean; // an expired link and this guardian is not being asked now
}) {
  if (closed)
    return (
      <section className="g-vote g-vote--closed">
        <p className="g-vote__status">This request has closed.</p>
      </section>
    );
  const action = `/api/cancel-request/${requestId}/vote?t=${encodeURIComponent(voteToken)}`;
  return (
    <section className="g-vote">
      <h2 className="g-vote__title">She is asking you to confirm she is safe</h2>
      <p className="g-vote__body">
        She started a cancel request{method === "word" ? " with her journey safe word" : method === "photo" ? " with a photo" : " with a short video"}. Only say she is safe if you are sure.
      </p>
      {mediaUrl && (
        method === "video"
          ? <video src={mediaUrl} controls className="g-vote__media" />
          : <img src={mediaUrl} alt="Her proof" className="g-vote__media" />
      )}
      {resolved ? (
        <p className={`g-vote__status ${verdict === "cancel" ? "g-vote__status--ok" : "g-vote__status--bad"}`}>
          {verdict === "cancel" ? "The alarm has been cancelled." : verdict === "reraise" ? "The alarm was turned back on." : verdict === "keep" ? "The alarm is staying on." : "Your answer was recorded."}
        </p>
      ) : readOnly ? (
        <p className="g-vote__status">
          Open the cancel-request message to vote
        </p>
      ) : (
        // Founder 2026-11-28 "Keep words together": a non-breaking space (U+00A0) keeps "the alarm" and
        // "it on" on one line, so a label never leaves a single word alone on line 2.
        <div className="g-vote__buttons">
          <SubmitButton action={action} value="true" label={"Safe: cancel the\u00a0alarm"} background="#065f46" closed={safeClosed} until={safeUntil} />
          <SubmitButton action={action} value="false" label={"Not safe: keep it\u00a0on"} background="#b91c1c" />
        </div>
      )}
    </section>
  );
}
