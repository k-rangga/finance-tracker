import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRONT_LEG,
  HIND_LEG,
  neutralStandPose,
  resolveWildlifeSchedule,
  solveCanineWalkLeg,
} from './kinematics';

test('neutral standing poses match athletic husky height and canine angulation', () => {
  const front = neutralStandPose(true);
  const hind = neutralStandPose(false);

  const frontStandY = -FRONT_LEG.hipY + front.reach;
  const hindStandY = -HIND_LEG.hipY + hind.reach;
  assert.ok(Math.abs(frontStandY - hindStandY) < 0.01, `Expected front (${frontStandY}) and hind (${hindStandY}) heights to match`);

  // Hind leg exhibits authentic canine Z-angulation: thigh forward (-), crus back (+), hock bends forward (-)
  assert.ok(hind.hipX < -0.2, 'hind thigh should angle forward');
  assert.ok(hind.kneeX > 0.5, 'hind stifle should angle crus backward');
  assert.ok(hind.ankleX < -0.3, 'hind hock should flex forward into vertical metatarsus');

  // Paws sit flat in world space
  assert.ok(Math.abs(front.hipX + front.kneeX + front.ankleX + front.pawX) < 1e-6);
  assert.ok(Math.abs(hind.hipX + hind.kneeX + hind.ankleX + hind.pawX) < 1e-6);
});

test('4-beat walk keeps >= 2 paws planted at every phase and lifts paws during swing', () => {
  const offsets = [0.0, 0.25, 0.5, 0.75];
  const isFronts = [false, true, false, true];

  for (let step = 0; step < 64; step++) {
    const gp = step / 64;
    let grounded = 0;
    for (let i = 0; i < 4; i++) {
      const pose = solveCanineWalkLeg(gp + offsets[i], isFronts[i], 1);
      if (pose.inStance) grounded++;
    }
    assert.ok(grounded >= 2, `Expected >= 2 grounded paws at phase ${gp}, got ${grounded}`);
  }

  for (const isFront of [true, false]) {
    const midStance = solveCanineWalkLeg(0.33, isFront, 1);
    const midSwing = solveCanineWalkLeg(0.81, isFront, 1);
    assert.ok(
      midSwing.reach < midStance.reach - 0.04,
      `Expected ${isFront ? 'front' : 'hind'} paw to lift clearly during swing (stance ${midStance.reach}, swing ${midSwing.reach})`,
    );

    // During stance, paw sweeps smoothly backward (+fwdZ -> -fwdZ)
    const td = solveCanineWalkLeg(0.01, isFront, 1);
    const po = solveCanineWalkLeg(0.64, isFront, 1);
    assert.ok(td.fwdZ > po.fwdZ + 0.2, `Expected ${isFront ? 'front' : 'hind'} stance sweep > 0.2m`);
  }
});

test('stance-to-swing and swing-to-stance transitions stay continuous without pops', () => {
  for (const isFront of [true, false]) {
    const beforeToeOff = solveCanineWalkLeg(0.659, isFront, 1);
    const afterToeOff = solveCanineWalkLeg(0.661, isFront, 1);
    assert.ok(Math.abs(beforeToeOff.hipX - afterToeOff.hipX) < 0.05);
    assert.ok(Math.abs(beforeToeOff.kneeX - afterToeOff.kneeX) < 0.08);

    const beforeTouchdown = solveCanineWalkLeg(0.999, isFront, 1);
    const afterTouchdown = solveCanineWalkLeg(0.001, isFront, 1);
    assert.ok(Math.abs(beforeTouchdown.hipX - afterTouchdown.hipX) < 0.05);
    assert.ok(Math.abs(beforeTouchdown.kneeX - afterTouchdown.kneeX) < 0.08);
  }
});

test('wildlife schedule adapts charming small animals to each time of day', () => {
  const morning = resolveWildlifeSchedule('morning', 'sunny');
  assert.equal(morning.perchedSongbirds, true);
  assert.equal(morning.leapingFish, true);
  assert.equal(morning.butterflies, true);
  assert.equal(morning.perchedOwls, false);

  const afternoon = resolveWildlifeSchedule('afternoon', 'sunny');
  assert.equal(afternoon.lakesideFrog, true);
  assert.equal(afternoon.leapingFish, true);
  assert.equal(afternoon.butterflies, true);
  assert.equal(afternoon.perchedOwls, false);

  const sunset = resolveWildlifeSchedule('sunset', 'sunset');
  assert.equal(sunset.lakesideFrog, true);
  assert.equal(sunset.perchedOwls, true);
  assert.equal(sunset.leapingFish, true);

  const night = resolveWildlifeSchedule('night', 'night');
  assert.equal(night.perchedOwls, true);
  assert.equal(night.glidingOwl, true);
  assert.equal(night.lakesideFrog, true);
  assert.equal(night.butterflies, false);
  assert.equal(night.glidingBirds, false);

  // Rain gently tucks away butterflies & gliding owls while frogs & perched owls stay cozy
  const rainyNight = resolveWildlifeSchedule('night', 'rain');
  assert.equal(rainyNight.lakesideFrog, true);
  assert.equal(rainyNight.perchedOwls, true);
  assert.equal(rainyNight.glidingOwl, false);
});
