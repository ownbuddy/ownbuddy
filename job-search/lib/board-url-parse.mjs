// @ts-check
/**
 * lib/board-url-parse.mjs: read a job board URL back to its ATS and board id,
 * the reverse of buildBoardUrl() in lib/ats-board-url.mjs. Used by
 * employers-gap.mjs, harvest-buildlist.mjs and lib/employers-list.mjs.
 * No network, no npm packages.
 */
import { isDeepStrictEqual } from 'node:util';
import {
  ADP_MYJOBS_RESERVED,
  BOARD_ATS,
  CLEARCOMPANY_SITE_RE,
  CSOD_CORP_RE,
  CSOD_RESERVED_TENANTS,
  CSOD_SITE_RE,
  CSOD_TENANT_RE,
  CSOD_TENANT_TEST_RE,
  DNS_LABEL_ATS,
  ORACLECLOUD_HOST_RE,
  ORACLECLOUD_SITE_RE,
  OWN_DOMAIN_ATS,
  SF_CLASSIC_COMPANY_RE,
  SF_CLASSIC_DOMAINS,
  SF_CLASSIC_LABEL_RE,
  SLUG_RE,
  SUBDOMAIN_ATS,
  SUBDOMAIN_RESERVED_LABELS,
  WORKDAY_INSTANCE_RE,
  WORKDAY_SEGMENT_RE,
  buildBoardUrl,
  ownDomainBoardUrl,
} from './ats-board-url.mjs';
import { ripplingBoardSlug } from '../providers/_rippling-board.mjs';

const SLUG_MIN = 2;
const SEGMENT_MAX = 64;

// ATS whose board id is a subdomain label (SUBDOMAIN_ATS): their providers
// only match lowercase hosts, so the id is lowercase letters, digits and
// hyphens. For DNS_LABEL_ATS it is also at most 63 characters and not one of
// the vendor's own subdomains (SUBDOMAIN_RESERVED_LABELS).
const SUBDOMAIN_LABEL_MAX = 63;

// Values that turn up where a board id should be but never name a board:
// URL path words (Greenhouse's /embed/, Workday's /wday/cxs/) and placeholders.
const PLACEHOLDER_BOARDS = new Set([
  'embed', 'wday', 'jobs', 'careers', 'api', 'www', 'null', 'undefined', 'none', 'nan', 'test', 'example', 'exampleco',
]);

const show = (/** @type {unknown} */ v) => JSON.stringify(v);

/**
 * Why `board` is not a valid board id for `ats`, or null when it is.
 * @param {string} ats
 * @param {unknown} board
 * @returns {string|null}
 */
export function boardProblem(ats, board) {
  if (typeof board !== 'string' || board === '') return 'board must be a non-empty string';
  if (ats === 'workday') return workdayBoardProblem(board);
  if (ats === 'successfactors-classic') return sfClassicBoardProblem(board);
  if (ats === 'csod') return csodBoardProblem(board);
  if (ats === 'oraclecloud') return oraclecloudBoardProblem(board);
  if (OWN_DOMAIN_ATS.includes(ats)) {
    if (ownDomainBoardUrl(ats, board) === null) {
      const how = ats === 'phenom' ? 'the site\'s host' : ats === 'successfactors' ? 'the site\'s host, or host/brand' : 'host/site';
      return `${ats} board ${show(board)} must be ${how}: a lowercase DNS name of the company's own, not local and not on a vendor's domain`;
    }
    return null;
  }
  return slugProblem(ats, board, 'board');
}

/**
 * @param {string} ats
 * @param {string} slug
 * @param {string} label
 */
