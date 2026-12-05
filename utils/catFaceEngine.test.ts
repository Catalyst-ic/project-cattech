import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCatFace,
  IDLE_YAWN_MS,
  IDLE_NAP_MS,
  IDLE_STANDBY_MS,
  THINK_DELAY_MS,
  COLOR_LEAD_MS,
  SHAPE_MS,
  COLOR_FADE_MS,
  COLOR_LEAD_FAST_MS,
  SHAPE_FAST_MS,
} from './catFaceEngine';

class FakeSVGElement {
  tagName: string;
  attrs: Record<string, string> = {};
  children: FakeSVGElement[] = [];
  textContent = '';

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  get firstChild(): FakeSVGElement | null {
    return this.children[0] ?? null;
  }

  appendChild(child: FakeSVGElement) {
    this.children.push(child);
    return child;
  }

  removeChild(child: FakeSVGElement) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    return child;
  }

  setAttribute(name: string, value: unknown) {
    this.attrs[name] = String(value);
  }

  getAttribute(name: string): string | null {
    return name in this.attrs ? this.attrs[name] : null;
  }

  removeAttribute(name: string) {
    delete this.attrs[name];
  }

  set innerHTML(markup: string) {
    this.children = [];
    if (!markup.includes('id="face"')) return;
    const defs = new FakeSVGElement('defs');
    const gbMatch = markup.match(/id="(ctgb[^"]+)"/);
    if (gbMatch) {
      const gb = new FakeSVGElement('feGaussianBlur');
      gb.setAttribute('id', gbMatch[1]);
      defs.appendChild(gb);
    }
    const face = new FakeSVGElement('g');
    face.setAttribute('id', 'face');
    const eyes = new FakeSVGElement('g');
    eyes.setAttribute('id', 'eyes');
    const ex = new FakeSVGElement('g');
    ex.setAttribute('id', 'ex');
    const mo = new FakeSVGElement('g');
    mo.setAttribute('id', 'mo');
    const mpo = new FakeSVGElement('path');
    mpo.setAttribute('id', 'mpo');
    mpo.setAttribute('opacity', '0');
    const mp = new FakeSVGElement('path');
    mp.setAttribute('id', 'mp');
    const tn = new FakeSVGElement('ellipse');
    tn.setAttribute('id', 'tn');
    mo.appendChild(mpo);
    mo.appendChild(mp);
    mo.appendChild(tn);
    face.appendChild(eyes);
    face.appendChild(ex);
    face.appendChild(mo);
    this.appendChild(defs);
    this.appendChild(face);
  }

  querySelector(selector: string): FakeSVGElement | null {
    const isId = selector.startsWith('#');
    const key = isId ? selector.slice(1) : selector;
    const walk = (node: FakeSVGElement): FakeSVGElement | null => {
      if (isId ? node.attrs.id === key : node.tagName === key) return node;
      for (const ch of node.children) {
        const hit = walk(ch);
        if (hit) return hit;
      }
      return null;
    };
    return walk(this);
  }
}

function setupHarness(t: test.TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const origDoc = globalThis.document;
  const origRaf = globalThis.requestAnimationFrame;
  const origCaf = globalThis.cancelAnimationFrame;
  const origPerfNow = performance.now;

  let nextRafId = 1;
  const pendingRaf = new Map<number, (ts: number) => void>();

  performance.now = () => Date.now();
  (globalThis as unknown as Record<string, unknown>).document = {
    createElementNS: (_ns: string, tag: string) => new FakeSVGElement(tag),
  };
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
    const id = nextRafId++;
    pendingRaf.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id: number) => {
    pendingRaf.delete(id);
  };

  t.after(() => {
    t.mock.timers.reset();
    performance.now = origPerfNow;
    (globalThis as unknown as Record<string, unknown>).document = origDoc;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCaf;
  });

  const stepMs = (ms: number, chunk = 50) => {
    let remaining = ms;
    while (remaining > 0) {
      const dt = Math.min(chunk, remaining);
      t.mock.timers.tick(dt);
      remaining -= dt;
      const now = performance.now();
      const callbacks = Array.from(pendingRaf.values());
      pendingRaf.clear();
      for (const cb of callbacks) cb(now);
    }
  };

  const svg = new FakeSVGElement('svg');
  const face = createCatFace(svg as unknown as SVGSVGElement);
  // Run initial frame at t = 0
  stepMs(16, 16);

  return { svg, face, stepMs };
}

test('exports exact tuning constants', () => {
  assert.equal(IDLE_YAWN_MS, 60000);
  assert.equal(IDLE_NAP_MS, 120000);
  assert.equal(IDLE_STANDBY_MS, 180000);
  assert.equal(THINK_DELAY_MS, 15000);
  assert.equal(COLOR_LEAD_MS, 450);
  assert.equal(SHAPE_MS, 850);
  assert.equal(COLOR_FADE_MS, 1200);
  assert.equal(COLOR_LEAD_FAST_MS, 150);
  assert.equal(SHAPE_FAST_MS, 380);
});

test('random yawn is removed: neutral stays yawn-free before IDLE_YAWN_MS', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(true);
  face.setEmotion('neutral', 1);

  const mp = svg.querySelector('#mp')!;
  const tn = svg.querySelector('#tn')!;

  // Step through 25s..58s where the old random yawn used to trigger
  for (let elapsed = 0; elapsed < 58000; elapsed += 250) {
    stepMs(250, 50);
    assert.notEqual(mp.getAttribute('fill'), '#0b2d38', 'no yawn should appear before 60s');
    assert.equal(Number(tn.getAttribute('opacity') ?? '0'), 0);
  }

  face.destroy();
});

