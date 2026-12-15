import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreTranscript } from '../src/qa.js';

const GOOD = [
  'Agent: Hello, good afternoon. This is Thandi speaking.',
  'Caller: I was charged twice.',
  'Agent: I am sorry about that. I understand the frustration.',
  'Agent: I have logged a ticket and the reference is T-1234. The refund will be sent today.',
  'Agent: Thank you, anything else? Have a great day.',
].join('\n');

test('a complete, empathetic call scores highly', () => {
  const result = scoreTranscript({ transcript: GOOD });
  assert.ok(result.score >= 85, `score ${result.score}`);
  assert.equal(result.grade, 'A');
  assert.equal(result.pciDetected, false);
  assert.equal(result.checks.every((check) => check.passed), true);
});

test('a poor call scores lower and identifies failed checks', () => {
  const result = scoreTranscript({
    transcript: 'Caller: I need help. Agent: What? Caller: You charged me twice. Agent: Not my problem.',
  });
  assert.ok(result.score < 55, `score ${result.score}`);
  assert.ok(result.checks.filter((check) => !check.passed).length >= 3);
});

test('card data is flagged and redacted in evidence', () => {
  const result = scoreTranscript({
    transcript: `Agent: Hello. Caller: My card is 4111 1111 1111 1111. Agent: Sorry, I will fix that. Ticket created. Thank you, goodbye.`,
  });
  assert.equal(result.pciDetected, true);
  const pci = result.checks.find((check) => check.id === 'no_pci_exposure');
  assert.equal(pci.passed, false);
  assert.equal(String(pci.evidence).includes('4111'), false);
});

test('short transcripts are rejected', () => {
  assert.throws(() => scoreTranscript({ transcript: 'short' }), /transcript/);
  assert.throws(() => scoreTranscript({ transcript: 'x'.repeat(200_001) }), /transcript/);
});