function slugProblem(ats, slug, label) {
  if (!SLUG_RE.test(slug)) return `${label} ${show(slug)} has characters outside [A-Za-z0-9._-]`;
  if (slug.length < SLUG_MIN) return `${label} ${show(slug)} is too short to be a board id`;
  if (slug.length > SEGMENT_MAX && !DNS_LABEL_ATS.includes(ats)) return `${label} is ${slug.length} characters long; the limit is ${SEGMENT_MAX}`;
  if (!/^[A-Za-z0-9]/.test(slug) || !/[A-Za-z0-9]$/.test(slug)) return `${label} ${show(slug)} must start and end with a letter or digit`;
  if (slug.includes('..')) return `${label} ${show(slug)} contains ".."`;
  if (/^[0-9]+$/.test(slug)) return `${label} ${show(slug)} is numeric-only; ${ats} boards are named by a slug, not a number`;
  if (PLACEHOLDER_BOARDS.has(slug.toLowerCase())) return `${label} ${show(slug)} is a placeholder or a URL path word, not a board id`;
  if (SUBDOMAIN_ATS.includes(ats)) {
    if (slug !== slug.toLowerCase()) return `${ats} ${label}s are lowercase (the id is a subdomain): use ${show(slug.toLowerCase())}`;
    if (DNS_LABEL_ATS.includes(ats) && slug.length > SUBDOMAIN_LABEL_MAX) return `${ats} ${label}s are one subdomain label, at most ${SUBDOMAIN_LABEL_MAX} characters; this one has ${slug.length}`;
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug)) return `${ats} ${label}s are one subdomain label: lowercase letters, digits and hyphens`;
    if (Object.hasOwn(SUBDOMAIN_RESERVED_LABELS, ats) && SUBDOMAIN_RESERVED_LABELS[ats].includes(slug)) return `${label} ${show(slug)} is one of ${ats}'s own subdomains, not a board`;
  }
  if (ats === 'rippling' && !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(slug)) return `rippling ${label}s are letters, digits and hyphens`;
  if (ats === 'workable' && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(slug)) return `workable ${label}s are letters, digits, "_" and "-"`;
  if (ats === 'clearcompany' && !CLEARCOMPANY_SITE_RE.test(slug)) return `clearcompany ${label}s are the career site's id, a lowercase GUID`;
  if (ats === 'adp-myjobs' && ADP_MYJOBS_RESERVED.includes(slug.toLowerCase())) return `${label} ${show(slug)} is one of myjobs.adp.com's own routes, not a career site`;
  if (ats === 'adp-myjobs' && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(slug)) return `adp-myjobs ${label}s are letters, digits, "_" and "-"`;
  return null;
}

/** @param {string} board */
function oraclecloudBoardProblem(board) {
  const cut = board.indexOf('/');
  if (cut < 0 || board.indexOf('/', cut + 1) >= 0) return `oraclecloud board is "host/siteNumber", got ${show(board)}`;
  const host = board.slice(0, cut);
  const site = board.slice(cut + 1);
  if (!ORACLECLOUD_HOST_RE.test(host)) return `oraclecloud host ${show(host)} must be a tenant host on Oracle's cloud, in lowercase (<tenant>.fa.[region.][ocs.]oraclecloud[N].com)`;
  if (!ORACLECLOUD_SITE_RE.test(site)) return `oraclecloud site ${show(site)} must be 1 to 64 letters, digits, "_" or "-"`;
  return null;
}

/** @param {string} board */
function csodBoardProblem(board) {
  const parts = board.split('/');
  if (parts.length !== 3) return `csod board is "tenant/site/corp", got ${show(board)}`;
  const [tenant, site, corp] = parts;
  if (!CSOD_TENANT_RE.test(tenant)) return `csod tenant ${show(tenant)} must be one lowercase host label`;
  if (CSOD_RESERVED_TENANTS.includes(tenant) || CSOD_TENANT_TEST_RE.test(tenant)) return `csod tenant ${show(tenant)} is reserved or a test tenant, not a board`;
  if (!CSOD_SITE_RE.test(site)) return `csod site ${show(site)} must be a whole number from 1 to 999, without leading zeros`;
  if (!CSOD_CORP_RE.test(corp)) return `csod corp ${show(corp)} must be 1 to 60 letters, digits, "_" or "-"`;
  return null;
}

