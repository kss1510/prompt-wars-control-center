import test from 'node:test';
import assert from 'node:assert/strict';
import { playWesternWindWhistle, unlockImmersiveAudio } from '../../src/lib/immersiveMode.js';

test('immersive audio helpers handle headless environments without AudioContext gracefully', () => {
  assert.doesNotThrow(() => unlockImmersiveAudio());
  const stop = playWesternWindWhistle();
  assert.equal(typeof stop, 'function');
  assert.doesNotThrow(() => stop());
});

