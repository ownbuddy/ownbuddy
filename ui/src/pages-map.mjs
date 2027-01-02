// The pages with a fixed address: app.mjs looks a path up here.
import { render as settings } from './pages/settings.mjs';
import { render as settingsJobs } from './pages/settings-jobs.mjs';
import { render as settingsOllama } from './pages/settings-ollama.mjs';
import { withJobStates } from './jobs-wiring.mjs';
import { withCareState } from './care-wiring.mjs';
import { render as settingsBackups } from './pages/settings-backups.mjs';
import { render as settingsCheck } from './pages/settings-check.mjs';
import { render as home } from './pages/home.mjs';
import { render as gettingReady } from './pages/getting-ready.mjs';
import { withGettingReady, withCheckIns } from './getting-ready-wiring.mjs';
import { render as career } from './pages/career.mjs';
import { render as careerApplications } from './pages/career-applications.mjs';
import { render as careerInbox } from './pages/career-inbox.mjs';
import { render as careerCompare } from './pages/career-compare.mjs';
import { render as careerFollowUps } from './pages/career-follow-ups.mjs';
import { render as careerHistory } from './pages/career-history.mjs';
import { render as careerSkills } from './pages/career-skills.mjs';
import { render as careerPitch } from './pages/career-pitch.mjs';
import { render as reminders } from './pages/reminders.mjs';
import { render as project } from './pages/project.mjs';
import { render as careerSelection } from './pages/career-selection.mjs';
import { render as careerRuns } from './pages/career-runs.mjs';
import { render as careerSettings } from './pages/career-settings.mjs';
import { render as careerCv } from './pages/career-cv.mjs';
import { render as careerScan } from './pages/career-scan.mjs';
import { render as careerApplyHelper } from './pages/career-apply-helper.mjs';
import { render as careerAnalytics } from './pages/career-analytics.mjs';
import { render as careerPortals } from './pages/career-portals.mjs';
import { render as careerDocuments } from './pages/career-documents.mjs';
import { render as careerAssistant } from './pages/career-assistant.mjs';
import { render as careerOneClickList } from './pages/career-one-click-list.mjs';
import { render as notes } from './pages/notes.mjs';
import { render as careerDesign } from './pages/career-design.mjs';
import { render as signInPage, renderCodex as codexSignInPage } from './pages/sign-in.mjs';
import { render as codexSetUpPage } from './pages/codex-set-up.mjs';
import { render as copilotSignInPage } from './pages/sign-in-copilot.mjs';
import { render as copilotSetUpPage } from './pages/copilot-set-up.mjs';

export const PAGES = {
  '/': withGettingReady(withCheckIns(home)), '/career': career, '/career/applications': careerApplications,
  '/career/inbox': careerInbox, '/career/compare': careerCompare, '/notes': notes,
  '/career/selection': careerSelection, '/career/actions': careerHistory,
  '/career/follow-ups': careerFollowUps, '/career/history': careerHistory,
  '/career/runs': careerRuns, '/career/settings': careerSettings, '/career/cv': careerCv, '/career/scan': careerScan,
  '/career/apply-helper': careerApplyHelper, '/career/analytics': careerAnalytics, '/career/portals': careerPortals,
  '/career/one-click': careerOneClickList, '/career/documents': careerDocuments, '/career/design': careerDesign, '/career/assistant': careerAssistant, '/career/skills': careerSkills, '/career/pitch': careerPitch,
  '/getting-ready': gettingReady, '/sign-in': signInPage, '/sign-in/codex': codexSignInPage, '/sign-in/codex/set-up': codexSetUpPage, '/sign-in/copilot': copilotSignInPage, '/sign-in/copilot/set-up': copilotSetUpPage, '/settings': withJobStates(withCareState(settings)), '/settings/jobs': settingsJobs, '/settings/backups': settingsBackups, '/settings/check': settingsCheck, '/settings/ollama': settingsOllama, '/reminders': reminders, '/project': project,
};
