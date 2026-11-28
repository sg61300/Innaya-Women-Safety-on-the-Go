// Lane 3 (Task 22): the guardian page "Report misuse" link must use the project
// sender env var (GUARDIAN_SENDER), never a hardcoded address, and must show no
// link at all when the var is unset or empty (no placeholder address leaks).
// LinkExpired and GuardianStatus share one <ReportMisuse> helper, so rendering
// the prop-free LinkExpired exercises that single source of the recipient.
// No literal address is written in this file: the sender value is assembled
// from parts at runtime (project rule: no email address in any tracked file).
import React from "react";

const { renderToStaticMarkup }: { renderToStaticMarkup: (el: React.ReactElement) => string } = require("react-dom/server");

function render(): string {
  // Re-require after each env change so the module reads the current env.
  jest.resetModules();
  const { LinkExpired } = require("@/app/g/[token]/GuardianStatus");
  return renderToStaticMarkup(React.createElement(LinkExpired));
}

const ORIGINAL = process.env.GUARDIAN_SENDER;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.GUARDIAN_SENDER;
  else process.env.GUARDIAN_SENDER = ORIGINAL;
});

// (i) link uses the env value
test("the misuse link targets mailto: the configured GUARDIAN_SENDER", () => {
  // Built from parts, upper-cased, to prove trim + lowercase normalisation.
  const local = "guardian.sender";
  const domain = ["example", "test"].join(".");
  const sender = `  ${local}@${domain}  `.toUpperCase();
  const expected = `${local}@${domain}`; // canonical: trimmed + lowercased
  process.env.GUARDIAN_SENDER = sender;

  const html = render();
  expect(html).toContain(`href="mailto:${expected}"`);
  expect(html).toContain("Report misuse");
  // no hardcoded placeholder survives
  expect(html).not.toContain("abuse");
});

// (ii) no link when empty
test("the misuse line shows as plain text with no mailto when GUARDIAN_SENDER is empty", () => {
  process.env.GUARDIAN_SENDER = "   ";
  const html = render();
  expect(html).toContain("Report misuse");
  expect(html).not.toContain("mailto:");
  expect(html).not.toContain("<a");
});

test("the misuse line shows as plain text with no mailto when GUARDIAN_SENDER is unset", () => {
  delete process.env.GUARDIAN_SENDER;
  const html = render();
  expect(html).toContain("Report misuse");
  expect(html).not.toContain("mailto:");
});