/** @param {string} board */
function sfClassicBoardProblem(board) {
  const parts = board.split('/');
  if (parts.length !== 3) return `successfactors-classic board is "label/eu|com/company", got ${show(board)}`;
  const [label, domain, company] = parts;
  if (!SF_CLASSIC_LABEL_RE.test(label)) return `successfactors-classic label ${show(label)} must be one lowercase host label (career5)`;
  if (!SF_CLASSIC_DOMAINS.includes(domain)) return `successfactors-classic domain ${show(domain)} is not one of: ${SF_CLASSIC_DOMAINS.join(', ')}`;
  if (!SF_CLASSIC_COMPANY_RE.test(company)) return `successfactors-classic company ${show(company)} must be 1 to 64 letters, digits, "_" or "-"`;
  if (PLACEHOLDER_BOARDS.has(company.toLowerCase())) return `successfactors-classic company ${show(company)} is a placeholder, not a company id`;
  return null;
}

/** @param {string} board */
function workdayBoardProblem(board) {
  const parts = board.split('/');
  if (parts.length !== 3) return `workday board is "tenant/wdN/site", got ${show(board)}`;
  const [tenant, instance, site] = parts;
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(tenant)) return `workday tenant ${show(tenant)} must be lowercase letters, digits, "_" or "-" (it is a host name label)`;
  if (tenant.length > SEGMENT_MAX) return `workday tenant is ${tenant.length} characters long; the limit is ${SEGMENT_MAX}`;
  if (/^[0-9]+$/.test(tenant)) return `workday tenant ${show(tenant)} is numeric-only`;
  if (PLACEHOLDER_BOARDS.has(tenant)) return `workday tenant ${show(tenant)} is a placeholder, not a tenant`;
  if (!WORKDAY_INSTANCE_RE.test(instance)) return `workday instance ${show(instance)} must be "wd" and a number (wd1, wd5, wd103)`;
  if (!WORKDAY_SEGMENT_RE.test(site)) return `workday site ${show(site)} has characters outside [A-Za-z0-9_-]`;
  if (site.length > SEGMENT_MAX) return `workday site is ${site.length} characters long; the limit is ${SEGMENT_MAX}`;
  if (site === 'wday') return 'workday site "wday" is the CXS API path, not a site';
  if (/^[a-z]{2}-[A-Z]{2}$/.test(site)) return `workday site ${show(site)} is a locale; the site is the path segment after it`;
  if (/^[0-9]+$/.test(site)) return `workday site ${show(site)} is numeric-only`;
  return null;
}

/**
 * What makes two rows the same board: the careers URL ignoring letter case and,
 * for Workday, the tenant/wdN/site whichever host form serves it.
 * @param {any} row
 */
export function boardIdentity(row) {
  if (row.ats === 'workday' && typeof row.board === 'string') return `workday:${row.board.toLowerCase()}`;
  return String(row.careers_url).toLowerCase();
}

// ── URL → board ─────────────────────────────────────────────────────────

/** @typedef {{ats: string, region?: string, board: string, workday_host?: string}} BoardCoords */

const GREENHOUSE_HOSTS = Object.freeze({
  'job-boards.greenhouse.io': 'us',
  'boards.greenhouse.io': 'us',
  'job-boards.eu.greenhouse.io': 'eu',
  'boards.eu.greenhouse.io': 'eu',
});
const LEVER_HOSTS = Object.freeze({ 'jobs.lever.co': 'us', 'jobs.eu.lever.co': 'eu' });
/** ATS whose board is the first path segment on one fixed host. */
const PATH_HOSTS = Object.freeze({
  'jobs.ashbyhq.com': 'ashby',
  'apply.workable.com': 'workable',
  'careers.smartrecruiters.com': 'smartrecruiters',
  'jobs.smartrecruiters.com': 'smartrecruiters',
  'ats.rippling.com': 'rippling',
  'jobs.jobvite.com': 'jobvite',
  'myjobs.adp.com': 'adp-myjobs',
});
/** ATS whose board is the company's subdomain. */
const SUBDOMAIN_HOSTS = Object.freeze({
  'recruitee.com': 'recruitee',
  'breezy.hr': 'breezy',
  'bamboohr.com': 'bamboohr',
  'pinpointhq.com': 'pinpoint',
  'applicantpro.com': 'applicantpro',
  'careers.hibob.com': 'hibob',
  'hirehive.com': 'hirehive',
  'homerun.co': 'homerun',
  'applytojob.com': 'jazzhr',
  'keka.com': 'keka',
  'prevueaps.ca': 'prevueaps',
  'schoolspring.com': 'schoolspring',
  'taleez.com': 'taleez',
  'teamtailor.com': 'teamtailor',
  // Trakstar Hire, and its legacy Recruiterbox host for the same client.
  'hire.trakstar.com': 'trakstar',
  'recruiterbox.com': 'trakstar',
  'turbohire.co': 'turbohire',
  'avature.net': 'avature',
  'eightfold.ai': 'eightfold',
});
/**
 * ATS whose board is the company's subdomain on one of several hosts: the ATS,
 * and the region that host is (none on the default host).
 * @type {Readonly<Record<string, [string, string|null]>>}
 */
