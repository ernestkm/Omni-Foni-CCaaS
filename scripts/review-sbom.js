#!/usr/bin/env node
// Reviews an SPDX JSON SBOM for copyleft or unknown licenses.
// Usage: node scripts/review-sbom.js <sbom.spdx.json> [--allow name1,name2]
import { readFile } from 'node:fs/promises';
import { parseAllowlist, reviewSbom } from './lib/sbom.js';

const file = process.argv[2];
if (!file || file.startsWith('--')) {
  console.error('usage: review-sbom.js <sbom.spdx.json> [--allow name1,name2]');
  process.exit(1);
}
const allowIndex = process.argv.indexOf('--allow');
const allowlist = allowIndex >= 0 && process.argv[allowIndex + 1]
  ? process.argv[allowIndex + 1].split(',').map((name) => name.trim()).filter(Boolean)
  : [];
const allowFileIndex = process.argv.indexOf('--allow-file');
if (allowFileIndex >= 0 && process.argv[allowFileIndex + 1]) {
  allowlist.push(...parseAllowlist(await readFile(process.argv[allowFileIndex + 1], 'utf8')));
}

const spdx = JSON.parse(await readFile(file, 'utf8'));
const result = reviewSbom(spdx, { allowlist });

console.log(`packages=${result.total} allowed=${result.allowed} review=${result.review}`);
for (const pkg of result.reviewPackages.slice(0, 60)) {
  console.log(`REVIEW ${pkg.license} ${pkg.name}${pkg.version ? `@${pkg.version}` : ''}`);
}
if (result.review > 60) console.log(`... ${result.review - 60} more`);
if (result.review > 0) {
  console.error('license review required for the packages above');
  process.exitCode = 1;
}