test('idle timeline progresses from non-neutral -> neutral yawn (60s) + random yawns -> nap (120s) -> standby (180s) and wakes cleanly', (t) => {
  const origRandom = Math.random;
  const randomSeq = [0.25, 0.75, 0.4, 0.85, 0.99];
  let rIdx = 0;
  Math.random = () => {
    const val = randomSeq[rIdx % randomSeq.length];
    rIdx += 1;
    return val;
  };
  t.after(() => {
    Math.random = origRandom;
  });

  const { svg, face, stepMs } = setupHarness(t);
  const powerEvents: boolean[] = [];
  face.onPowerChange((asleep: boolean) => powerEvents.push(asleep));
  face.setIdle(true);
  face.setEmotion('happy', 1);
  // Settle initial happy emotion
  stepMs(1000, 50);

  // Reach 60s: eases back to neutral first, then starts one egg-shaped yawn
  stepMs(59500, 500);
  stepMs(1500, 50);

  const mp = svg.querySelector('#mp')!;
  const tn = svg.querySelector('#tn')!;
  const faceG = svg.querySelector('#face')!;
  const ex = svg.querySelector('#ex')!;

  // Mid-yawn (around 60s + 850ms neutral morph + ~0.8s..1.4s): egg-shaped dark fill + bottom tongue visible
  let sawEggYawn = false;
  for (let i = 0; i < 60; i++) {
    stepMs(50, 50);
    if (mp.getAttribute('fill') === '#0b2d38' && Number(tn.getAttribute('opacity') ?? '0') > 0) {
      sawEggYawn = true;
      break;
    }
  }
  assert.equal(sawEggYawn, true, 'should play egg-shaped yawn with tongue after 60s idle');

  // Let first yawn finish, then track random additional yawns between 65s and 118s
  stepMs(3000, 100);
  assert.equal(Number(mp.getAttribute('opacity') ?? '0'), 0, 'yawn mouth should close to opacity 0');

  let extraYawnCount = 0;
  let inYawn = false;
  for (let elapsed = 0; elapsed < 52000; elapsed += 100) {
    stepMs(100, 50);
    const activeYawn = mp.getAttribute('fill') === '#0b2d38' && Number(mp.getAttribute('opacity') ?? '0') > 0;
    if (activeYawn && !inYawn) {
      extraYawnCount += 1;
      inYawn = true;
    } else if (!activeYawn && inYawn) {
      inYawn = false;
    }
  }
  assert.equal(extraYawnCount >= 2, true, `expected multiple random yawns between 60s and 120s, saw ${extraYawnCount}`);

  // Advance past 120s -> enters nap (floating zzz visible)
  stepMs(8000, 250);
  const zzzVisible = ex.children.some((c) => c.tagName === 'text' && c.textContent === 'z' && Number(c.getAttribute('opacity') ?? '0') > 0);
  assert.equal(zzzVisible, true, 'should be in nap with Zzz visible past 120s');
  assert.deepEqual(powerEvents, [false]);

  // Advance past 180s + 0.9s standby fade -> enters standby and fires onPowerChange(true)
  stepMs(62000, 500);
  assert.deepEqual(powerEvents, [false, true]);
  assert.equal(faceG.getAttribute('opacity'), '0');

  // Speech activity during standby must NOT wake standby
  face.markActivity();
  stepMs(500, 50);
  assert.deepEqual(powerEvents, [false, true]);
  assert.equal(faceG.getAttribute('opacity'), '0');

  // Manual wake() exits standby, fires onPowerChange(false), opens eyes and returns to happy
  face.wake();
  assert.deepEqual(powerEvents, [false, true, false]);
  stepMs(1200, 50);
  assert.notEqual(faceG.getAttribute('opacity'), '0');

  face.destroy();
});

test('setIdlePause holds idle clock at 0; markActivity and flash wake nap but not standby', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  const powerEvents: boolean[] = [];
  face.onPowerChange((asleep: boolean) => powerEvents.push(asleep));
  face.setIdle(true);
  face.setEmotion('curious', 1);
  face.setIdlePause(true);

  // Even after 200s paused, never enters yawn/nap/standby
  stepMs(200000, 1000);
  assert.deepEqual(powerEvents, [false]);
  const ex = svg.querySelector('#ex')!;
  const zzzVisiblePaused = ex.children.some((c) => c.tagName === 'text' && c.textContent === 'z' && Number(c.getAttribute('opacity') ?? '0') > 0);
  assert.equal(zzzVisiblePaused, false);

  // Unpause -> reaches nap after 122s
  face.setIdlePause(false);
  stepMs(125000, 500);
  const zzzInNap = ex.children.some((c) => c.tagName === 'text' && c.textContent === 'z' && Number(c.getAttribute('opacity') ?? '0') > 0);
  assert.equal(zzzInNap, true);

  // markActivity() wakes from nap and resets idle clock to 0
  face.markActivity();
  stepMs(1000, 50);
  const zzzAfterWake = ex.children.some((c) => c.tagName === 'text' && c.textContent === 'z' && Number(c.getAttribute('opacity') ?? '0') > 0);
  assert.equal(zzzAfterWake, false);

  // Reach nap again, then verify flash() also wakes nap and resets clock
  stepMs(125000, 500);
  face.flash('surprised', 1000);
  stepMs(1500, 50);
  const zzzAfterFlash = ex.children.some((c) => c.tagName === 'text' && c.textContent === 'z' && Number(c.getAttribute('opacity') ?? '0') > 0);
  assert.equal(zzzAfterFlash, false);

  // Advance to standby; flash() must NOT wake standby
  stepMs(183000, 500);
  assert.deepEqual(powerEvents, [false, true]);
  face.flash('scared', 1000);
  stepMs(500, 50);
  assert.deepEqual(powerEvents, [false, true]);

  face.destroy();
});

