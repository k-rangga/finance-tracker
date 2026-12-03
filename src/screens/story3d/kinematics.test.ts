import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChapterTravelWaypoints,
  buildSmoothTravelPath,
  CAMP_SPOT_2D,
  computeTreatChonkProfile,
  evaluateHurdleJump,
  findPairwiseCollisions,
  FOX_COLLIDER_RADIUS,
  FOX_DEN_POS,
  FOX_ROAM_CENTER,
  FOX_ROAM_RX,
  FOX_ROAM_RZ,
  FRONT_LEG,
  generatePinePlacements,
  generateShrubPlacements,
  generateWildflowerPlacements,
  HIND_LEG,
  isOnPierPlanks,
  LAKESIDE_REED_COORDS,
  MAXIE_COLLIDER_RADIUS,
  MEADOW_SPOT_2D,
  neutralStandPose,
  OVERFED_FLOAT_TREATS,
  PIER_SPOT_2D,
  RABBIT_SPOTS,
  resolveObstacleAvoidance,
  resolveWildlifeSchedule,
  RIDGE_LOOP_RX,
  RIDGE_LOOP_RZ,
  RIDGE_SPOT_2D,
  sampleTravelPathAt,
  solveCanineGaitLeg,
  solveCanineJumpLeg,
  solveCanineRunLeg,
  solveCanineWalkLeg,
  STATIC_WORLD_OBSTACLES,
  TRAIL_JUMP_HURDLES,
  type CircleObstacle,
  type TrailHurdle,
} from './kinematics';
import { distanceToTrail, groundHeightAt, lakeDistance, WATER_LEVEL } from './terrain';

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

test('canine run solver produces continuous, athletic canter bounds and blends smoothly with walk', () => {
  for (const isFront of [true, false]) {
    const beforeToeOff = solveCanineRunLeg(0.439, isFront);
    const afterToeOff = solveCanineRunLeg(0.441, isFront);
    assert.ok(Math.abs(beforeToeOff.hipX - afterToeOff.hipX) < 0.06);
    assert.ok(Math.abs(beforeToeOff.kneeX - afterToeOff.kneeX) < 0.09);

    const beforeTd = solveCanineRunLeg(0.999, isFront);
    const afterTd = solveCanineRunLeg(0.001, isFront);
    assert.ok(Math.abs(beforeTd.hipX - afterTd.hipX) < 0.06);
    assert.ok(Math.abs(beforeTd.kneeX - afterTd.kneeX) < 0.09);

    const midStance = solveCanineRunLeg(0.22, isFront);
    const midSwing = solveCanineRunLeg(0.72, isFront);
    assert.ok(midSwing.reach < midStance.reach - 0.06, `Expected strong swing tuck when running (${isFront ? 'front' : 'hind'})`);

    const td = solveCanineRunLeg(0.01, isFront);
    const po = solveCanineRunLeg(0.43, isFront);
    assert.ok(td.fwdZ > po.fwdZ + 0.32, `Expected energetic running stance sweep > 0.32m (${td.fwdZ - po.fwdZ})`);

    // Unified gait solver matches walk at runBlend=0 and run at runBlend=1
    const gWalk = solveCanineGaitLeg(0.3, isFront, 1, 0);
    const wPure = solveCanineWalkLeg(0.3, isFront, 1);
    assert.ok(Math.abs(gWalk.hipX - wPure.hipX) < 1e-6);

    const gRun = solveCanineGaitLeg(0.3, isFront, 1, 1);
    const rPure = solveCanineRunLeg(0.3, isFront);
    assert.ok(Math.abs(gRun.hipX - rPure.hipX) < 1e-6);
  }
});

