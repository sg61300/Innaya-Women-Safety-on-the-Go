// Fix lane D5 (founder Q125): after her emergency word a guardian who has spoken to her can end
// the alarm. Two steps so it cannot be tapped by accident; no JS needed: the first step is a
// link that only opens the question (?end=1), the second posts the confirm. Plainest look on
// purpose, as the cancel card; wording is the orchestrator's reading, listed for the founder.
// Fix lane D7: closed = 4+ guardians and outside this guardian's group window: greyed, no link, no form.
// Founder 2026-11-22 "Restyle to dark": the card uses the guardian page tokens (.g-end in
// GuardianStyle, GuardianStatus.tsx), always the app's dark style (founder 2026-11-25). Styling
// only: text, order, link, form post and the closed state are unchanged.
export function GuardianEndCard({ token, confirming, closed = false }: { token: string; confirming: boolean; closed?: boolean }) {
  const back = `/g/${token}`;
  return (
    <section data-testid="guardian-end" className="g-end">
      {closed ? (
        <>
          <div data-testid="guardian-end-closed" aria-disabled="true" className="g-end__btn g-end__btn--closed">
            I have spoken to her. End the alarm
          </div>
          <p data-testid="guardian-end-closed-line" className="g-end__line">
            You can't end the alarm right now. Another group of her guardians has been asked.
          </p>
        </>
      ) : confirming ? (
        <>
          <p data-testid="guardian-end-question" className="g-end__question">
            Only do this after speaking with her yourself. End the alarm?
          </p>
          <div className="g-end__row">
            <form method="post" action={`/api/guardian-end?t=${encodeURIComponent(token)}`} className="g-end__cell">
              <input type="hidden" name="confirm" value="yes" />
              <button data-testid="guardian-end-confirm" type="submit" className="g-end__btn g-end__btn--primary">End</button>
            </form>
            <a data-testid="guardian-end-back" href={back} className="g-end__btn g-end__btn--secondary g-end__cell">Go back</a>
          </div>
        </>
      ) : (
        <a data-testid="guardian-end-start" href={`${back}?end=1`} className="g-end__btn g-end__btn--primary">
          I have spoken to her. End the alarm
        </a>
      )}
    </section>
  );
}