test('thinking reaction waits THINK_DELAY_MS (15s), uses 1500ms grace on flips, and cancels immediately on speaking', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => t.mock.timers.reset());

  const THINK_GRACE_MS = 1500;
  const createThinkingController = (setThinking: (v: boolean) => void) => {
    let delayTimer: ReturnType<typeof setTimeout> | null = null;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let active = false;

    const clearAll = () => {
      if (delayTimer !== null) {
        clearTimeout(delayTimer);
        delayTimer = null;
      }
      if (graceTimer !== null) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      active = false;
    };

    const update = (isThinking: boolean, isSpeaking: boolean) => {
      if (isSpeaking) {
        clearAll();
        setThinking(false);
        return;
      }
      if (isThinking) {
        if (graceTimer !== null) {
          clearTimeout(graceTimer);
          graceTimer = null;
        }
        if (delayTimer === null && !active) {
          delayTimer = setTimeout(() => {
            delayTimer = null;
            active = true;
            setThinking(true);
          }, THINK_DELAY_MS);
        }
        return;
      }
      if ((delayTimer !== null || active) && graceTimer === null) {
        graceTimer = setTimeout(() => {
          graceTimer = null;
          clearAll();
          setThinking(false);
        }, THINK_GRACE_MS);
      }
    };

    return { update, unmount: clearAll };
  };

  // Case 1: Brief off/on flip (< 1500ms) keeps original 15s timer running without restarting
  const calls1: boolean[] = [];
  const c1 = createThinkingController((v) => calls1.push(v));
  c1.update(true, false);
  t.mock.timers.tick(10000);
  c1.update(false, false);
  t.mock.timers.tick(1000); // < 1500ms grace
  c1.update(true, false);
  assert.deepEqual(calls1, []);
  t.mock.timers.tick(3999); // 14999ms from start
  assert.deepEqual(calls1, []);
  t.mock.timers.tick(1); // 15000ms from original start!
  assert.deepEqual(calls1, [true]);

  // Once active, off -> true within 1500ms keeps thinking active; >= 1500ms turns it off
  c1.update(false, false);
  t.mock.timers.tick(1000);
  c1.update(true, false);
  t.mock.timers.tick(2000);
  assert.deepEqual(calls1, [true]);
  c1.update(false, false);
  t.mock.timers.tick(1499);
  assert.deepEqual(calls1, [true]);
  t.mock.timers.tick(1);
  assert.deepEqual(calls1, [true, false]);
  c1.unmount();

  // Case 2: Off >= 1500ms before 15s expires clears the 15s timer and calls setThinking(false)
  const calls2: boolean[] = [];
  const c2 = createThinkingController((v) => calls2.push(v));
  c2.update(true, false);
  t.mock.timers.tick(5000);
  c2.update(false, false);
  t.mock.timers.tick(1500);
  assert.deepEqual(calls2, [false]);
  t.mock.timers.tick(15000);
  assert.deepEqual(calls2, [false]);
  c2.unmount();

  // Case 3: Speaking cancels both timers and calls setThinking(false) immediately
  const calls3: boolean[] = [];
  const c3 = createThinkingController((v) => calls3.push(v));
  c3.update(true, false);
  t.mock.timers.tick(THINK_DELAY_MS);
  assert.deepEqual(calls3, [true]);
  c3.update(false, false); // starts 1500ms grace
  t.mock.timers.tick(200);
  c3.update(false, true); // speaking starts -> immediate cancel
  assert.deepEqual(calls3, [true, false]);
  t.mock.timers.tick(2000);
  assert.deepEqual(calls3, [true, false]);
  c3.unmount();
});

function parseRgb(str: string | null): [number, number, number] {
  const m = (str || '').match(/rgb\((\d+),(\d+),(\d+)\)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
}

function getMouthXRange(d: string | null): [number, number] {
  const nums = (d || '').match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i < nums.length; i += 2) {
    if (nums[i] < minX) minX = nums[i];
    if (nums[i] > maxX) maxX = nums[i];
  }
  return [minX, maxX];
}

test('staged color & shape order, staggered sub-tweens, eye scale dip (~12% / ~6% fast / 0 level-only), and no blink cover', (t) => {
  const origRandom = Math.random;
  Math.random = () => 0.99;
  t.after(() => {
    Math.random = origRandom;
  });
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(false);
  stepMs(700, 50);
  // #eyes contains 2 <g filter=...> groups, each having mask + et(rect ey, pu, hr)
  const getEy = () => svg.querySelector('#eyes')!.children[0].children[0].children[0].children[0];
  const getLidTop = () => svg.querySelector('defs')!.children[1].children[0].children[1];
  const mp = svg.querySelector('#mp')!;

  // 1. neutral -> angry (stronger color): color leads over 450ms while shape stays neutral; no blink cover!
  face.setEmotion('angry', 1);
  stepMs(200, 25);
  const midColorRgb = parseRgb(getEy().getAttribute('fill'));
  const midColorEyeH = Number(getEy().getAttribute('height'));
  const midColorLidRot = getLidTop().getAttribute('transform') || '';
  assert.ok(midColorRgb[0] > 60, `expected red to rise during color lead, got ${midColorRgb}`);
  assert.ok(Math.abs(midColorEyeH - 64.8) < 0.5, `expected eye height to stay near neutral (64.8) during color lead, got ${midColorEyeH}`);
  assert.ok(midColorLidRot.includes('rotate(0 ') || midColorLidRot.includes('rotate(-0 '), `expected lid angle to stay 0 during color lead, got ${midColorLidRot}`);

  // Advance into start of shape phase (shape starts at 0.85 * 450 = 382.5ms): at 450ms (~8% of 850ms shape),
  // eye size dip has started, while lids (15..100%) and mouth (25..100%) have NOT started yet!
  stepMs(250, 25); // t = 450ms (~8% into shape)
  const earlyShapeLidRot = getLidTop().getAttribute('transform') || '';
  assert.ok(earlyShapeLidRot.includes('rotate(0 ') || earlyShapeLidRot.includes('rotate(-0 '), `lid angle (15..100%) should wait until 15% of shape, got ${earlyShapeLidRot}`);
  assert.equal(Number(mp.getAttribute('opacity') ?? '0'), 0, 'mouth (25..100%) should still be hidden at 8% of shape');

  // Track min eye height across remainder of shape phase (~40% midpoint dip ~88%)
  let minDipH = Infinity;
  for (let elapsed = 450; elapsed < 1300; elapsed += 25) {
    stepMs(25, 25);
    const h = Number(getEy().getAttribute('height'));
    if (h < minDipH) minDipH = h;
    assert.ok(h > 45, `expected continuous scale dip (~88%) with no blink-cover squash, got h=${h} at ${elapsed}ms`);
  }
  assert.ok(minDipH < 58 && minDipH > 53, `expected ~12% eye scale dip (~56px), got minDipH=${minDipH}`);

  const angryRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(angryRgb[0] >= 250 && angryRgb[1] <= 35, `expected settled red angry color, got ${angryRgb}`);

  // 2. angry -> neutral (weaker color): shape morphs over 850ms while eyes KEEP red, then slowly fades color over 1200ms
  face.setEmotion('neutral', 1);
  stepMs(450, 25);
  const shapeMidRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(shapeMidRgb[0] >= 245, `expected eyes to keep red during shape morph (450ms), got ${shapeMidRgb}`);
  stepMs(450, 25); // t = 900ms: shape done (850ms), color fade just started (~178ms into 1200ms)
  const earlyFadeRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(earlyFadeRgb[0] > 200 && earlyFadeRgb[0] < 255, `expected color to slowly fade after shape (900ms), got ${earlyFadeRgb}`);
  stepMs(1150, 50); // t = 2050ms: color fade complete (> 1922.5ms)
  const cyanRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(cyanRgb[0] <= 40 && cyanRgb[2] >= 230, `expected settled cyan after 1200ms fade, got ${cyanRgb}`);

  // 3. angry -> scared (both colored, target is scared -> fast 380ms shape first, ~6% dip, color crossfades in second half 190..380ms)
  face.setEmotion('angry', 1);
  stepMs(1400, 50);
  face.setEmotion('scared', 1);
  stepMs(140, 20); // ~37% into 380ms shape (midpoint of 0..80% eye dip): still red, ~6% scale dip
  const scaredFirstHalfRgb = parseRgb(getEy().getAttribute('fill'));
  const scaredDipH = Number(getEy().getAttribute('height'));
  assert.ok(scaredFirstHalfRgb[0] >= 245, `expected red preserved in first half of angry->scared, got ${scaredFirstHalfRgb}`);
  assert.ok(scaredDipH < 63.5 && scaredDipH > 58, `expected ~6% fast scale dip on scared, got h=${scaredDipH}`);
  stepMs(280, 20); // t = 420ms: crossfade + shape finished
  const scaredRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(scaredRgb[2] >= 245 && scaredRgb[0] <= 130, `expected blue scared color after 380ms, got ${scaredRgb}`);

  // 4. happy -> sad (neither colored): shape morphs over 850ms, color remains cyan throughout
  face.setEmotion('happy', 1);
  stepMs(2100, 50);
  face.setEmotion('sad', 1);
  stepMs(400, 25);
  const sadMidRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(sadMidRgb[0] <= 40 && sadMidRgb[2] >= 230, `expected cyan maintained in happy->sad, got ${sadMidRgb}`);
  stepMs(600, 50);

  // 5. level-only change: single smooth shape tween, NO scale dip
  face.setEmotion('happy', 0);
  stepMs(1000, 50);
  const happySoftH = Number(getEy().getAttribute('height'));
  face.setEmotion('happy', 2);
  let minLevelH = Infinity;
  for (let i = 0; i < 18; i++) {
    stepMs(50, 50);
    const h = Number(getEy().getAttribute('height'));
    if (h < minLevelH) minLevelH = h;
  }
  assert.ok(minLevelH >= happySoftH - 0.5, `level-only change must skip scale dip, happySoftH=${happySoftH}, minLevelH=${minLevelH}`);

  // 6. flash('surprised') uses fast 380ms shape without blink-cover, and returns cleanly
  face.flash('surprised', 1200);
  stepMs(420, 30);
  const surpW = Number(getEy().getAttribute('width'));
  assert.ok(surpW > 60, `expected wide surprised eyes after fast flash morph, got width=${surpW}`);
  stepMs(1800, 50);

  face.destroy();
});

