import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyLicense, parseAllowlist, reviewSbom } from './sbom.js';

const spdx = {
  packages: [
    { name: 'a', versionInfo: '1', licenseDeclared: 'MIT' },
    { name: 'b', versionInfo: '2', licenseDeclared: 'Apache-2.0 AND MIT' },
    { name: 'c', versionInfo: '3', licenseDeclared: 'GPL-2.0-only' },
    { name: 'd', versionInfo: '4', licenseDeclared: 'NOASSERTION' },
    { name: 'e', versionInfo: '5', licenseDeclared: 'AGPL-3.0-only' },
  ],
};

test('license expressions are classified conservatively', () => {
  assert.equal(classifyLicense('MIT'), 'allowed');
  assert.equal(classifyLicense('MIT AND Apache-2.0'), 'allowed');
  assert.equal(classifyLicense('MIT OR GPL-2.0-only'), 'review');
  assert.equal(classifyLicense('GPL-2.0-or-later WITH Classpath-exception-2.0'), 'review');
  assert.equal(classifyLicense('NOASSERTION'), 'review');
  assert.equal(classifyLicense(''), 'review');
});

test('SBOM review reports copyleft and unknown packages', () => {
  const result = reviewSbom(spdx);
  assert.equal(result.total, 5);
  assert.equal(result.review, 2);
  assert.deepEqual(result.reviewPackages.map((pkg) => pkg.name), ['c', 'd']);
  assert.equal(result.byLicense.MIT, 1);
  assert.equal(result.byLicense['GPL-2.0-only'], 1);
});

test('allowlist files ignore comments and blanks', () => {
  assert.deepEqual(parseAllowlist('# note\nbusybox\n\n@omni/web  # ours\n'), ['busybox', '@omni/web']);
});

test('an allowlist suppresses reviewed package names', () => {
  const result = reviewSbom(spdx, { allowlist: ['c'] });
  assert.equal(result.review, 1);
  assert.equal(result.reviewPackages[0].name, 'd');
});
