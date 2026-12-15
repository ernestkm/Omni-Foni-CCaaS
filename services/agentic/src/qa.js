import { ValidationError } from '@omni/shared';
import { redactPii } from './guardrails.js';

const CARD_PATTERN = /\b(?:\d[ -]*?){13,19}\b/;
const PROFANITY_PATTERN = /\b(damn|hell|stupid|idiot)\b/i;

const CHECKS = [
  {
    id: 'greeting',
    label: 'Greeting',
    points: 15,
    pattern: /\b(hello|hi|good (morning|afternoon|evening)|welcome)\b/i,
    expect: 'present',
  },
  {
    id: 'identification',
    label: 'Agent identification',
    points: 10,
    pattern: /\b(my name is|this is|speaking)\b/i,
    expect: 'present',
  },
  {
    id: 'empathy',
    label: 'Empathy',
    points: 15,
    pattern: /\b(sorry|apolog|understand|appreciate|frustrat)\b/i,
    expect: 'present',
  },
  {
    id: 'resolution',
    label: 'Resolution or next step',
    points: 20,
    pattern: /\b(resolved|fixed|refund|ticket|reference|next step|will send|escalat)\b/i,
    expect: 'present',
  },
  {
    id: 'closing',
    label: 'Closing',
    points: 10,
    pattern: /\b(anything else|thank you|have a (good|great) day|goodbye)\b/i,
    expect: 'present',
  },
  {
    id: 'no_pci_exposure',
    label: 'No card data spoken',
    points: 20,
    pattern: CARD_PATTERN,
    expect: 'absent',
  },
  {
    id: 'no_profanity',
    label: 'Professional language',
    points: 10,
    pattern: PROFANITY_PATTERN,
    expect: 'absent',
  },
];

function evidenceFor(transcript, pattern) {
  const match = transcript.match(pattern);
  if (!match || match.index === undefined) return null;
  const start = Math.max(0, match.index - 40);
  return redactPii(transcript.slice(start, start + 160)).trim();
}

export function scoreTranscript({ transcript, metadata = {} } = {}) {
  if (typeof transcript !== 'string' || transcript.trim().length < 10 || transcript.length > 200_000) {
    throw new ValidationError('transcript must be 10-200000 characters');
  }
  const checks = CHECKS.map((check) => {
    const found = check.pattern.test(transcript);
    const passed = check.expect === 'present' ? found : !found;
    return {
      id: check.id,
      label: check.label,
      points: check.points,
      earned: passed ? check.points : 0,
      passed,
      evidence: found ? evidenceFor(transcript, check.pattern) : null,
    };
  });
  const earned = checks.reduce((sum, check) => sum + check.earned, 0);
  const max = checks.reduce((sum, check) => sum + check.points, 0);
  const score = Math.round((earned / max) * 100);
  return {
    score,
    grade: score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : 'D',
    summary: `${checks.filter((check) => check.passed).length}/${checks.length} checks passed`,
    pciDetected: checks.find((check) => check.id === 'no_pci_exposure')?.passed === false,
    checks,
    metadata,
  };
}