test('mouth scales from center without opacity fade, keeps Bezier morphing & speech opening, and survives interruptions', (t) => {
  const origRandom = Math.random;
  Math.random = () => 0.99;
  t.after(() => {
    Math.random = origRandom;
  });
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(false);
  stepMs(350, 50);
  const mp = svg.querySelector('#mp')!;
  const tn = svg.querySelector('#tn')!;

  // All mouth shapes use 12 cubic Bezier segments
  for (const emoName of ['happy', 'playful', 'sad', 'surprised', 'worried', 'curious', 'confused'] as const) {
    face.setEmotion(emoName, 1);
    stepMs(1600, 50);
    const d = mp.getAttribute('d')!;
    assert.equal((d.match(/C/g) || []).length, 12, `${emoName} mouth must have 12 C segments`);
    assert.ok(d.endsWith('Z'), `${emoName} mouth must be closed with Z`);
  }

  // Appearing neutral -> happy: stays hidden until 25% of 850ms (~212ms), then grows from point at full opacity=1 (width & stroke-width scale 0->full)
  face.setEmotion('neutral', 1);
  stepMs(1000, 50);
  assert.equal(Number(mp.getAttribute('opacity') ?? '0'), 0);

  face.setEmotion('happy', 1);
  stepMs(175, 25); // ~20.6% of 850ms (< 25%)
  assert.equal(Number(mp.getAttribute('opacity') ?? '0'), 0, 'mouth should stay hidden before 25% sub-tween starts');

  stepMs(150, 25); // t = 325ms (~18% into mouth 25..100% sub-tween)
  assert.equal(Number(mp.getAttribute('opacity')), 1, 'appearing mouth must use opacity 1 (scaling, not fading)');
  const [minEarly, maxEarly] = getMouthXRange(mp.getAttribute('d'));
  const earlySw = Number(mp.getAttribute('stroke-width'));
  assert.ok(maxEarly - minEarly > 0.5 && maxEarly - minEarly < 16, `expected smile to scale up from 0, got width=${maxEarly - minEarly}`);
  assert.ok(earlySw > 0.05 && earlySw < 1.5, `expected stroke-width to scale up from 0, got sw=${earlySw}`);

  stepMs(600, 50);
  const [minHappy, maxHappy] = getMouthXRange(mp.getAttribute('d'));
  assert.ok(Math.abs((maxHappy - minHappy) - 32) < 0.2, `expected settled smile width 32, got ${maxHappy - minHappy}`);
  assert.equal(Number(mp.getAttribute('stroke-width')), 3);

  // Disappearing happy -> neutral: shrinks to 0 at opacity 1 until scale reaches 0
  face.setEmotion('neutral', 1);
  stepMs(550, 25);
  const [minShrink, maxShrink] = getMouthXRange(mp.getAttribute('d'));
  assert.equal(Number(mp.getAttribute('opacity')), 1, 'disappearing mouth keeps opacity 1 while shrinking');
  assert.ok(maxShrink - minShrink < 24 && maxShrink - minShrink > 1, `expected smile to shrink smoothly, got width=${maxShrink - minShrink}`);
  stepMs(350, 25);
  assert.equal(Number(mp.getAttribute('opacity') ?? '0'), 0, 'mouth hides only once scale reaches 0');

  // Morph happy -> sad: opacity stays 1 the entire time (25..100% sub-tween)
  face.setEmotion('happy', 1);
  stepMs(950, 50);
  face.setEmotion('sad', 1);
  for (let i = 0; i < 18; i++) {
    stepMs(50, 50);
    assert.equal(Number(mp.getAttribute('opacity')), 1, 'happy->sad mouth must stay visible at opacity 1');
  }

  // Morph neutral -> playful: tongue #tn scales in WITH the mouth!
  face.setEmotion('neutral', 1);
  stepMs(950, 50);
  face.setEmotion('playful', 1);
  stepMs(525, 25); // mid-appear
  const midTnRx = Number(tn.getAttribute('rx') ?? '0');
  assert.ok(midTnRx > 0.5 && midTnRx < 4.4, `expected tongue rx to scale with mouth (0 < rx < 4.5), got ${midTnRx}`);
  stepMs(450, 50);
  assert.ok(Math.abs(Number(tn.getAttribute('rx')) - 4.5) < 0.05);

  // Speech level works continuously during a morph
  face.setSpeaking(true);
  face.setSpeakLevel(0.8);
  face.setEmotion('surprised', 1);
  stepMs(300, 25);
  const midSpkD = mp.getAttribute('d');
  face.setSpeakLevel(0);
  stepMs(200, 25);
  const quietSpkD = mp.getAttribute('d');
  assert.notEqual(midSpkD, quietSpkD, 'speech level must modulate mouth during morph');
  face.setSpeaking(false);
  face.setSpeakLevel(null);

  // Mid-transition interruption continues seamlessly on color, eye scale dip, and mouth size
  face.setEmotion('neutral', 1);
  stepMs(1000, 50);
  face.setEmotion('angry', 1);
  stepMs(650, 25); // partway through shape + dip + mouth grow + full red
  const ey = svg.querySelector('#eyes')!.children[0].children[0].children[0].children[0];
  const beforeRgb = parseRgb(ey.getAttribute('fill'));
  const beforeEyeH = Number(getEy().getAttribute('height'));
  const [beforeMinX, beforeMaxX] = getMouthXRange(mp.getAttribute('d'));
  face.setEmotion('happy', 1); // interrupt mid-transition!
  stepMs(16, 16);
  const afterRgb = parseRgb(ey.getAttribute('fill'));
  const afterEyeH = Number(getEy().getAttribute('height'));
  const [afterMinX, afterMaxX] = getMouthXRange(mp.getAttribute('d'));
  assert.ok(Math.abs(afterRgb[0] - beforeRgb[0]) < 10, `expected smooth color continuation, ${beforeRgb} -> ${afterRgb}`);
  assert.ok(Math.abs(afterEyeH - beforeEyeH) < 2, `expected smooth eye scale continuation, ${beforeEyeH} -> ${afterEyeH}`);
  assert.ok(Math.abs((afterMaxX - afterMinX) - (beforeMaxX - beforeMinX)) < 2.5, `expected smooth mouth width continuation, ${beforeMaxX - beforeMinX} -> ${afterMaxX - afterMinX}`);

  function getEy() {
    return svg.querySelector('#eyes')!.children[0].children[0].children[0].children[0];
  }
  face.destroy();
});

