// The fixed sentences about Copilot. Copilot's own words are never shown or stored.
export const NOT_SAFE = 'The Ownbuddy folder for Copilot is a link, or does not belong to you, so Copilot was not started.';
export const NOT_EXCLUDED = 'Ownbuddy could not keep its Copilot folder out of Time Machine, so the sign in was not saved.';
export const NO_SPACE = 'There is less than 1 GB free on this Mac, so Copilot was not started. Nothing was sent.';
export const MISSING = 'Copilot was not found on this Mac, so nothing was sent.';
export const CANNOT_LOCK = 'Ownbuddy cannot make sure that Copilot sees only the text for its task on this computer. So Copilot stays off. Claude works as before.';
export const UNSIGNED = 'This Copilot is not signed by GitHub, or was changed, so Ownbuddy did not start it.';
export const TOO_OLD = 'This Copilot is too old for Ownbuddy, so nothing was sent. Update Copilot, then try again.';
export const TOO_NEW = 'This Copilot is newer than Ownbuddy has tested. Update Ownbuddy, or use Claude.';
export const REFUSES = 'Copilot helps with some tasks. This one needs Claude for now.';
// How a run can fail.
export const LIMIT = 'Copilot says you have reached a limit of your plan or of how often you may ask, so there is no answer.';
export const SIGNED_OUT = 'Copilot needs you to sign in again. This was not sent.'; // only when there is no sign in
export const REJECTED = 'GitHub did not accept the sign in. Copilot needs you to sign in again.';
export const NOT_ALLOWED = 'This account may not use Copilot here.';
export const TOO_LONG = 'This is too long for Copilot. Try again with a shorter text.';
export const NO_NETWORK = 'Copilot could not reach the internet. Check the connection, then try again.';
export const STOPPED = 'Copilot tried to do something other than answer. Its answer was thrown away, and nothing was changed.';
export const FAILED = 'Copilot could not finish, so there is no answer.';
// Before a task starts: what only Settings can put right.
export const AT_SETTINGS = [NOT_SAFE, MISSING, CANNOT_LOCK, UNSIGNED, TOO_OLD, TOO_NEW];
