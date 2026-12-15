import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWorkflowSummary, summarizeFlows } from '../src/workflows.js';

const nodes = [
  { id: 'tab1', type: 'tab', label: 'Omni Workflow Intake' },
  { id: 'in', type: 'http in', z: 'tab1' },
  { id: 'validate', type: 'function', z: 'tab1' },
  { id: 'request', type: 'http request', z: 'tab1' },
  { id: 'response', type: 'http response', z: 'tab1' },
  { id: 'orphan', type: 'debug' },
];

test('flow summary groups nodes by tab and type', () => {
  const summary = summarizeFlows(nodes);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].label, 'Omni Workflow Intake');
  assert.equal(summary[0].nodes, 4);
  assert.deepEqual(
    summary[0].types.find((entry) => entry.type === 'function'),
    { type: 'function', count: 1 },
  );
});

test('workflow summary handles unavailability without throwing', async () => {
  const missing = await fetchWorkflowSummary({ url: '' });
  assert.deepEqual(missing, { available: false, flows: [] });

  const failing = await fetchWorkflowSummary({
    url: 'http://workflow:1880',
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  assert.equal(failing.available, false);
  assert.equal(failing.status, 503);

  const ok = await fetchWorkflowSummary({
    url: 'http://workflow:1880/',
    fetchImpl: async (url) => {
      assert.equal(url, 'http://workflow:1880/flows');
      return { ok: true, json: async () => nodes };
    },
  });
  assert.equal(ok.available, true);
  assert.equal(ok.flows[0].nodes, 4);
});
