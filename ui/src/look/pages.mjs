import { render as nextUp } from '../pages/route/next-up.mjs';
import { render as jobPage } from '../pages/route/job.mjs';
// The new look's own pages, laid over the classic ones. An address without one here draws its classic page inside the new frame.
import { render as myJobs } from '../pages/route/my-jobs.mjs';
import { render as findJobs } from '../pages/route/find-jobs.mjs';
import { render as myCv } from '../pages/route/my-cv.mjs';
import { render as insights } from '../pages/route/insights.mjs';
import { render as checkIns } from '../pages/route/check-ins.mjs';
const ROUTE_PAGES = { '/career': nextUp };
const ROUTE_DETAIL = jobPage;

// My jobs, Find jobs, My CV and Insights.
Object.assign(ROUTE_PAGES, { '/career/applications': myJobs, '/career/inbox': findJobs, '/career/cv': myCv, '/career/analytics': insights });

// Check-ins.
Object.assign(ROUTE_PAGES, { '/career/follow-ups': checkIns });

export const pagesFor = (look, classic) => (look === 'route' ? { ...classic, ...ROUTE_PAGES } : classic);
export const detailFor = (look, classic) => (look === 'route' && ROUTE_DETAIL) || classic;