test('treat fattening profile scales body fullness, slows heavy running, and low-floats immobile at 5+ treats', () => {
  const lean = computeTreatChonkProfile(0);
  const mid = computeTreatChonkProfile(3);
  const heavy = computeTreatChonkProfile(4);
  const overfed = computeTreatChonkProfile(OVERFED_FLOAT_TREATS);
  const extra = computeTreatChonkProfile(OVERFED_FLOAT_TREATS + 2);

  assert.equal(lean.chonk, 0);
  assert.equal(lean.speedMultiplier, 1);
  assert.equal(lean.isOverfedFloat, false);
  assert.equal(lean.floatHoverHeight, 0);

  assert.ok(mid.torsoScaleX > lean.torsoScaleX + 0.2, 'Treats should visibly plump torso width');
  assert.ok(heavy.torsoScaleX > mid.torsoScaleX, 'More treats should continue fattening torso');
  assert.ok(heavy.speedMultiplier < 0.65 && heavy.speedMultiplier > 0.35, `Expected slow heavy trot before float, got ${heavy.speedMultiplier}`);
  assert.ok(heavy.suspensionScale < 0.6, 'Heavy Maxie should bounce less upward');
  assert.ok(heavy.heavyFootBounce > 0.02, 'Heavy Maxie should have weighty footfall dip');
  assert.ok(heavy.waddleRoll > 0.05, 'Heavy Maxie should waddle visibly');
  assert.equal(heavy.isOverfedFloat, false);

  assert.equal(overfed.chonk, 1);
  assert.equal(overfed.isOverfedFloat, true);
  assert.equal(overfed.speedMultiplier, 0, 'Overfed low-floating Maxie must be unable to move');
  assert.equal(overfed.accelMultiplier, 0);
  assert.ok(overfed.floatHoverHeight >= 0.2 && overfed.floatHoverHeight <= 0.42, 'Low float height should be gently off ground');
  assert.equal(extra.isOverfedFloat, true);
  assert.equal(extra.chonk, 1);
});

test('world layout has zero object-to-object collisions and ZERO objects placed on the dirt road', () => {
  const pines = generatePinePlacements(STATIC_WORLD_OBSTACLES, TRAIL_JUMP_HURDLES);
  const flowers = generateWildflowerPlacements(STATIC_WORLD_OBSTACLES, TRAIL_JUMP_HURDLES, pines);
  const shrubs = generateShrubPlacements(STATIC_WORLD_OBSTACLES, pines, flowers);

  assert.ok(pines.length >= 45, `Expected lush pine forest (>=45 trees), got ${pines.length}`);
  assert.ok(flowers.length >= 28, `Expected wildflower clusters (>=28), got ${flowers.length}`);
  assert.ok(shrubs.length >= 30, `Expected living valley shrubs/ferns (>=30), got ${shrubs.length}`);
  assert.equal(TRAIL_JUMP_HURDLES.length, 0, 'Dirt roads must have zero blocking hurdles');

  const allPlacedObjects: CircleObstacle[] = [
    ...STATIC_WORLD_OBSTACLES,
    ...pines.map(p => ({
      id: p.id,
      x: p.x,
      z: p.z,
      radius: Math.max(0.95, p.trunkRadius),
      kind: 'tree' as const,
    })),
    ...flowers.map(f => ({
      id: f.id,
      x: f.x,
      z: f.z,
      radius: f.radius,
      kind: 'flower' as const,
    })),
    ...shrubs.map(sh => ({
      id: sh.id,
      x: sh.x,
      z: sh.z,
      radius: sh.radius,
      kind: 'shrub' as const,
    })),
  ];

  const collisions = findPairwiseCollisions(allPlacedObjects);
  assert.equal(
    collisions.length,
    0,
    `Found object collisions: ${collisions
      .slice(0, 5)
      .map(c => `${c.a}<->${c.b} (${c.distance.toFixed(2)}m < ${c.minAllowed.toFixed(2)}m)`)
      .join(', ')}`,
  );

  // Strict road clearance audit: ZERO static props, pines, flowers, or shrubs on the dirt road
  for (const obs of STATIC_WORLD_OBSTACLES) {
    const roadDist = distanceToTrail(obs.x, obs.z);
    assert.ok(
      roadDist >= 1.32,
      `Static object ${obs.id} encroached on dirt road at (${obs.x}, ${obs.z}): distanceToTrail=${roadDist.toFixed(2)}m`,
    );
  }
  for (const p of pines) {
    assert.ok(distanceToTrail(p.x, p.z) >= 1.75, `Pine ${p.id} encroached on dirt road`);
  }
  for (const sh of shrubs) {
    assert.ok(distanceToTrail(sh.x, sh.z) >= 1.5, `Shrub ${sh.id} encroached on dirt road`);
    assert.ok(lakeDistance(sh.x, sh.z) >= 1.35, `Shrub ${sh.id} spawned in water`);
  }

  // Verify every reed stays off the wooden pier planks
  for (let i = 0; i < LAKESIDE_REED_COORDS.length; i++) {
    const [rx, rz] = LAKESIDE_REED_COORDS[i];
    assert.equal(isOnPierPlanks(rx, rz), false, `Reed #${i} clipped wooden pier at (${rx}, ${rz})`);
  }

  // Verify no wildflower sits inside lake water or on the dirt trail
  for (const f of flowers) {
    assert.ok(lakeDistance(f.x, f.z) >= 1.3, `Flower ${f.id} spawned in water`);
    assert.ok(distanceToTrail(f.x, f.z) >= 1.38, `Flower ${f.id} spawned on dirt trail`);
    assert.ok(groundHeightAt(f.x, f.z) > WATER_LEVEL + 0.2, `Flower ${f.id} below waterline`);
  }
});

