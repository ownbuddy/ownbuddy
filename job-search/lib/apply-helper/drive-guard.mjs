// When drive mode must stop before it clicks Next. Pure, so it is tested without a browser.
// (1) A page with no fields on it has nothing left to fill: the next button there is not a form step.
// (2) A page headed "Apply" or "Review" (a short heading, not "Apply for Senior Engineer") is the last step.
export const LAST_STEP_HEADING = /^(apply|apply now|review|review (and|&) submit|review your (application|answers|details)|submit( your)? application|summary|zusammenfassung|überprüfen|bewerbung prüfen)$/i;

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().replace(/[.:!]+$/, '');

export function isLastStepHeading(texts) {
  return (Array.isArray(texts) ? texts : []).some((t) => LAST_STEP_HEADING.test(flat(t)));
}

/** Returns a plain sentence when drive must stop here, else null. */
export function driveStop({ fieldCount, headings }) {
  if (!fieldCount) return 'Stopped: this page has no fields left to fill, so the helper did not click Next.';
  if (isLastStepHeading(headings)) return 'Stopped: this looks like the last step (an Apply or review page). The helper never goes past it.';
  return null;
}

/** Runs in the browser: the headings of the page. */
export async function headingsOf(page) {
  return page.locator('h1, h2, h3, [role="heading"]').allInnerTexts().catch(() => []);
}
