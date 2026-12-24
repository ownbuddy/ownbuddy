// Pay as people write it, as whole numbers: "95000", "95.000", "95,000 EUR", "€95k". Anything else is null.
const CURRENCY = '(?:[\u20ac$\u00a3]|(?:EUR|USD|GBP|CHF|PLN|SEK|NOK|DKK|CZK|HUF|CAD|AUD|NZD|SGD|INR|AED)\\b)';
const PAY = new RegExp(`^${CURRENCY}?\\s*(?:(\\d{1,4}(?:[.,]\\d)?)\\s*k|(\\d{1,9}|\\d{1,3}(?:[.,]\\d{3})+))\\s*${CURRENCY}?$`, 'i');
export function payNumber(text) {
  const m = PAY.exec(String(text ?? '').trim());
  if (!m) return null;
  const n = m[1] ? Math.round(Number(m[1].replace(',', '.')) * 1000) : Number(m[2].replace(/[.,]/g, ''));
  return n > 0 && n < 1e9 ? n : null;
}

// "€95k-€115k", "$150K-200K", "150-200K", "85000 to 100000": [lowest, highest], or null when it is not a range.
export function payRange(text) {
  const said = String(text ?? '').trim().replace(/\s+(?:gross|brutto|per year|a year|yearly|p\.?a\.?)\.?$/i, '').replace(/\s+(?:gross|brutto)$/i, ''); // what stands behind the numbers
  const parts = said.split(/\s*(?:-|\u2013|\bto\b)\s*/);
  if (parts.length !== 2) return null;
  const [low, high] = parts.map(payNumber);
  if (low === null || high === null) return null;
  return [low < 1000 && high >= 1000 && /k/i.test(parts[1]) ? low * 1000 : low, high];
}

// The currency a saved range names, as its code, or ''.
export const payCurrency = (text) => (/€|\bEUR\b/i.test(text ?? '') ? 'EUR' : /£|\bGBP\b/i.test(text ?? '') ? 'GBP' : /\$|\bUSD\b/i.test(text ?? '') ? 'USD' : /\bCHF\b/i.test(text ?? '') ? 'CHF' : '');
