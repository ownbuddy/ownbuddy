// Plain-word labels for the analytics: role kind, place and seniority from free text (copy of the old dashboard's analytics-metrics.mjs).

export function canonicalizeArchetype(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value || ['unknown', 'none', 'n/a', '—', '-'].includes(value) || value.startsWith('none ')) return 'Unclassified';
  if (value.includes('agentic') || value.includes('automation')) return 'Agentic & Automation';
  if (value.includes('solutions architect') || value.includes('forward deployed') || value.includes('deployment architect')) return 'AI Solutions & FDE';
  // 'ai' and 'pm' are whole words here: as substrings they match 'supply chain'
  // and 'development', which sent unrelated roles into the PM buckets.
  const hasAi = /\b(gen)?ai\b/.test(value);
  const hasPm = /\bpm\b/.test(value);
  if (value.includes('technical ai pm') || (hasAi && hasPm) || (hasAi && value.includes('product manager'))) return 'Technical AI PM';
  if (value.includes('llmops') || value.includes('mlops') || value.includes('platform') || value.includes('infrastructure')) return 'AI Platform & LLMOps';
  if (value.includes('ai/ml') || value.includes('ml engineer') || value.includes('ai engineer') || value.includes('ki- entwickler') || value.includes('genai') || value.includes('applied ai')) return 'AI & ML Engineering';
  if (value.includes('transformation') || value.includes('strategy') || value.includes('consultant') || value.includes('governance') || value.includes('policy')) return 'AI Transformation & Governance';
  if (/full[- ]?stack|back[- ]?end|front[- ]?end|(?:software|product|founding|web|mobile) (?:engineer|developer)/.test(value)) return 'Software Engineering';
  if (value.includes('product') || value.includes('project') || value.includes('program') || hasPm || value.includes('projektkoordin')) return 'Product & Program Mgmt';
  if (value.includes('data') || value.includes('analytics') || value.includes('business intelligence')) return 'Data & Analytics';
  if (value.includes('support') || value.includes('helpdesk') || value.includes('service desk') || value.includes('customer service') || value.includes('onboarding') || value.includes('administrator') || value.includes('operations') || /\badmin\b/.test(value)) return 'IT & Technical Operations';
  if (value.includes('research') || value.includes('wissenschaft') || value.includes('universit') || value.includes('bildung')) return 'Research & Academia';
  return 'Other / Cross-Functional';
}

function titleCase(value) {
  return value
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(' ');
}

export function canonicalizeLocation(raw) {
  const value = String(raw ?? '').trim();
  if (!value || ['—', '-', 'N/A'].includes(value) || /^(?:unknown|none|not stated|not specified|\*\*blank)/i.test(value) || /^(?:azure|aws|gcp|remote|hybrid|on[- ]?site)$/i.test(value)) return '';
  const parts = value.split(',').map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return '';
  const aliases = {
    'kuala lumpur': 'Kuala Lumpur',
    'petaling jaya': 'Petaling Jaya',
    cyberjaya: 'Cyberjaya',
    singapore: 'Singapore',
    münchen: 'Munich',
    munich: 'Munich',
    zürich: 'Zurich',
    zurich: 'Zurich',
    wien: 'Vienna',
    vienna: 'Vienna',
  };
  const first = parts[0].toLowerCase();
  const city = aliases[first] ?? titleCase(parts[0]);
  // Collapse known city variants ('Singapore, On-site', state/province
  // suffixes, and country-qualified labels) into the same TUI bucket.
  if (aliases[first]) return city;
  // Whole words only: a prefix test also threw away real places like 'Idaho Falls'.
  if (/^(?:req|requisition|jobs?|id|users?|applicants?)\b/i.test(city)) return '';
  if (parts.length === 1) {
    return city;
  }
  return `${city}, ${parts.slice(1).map((part) => part.length <= 2 ? part.toUpperCase() : titleCase(part)).join(', ')}`;
}

export function deriveSeniority(role = '') {
  const value = String(role).toLowerCase();
  if (/\b(chief|vp|vice president|director|head of)\b/.test(value)) return 'Executive';
  if (/\b(staff|principal)\b/.test(value)) return 'Staff / Principal';
  if (/\b(lead|manager|management)\b/.test(value)) return 'Lead / Manager';
  if (/\b(senior|sr\.?|expert)\b/.test(value)) return 'Senior';
  if (/\b(junior|jr\.?|graduate|grad|intern|internship|trainee|entry|campus|protege|protégé)\b/.test(value)) return 'Junior / Entry';
  return 'Mid-Level';
}