test('extras scale out/in from own anchors with overshoot and fade only in last 20% of shrinking', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(false);
  stepMs(350, 50);
  const ex = svg.querySelector('#ex')!;
  const getHeartsOpacity = () => Number(ex.children[0].getAttribute('opacity') ?? '0');
  const getHeartsScale = () => {
    const tr = ex.children[0].getAttribute('transform') || '';
    const m = tr.match(/scale\(([-\d.]+)\)/);
    return m ? Number(m[1]) : 0;
  };
  const getQOpacity = () => Number(ex.children[ex.children.length - 1].getAttribute('opacity') ?? '0');
  const getQScale = () => {
    const tr = ex.children[ex.children.length - 1].getAttribute('transform') || '';
    const m = tr.match(/scale\(([-\d.]+)\)/);
    return m ? Number(m[1]) : 0;
  };

  face.setEmotion('affection', 1);
  stepMs(1500, 50);
  assert.ok(getHeartsOpacity() > 0.05 && getHeartsScale() >= 0.59, 'affection hearts should be visible at settled scale');

  // affection -> confused (shape 850ms first, then color fade 1200ms)
  face.setEmotion('confused', 1);
  stepMs(100, 25); // ~11.8% of 850ms shape phase (shrinking hearts, well before last 20% of 0..28%)
  assert.ok(getHeartsOpacity() > 0.05, 'hearts should keep opacity while shrinking before last 20%');
  assert.ok(getHeartsScale() < 0.55 && getHeartsScale() > 0.05, `hearts should shrink by scale, got ${getHeartsScale()}`);

  stepMs(250, 25); // t = 350ms (~41%): between shrink (0..28%) and grow (62..100%)
  assert.equal(getHeartsOpacity(), 0);
  assert.equal(getQOpacity(), 0);

  // Watch "?" appear from 62%..100% (527ms..850ms) and check overshoot > 1.0
  let maxQScale = 0;
  for (let elapsed = 350; elapsed < 850; elapsed += 25) {
    stepMs(25, 25);
    const s = getQScale();
    if (s > maxQScale) maxQScale = s;
  }
  assert.ok(maxQScale > 1.02, `expected "?" extra overshoot > 1.0 while scaling in, got ${maxQScale}`);
  stepMs(100, 25);
  assert.ok(Math.abs(getQScale() - 1) < 0.01 && getQOpacity() === 1, `expected settled "?" scale=1, got ${getQScale()}`);

  face.destroy();
});