const REGION_SUBDOMAIN_HOSTS = Object.freeze({
  'jobs.personio.de': ['personio', null],
  'jobs.personio.com': ['personio', 'com'],
  'zohorecruit.com': ['zoho-recruit', null],
  'zohorecruit.com.au': ['zoho-recruit', 'au'],
  'zohorecruit.ca': ['zoho-recruit', 'ca'],
  'zohorecruit.com.cn': ['zoho-recruit', 'cn'],
  'zohorecruit.eu': ['zoho-recruit', 'eu'],
  'zohorecruit.in': ['zoho-recruit', 'in'],
  'zohorecruit.jp': ['zoho-recruit', 'jp'],
  'zohorecruit.sa': ['zoho-recruit', 'sa'],
});
// The vendor's own subdomains: never a company board. Applied to the subdomain
// ATS admitted first; the others (DNS_LABEL_ATS) refuse the subdomains their
// provider names (SUBDOMAIN_RESERVED_LABELS), here and in the validator alike.
const VENDOR_SUBDOMAINS = new Set(['www', 'app', 'api', 'help', 'support', 'status', 'blog', 'docs', 'careers', 'jobs', 'developers', 'marketplace']);
const VENDOR_SUBDOMAINS_ATS = new Set(SUBDOMAIN_ATS.filter((ats) => !DNS_LABEL_ATS.includes(ats)));

const CSOD_HOST_RE = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.csod\.com$/;
const SF_CLASSIC_HOST_RE = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.successfactors\.(eu|com)$/;
const WORKDAY_JOBS_HOST_RE = /^([a-z0-9][a-z0-9_-]*)\.(wd[0-9]{1,3})\.myworkdayjobs\.com$/;
const WORKDAY_SITE_HOST_RE = /^(wd[0-9]{1,3})\.myworkdaysite\.com$/;
// A locale prefix in a Workday path: en-US, fr-FR.
const WORKDAY_LOCALE_RE = /^[a-z]{2}-[A-Z]{2}$/;

/**
 * The board a URL names, without checks: the raw reading of its host and path.
 * @param {URL} u
 * @returns {BoardCoords | {error: string}}
 */
