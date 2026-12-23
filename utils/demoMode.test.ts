import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DEMO_AUDIO_CONFIG,
  DEFAULT_PTT_PRE_ROLL_MS,
  DEFAULT_SPEAKER_LOCK_THRESHOLD,
  MIC_HIGHPASS_HZ,
  MIC_LOWPASS_HZ,
  resolveInitialDemoAudioConfig,
  sanitizeDemoAudioConfig,
  buildAudioConstraints,
  isEditableKeyboardTarget,
  createHoldToTalkController,
  shouldBypassSpeakerLockForSafety,
} from './demoMode';

describe('demoMode config and env defaults', () => {
  it('defaults to existing behavior and widens capture filter to 70-7500 Hz with noiseSuppression off', () => {
    assert.equal(MIC_HIGHPASS_HZ, 70);
    assert.equal(MIC_LOWPASS_HZ, 7500);
    const cfg = resolveInitialDemoAudioConfig({});
    assert.deepEqual(cfg, DEFAULT_DEMO_AUDIO_CONFIG);
    assert.equal(cfg.noiseSuppression, false);
    assert.equal(cfg.autoGainControl, true);
    assert.equal(cfg.selectedMicDeviceId, '');
    assert.equal(cfg.holdToTalkEnabled, false);
    assert.equal(cfg.manualVadEnabled, false);
    assert.equal(cfg.speakerLockEnabled, false);
    assert.equal(cfg.speakerLockThreshold, DEFAULT_SPEAKER_LOCK_THRESHOLD);
  });

  it('parses explicit env flags safely and falls back on unrecognized values', () => {
    const cfg = resolveInitialDemoAudioConfig({
      VITE_DEMO_NOISE_SUPPRESSION: 'true',
      VITE_DEMO_AUTO_GAIN_CONTROL: 'false',
      VITE_DEMO_HOLD_TO_TALK: '1',
      VITE_DEMO_MANUAL_VAD: 'yes',
      VITE_DEMO_SPEAKER_LOCK: 'on',
    });
    assert.equal(cfg.noiseSuppression, true);
    assert.equal(cfg.autoGainControl, false);
    assert.equal(cfg.holdToTalkEnabled, true);
    assert.equal(cfg.manualVadEnabled, true);
    assert.equal(cfg.speakerLockEnabled, true);

    const fallback = resolveInitialDemoAudioConfig({
      VITE_DEMO_NOISE_SUPPRESSION: 'maybe',
      VITE_DEMO_AUTO_GAIN_CONTROL: 'maybe',
      VITE_DEMO_HOLD_TO_TALK: '   ',
    });
    assert.equal(fallback.noiseSuppression, false);
    assert.equal(fallback.autoGainControl, true);
    assert.equal(fallback.holdToTalkEnabled, false);
  });

  it('sanitizes persisted config fragments and clamps speakerLockThreshold', () => {
    const clean = sanitizeDemoAudioConfig({
      noiseSuppression: true,
      autoGainControl: false,
      selectedMicDeviceId: '  mic-123  ',
      holdToTalkEnabled: true,
      manualVadEnabled: 'invalid',
      speakerLockEnabled: true,
      speakerLockThreshold: 1.5,
    });
    assert.equal(clean.noiseSuppression, true);
    assert.equal(clean.autoGainControl, false);
    assert.equal(clean.selectedMicDeviceId, 'mic-123');
    assert.equal(clean.holdToTalkEnabled, true);
    assert.equal(clean.manualVadEnabled, false);
    assert.equal(clean.speakerLockEnabled, true);
    assert.equal(clean.speakerLockThreshold, 0.95);

    const low = sanitizeDemoAudioConfig({ speakerLockThreshold: 0.1 });
    assert.equal(low.speakerLockThreshold, 0.4);

    assert.deepEqual(sanitizeDemoAudioConfig(null), DEFAULT_DEMO_AUDIO_CONFIG);
  });
});

