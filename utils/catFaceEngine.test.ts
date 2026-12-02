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
  assert.equal(COLOR_LEAD_MS, 350);
  assert.equal(SHAPE_MS, 550);
  assert.equal(COLOR_FADE_MS, 900);
  assert.equal(COLOR_LEAD_FAST_MS, 120);
  assert.equal(SHAPE_FAST_MS, 220);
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

test('idle timeline progresses from non-neutral -> neutral yawn (60s) -> nap (120s) -> standby (180s) and wakes cleanly', (t) => {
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

  // Mid-yawn (around 60s + blink + ~0.8s..1.4s): egg-shaped dark fill + bottom tongue visible
  let sawEggYawn = false;
  for (let i = 0; i < 40; i++) {
    stepMs(50, 50);
    if (mp.getAttribute('fill') === '#0b2d38' && Number(tn.getAttribute('opacity') ?? '0') > 0) {
      sawEggYawn = true;
      break;
    }
  }
  assert.equal(sawEggYawn, true, 'should play egg-shaped yawn with tongue after 60s idle');

  // Let yawn finish and confirm it hides and does NOT repeat between 65s and 115s
  stepMs(3000, 100);
  assert.equal(Number(mp.getAttribute('opacity') ?? '0'), 0, 'yawn mouth should close to opacity 0');
  for (let i = 0; i < 20; i++) {
    stepMs(2000, 200);
    assert.equal(Number(mp.getAttribute('opacity') ?? '0') > 0 && mp.getAttribute('fill') === '#0b2d38', false, 'yawn must play only once before nap');
  }

  // Advance past 120s -> enters nap (floating zzz visible)
  stepMs(20000, 250);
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

test('thinking reaction waits THINK_DELAY_MS (15s) before activating and cancels cleanly if cleared early', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => t.mock.timers.reset());

  const calls: boolean[] = [];
  const startThinkingTimer = (setThinking: (v: boolean) => void) => {
    const id = setTimeout(() => setThinking(true), THINK_DELAY_MS);
    return () => {
      clearTimeout(id);
      setThinking(false);
    };
  };

  // Case 1: thinking finishes in 14.9s -> setThinking(true) never called
  const stopEarly = startThinkingTimer((v) => calls.push(v));
  t.mock.timers.tick(THINK_DELAY_MS - 1);
  assert.deepEqual(calls, []);
  stopEarly();
  t.mock.timers.tick(5000);
  assert.deepEqual(calls, [false]);

  // Case 2: thinking lasts >= 15s -> setThinking(true) fires right at THINK_DELAY_MS
  const lateCalls: boolean[] = [];
  const stopLate = startThinkingTimer((v) => lateCalls.push(v));
  t.mock.timers.tick(THINK_DELAY_MS - 1);
  assert.deepEqual(lateCalls, []);
  t.mock.timers.tick(1);
  assert.deepEqual(lateCalls, [true]);
  stopLate();
  assert.deepEqual(lateCalls, [true, false]);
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

test('staged color & shape order: stronger color leads, weaker color lags, both colored crossfade, and no blink cover', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(false);
  stepMs(350, 50);
  // #eyes contains 2 <g filter=...> groups, each having mask + et(rect ey, pu, hr)
  const getEy = () => svg.querySelector('#eyes')!.children[0].children[0].children[0].children[0];
  const getLidTop = () => svg.querySelector('defs')!.children[1].children[0].children[1];

  // 1. neutral -> angry (stronger color): color leads over 350ms while shape stays neutral; no blink cover!
  face.setEmotion('angry', 1);
  stepMs(160, 20);
  const midColorRgb = parseRgb(getEy().getAttribute('fill'));
  const midColorEyeH = Number(getEy().getAttribute('height'));
  const midColorLidRot = getLidTop().getAttribute('transform') || '';
  assert.ok(midColorRgb[0] > 60, `expected red to rise during color lead, got ${midColorRgb}`);
  assert.ok(Math.abs(midColorEyeH - 64.8) < 0.5, `expected eye height to stay near neutral (64.8) during color lead, got ${midColorEyeH}`);
  assert.ok(midColorLidRot.includes('rotate(0 ') || midColorLidRot.includes('rotate(-0 '), `expected lid angle to stay 0 during color lead, got ${midColorLidRot}`);

  // Verify no blink-cover happened (eye height never squashed down to 0.08 * 64.8 during transition)
  for (let elapsed = 160; elapsed < 900; elapsed += 20) {
    stepMs(20, 20);
    const h = Number(getEy().getAttribute('height'));
    assert.ok(h > 30, `expected continuous morph with no blink-cover squash, got h=${h} at ${elapsed}ms`);
  }
  const angryRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(angryRgb[0] >= 250 && angryRgb[1] <= 35, `expected settled red angry color, got ${angryRgb}`);

  // 2. angry -> neutral (weaker color): shape morphs over 550ms while eyes KEEP red, then slowly fades color over 900ms
  face.setEmotion('neutral', 1);
  stepMs(350, 25);
  const shapeMidRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(shapeMidRgb[0] >= 245, `expected eyes to keep red during shape morph (350ms), got ${shapeMidRgb}`);
  stepMs(250, 25); // t = 600ms: shape done (~550ms), color fade just started (~132ms into 900ms)
  const earlyFadeRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(earlyFadeRgb[0] > 180 && earlyFadeRgb[0] < 255, `expected color to just begin fading after shape (600ms), got ${earlyFadeRgb}`);
  stepMs(950, 50); // t = 1550ms: color fade complete
  const cyanRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(cyanRgb[0] <= 40 && cyanRgb[2] >= 230, `expected settled cyan after 900ms fade, got ${cyanRgb}`);

  // 3. angry -> scared (both colored, target is scared -> fast 220ms shape first, color crossfades in second half 110..220ms)
  face.setEmotion('angry', 1);
  stepMs(1100, 50);
  face.setEmotion('scared', 1);
  stepMs(80, 20); // first half of 220ms shape morph: still red, width/height already moving
  const scaredFirstHalfRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(scaredFirstHalfRgb[0] >= 245, `expected red preserved in first half of angry->scared, got ${scaredFirstHalfRgb}`);
  stepMs(160, 20); // t = 240ms: crossfade + shape finished
  const scaredRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(scaredRgb[2] >= 245 && scaredRgb[0] <= 130, `expected blue scared color after 220ms, got ${scaredRgb}`);

  // 4. happy -> sad (neither colored): shape morphs over 550ms, color remains cyan throughout
  face.setEmotion('happy', 1);
  stepMs(1450, 50);
  face.setEmotion('sad', 1);
  stepMs(250, 25);
  const sadMidRgb = parseRgb(getEy().getAttribute('fill'));
  assert.ok(sadMidRgb[0] <= 40 && sadMidRgb[2] >= 230, `expected cyan maintained in happy->sad, got ${sadMidRgb}`);

  // 5. level-only change: single smooth shape tween
  face.setEmotion('happy', 0);
  stepMs(700, 50);
  face.setEmotion('happy', 2);
  stepMs(275, 25);
  const midLvlMs = svg.querySelector('#mo')!.getAttribute('transform') || '';
  assert.ok(midLvlMs.includes('scale('), 'level-only transition should smoothly animate scale');
  stepMs(400, 50);

  // 6. flash('surprised') uses fast 220ms shape without blink-cover, and returns cleanly
  face.flash('surprised', 1200);
  stepMs(250, 25);
  const surpW = Number(getEy().getAttribute('width'));
  assert.ok(surpW > 60, `expected wide surprised eyes after fast flash morph, got width=${surpW}`);
  stepMs(1600, 50);

  face.destroy();
});

test('continuous 12-segment Bezier mouth morphs, appears from short line, moves tongue, keeps speech opening, and survives interruptions', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(false);
  const mp = svg.querySelector('#mp')!;
  const tn = svg.querySelector('#tn')!;

  // All mouth shapes use 12 cubic Bezier segments
  for (const emoName of ['happy', 'playful', 'sad', 'surprised', 'worried', 'curious', 'confused'] as const) {
    face.setEmotion(emoName, 1);
    stepMs(1200, 50);
    const d = mp.getAttribute('d')!;
    assert.equal((d.match(/C/g) || []).length, 12, `${emoName} mouth must have 12 C segments`);
    assert.ok(d.endsWith('Z'), `${emoName} mouth must be closed with Z`);
  }

  // Morph neutral -> happy: grows from short flat line (-5..5) to smile (-16..16)
  face.setEmotion('neutral', 1);
  stepMs(900, 50);
  assert.equal(Number(mp.getAttribute('opacity') ?? '0'), 0);

  face.setEmotion('happy', 1);
  stepMs(60, 20);
  const [minEarly, maxEarly] = getMouthXRange(mp.getAttribute('d'));
  assert.ok(maxEarly - minEarly > 9 && maxEarly - minEarly < 20, `expected smile to grow from short line, got width=${maxEarly - minEarly}`);

  stepMs(600, 50);
  const [minHappy, maxHappy] = getMouthXRange(mp.getAttribute('d'));
  assert.ok(Math.abs((maxHappy - minHappy) - 32) < 0.2, `expected settled smile width 32, got ${maxHappy - minHappy}`);

  // Morph happy -> sad: opacity stays 1 the entire time (never drops out)
  face.setEmotion('sad', 1);
  for (let i = 0; i < 12; i++) {
    stepMs(50, 50);
    assert.equal(Number(mp.getAttribute('opacity')), 1, 'happy->sad mouth must stay visible at opacity 1');
  }

  // Morph sad -> playful: tongue #tn fades in only near the end (> 65% of 550ms = ~358ms)
  face.setEmotion('playful', 1);
  stepMs(250, 50);
  assert.equal(Number(tn.getAttribute('opacity') ?? '0'), 0, 'tongue should stay hidden until >65% of shape morph');
  stepMs(350, 50);
  assert.ok(Number(tn.getAttribute('opacity') ?? '0') > 0.9, 'tongue should be visible when playful settles');

  // Speech level works continuously during a morph
  face.setSpeaking(true);
  face.setSpeakLevel(0.8);
  face.setEmotion('surprised', 1);
  stepMs(100, 25);
  const midSpkD = mp.getAttribute('d');
  face.setSpeakLevel(0);
  stepMs(150, 25);
  const quietSpkD = mp.getAttribute('d');
  assert.notEqual(midSpkD, quietSpkD, 'speech level must modulate mouth during morph');
  face.setSpeaking(false);
  face.setSpeakLevel(null);

  // Mid-transition interruption never jumps
  face.setEmotion('neutral', 1);
  stepMs(800, 50);
  face.setEmotion('angry', 1);
  stepMs(200, 25); // mid color lead
  const ey = svg.querySelector('#eyes')!.children[0].children[0].children[0].children[0];
  const beforeInterruptRgb = parseRgb(ey.getAttribute('fill'));
  face.setEmotion('happy', 1); // interrupt mid-transition
  stepMs(20, 20);
  const afterInterruptRgb = parseRgb(ey.getAttribute('fill'));
  assert.ok(Math.abs(afterInterruptRgb[0] - beforeInterruptRgb[0]) < 15, `expected smooth color continuation on interruption, jumped ${beforeInterruptRgb} -> ${afterInterruptRgb}`);

  face.destroy();
});

test('extras fade out at start of shape phase and fade in near end of shape phase', (t) => {
  const { svg, face, stepMs } = setupHarness(t);
  face.setIdle(false);
  const ex = svg.querySelector('#ex')!;
  const getHeartsOpacity = () => Number(ex.children[0].getAttribute('opacity') ?? '0');
  const getQOpacity = () => Number(ex.children[ex.children.length - 1].getAttribute('opacity') ?? '0');

  face.setEmotion('affection', 1);
  stepMs(1000, 50);
  assert.ok(getHeartsOpacity() > 0.1, 'affection hearts should be visible');

  // affection -> confused (both colored? affection is pink, confused is cyan -> weaker: shape 550ms first, color 900ms after)
  face.setEmotion('confused', 1);
  stepMs(200, 50); // ~36% of shape phase: old extra gone, new extra not yet faded in
  assert.equal(getHeartsOpacity(), 0, 'old hearts extra should fade out quickly at start of shape phase');
  assert.equal(getQOpacity(), 0, 'new ? extra should wait until near end of shape phase');
  stepMs(400, 50); // ~100% of shape phase
  assert.ok(getQOpacity() > 0.9, 'new ? extra should fade in near end of shape phase');

  face.destroy();
});