test('dynamic emotion overrides customize eye color, custom mouths, pupils, and wink lids cleanly', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(false);
  stepMs(200, 50);

  const mp = svg.querySelector('#mp')!;
  const getEy = () => svg.querySelector('#eyes')!.children[0].children[0].children[0].children[0];
  const getDynPupil = () => svg.querySelector('#eyes')!.children[0].children[0].children[0].children[4];

  for (const m of ['line', 'open', 'smirk', 'zigzag', 'teeth', 'wavy'] as const) {
    face.setEmotion('neutral', 1, { key: `m-${m}`, m });
    stepMs(1200, 50);
    const d = mp.getAttribute('d')!;
    assert.equal((d.match(/C/g) || []).length, 12, `dynamic mouth ${m} must have 12 C segments`);
    assert.ok(d.endsWith('Z'), `dynamic mouth ${m} must end with Z`);
  }

  face.setEmotion('neutral', 1, {
    key: 'custom-starstruck',
    c: '#a855f7',
    m: 'smirk',
    pupil: 'star',
    f: 'bounce',
    x: 'hands_up',
    p: { tcL: 0.48, bcL: 0.48 },
  });
  stepMs(1600, 50);

  const rgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(rgb[0] >= 160 && rgb[1] <= 95 && rgb[2] >= 235, `expected purple dynamic eye color, got ${rgb}`);
  assert.ok(Number(getDynPupil().getAttribute('opacity') ?? '0') > 0.5, 'expected custom pupil group to be visible');

  face.destroy();
});

test('all preset and dynamic emotions use the exact same capsule mouth as neutral while speaking', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(false);

  const mp = svg.querySelector('#mp')!;
  const mpo = svg.querySelector('#mpo')!;
  const mo = svg.querySelector('#mo')!;
  const tn = svg.querySelector('#tn')!;

  // Capture reference neutral speaking capsule at speakLevel = 0.6
  face.setEmotion('neutral', 1);
  stepMs(1000, 50);
  face.setSpeaking(true);
  face.setSpeakLevel(0.6);
  stepMs(400, 50);

  const neutralD = mp.getAttribute('d');
  const neutralSw = Number(mp.getAttribute('stroke-width'));
  const neutralStroke = mp.getAttribute('stroke');
  const neutralFill = mp.getAttribute('fill');
  const neutralMoTransform = mo.getAttribute('transform');

  assert.ok(Math.abs(neutralSw - 12.4) < 0.05, `expected open speaking capsule stroke-width ~12.4, got ${neutralSw}`);
  assert.equal(neutralFill, 'none');
  assert.equal(neutralMoTransform, 'translate(160 126) scale(1)');

  const presets = [
    'happy',
    'playful',
    'sad',
    'angry',
    'surprised',
    'scared',
    'worried',
    'curious',
    'confused',
    'thinking',
    'shy',
    'affection',
    'sleepy',
    'nap',
  ] as const;

  for (const emoName of presets) {
    face.setSpeaking(false);
    face.setEmotion(emoName, 2);
    stepMs(1600, 50);

    face.setSpeaking(true);
    face.setSpeakLevel(0.6);
    stepMs(400, 50);

    assert.equal(mp.getAttribute('d'), neutralD, `${emoName} speaking mouth d must match neutral`);
    assert.ok(
      Math.abs(Number(mp.getAttribute('stroke-width')) - neutralSw) < 0.05,
      `${emoName} speaking stroke-width must match neutral`,
    );
    assert.equal(mp.getAttribute('stroke'), neutralStroke, `${emoName} speaking stroke must match neutral`);
    assert.equal(mp.getAttribute('fill'), neutralFill, `${emoName} speaking fill must be none`);
    assert.equal(mp.getAttribute('opacity'), '1', `${emoName} speaking mouth must be visible`);
    assert.equal(mo.getAttribute('transform'), neutralMoTransform, `${emoName} speaking #mo scale must be 1`);
    assert.equal(Number(mpo.getAttribute('opacity') ?? '0'), 0, `${emoName} speaking #mpo must be hidden`);
    assert.equal(Number(tn.getAttribute('opacity') ?? '0'), 0, `${emoName} speaking tongue must be hidden`);
  }

  // Dynamic emotion with custom mouth (teeth) and non-1 mouth scale must also speak with neutral capsule, then restore teeth
  face.setSpeaking(false);
  face.setEmotion('neutral', 1, {
    key: 'dyn-teeth',
    m: 'teeth',
    p: { ms: 0.7 },
  });
  stepMs(1000, 50);
  assert.ok(Number(mpo.getAttribute('opacity') ?? '0') > 0.5, 'settled teeth mouth should show tooth grid');

  face.setSpeaking(true);
  face.setSpeakLevel(0.6);
  stepMs(400, 50);
  assert.equal(mp.getAttribute('d'), neutralD, 'dynamic teeth speaking mouth must match neutral pill');
  assert.equal(mo.getAttribute('transform'), neutralMoTransform, 'dynamic speaking #mo scale must be 1');
  assert.equal(Number(mpo.getAttribute('opacity') ?? '0'), 0, 'dynamic speaking must hide #mpo tooth grid');

  // Stopping speech cleanly morphs back to dynamic teeth mouth
  face.setSpeaking(false);
  stepMs(400, 50);
  assert.ok(Number(mpo.getAttribute('opacity') ?? '0') > 0.5, 'stopping speech must restore teeth mouth');
  assert.equal(mo.getAttribute('transform'), 'translate(160 126) scale(0.7)');

  face.destroy();
});