test('all 12 chapter-to-chapter travel paths and Pine Ridge stroll avoid every solid obstacle and water', () => {
  const pines = generatePinePlacements(STATIC_WORLD_OBSTACLES, TRAIL_JUMP_HURDLES);
  const allSolidObstacles: CircleObstacle[] = [
    ...STATIC_WORLD_OBSTACLES,
    ...pines.map(p => ({ id: p.id, x: p.x, z: p.z, radius: p.trunkRadius, kind: 'tree' as const })),
  ];
  const anchors = [RIDGE_SPOT_2D, PIER_SPOT_2D, CAMP_SPOT_2D, MEADOW_SPOT_2D];

  for (let fromCh = 0; fromCh < anchors.length; fromCh++) {
    for (let toCh = 0; toCh < anchors.length; toCh++) {
      if (fromCh === toCh) continue;
      const waypoints = buildChapterTravelWaypoints(anchors[fromCh], toCh);
      const path = buildSmoothTravelPath(waypoints, allSolidObstacles);
      assert.ok(path.totalLength > 5, `Expected real travel distance from ch ${fromCh} to ${toCh}`);

      const start = sampleTravelPathAt(path, 0);
      const end = sampleTravelPathAt(path, path.totalLength);
      assert.ok(Math.hypot(start.x - anchors[fromCh].x, start.z - anchors[fromCh].z) < 0.05);
      assert.ok(Math.hypot(end.x - anchors[toCh].x, end.z - anchors[toCh].z) < 0.05);

      const samples = 72;
      for (let i = 0; i <= samples; i++) {
        const pt = sampleTravelPathAt(path, (i / samples) * path.totalLength);
        const ld = lakeDistance(pt.x, pt.z);
        const onPier = isOnPierPlanks(pt.x, pt.z);
        assert.ok(
          ld >= 1.02 || onPier,
          `Route ${fromCh}->${toCh} entered water at (${pt.x.toFixed(2)}, ${pt.z.toFixed(2)}), lakeDistance=${ld.toFixed(2)}`,
        );

        for (const obs of allSolidObstacles) {
          const dist = Math.hypot(pt.x - obs.x, pt.z - obs.z);
          const minSafe = MAXIE_COLLIDER_RADIUS + obs.radius;
          assert.ok(
            dist >= minSafe,
            `Route ${fromCh}->${toCh} collided with ${obs.id} at (${pt.x.toFixed(2)}, ${pt.z.toFixed(2)}), dist=${dist.toFixed(2)} < ${minSafe.toFixed(2)}`,
          );
        }
      }
    }
  }

  // Pine Ridge stroll ellipse stays cleanly clear of every cairn, lantern, and pine trunk
  for (let s = 0; s < 64; s++) {
    const theta = (s / 64) * Math.PI * 2;
    const x = -11.4 + Math.cos(theta) * RIDGE_LOOP_RX;
    const z = 6.05 + Math.sin(theta) * RIDGE_LOOP_RZ;
    for (const obs of allSolidObstacles) {
      const dist = Math.hypot(x - obs.x, z - obs.z);
      const minSafe = MAXIE_COLLIDER_RADIUS + obs.radius;
      assert.ok(
        dist >= minSafe,
        `Pine Ridge stroll clipped ${obs.id} at theta=${theta.toFixed(2)} (${dist.toFixed(2)}m < ${minSafe.toFixed(2)}m)`,
      );
    }
  }

  // Runtime obstacle avoidance pushes an agent cleanly outside solid obstacles without entering water
  const pushed = resolveObstacleAvoidance(10.65 + 0.1, -4.25 + 0.1, allSolidObstacles, MAXIE_COLLIDER_RADIUS, 0.12);
  const fireObs = STATIC_WORLD_OBSTACLES.find(o => o.id === 'campfire')!;
  assert.ok(
    Math.hypot(pushed.x - fireObs.x, pushed.z - fireObs.z) >= MAXIE_COLLIDER_RADIUS + fireObs.radius + 0.11,
    'Runtime avoidance must clear obstacle radius + margin',
  );
  assert.ok(lakeDistance(pushed.x, pushed.z) >= 1.04, 'Runtime avoidance must remain on dry land');

  // Mid-run reroute from south trail back to Pier enters cleanly via wooden pier planks
  const reroute = buildSmoothTravelPath(buildChapterTravelWaypoints({ x: 1.5, z: 2.2 }, 1), allSolidObstacles);
  const rerouteEnd = sampleTravelPathAt(reroute, reroute.totalLength);
  assert.ok(Math.hypot(rerouteEnd.x - PIER_SPOT_2D.x, rerouteEnd.z - PIER_SPOT_2D.z) < 0.05);
  for (let i = 0; i <= 40; i++) {
    const pt = sampleTravelPathAt(reroute, (i / 40) * reroute.totalLength);
    assert.ok(lakeDistance(pt.x, pt.z) >= 1.02 || isOnPierPlanks(pt.x, pt.z));
  }
});

