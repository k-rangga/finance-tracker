import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPreloadEnvironment, shouldDeferPreloadOnDevice, shouldReusePooledScene, type StoryEnvironmentKey } from './preload';

test('buildPreloadEnvironment derives accurate dayPhase and Christmas flag from date and weather', () => {
  const morning = buildPreloadEnvironment(new Date(2026, 6, 15, 8, 30), 'sunny');
  assert.deepEqual(morning, { dayPhase: 'morning', weather: 'sunny', isChristmas: false });

  const night = buildPreloadEnvironment(new Date(2026, 10, 29, 22, 15), 'rain');
  assert.deepEqual(night, { dayPhase: 'night', weather: 'rain', isChristmas: false });

  const xmasSunset = buildPreloadEnvironment(new Date(2026, 11, 20, 17, 45), 'cloudy');
  assert.deepEqual(xmasSunset, { dayPhase: 'sunset', weather: 'cloudy', isChristmas: true });

  const weatherSunset = buildPreloadEnvironment(new Date(2026, 6, 15, 16, 40), 'sunset');
  assert.deepEqual(weatherSunset, { dayPhase: 'sunset', weather: 'sunset', isChristmas: false });

  const weatherNight = buildPreloadEnvironment(new Date(2026, 6, 15, 18, 45), 'night');
  assert.deepEqual(weatherNight, { dayPhase: 'night', weather: 'night', isChristmas: false });
});

test('shouldReusePooledScene matches identical environments and invalidates on dayPhase, weather, or season change', () => {
  const base: StoryEnvironmentKey = { dayPhase: 'afternoon', weather: 'sunny', isChristmas: false };

  assert.equal(shouldReusePooledScene(null, base), false);
  assert.equal(shouldReusePooledScene(base, { ...base }), true);
  assert.equal(shouldReusePooledScene(base, { ...base, dayPhase: 'sunset' }), false);
  assert.equal(shouldReusePooledScene(base, { ...base, weather: 'rain' }), false);
  assert.equal(shouldReusePooledScene(base, { ...base, isChristmas: true }), false);
});

test('shouldDeferPreloadOnDevice skips synchronous WebGL warmup on phones and touch devices', () => {
  assert.equal(shouldDeferPreloadOnDevice({ innerWidth: 390, coarsePointer: true }), true);
  assert.equal(shouldDeferPreloadOnDevice({ innerWidth: 720, coarsePointer: false }), true);
  assert.equal(shouldDeferPreloadOnDevice({ innerWidth: 1024, coarsePointer: true }), true);
  assert.equal(shouldDeferPreloadOnDevice({ innerWidth: 1280, coarsePointer: false }), false);
});