test('non-neutral setThinking(true) temporarily switches to thinking and restores remembered emotion cleanly', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setEmotion('happy', 1);
  stepMs(1100, 50);

  const ex = svg.querySelector('#ex')!;
  const mp = svg.querySelector('#mp')!;
  const bubble = ex.children[6]!;
  assert.equal(Number(bubble.getAttribute('opacity') ?? '0'), 0, 'happy has no thought bubble');

  // Non-neutral thinking switches to 'thinking' emotion (thought bubble visible, smile hidden)
  face.setThinking(true);
  stepMs(1000, 50);
  assert.equal(Number(bubble.getAttribute('opacity') ?? '0') > 0.5, true, 'non-neutral setThinking(true) shows thinking emotion bubble');
  assert.equal(Number(mp.getAttribute('opacity') ?? '0'), 0, 'thinking emotion hides smile mouth');

  // Stopping thinking restores remembered 'happy' emotion
  face.setThinking(false);
  stepMs(1000, 50);
  assert.equal(Number(bubble.getAttribute('opacity') ?? '0'), 0, 'stopping thinking removes thought bubble');
  assert.equal(mp.getAttribute('opacity'), '1', 'stopping thinking restores remembered happy smile');

  // Speaking also ends temporary thinking and switches to remembered emotion + speaking pill
  face.setThinking(true);
  stepMs(1000, 50);
  assert.equal(Number(bubble.getAttribute('opacity') ?? '0') > 0.5, true);
  face.setSpeaking(true);
  face.setSpeakLevel(0.5);
  stepMs(1000, 50);
  assert.equal(Number(bubble.getAttribute('opacity') ?? '0'), 0, 'speaking ends temporary thinking bubble');
  assert.equal(mp.getAttribute('opacity'), '1', 'speaking shows pill mouth');
  face.setSpeaking(false);
  face.setThinking(false);
  stepMs(600, 50);

  // Calling setEmotion('sad') during temporary thinking cancels return to old emotion
  face.setThinking(true);
  stepMs(1000, 50);
  face.setEmotion('sad', 1);
  stepMs(1000, 50);
  const sadPath = mp.getAttribute('d');
  assert.equal(Number(bubble.getAttribute('opacity') ?? '0'), 0);
  face.setThinking(false);
  stepMs(1000, 50);
  assert.equal(mp.getAttribute('d'), sadPath, 'must stay on new sad emotion instead of jumping back to happy');

  face.destroy();
});

test('flash keeps speaking mouth, speech-level animation, and voice bob active while non-speaking flash keeps O mouth', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(true);
  face.setEmotion('happy', 1);
  stepMs(1000, 50);

  const mp = svg.querySelector('#mp')!;
  const faceG = svg.querySelector('#face')!;

  // Start speaking on neutral and let transition settle to capture pill path at level 0.7
  face.setEmotion('neutral', 1);
  stepMs(1000, 50);
  face.setSpeaking(true);
  face.setSpeakLevel(0.7);
  stepMs(400, 50);
  const speakingPillD = mp.getAttribute('d');
  const speakingSw = Number(mp.getAttribute('stroke-width'));

  // Trigger obstacle flash while speaking -> mouth must stay speaking pill & voice bob keeps #face moving
  face.flash('surprised', 1200);
  stepMs(400, 50);
  assert.equal(mp.getAttribute('d'), speakingPillD, 'flash while speaking must keep pill mouth');
  assert.ok(Math.abs(Number(mp.getAttribute('stroke-width')) - speakingSw) < 0.05, 'flash while speaking must keep speech stroke-width');
  assert.equal(mp.getAttribute('fill'), 'none', 'speaking pill during flash has fill none instead of surprised O fill');

  // Verify voice bob responds to speakLevel changes during active flash
  const t1 = faceG.getAttribute('transform');
  face.setSpeakLevel(0);
  stepMs(300, 50);
  const t0 = faceG.getAttribute('transform');
  assert.notEqual(t1, t0, 'voice bob and glow continue responding to speakLevel during flash');

  // Finish flash, then flash while NOT speaking -> keeps surprised round O mouth (stroke-width ~3, curved path)
  stepMs(1000, 50);
  face.setSpeaking(false);
  stepMs(500, 50);
  face.flash('surprised', 1200);
  stepMs(500, 50);
  assert.ok(Math.abs(Number(mp.getAttribute('stroke-width')) - 3) < 0.05, 'non-speaking flash keeps surprised round O stroke-width');
  assert.notEqual(mp.getAttribute('d'), speakingPillD, 'non-speaking flash uses surprised round O path instead of speaking pill');

  face.destroy();
});

test('setListening(true) expands eyes and pupils in concentration and locks gaze centered without looking around', (t) => {
  const origRandom = Math.random;
  // Bias random glances strongly off-center when idle gaze is allowed
  Math.random = () => 0.9;
  t.after(() => {
    Math.random = origRandom;
  });

  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(true);
  face.setEmotion('neutral', 1);
  stepMs(600, 50);

  const getEy = (idx: number) => svg.querySelector('#eyes')!.children[idx].children[0].children[0].children[0];
  const getEt = (idx: number) => svg.querySelector('#eyes')!.children[idx].children[0].children[0];
  const getPu = (idx: number) => svg.querySelector('#eyes')!.children[idx].children[0].children[0].children[1].children[0];
  const getPe = (idx: number) => svg.querySelector('#eyes')!.children[idx].children[0].children[0].children[2];
  const getGlow = () => svg.querySelector('defs')!.children[0];

  const parseTranslate = (tr: string | null): [number, number] => {
    const m = (tr || '').match(/translate\(([-\d.]+)\s+([-\d.]+)\)/);
    return m ? [Number(m[1]), Number(m[2])] : [0, 0];
  };

  const baseW = Number(getEy(0).getAttribute('width'));
  const baseH = Number(getEy(0).getAttribute('height'));
  const basePuH = Number(getPu(0).getAttribute('height'));
  const baseGlow = Number(getGlow().getAttribute('stdDeviation'));

  // Let idle random glance move eyes off-center first
  stepMs(3000, 50);

  // Start listening: eyes & pupils should expand cleanly and gaze should lock dead-center and stay motionless
  face.setListening(true);
  stepMs(400, 50);

  const lisW = Number(getEy(0).getAttribute('width'));
  const lisH = Number(getEy(0).getAttribute('height'));
  const lisPuH = Number(getPu(0).getAttribute('height'));
  const lisGlow = Number(getGlow().getAttribute('stdDeviation'));

  assert.ok(lisW > baseW * 1.22, `expected eye width to expand noticeably while listening (${baseW} -> ${lisW})`);
  assert.ok(lisH > baseH * 1.18, `expected eye height to expand noticeably while listening (${baseH} -> ${lisH})`);
  assert.ok(lisPuH > basePuH * 1.35, `expected pupil to dilate while concentrating (${basePuH} -> ${lisPuH})`);
  assert.ok(lisGlow > baseGlow * 1.08, `expected subtle focus glow boost (${baseGlow} -> ${lisGlow})`);

  const samples: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 60; i++) {
    stepMs(50, 50);
    const [tx, ty] = parseTranslate(getEt(0).getAttribute('transform'));
    const hx = Number(getPe(0).getAttribute('cx'));
    const h = Number(getEy(0).getAttribute('height'));
    samples.push([tx, ty, hx, h]);
  }
  const hxSpread = Math.max(...samples.map((s) => s[2])) - Math.min(...samples.map((s) => s[2]));
  assert.ok(hxSpread < 0.05, `expected gaze offset hx to stay locked at 0 while listening, saw spread ${hxSpread}`);

  // Outside momentary blinks (where height squashes < 70), eye center stays completely fixed
  const openSamples = samples.filter((s) => s[3] > 75);
  assert.ok(openSamples.length >= 45, `expected most listening frames to remain open, got ${openSamples.length}`);
  const minX = Math.min(...openSamples.map(([x]) => x));
  const maxX = Math.max(...openSamples.map(([x]) => x));
  const minY = Math.min(...openSamples.map(([, y]) => y));
  const maxY = Math.max(...openSamples.map(([, y]) => y));
  assert.ok(maxX - minX < 0.05, `expected locked horizontal gaze while listening, saw spread ${maxX - minX}`);
  assert.ok(maxY - minY < 0.05, `expected locked vertical gaze while listening, saw spread ${maxY - minY}`);
  assert.ok(Math.abs(openSamples[openSamples.length - 1][1] - 72) < 0.1, `expected centered y=72, got ${openSamples[openSamples.length - 1][1]}`);

  // Also locks centered and expands when an emotion like confused ('look' sweep) is active
  face.setEmotion('confused', 1);
  stepMs(1200, 50);
  const confusedHx: number[] = [];
  for (let i = 0; i < 30; i++) {
    stepMs(50, 50);
    confusedHx.push(Number(getPe(0).getAttribute('cx')));
  }
  assert.ok(Math.max(...confusedHx) - Math.min(...confusedHx) < 0.05, 'must not sweep/look around during listening even on confused');

  // Stop listening -> eases back to resting neutral proportions
  face.setEmotion('neutral', 1);
  face.setListening(false);
  stepMs(1200, 50);
  const settledW = Number(getEy(0).getAttribute('width'));
  assert.ok(settledW < lisW - 8, `expected eyes to relax after listening ends (${lisW} -> ${settledW})`);

  face.destroy();
});

