// The check-in forms of the classic pages (career-followup-forms.mjs) in the new look's words. Same forms and fields.
import { mapHtml } from '../../html.mjs';

export const checkInWords = (form) => (!form ? form : mapHtml(form, (s) => s
  .replace(/ aria-label="Mark application (\d+)[^"]*">Mark followed up<\/button>/g, ' aria-label="I checked in, application $1">I checked in</button>')
  .replaceAll('>Snooze</summary>', '>Another day</summary>')
  .replaceAll('>Snooze application ', '>Another day for application ')
  .replaceAll('>Snooze until</button>', '>Set date</button>')
  .replaceAll('>Log with details</summary>', '>Add details</summary>')
  .replaceAll('>Log follow-up</button>', '>Check in</button>')
  .replaceAll('aria-label="Clear the pinned date of application ', 'aria-label="Clear the set date of application ')
  .replaceAll('>Clear pin</button>', '>Clear date</button>')));
