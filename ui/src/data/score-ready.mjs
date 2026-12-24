// What a job score needs before it starts: a CV and a profile to compare the posting with. Without them Claude would read
// the posting, use the person's plan, and only then say that the files are missing.
import { careerFile } from '../files.mjs';

const filled = (dataDir, name) => { try { return Boolean(String(careerFile(dataDir, name) ?? '').trim()); } catch { return true; } }; // too big to read is still there

// '' when a score can start, or what is missing: 'cv' or 'profile'.
export function scoreNeeds(dataDir) {
  if (!filled(dataDir, 'cv.md')) return 'cv';
  return filled(dataDir, 'config/profile.yml') ? '' : 'profile';
}
export const NEED_TEXT = Object.freeze({
  cv: 'Add your CV first. A job is scored against your CV, so nothing was started and nothing was charged.',
  profile: 'Fill in your profile first. A job is scored against your profile, so nothing was started and nothing was charged.',
});
export const NEED_PAGE = Object.freeze({ cv: '/career/cv?need=cv', profile: '/getting-ready?need=profile' });