test('ballistic jump solver produces symmetric parabolic leap arcs and tucked airborne leg poses', () => {
  const sampleHurdles: readonly TrailHurdle[] = [
    {
      id: 'sample-log',
      kind: 'log',
      x: 0,
      z: 0,
      yaw: 0.4,
      length: 1.5,
      depth: 0.28,
      height: 0.24,
      jumpHalfSpan: 1.25,
    },
  ];
  const h = sampleHurdles[0];
  const apex = evaluateHurdleJump(h.x, h.z, h.yaw, 5.2, sampleHurdles);
  assert.equal(apex.active, true);
  assert.equal(apex.hurdleId, h.id);
  assert.ok(Math.abs(apex.u - 0.5) < 0.01);
  assert.ok(apex.liftY > h.height + 0.25);
  assert.ok(Math.abs(apex.pitchDelta) < 0.02);

  const sinY = Math.sin(h.yaw);
  const cosY = Math.cos(h.yaw);
  const takeoff = evaluateHurdleJump(h.x - sinY * h.jumpHalfSpan * 0.55, h.z - cosY * h.jumpHalfSpan * 0.55, h.yaw, 5.2, sampleHurdles);
  const descent = evaluateHurdleJump(h.x + sinY * h.jumpHalfSpan * 0.55, h.z + cosY * h.jumpHalfSpan * 0.55, h.yaw, 5.2, sampleHurdles);
  const landing = evaluateHurdleJump(h.x + sinY * (h.jumpHalfSpan + 0.18), h.z + cosY * (h.jumpHalfSpan + 0.18), h.yaw, 5.2, sampleHurdles);
  assert.ok(takeoff.pitchDelta < -0.14);
  assert.ok(descent.pitchDelta > 0.14);
  assert.ok(landing.landingSquash > 0.02);

  const apexReverse = evaluateHurdleJump(h.x, h.z, h.yaw + Math.PI, 5.2, sampleHurdles);
  assert.equal(apexReverse.active, true);
  assert.ok(Math.abs(apexReverse.liftY - apex.liftY) < 1e-6);

  const fStand = neutralStandPose(true);
  const fApex = solveCanineJumpLeg(0.52, true);
  assert.ok(fApex.reach < fStand.reach - 0.12);

  const hStand = neutralStandPose(false);
  const hGather = solveCanineJumpLeg(0.72, false);
  assert.ok(hGather.reach < hStand.reach - 0.08);
});

test('wildlife schedule adapts charming small animals to each time of day', () => {
  const morning = resolveWildlifeSchedule('morning', 'sunny');
  assert.equal(morning.perchedSongbirds, true);
  assert.equal(morning.leapingFish, true);
  assert.equal(morning.butterflies, true);
  assert.equal(morning.lakeDucks, true);
  assert.equal(morning.woodlandRabbits, true);
  assert.equal(morning.perchedOwls, false);

  const afternoon = resolveWildlifeSchedule('afternoon', 'sunny');
  assert.equal(afternoon.lakesideFrog, true);
  assert.equal(afternoon.leapingFish, true);
  assert.equal(afternoon.butterflies, true);
  assert.equal(afternoon.lakeDucks, true);
  assert.equal(afternoon.woodlandRabbits, true);
  assert.equal(afternoon.perchedOwls, false);

  const sunset = resolveWildlifeSchedule('sunset', 'sunset');
  assert.equal(sunset.lakesideFrog, true);
  assert.equal(sunset.perchedOwls, true);
  assert.equal(sunset.leapingFish, true);
  assert.equal(sunset.lakeDucks, true);
  assert.equal(sunset.woodlandRabbits, true);

  const night = resolveWildlifeSchedule('night', 'night');
  assert.equal(night.perchedOwls, true);
  assert.equal(night.glidingOwl, true);
  assert.equal(night.lakesideFrog, true);
  assert.equal(night.butterflies, false);
  assert.equal(night.glidingBirds, false);
  assert.equal(night.lakeDucks, false);
  assert.equal(night.woodlandRabbits, false);

  // Rain gently tucks away butterflies, rabbits & gliding owls while frogs & perched owls stay cozy
  const rainyNight = resolveWildlifeSchedule('night', 'rain');
  assert.equal(rainyNight.lakesideFrog, true);
  assert.equal(rainyNight.perchedOwls, true);
  assert.equal(rainyNight.glidingOwl, false);
  assert.equal(rainyNight.woodlandRabbits, false);
});

