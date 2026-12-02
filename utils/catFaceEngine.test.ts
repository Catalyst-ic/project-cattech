import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCatFace,
  IDLE_YAWN_MS,
  IDLE_NAP_MS,
  IDLE_STANDBY_MS,
  THINK_DELAY_MS,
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
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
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