function readCoords(u) {
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  const segs = u.pathname.split('/').filter(Boolean);

  if (Object.hasOwn(GREENHOUSE_HOSTS, host)) {
    let board = segs[0];
    // Embedded boards name the board in ?for= (/embed/job_board?for=acme).
    if (!board || board === 'embed') board = u.searchParams.get('for') || '';
    if (!board) return { error: 'a Greenhouse URL without a board id' };
    return { ats: 'greenhouse', region: GREENHOUSE_HOSTS[/** @type {keyof typeof GREENHOUSE_HOSTS} */ (host)], board };
  }
  if (Object.hasOwn(LEVER_HOSTS, host)) {
    if (!segs[0]) return { error: 'a Lever URL without a board id' };
    return { ats: 'lever', region: LEVER_HOSTS[/** @type {keyof typeof LEVER_HOSTS} */ (host)], board: segs[0] };
  }
  if (host === 'ats.rippling.com') {
    // A locale (/en-GB/) or an /embed/ before the slug is read past, as the provider does.
    const board = ripplingBoardSlug(u.pathname);
    return board ? { ats: 'rippling', board } : { error: 'a rippling URL without a board id' };
  }
  if (Object.hasOwn(PATH_HOSTS, host)) {
    const ats = PATH_HOSTS[/** @type {keyof typeof PATH_HOSTS} */ (host)];
    if (!segs[0]) return { error: `a ${ats} URL without a board id` };
    if (ats === 'workable' && segs[0] === 'j') return { error: 'a Workable job link (/j/<code>) does not name the company; use apply.workable.com/<company>' };
    return { ats, board: segs[0] };
  }
  if (host === 'join.com' || host === 'www.join.com') {
    if (segs[0] !== 'companies' || !segs[1]) return { error: 'a JOIN board is join.com/companies/<company>' };
    return { ats: 'join', board: segs[1] };
  }
  // Homerun's feed of a board: feed.homerun.co/<company>. These two aliases are
  // read from the path as their providers read it, so an empty segment
  // (feed.homerun.co//acme) is not skipped over.
  if (host === 'feed.homerun.co') {
    const slug = u.pathname.split('/')[1];
    if (!slug) return { error: 'a Homerun feed URL is feed.homerun.co/<company>' };
    return { ats: 'homerun', board: slug.toLowerCase() };
  }
  // ApplicantPro's legacy posting links: www.applicantpro.com/openings/<company>/jobs/<id>.
  if (host === 'www.applicantpro.com' && segs[0]?.toLowerCase() === 'openings') {
    const m = /^\/openings\/([^/]+)(?:\/|$)/i.exec(u.pathname);
    if (!m) return { error: 'an ApplicantPro openings URL is www.applicantpro.com/openings/<company>/…' };
    return { ats: 'applicantpro', board: m[1].toLowerCase() };
  }
  // ClearCompany: the career site's id, in the API path or in the career-site script's siteId parameter.
  if (host === 'careers-api.clearcompany.com') {
    if (segs[0] !== 'v1' || !segs[1]) return { error: 'a ClearCompany board is careers-api.clearcompany.com/v1/<siteId>' };
    return { ats: 'clearcompany', board: segs[1].toLowerCase() };
  }
  if (host === 'careers-content.clearcompany.com') {
    const id = [...u.searchParams].find(([k]) => k.toLowerCase() === 'siteid')?.[1];
    if (!id) return { error: 'a ClearCompany career-site URL names its site in ?siteId=' };
    return { ats: 'clearcompany', board: id.toLowerCase() };
  }
  if ((host === 'taleez.com' || host === 'www.taleez.com') && segs[0] === 'apply') {
    return { error: 'a Taleez job link (taleez.com/apply/<job>) does not name the company; use <company>.taleez.com' };
  }
  for (const [suffix, ats] of Object.entries(SUBDOMAIN_HOSTS)) {
    if (host === suffix || !host.endsWith(`.${suffix}`)) continue;
    const label = host.slice(0, -(suffix.length + 1));
    if (label.includes('.')) return { error: `${host} is not a ${ats} board: the board is <company>.${suffix}` };
    if (VENDOR_SUBDOMAINS_ATS.has(ats) && VENDOR_SUBDOMAINS.has(label)) return { error: `${host} is ${ats}'s own site, not a company board` };
    return { ats, board: label };
  }
  for (const [suffix, [ats, region]] of Object.entries(REGION_SUBDOMAIN_HOSTS)) {
    if (host === suffix || !host.endsWith(`.${suffix}`)) continue;
    const label = host.slice(0, -(suffix.length + 1));
    if (label.includes('.')) return { error: `${host} is not a ${ats} board: the board is <company>.${suffix}` };
    return region ? { ats, region, board: label } : { ats, board: label };
  }
  // SuccessFactors' classic career page: <label>.successfactors.<eu|com>/career?company=<id>, the one form its
  // provider reads. The company id keeps its case; any other parameter is not part of the board.
  // Oracle Recruiting Cloud: <tenant>.fa.[region.][ocs.]oraclecloud[N].com/hcmUI/CandidateExperience/<lang>/sites/<site>/…
  if (ORACLECLOUD_HOST_RE.test(host)) {
    const ce = segs.indexOf('CandidateExperience');
    const site = ce >= 0 && segs[ce + 2] === 'sites' ? segs[ce + 3] : undefined;
    if (!site) return { error: 'an Oracle Recruiting Cloud board is <host>/hcmUI/CandidateExperience/<lang>/sites/<site>' };
    return { ats: 'oraclecloud', board: `${host}/${site}` };
  }
  // Cornerstone OnDemand: <tenant>.csod.com/ux/ats/careersite/<site>/home?c=<corp>, the one form its provider reads.
  const cs = CSOD_HOST_RE.exec(host);
  if (cs) {
    const m = /^\/ux\/ats\/careersite\/([0-9]+)\/home\/?$/i.exec(u.pathname);
    const corp = u.searchParams.get('c');
    if (!m || !corp) return { error: 'a Cornerstone board is <tenant>.csod.com/ux/ats/careersite/<site>/home?c=<corp>' };
    return { ats: 'csod', board: `${cs[1]}/${m[1]}/${corp}` };
  }
  const sf = SF_CLASSIC_HOST_RE.exec(host);
  if (sf) {
    if (!/^\/career\/?$/.test(u.pathname)) return { error: 'a SuccessFactors classic board is <label>.successfactors.<eu|com>/career?company=<id>' };
    const company = u.searchParams.get('company');
    if (!company) return { error: 'a SuccessFactors classic board names its company in ?company=' };
    return { ats: 'successfactors-classic', board: `${sf[1]}/${sf[2]}/${company}` };
  }
  const jobs = WORKDAY_JOBS_HOST_RE.exec(host);
  if (jobs) {
    const [, tenant, instance] = jobs;
    let rest = segs;
    // The CXS API path: /wday/cxs/<tenant>/<site>/jobs.
    if (rest[0] === 'wday' && rest[1] === 'cxs') rest = rest.slice(3);
    else if (rest[0] && WORKDAY_LOCALE_RE.test(rest[0]) && rest[1]) rest = rest.slice(1);
    if (!rest[0]) return { error: 'a Workday URL without a site (<tenant>.<wdN>.myworkdayjobs.com/<site>)' };
    return { ats: 'workday', board: `${tenant}/${instance}/${rest[0]}`, workday_host: 'jobs' };
  }
  const site = WORKDAY_SITE_HOST_RE.exec(host);
  if (site) {
    const [, instance] = site;
    let rest = segs;
    if (rest[0] && rest[0] !== 'recruiting' && WORKDAY_LOCALE_RE.test(rest[0])) rest = rest.slice(1);
    if (rest[0] !== 'recruiting' || !rest[1] || !rest[2]) return { error: 'a myworkdaysite.com board is <wdN>.myworkdaysite.com/recruiting/<tenant>/<site>' };
    return { ats: 'workday', board: `${rest[1].toLowerCase()}/${instance}/${rest[2]}`, workday_host: 'site' };
  }
  return { error: `${host} is not a board host of a supported ATS (${BOARD_ATS.join(', ')})` };
}