test('resident fox den roaming clearing and rabbit loops maintain strict zero-collision clearance', () => {
  const pines = generatePinePlacements(STATIC_WORLD_OBSTACLES, TRAIL_JUMP_HURDLES);
  const flowers = generateWildflowerPlacements(STATIC_WORLD_OBSTACLES, TRAIL_JUMP_HURDLES, pines);
  const shrubs = generateShrubPlacements(STATIC_WORLD_OBSTACLES, pines, flowers);

  const solidAndFoliage: CircleObstacle[] = [
    ...STATIC_WORLD_OBSTACLES,
    ...pines.map(p => ({ id: p.id, x: p.x, z: p.z, radius: p.trunkRadius, kind: 'tree' as const })),
    ...shrubs.map(s => ({ id: s.id, x: s.x, z: s.z, radius: s.radius, kind: 'shrub' as const })),
  ];

  // Confirm Fox Den exists in STATIC_WORLD_OBSTACLES and clears roads/water
  assert.ok(STATIC_WORLD_OBSTACLES.some(o => o.id === 'fox-den'));
  assert.ok(distanceToTrail(FOX_DEN_POS.x, FOX_DEN_POS.z) >= 1.35);

  // Check 48 samples around the Fox roaming ellipse
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const fx = FOX_ROAM_CENTER.x + Math.cos(a) * FOX_ROAM_RX;
    const fz = FOX_ROAM_CENTER.z + Math.sin(a) * FOX_ROAM_RZ;
    assert.ok(lakeDistance(fx, fz) >= 1.15, `Fox roam entered lake at (${fx.toFixed(2)}, ${fz.toFixed(2)})`);
    assert.ok(distanceToTrail(fx, fz) >= 1.15, `Fox roam encroached road at (${fx.toFixed(2)}, ${fz.toFixed(2)})`);
    for (const obs of solidAndFoliage) {
      const dist = Math.hypot(fx - obs.x, fz - obs.z);
      assert.ok(
        dist >= FOX_COLLIDER_RADIUS + obs.radius,
        `Fox roam collided with ${obs.id} at (${fx.toFixed(2)}, ${fz.toFixed(2)}): ${dist.toFixed(2)} < ${(FOX_COLLIDER_RADIUS + obs.radius).toFixed(2)}`,
      );
    }
    // Verify Pine Ridge Maxie loop stays cleanly clear of Fox roaming ellipse too
    for (let m = 0; m < 24; m++) {
      const ma = (m / 24) * Math.PI * 2;
      const mx = -11.4 + Math.cos(ma) * RIDGE_LOOP_RX;
      const mz = 6.05 + Math.sin(ma) * RIDGE_LOOP_RZ;
      const dMaxie = Math.hypot(fx - mx, fz - mz);
      assert.ok(
        dMaxie >= MAXIE_COLLIDER_RADIUS + FOX_COLLIDER_RADIUS,
        `Fox clearing overlaps Maxie stroll loop (${dMaxie.toFixed(2)}m)`,
      );
    }
  }

  // Check every Rabbit roaming loop against solid obstacles, trees, shrubs & water
  for (let rIdx = 0; rIdx < RABBIT_SPOTS.length; rIdx++) {
    const rb = RABBIT_SPOTS[rIdx];
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const rx = rb.x + Math.cos(a) * rb.rx;
      const rz = rb.z + Math.sin(a) * rb.rz;
      assert.ok(lakeDistance(rx, rz) >= 1.15, `Rabbit ${rIdx} entered water`);
      assert.ok(distanceToTrail(rx, rz) >= 1.05, `Rabbit ${rIdx} encroached road`);
      for (const obs of solidAndFoliage) {
        const dist = Math.hypot(rx - obs.x, rz - obs.z);
        assert.ok(
          dist >= 0.22 + obs.radius,
          `Rabbit ${rIdx} collided with ${obs.id} at (${rx.toFixed(2)}, ${rz.toFixed(2)}): ${dist.toFixed(2)} < ${(0.22 + obs.radius).toFixed(2)}`,
        );
      }
    }
  }
});