describe('buildAudioConstraints', () => {
  it('preserves echoCancellation, configurable noiseSuppression, mono channelCount, and AGC setting', () => {
    const c = buildAudioConstraints({ autoGainControl: false, selectedMicDeviceId: 'usb-mic' });
    assert.deepEqual(c, {
      audio: {
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
        deviceId: { ideal: 'usb-mic' },
      },
    });

    const withNs = buildAudioConstraints({
      noiseSuppression: true,
      autoGainControl: true,
      selectedMicDeviceId: '',
    });
    assert.deepEqual(withNs, {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  });

  it('omits deviceId when empty or includeDeviceId is false', () => {
    const withoutId = buildAudioConstraints(
      { autoGainControl: true, selectedMicDeviceId: 'usb-mic' },
      false
    );
    assert.equal('deviceId' in (withoutId.audio as MediaTrackConstraints), false);
    assert.equal((withoutId.audio as MediaTrackConstraints).autoGainControl, true);

    const emptyId = buildAudioConstraints({ autoGainControl: true, selectedMicDeviceId: '' }, true);
    assert.equal('deviceId' in (emptyId.audio as MediaTrackConstraints), false);
  });
});

describe('isEditableKeyboardTarget', () => {
  it('detects inputs, textareas, selects, contentEditable, and textbox roles', () => {
    assert.equal(isEditableKeyboardTarget({ tagName: 'INPUT' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'textarea' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'SELECT' }), true);
    assert.equal(isEditableKeyboardTarget({ tagName: 'DIV', isContentEditable: true }), true);
    assert.equal(
      isEditableKeyboardTarget({ tagName: 'DIV', getAttribute: (n: string) => (n === 'role' ? 'textbox' : null) }),
      true
    );
  });

  it('ignores non-editable elements and nullish values', () => {
    assert.equal(isEditableKeyboardTarget({ tagName: 'DIV' }), false);
    assert.equal(isEditableKeyboardTarget({ tagName: 'BUTTON' }), false);
    assert.equal(isEditableKeyboardTarget(null), false);
  });
});

describe('createHoldToTalkController', () => {
  it('buffers pre-roll frames up to preRollMaxMs and flushes them on press', () => {
    const ptt = createHoldToTalkController({ preRollMaxMs: 100 });
    assert.equal(ptt.isActive(), false);

    ptt.pushIdleFrame(new Float32Array([0.1]), 40);
    ptt.pushIdleFrame(new Float32Array([0.2]), 40);
    ptt.pushIdleFrame(new Float32Array([0.3]), 40);
    assert.ok(ptt.getPreRollDurationMs() <= 100);

    const pressRes = ptt.press(false);
    assert.equal(pressRes.started, true);
    assert.equal(pressRes.emitActivityStart, false);
    assert.equal(pressRes.preRollFrames.length, 2);
    assert.equal(Math.round(pressRes.preRollFrames[0][0] * 10), 2);
    assert.equal(Math.round(pressRes.preRollFrames[1][0] * 10), 3);
    assert.equal(ptt.getPreRollDurationMs(), 0);
    assert.equal(ptt.isActive(), true);

    // Duplicate press while active is ignored
    const dup = ptt.press(false);
    assert.equal(dup.started, false);
    assert.equal(dup.preRollFrames.length, 0);
    assert.equal(dup.emitActivityStart, false);

    // Client-gated release emits audioStreamEnd, not activityEnd
    const rel = ptt.release(false);
    assert.equal(rel.ended, true);
    assert.equal(rel.emitActivityEnd, false);
    assert.equal(rel.emitAudioStreamEnd, true);
    assert.equal(ptt.isActive(), false);
  });

  it('emits activityStart and activityEnd in manual VAD mode and supports reset', () => {
    const ptt = createHoldToTalkController({ preRollMaxMs: DEFAULT_PTT_PRE_ROLL_MS });
    ptt.pushIdleFrame(new Float32Array([0.5]), 32);

    const pressRes = ptt.press(true);
    assert.equal(pressRes.started, true);
    assert.equal(pressRes.emitActivityStart, true);
    assert.equal(pressRes.preRollFrames.length, 1);

    // Idle frames are not buffered while active
    ptt.pushIdleFrame(new Float32Array([0.9]), 32);
    assert.equal(ptt.getPreRollDurationMs(), 0);

    const rel = ptt.release(true);
    assert.equal(rel.ended, true);
    assert.equal(rel.emitActivityEnd, true);
    assert.equal(rel.emitAudioStreamEnd, false);

    // Duplicate release while inactive is ignored
    assert.equal(ptt.release(true).ended, false);

    ptt.pushIdleFrame(new Float32Array([0.4]), 32);
    ptt.press(true);
    ptt.reset();
    assert.equal(ptt.isActive(), false);
    assert.equal(ptt.getPreRollDurationMs(), 0);
  });
});

describe('shouldBypassSpeakerLockForSafety', () => {
  it('bypasses during hold-to-talk or while Cattech is speaking/queued', () => {
    assert.equal(
      shouldBypassSpeakerLockForSafety({ cattechSpeakingOrQueued: false, holdToTalkActive: true }),
      true
    );
    assert.equal(
      shouldBypassSpeakerLockForSafety({ cattechSpeakingOrQueued: true, latestTranscript: 'hello' }),
      true
    );
  });

  it('bypasses on English, Nepali, and Hindi emergency/stop keywords', () => {
    const stops = [
      'stop now',
      'EMERGENCY stop',
      'please halt',
      'रोक्नुहोस्',
      'रोक',
      'बन्द गर',
      'रुको भाई',
      'रुक जाओ',
      'बंद करो',
    ];
    for (const phrase of stops) {
      assert.equal(
        shouldBypassSpeakerLockForSafety({ cattechSpeakingOrQueued: false, latestTranscript: phrase }),
        true,
        `expected bypass for "${phrase}"`
      );
    }
  });

  it('does not bypass for ordinary background chatter', () => {
    assert.equal(
      shouldBypassSpeakerLockForSafety({
        cattechSpeakingOrQueued: false,
        latestTranscript: 'what time is the demo starting',
      }),
      false
    );
    assert.equal(
      shouldBypassSpeakerLockForSafety({ cattechSpeakingOrQueued: false, latestTranscript: '' }),
      false
    );
  });
});
