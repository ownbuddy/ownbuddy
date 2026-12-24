// tests/instruction-contract.test.mjs: the instruction files and states.yml
// still promise what the programs rely on. $0, no network, no AI calls.
//   1. batch-prompt.md's Machine Summary has exactly these fields and values.
//   2. The evaluation playbooks still call the two read-only check programs.
//   3. Every status spelling a tracker may already hold is known to states.yml.
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { pass, fail, ROOT } from './helpers.mjs';
import { loadCanonicalStates } from '../tracker-utils.mjs';

console.log('\ninstruction files and status words');

const check = (label, cond, detail = '') => (cond ? pass(label) : fail(`${label}${detail ? `: ${detail}` : ''}`));
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

// A value is a type name, or the full list of allowed words.
const LEGITIMACY_TIERS = ['High Confidence', 'Proceed with Caution', 'Suspicious'];
const EVIDENCE_STATUS = ['supported', 'partial', 'unknown'];
const SUMMARY_SCHEMA = {
  company: 'string',
  role: 'string',
  job_facts_cache: 'map|null',
  score: 'number',
  legitimacy_tier: LEGITIMACY_TIERS,
  archetype: 'string',
  final_decision: ['Apply', 'Consider', 'Research first', 'Skip'],
  hard_stops: 'list',
  soft_gaps: 'list',
  top_strengths: 'list',
  risk_level: ['Low', 'Medium', 'High'],
  confidence: ['Low', 'Medium', 'High'],
  score_evidence: 'map',
  confidence_gaps: 'list',
  positioning_band: ['challenge', 'target', 'safety_net', 'out_of_scope', 'unknown'],
  positioning_band_reason: 'string',
  positioning_band_evidence: 'map',
  evidence_freshness: ['fresh', 'stale', 'not_evaluated'],
  next_action: 'string',
  work_auth: ['sponsors', 'not_needed', 'unstated', 'no_sponsorship'],
  discard_reasons: 'list',
  via: 'string|null',
  company_confidential: 'boolean',
  advertised_comp: 'string|null',
  reports_to: 'string|null',
  posting_location: 'string|null',
  requirement_importance: 'list',
  risk_summary: 'map',
};
const REQUIREMENT_ROW_SCHEMA = {
  requirement: 'string',
  jd_signal: 'string|null',
  evidence: ['stated', 'structural', 'inferred'],
  importance: ['critical', 'high', 'meaningful', 'preferred', 'low_signal'],
  match: ['strong', 'partial', 'missing', 'na'],
};
const RISK_SUMMARY_SCHEMA = {
  legitimacy: ['high_confidence', 'proceed_with_caution', 'suspicious'],
  classification: ['clear', 'flagged', 'not_evaluated'],
  culture: ['pass', 'caution', 'fail', 'not_evaluated'],
  interview_redflags: ['none', 'caution', 'warning', 'not_evaluated'],
  ai_infra: ['consistent', 'mismatch', 'not_evaluated'],
  ai_screening_disclosure: ['disclosed', 'corroborating_only', 'no_match', 'not_evaluated'],
  fixed_term: ['detected', 'not_detected', 'not_evaluated'],
  relocation_purchasing_power: ['computed', 'no_jurisdiction_match', 'not_evaluated'],
  vacancy_disclosure: ['states_vacancy', 'states_no_vacancy', 'silent_corroborating_only', 'no_match', 'not_evaluated'],
  unpaid_placement: ['states_unpaid', 'school_placement', 'not_evaluated'],
  candidate_fees: ['states_fee', 'not_evaluated'],
  accommodation_notice: ['states_accommodation', 'silent_corroborating_only', 'no_match', 'not_evaluated'],
};
const SCORE_EVIDENCE_SCHEMA = {
  cv_match: EVIDENCE_STATUS,
  north_star: EVIDENCE_STATUS,
  compensation: EVIDENCE_STATUS,
  culture: EVIDENCE_STATUS,
  red_flags: EVIDENCE_STATUS,
};
const POSITIONING_EVIDENCE_SCHEMA = {
  role_family: EVIDENCE_STATUS,
  seniority: EVIDENCE_STATUS,
  required_experience: EVIDENCE_STATUS,
  scope: EVIDENCE_STATUS,
};

