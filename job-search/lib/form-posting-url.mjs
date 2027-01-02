// @ts-check
// The address of the posting that an application form belongs to. Many job boards put the form one step below the
// posting: /job/123/apply, /acme/123/application, /jobs/123/applications/new. Pure: reads and fetches nothing.

const FORM_TAIL = /\/(?:apply|application|applications\/new)\/?$/i;

/**
 * The posting's address on the same site, or '' when the link does not end like a form.
 * The query and fragment are dropped: on a form they only carry tracking.
 * @param {string} link
 * @returns {string}
 */
export function postingOfFormUrl(link) {
  let u;
  try { u = new URL(link); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol) || !FORM_TAIL.test(u.pathname)) return '';
  const path = u.pathname.replace(FORM_TAIL, '');
  return path ? `${u.origin}${path}` : ''; // a site whose whole address is /apply has no posting above it
}