/**
 * Read a board URL back into registry coordinates: the reverse of
 * buildBoardUrl(). Accepts the canonical URL and the other forms that name the
 * same board (job posting links, legacy hosts, locale prefixes, http://, no
 * scheme). The answer is checked: the board id must be valid for its ATS, and
 * the canonical URL built from the coordinates must read back to the same
 * coordinates.
 * @param {unknown} raw
 * @returns {(BoardCoords & {careers_url: string}) | {error: string}}
 */
export function parseBoardUrl(raw) {
  let text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { error: 'no URL' };
  if (/\s/.test(text)) return { error: 'a URL has no spaces' };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`;
  let u;
  try { u = new URL(text); } catch { return { error: 'not a URL' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: `${u.protocol} is not a web URL` };
  if (u.username || u.password) return { error: 'a URL with a user name or password' };
  if (u.port) return { error: 'a URL with a port is not a board URL' };
  const coords = readCoords(u);
  if ('error' in coords) return coords;
  const problem = boardProblem(coords.ats, coords.board);
  if (problem) return { error: problem };
  const careers = buildBoardUrl(coords);
  if (!careers) return { error: `${coords.ats} board ${JSON.stringify(coords.board)} does not build a board URL` };
  const again = readCoords(new URL(careers));
  if (!isDeepStrictEqual(again, coords)) return { error: `the canonical URL ${careers} does not read back to the same board` };
  return { ...coords, careers_url: careers };
}