test('setMusicSway(true) suppresses and cancels thinking thought bubble in music mode', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  const ex = svg.querySelector('#ex')!;
  const bubble = ex.children[6]!;

  // Start thinking on neutral, then enter music mode -> thought bubble must disappear
  face.setEmotion('neutral', 1);
  stepMs(500, 50);
  face.setThinking(true);
  stepMs(600, 50);
  assert.ok(Number(bubble.getAttribute('opacity') ?? '0') > 0.5, 'neutral thinking shows bubble before music mode');

  face.setMusicSway(true);
  stepMs(700, 50);
  assert.equal(Number(bubble.getAttribute('opacity') ?? '0'), 0, 'music mode must hide neutral thinking bubble');

  // Non-neutral emotion while in music mode must not switch into thinking bubble
  face.setThinking(false);
  face.setEmotion('happy', 1);
  stepMs(1000, 50);
  face.setThinking(true);
  stepMs(1000, 50);
  assert.equal(Number(bubble.getAttribute('opacity') ?? '0'), 0, 'music mode must suppress temporary thinking on non-neutral emotions');

  // Entering music mode while temporary thinking is active cancels bubble and restores happy expression
  face.setMusicSway(false);
  face.setThinking(false);
  face.setEmotion('happy', 1);
  stepMs(900, 50);
  face.setThinking(true);
  stepMs(900, 50);
  assert.ok(Number(bubble.getAttribute('opacity') ?? '0') > 0.5, 'non-music thinking shows bubble on non-neutral');
  face.setMusicSway(true);
  stepMs(900, 50);
  assert.equal(Number(bubble.getAttribute('opacity') ?? '0'), 0, 'entering music mode cancels temporary thinking bubble');

  face.destroy();
});

test('flash supports custom intensity level so flash("worried", 1500, 0) shows soft worried face', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(false);
  const mp = svg.querySelector('#mp')!;
  const getRightMaskRotate = () => {
    const lt = svg.querySelector('defs')!.children[2].children[0].children[1];
    const m = (lt.getAttribute('transform') || '').match(/rotate\(([-\d.]+)/);
    return m ? Number(m[1]) : 0;
  };
  const getLeftEyeHeight = () => {
    const ey = svg.querySelector('#eyes')!.children[0].children[0].children[0].children[0];
    return Number(ey.getAttribute('height'));
  };
  const waitOpenFrame = () => {
    for (let i = 0; i < 6 && getLeftEyeHeight() < 55; i++) {
      stepMs(50, 50);
    }
  };

  // Capture normal worried (level 1) upper lid rotation and eye height
  face.setEmotion('worried', 1);
  stepMs(1400, 50);
  waitOpenFrame();
  const normalWorriedTa = Math.abs(getRightMaskRotate());
  const normalWorriedH = getLeftEyeHeight();

  // Flash soft worried (level 0) while already in worried level 1: level 0 must still apply (lv !== level)
  face.flash('worried', 1500, 0);
  stepMs(1000, 50);
  waitOpenFrame();
  const softWorriedTa = Math.abs(getRightMaskRotate());
  const softWorriedH = getLeftEyeHeight();
  assert.ok(softWorriedTa > 2 && softWorriedTa < normalWorriedTa - 1.5, `expected soft worried brow tilt < normal worried (${softWorriedTa} vs ${normalWorriedTa})`);
  assert.ok(softWorriedH > normalWorriedH + 1, `expected soft worried eyes less narrowed than normal worried (${softWorriedH} vs ${normalWorriedH})`);
  assert.notEqual(mp.getAttribute('d'), '', 'worried flash renders wavy mouth path');

  // Flash expires back to base emotion after 1500ms
  face.setEmotion('neutral', 1);
  stepMs(1400, 50);
  face.flash('worried', 1500, 0);
  stepMs(1000, 50);
  waitOpenFrame();
  assert.ok(Math.abs(getRightMaskRotate()) > 2, 'soft worried flash active before 1500ms');
  stepMs(2400, 50);
  waitOpenFrame();
  assert.ok(Math.abs(getRightMaskRotate()) < 0.8, 'soft worried flash settles back to neutral after expiry');

  face.destroy();
});


