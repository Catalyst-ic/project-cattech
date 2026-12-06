import React, { useEffect, useRef, useState } from 'react';
import { EmoState } from '../types';
import { createCatFace, THINK_DELAY_MS } from '../utils/catFaceEngine';
import { mapDynamicFaceOverrides, mapEmoStateToEngineEmotion } from '../utils/emotionMapper';

interface CatTechFaceProps {
  state: EmoState;
  blinkTrigger: number;
  outputLevelRef: React.RefObject<number>;
  onStandbyChange?: (isStandby: boolean) => void;
}

type CatFaceInstance = ReturnType<typeof createCatFace>;

const USER_VOICE_THRESHOLD = 0.1;
const THINK_GRACE_MS = 1500;

export const CatTechFace: React.FC<CatTechFaceProps> = ({ state, outputLevelRef, onStandbyChange }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const faceRef = useRef<CatFaceInstance | null>(null);
  const lastEmotionRef = useRef<{ name: string; level: number; dynKey: string } | null>(null);
  const prevObstacleRef = useRef<boolean>(false);
  const prevEdgeRef = useRef<boolean>(false);
  const thinkDelayTimerRef = useRef<number | null>(null);
  const thinkGraceTimerRef = useRef<number | null>(null);
  const thinkingActiveRef = useRef<boolean>(false);
  const onStandbyChangeRef = useRef(onStandbyChange);
  onStandbyChangeRef.current = onStandbyChange;
  const [isStandby, setIsStandby] = useState(false);

  const mappedEmotion = mapEmoStateToEngineEmotion(state.emotion, state.dynamicConfig);
  const dynamicOverrides = mapDynamicFaceOverrides(state.emotion, state.dynamicConfig);
  const dynamicKey = dynamicOverrides?.key ?? '';
  const isSpeaking = Boolean(state.isSpeaking);
  const isMusicActive = Boolean(state.musicState?.isActive);
  const isQuestioning = Boolean(state.isQuestioning);
  const isListening = Boolean(state.isListening);
  const isThinking = Boolean(state.isThinking);
  const isMoving = Boolean(state.isMoving);
  const isIdlePaused = !state.isConnected || isThinking || isListening || isMusicActive || isMoving || state.emotion === 'nap';
  const volumeLevel = state.volumeLevel ?? 0;
  const obstacleDetected = Boolean(state.obstacleDetected);
  const edgeDetected = Boolean(state.edgeDetected);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const face = createCatFace(svg);
    faceRef.current = face;
    face.setIdle(true);

    const unsubPower = face.onPowerChange((asleep: boolean) => {
      setIsStandby(asleep);
      onStandbyChangeRef.current?.(asleep);
    });
    const initialEmotion = mapEmoStateToEngineEmotion(state.emotion, state.dynamicConfig);
    const initialDynamic = mapDynamicFaceOverrides(state.emotion, state.dynamicConfig);
    lastEmotionRef.current = { ...initialEmotion, dynKey: initialDynamic?.key ?? '' };
    face.setEmotion(initialEmotion.name, initialEmotion.level, initialDynamic);
    face.setSpeaking(Boolean(state.isSpeaking));
    face.setMusicSway(Boolean(state.musicState?.isActive));
    face.setCuriousEyes(Boolean(state.isQuestioning));
    face.setListening(Boolean(state.isListening));
    face.setThinking(false);
    face.setIdlePause(Boolean(!state.isConnected || state.isThinking || state.isListening || state.musicState?.isActive || state.isMoving || state.emotion === 'nap'));
    if (state.isSpeaking || state.isListening || (state.volumeLevel ?? 0) > USER_VOICE_THRESHOLD) {
      face.markActivity();
    }

    return () => {
      if (thinkDelayTimerRef.current !== null) {
        window.clearTimeout(thinkDelayTimerRef.current);
        thinkDelayTimerRef.current = null;
      }
      if (thinkGraceTimerRef.current !== null) {
        window.clearTimeout(thinkGraceTimerRef.current);
        thinkGraceTimerRef.current = null;
      }
      thinkingActiveRef.current = false;
      unsubPower();
      face.destroy();
      faceRef.current = null;
      lastEmotionRef.current = null;
      prevObstacleRef.current = false;
      prevEdgeRef.current = false;
      setIsStandby(false);
      onStandbyChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;

    const prev = lastEmotionRef.current;
    if (
      !prev ||
      prev.name !== mappedEmotion.name ||
      prev.level !== mappedEmotion.level ||
      prev.dynKey !== dynamicKey
    ) {
      lastEmotionRef.current = { ...mappedEmotion, dynKey: dynamicKey };
      face.setEmotion(mappedEmotion.name, mappedEmotion.level, dynamicOverrides);
    }
  }, [mappedEmotion.name, mappedEmotion.level, dynamicKey, dynamicOverrides]);

  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;
    face.setSpeaking(isSpeaking);
    if (isSpeaking) {
      face.markActivity();
    }
  }, [isSpeaking]);

  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;

    if (!isSpeaking) {
      face.setSpeakLevel(null);
      return;
    }

    let rafId = 0;
    const syncLevel = () => {
      const raw = outputLevelRef.current ?? 0;
      const level =
        !Number.isFinite(raw) || raw <= 0.002
          ? 0
          : Math.min(1, Math.max(0, (raw - 0.002) * 5));
      face.setSpeakLevel(level);
      face.markActivity();
      rafId = requestAnimationFrame(syncLevel);
    };

    syncLevel();

    return () => {
      cancelAnimationFrame(rafId);
      face.setSpeakLevel(null);
    };
  }, [isSpeaking, outputLevelRef]);

  useEffect(() => {
    if (volumeLevel > USER_VOICE_THRESHOLD) {
      faceRef.current?.markActivity();
    }
  }, [volumeLevel]);

  useEffect(() => {
    faceRef.current?.setIdlePause(isIdlePaused);
    if ((!state.isConnected || isMusicActive) && isStandby) {
      faceRef.current?.wake();
    }
  }, [isIdlePaused, state.isConnected, isMusicActive, isStandby]);

  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;
    face.setMusicSway(isMusicActive);
  }, [isMusicActive]);

  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;
    face.setCuriousEyes(isQuestioning);
  }, [isQuestioning]);

  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;
    face.setListening(isListening);
    if (isListening) {
      face.markActivity();
    }
  }, [isListening]);

  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;

    if (isSpeaking || isMusicActive) {
      if (thinkDelayTimerRef.current !== null) {
        window.clearTimeout(thinkDelayTimerRef.current);
        thinkDelayTimerRef.current = null;
      }
      if (thinkGraceTimerRef.current !== null) {
        window.clearTimeout(thinkGraceTimerRef.current);
        thinkGraceTimerRef.current = null;
      }
      thinkingActiveRef.current = false;
      face.setThinking(false);
      return;
    }

    if (isThinking) {
      if (thinkGraceTimerRef.current !== null) {
        window.clearTimeout(thinkGraceTimerRef.current);
        thinkGraceTimerRef.current = null;
      }
      if (thinkDelayTimerRef.current === null && !thinkingActiveRef.current) {
        thinkDelayTimerRef.current = window.setTimeout(() => {
          thinkDelayTimerRef.current = null;
          thinkingActiveRef.current = true;
          faceRef.current?.setThinking(true);
        }, THINK_DELAY_MS);
      }
      return;
    }

    if (
      (thinkDelayTimerRef.current !== null || thinkingActiveRef.current) &&
      thinkGraceTimerRef.current === null
    ) {
      thinkGraceTimerRef.current = window.setTimeout(() => {
        thinkGraceTimerRef.current = null;
        if (thinkDelayTimerRef.current !== null) {
          window.clearTimeout(thinkDelayTimerRef.current);
          thinkDelayTimerRef.current = null;
        }
        thinkingActiveRef.current = false;
        faceRef.current?.setThinking(false);
      }, THINK_GRACE_MS);
    }
  }, [isThinking, isSpeaking, isMusicActive]);

  useEffect(() => {
    const face = faceRef.current;
    if (face && obstacleDetected && !prevObstacleRef.current) {
      face.flash('worried', 1500, 0);
    }
    prevObstacleRef.current = obstacleDetected;
  }, [obstacleDetected]);

  useEffect(() => {
    const face = faceRef.current;
    if (face && edgeDetected && !prevEdgeRef.current) {
      face.flash('scared', 1500);
    }
    prevEdgeRef.current = edgeDetected;
  }, [edgeDetected]);

  return (
    <div className="w-full h-full relative overflow-hidden bg-black">
      <div className="w-full h-full relative">
        <div className="absolute inset-0 -translate-y-[10%] pointer-events-none">
          <div
            className="absolute inset-0 pointer-events-none transition-transform duration-150 ease-out"
            style={
              state.isMoving && state.movementVector
                ? {
                    transform: `translate3d(${state.movementVector.x * 3}vmin, ${-state.movementVector.y * 2.5}vmin, 0) rotate(${state.movementVector.x * 6}deg) scale(${1 + state.movementVector.y * 0.05})`,
                  }
                : undefined
            }
          >
            <svg
              ref={svgRef}
              preserveAspectRatio="xMidYMid meet"
              style={{ width: '100%', height: '100%', display: 'block' }}
            />
          </div>
        </div>
      </div>

      {isStandby && (
        <div
          className="absolute inset-0 z-20 pointer-events-auto cursor-pointer flex items-end justify-center pb-16"
          onClick={(e) => {
            if (state.isConnected) e.stopPropagation();
            faceRef.current?.wake();
          }}
        >
          <span className="text-cyan-400/50 font-mono text-xs tracking-widest animate-[pulse_4s_ease-in-out_infinite] select-none pointer-events-none">
            TAP SCREEN TO WAKE
          </span>
        </div>
      )}
    </div>
  );
};