const STATUS_WORDS = [
  'accept', 'accepted', 'aplicada', 'aplicado', 'applied', 'assessment',
  'basvuruldu', 'başvuruldu', 'cancelada', 'cerrada', 'condicional', 'contratada',
  'contratado', 'degerlendirildi', 'descartada', 'descartado', 'değerlendirildi', 'discarded',
  'entrevista', 'enviada', 'evaluada', 'evaluar', 'evaluated', 'gambit',
  'geo blocker', 'geo_blocker', 'hired', 'hold', 'interview', 'iptal edildi',
  'iptal_edildi', 'ise alindi', 'işe alindi', 'işe alındı', 'kabul edildi', 'kabul_edildi',
  'lapsed', 'monitor', 'mulakat', 'mülakat', 'no aplicar', 'no_aplicar',
  'oferta', 'offer', 'online assessment', 'online screening', 'online_assessment', 'rechazada',
  'rechazado', 'reddedildi', 'rejected', 'responded', 'respondido', 'screening',
  'sent', 'skip', 'spec', 'speculative', 'teklif', 'uygun degil',
  'uygun değil', 'uygun_degil', 'uygun_değil', 'verificar', 'yanit verildi', 'yanit_verildi',
  'yanıt verildi', 'yanıt_verildi', 'ıptal edildi', 'ıptal_edildi', '不投', '已入职',
  '已入職', '已关闭', '已回复', '已回覆', '已投递', '已投遞',
  '已拒絕', '已拒绝', '已放弃', '已放棄', '已申請', '已申请',
  '已評估', '已评估', '已關閉', '录用', '放弃', '放棄',
  '测评', '測評', '笔试', '筆試', '被拒', '跳过',
  '跳過', '錄用', '面試', '面试',
];

try {
  const yaml = (read('batch', 'batch-prompt.md').match(/#### Machine Summary[\s\S]*?```yaml\n([\s\S]*?)```/) || [])[1] || '';
  const lines = yaml.split('\n');
  const allowed = (text) => {
    const m = text.match(/"\{([^}]*\|[^}]*)\}"/);
    return m ? m[1].split('|').map((w) => w.trim()) : null;
  };
  const fieldsUnder = (parent) => {
    const out = [];
    const start = lines.findIndex((l) => l.startsWith(`${parent}:`));
    if (start === -1) return out;
    for (const l of lines.slice(start + 1)) {
      if (/^\S/.test(l)) break;
      const m = l.match(/^\s+(?:- )?([a-z_]+):(.*)$/);
      if (m) out.push([m[1], allowed(m[2])]);
    }
    return out;
  };
  const top = lines.map((l) => l.match(/^([a-z_]+):(.*)$/)).filter(Boolean).map((m) => [m[1], allowed(m[2])]);
  const problems = (fields, schema) => [
    ...Object.keys(schema).filter((k) => !fields.some(([f]) => f === k)).map((k) => `missing ${k}`),
    ...fields.filter(([k]) => !(k in schema)).map(([k]) => `new ${k}`),
    ...fields.filter(([k, words]) => k in schema && words && JSON.stringify(words) !== JSON.stringify(schema[k])).map(([k]) => `other values for ${k}`),
  ];
  for (const [name, fields, schema] of [
    ['the Machine Summary', top, SUMMARY_SCHEMA],
    ['risk_summary', fieldsUnder('risk_summary'), RISK_SUMMARY_SCHEMA],
    ['requirement_importance', fieldsUnder('requirement_importance'), REQUIREMENT_ROW_SCHEMA],
    ['score_evidence', fieldsUnder('score_evidence'), SCORE_EVIDENCE_SCHEMA],
    ['positioning_band_evidence', fieldsUnder('positioning_band_evidence'), POSITIONING_EVIDENCE_SCHEMA],
  ]) {
    const wrong = problems(fields, schema);
    check(`batch-prompt.md lists the fields and allowed values of ${name}`, fields.length > 0 && wrong.length === 0, wrong.join(', '));
  }

  const playbooks = read('modes', '_shared.md') + read('modes', 'oferta.md');
  check('the evaluation playbooks call cv-sync-check.mjs and company-history.mjs, and both exist',
    playbooks.includes('`node cv-sync-check.mjs`') && playbooks.includes('node company-history.mjs --company <company>')
      && existsSync(join(ROOT, 'cv-sync-check.mjs')) && existsSync(join(ROOT, 'company-history.mjs')));

  const known = new Set(loadCanonicalStates(join(ROOT, 'templates', 'states.yml'))
    .flatMap((st) => [st.id, st.label, ...st.aliases].filter(Boolean).map((w) => String(w).toLowerCase())));
  const unknown = STATUS_WORDS.filter((w) => !known.has(w));
  check(`states.yml knows all ${STATUS_WORDS.length} status spellings`, STATUS_WORDS.length > 0 && unknown.length === 0, unknown.join(', '));
} catch (e) {
  fail(`instruction contract test crashed: ${e.message}`);
}
