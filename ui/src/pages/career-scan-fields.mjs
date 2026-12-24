// The shared form fields of a free scan (job boards, days, limit and the six word boxes). Used by the Free scan tab and the scheduled scans.
import { html, raw } from '../html.mjs';
import { plural } from '../text.mjs';
import { ATS_SOURCES, ATS_LABEL, DEFAULT_FILTERS } from '../data/explore.mjs';

const opt = (value, label, on) => html`<option value="${value}"${on ? raw(' selected') : ''}>${label}</option>`;

// A saved search may hold only some of the filters (no job boards, say): the rest are the defaults.
export const scanFields = (given) => { const f = { ...DEFAULT_FILTERS, ...given }; return html`
<div class="scan-wide"><label>Job boards to look at</label><div class="scan-checks">${ATS_SOURCES.map((a) => html`<label><input type="checkbox" name="ats" value="${a}"${f.ats.includes(a) ? raw(' checked') : ''}> ${ATS_LABEL[a]}</label>`)}</div></div>
<div><label for="since">Posted in the last</label><select id="since" name="since">${[1, 3, 7, 14, 30].map((d) => opt(String(d), plural(d, 'day'), d === f.sinceDays))}</select></div>
<div><label for="limit">Companies per job board</label><select id="limit" name="limit">${[50, 100, 150, 300, 500].map((n) => opt(String(n), String(n), n === f.limitPerAts))}</select></div>
<div><label for="positive">Title words (one per line, any of them)</label><textarea id="positive" name="positive" rows="3" maxlength="2000">${f.positive.join('\n')}</textarea></div>
<div><label for="negative">Leave out titles with</label><textarea id="negative" name="negative" rows="3" maxlength="2000">${f.negative.join('\n')}</textarea></div>
<div><label for="allow">Places to keep (empty means all)</label><textarea id="allow" name="allow" rows="3" maxlength="2000">${f.allow.join('\n')}</textarea></div>
<div><label for="block">Places to leave out</label><textarea id="block" name="block" rows="3" maxlength="2000">${f.block.join('\n')}</textarea></div>
<div><label for="alwaysAllow">Always include places (for example remote)</label><textarea id="alwaysAllow" name="alwaysAllow" rows="2" maxlength="2000">${(f.alwaysAllow ?? []).join('\n')}</textarea></div>
<div><label for="blockHard">Never include places</label><textarea id="blockHard" name="blockHard" rows="2" maxlength="2000">${(f.blockHard ?? []).join('\n')}</textarea></div>`; };

