export function isRateLimit(message) {
  return /\b429(?:\s+Too Many Requests|\s*$)/i.test(message || '');
}

export function classifyOutcome(rowCount, errorText, diagnostics) {
  if (rowCount > 0) return 'active';
  const text = errorText || '';
  if (diagnostics?.accessDenied || (!diagnostics?.probes && /\b40[13]\b|bot koruması/i.test(text))) return 'blocked';
  if (diagnostics?.probes?.some((probe) => probe.status === 429)
    || diagnostics?.errors?.some((error) => error.status === 429)
    || isRateLimit(text)) return 'rate_limited';
  if (/fetch failed|ENOTFOUND|ECONNREFUSED/i.test(text)) return 'unreachable';
  return 'no_structured_data';
}
