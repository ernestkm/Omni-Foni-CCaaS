const ALLOWED = new Set([
  'MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD',
  'Unlicense', 'CC0-1.0', 'OFL-1.1', 'BlueOak-1.0.0', 'PostgreSQL',
  'MPL-2.0', 'AGPL-3.0-only', 'AGPL-3.0-or-later', 'Zlib', 'X11',
  'WTFPL', 'Artistic-2.0', 'Python-2.0', 'CC-BY-4.0',
]);

export function parseAllowlist(text) {
  return String(text || '')
    .split('\n')
    .map((line) => line.replace(/#.*/, '').trim())
    .filter(Boolean);
}

export function classifyLicense(expression) {
  const value = String(expression || 'NOASSERTION').trim();
  if (!value || value === 'NOASSERTION' || value === 'NONE') return 'review';
  const tokens = value
    .replace(/[()]/g, ' ')
    .split(/\s+(?:AND|OR|WITH)\s+|\s+/i)
    .filter(Boolean);
  if (tokens.length === 0) return 'review';
  return tokens.every((token) => ALLOWED.has(token)) ? 'allowed' : 'review';
}

export function reviewSbom(spdx, { allowlist = [] } = {}) {
  const packages = Array.isArray(spdx?.packages) ? spdx.packages : [];
  const byLicense = {};
  const review = [];
  for (const pkg of packages) {
    const license = pkg.licenseDeclared || pkg.licenseConcluded || 'NOASSERTION';
    byLicense[license] = (byLicense[license] || 0) + 1;
    if (classifyLicense(license) === 'review' && !allowlist.includes(pkg.name)) {
      review.push({
        name: pkg.name || 'unknown',
        version: pkg.versionInfo || '',
        license,
      });
    }
  }
  review.sort((a, b) => a.license.localeCompare(b.license) || a.name.localeCompare(b.name));
  return {
    total: packages.length,
    allowed: packages.length - review.length,
    review: review.length,
    reviewPackages: review,
    byLicense,
  };
}
