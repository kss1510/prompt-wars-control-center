import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUNDS, MAX_TOTAL, DEFAULT_ROUND_TASKS, roundFieldLabel, roundFieldPlaceholder } from '../../src/data.js';

test('the four official rounds remain in order with their original maximums', () => {
  assert.deepEqual(ROUNDS.map(round => [round.id, round.name, round.max]), [
    [1, 'Prompt Golf', 25],
    [2, 'Guardrail Challenge', 30],
    [3, 'Artifact Forge', 35],
    [4, 'AI Survival Dilemma', 40]
  ]);
  assert.equal(MAX_TOTAL, 130);
});

test('every round rubric adds up to its advertised maximum', () => {
  for (const round of ROUNDS) {
    assert.ok(round.criteria.length > 0, `${round.name} needs scoring criteria`);
    assert.equal(
      round.criteria.reduce((sum, criterion) => sum + criterion.max, 0),
      round.max,
      `${round.name} criterion totals must equal ${round.max}`
    );
    for (const criterion of round.criteria) {
      assert.ok(Number.isInteger(criterion.max) && criterion.max > 0,
        `${round.name}: ${criterion.name} should have a positive integer maximum`);
    }
  }
});

test('pre-round descriptions prepare teams without leaking the exact question specs', () => {
  for (const round of ROUNDS) {
    assert.doesNotMatch(round.desc, /R-A-I-N|CampusVault|SplitBook|Tech-Fest/i);
    if (round.responsible) assert.doesNotMatch(round.responsible, /CampusVault/i);
  }
});

test('Round 4 keeps the surprise update hidden until released', () => {
  const r4 = ROUNDS.find(r => r.id === 4);
  const leakPattern = /\b(?:surprise|twist|after the update|mid-round|update drops)\b/i;
  assert.doesNotMatch(r4.desc, leakPattern);
  assert.doesNotMatch(r4.deliverable, leakPattern);
  assert.doesNotMatch(DEFAULT_ROUND_TASKS[4], leakPattern);
  const revField = r4.fields.find(f => f.key === 'revised_plan');
  for (const f of r4.fields) {
    assert.doesNotMatch(roundFieldLabel(f, { round_id: 4, update_released_at: null, update_text: null }), leakPattern);
    assert.doesNotMatch(roundFieldPlaceholder(f, { round_id: 4, update_released_at: null, update_text: null }), leakPattern);
  }
  assert.equal(
    roundFieldLabel(revField, { round_id: 4, update_released_at: '2026-12-09T10:00:00Z', update_text: 'Power cut' }),
    'Revised plan after the update'
  );
});
