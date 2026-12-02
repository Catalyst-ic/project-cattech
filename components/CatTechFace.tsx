import React, { useEffect, useRef } from 'react';
import { EmoState } from '../types';
import { createCatFace } from '../utils/catFaceEngine';
import { mapEmoStateToEngineEmotion } from '../utils/emotionMapper';

interface CatTechFaceProps {
  state: EmoState;
  blinkTrigger: number;
  outputLevelRef: React.RefObject<number>;
}

type CatFaceInstance = ReturnType<typeof createCatFace>;

export const CatTechFace: React.FC<CatTechFaceProps> = ({ state }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const faceRef = useRef<CatFaceInstance | null>(null);
  const lastEmotionRef = useRef<{ name: string; level: number } | null>(null);

  const mappedEmotion = mapEmoStateToEngineEmotion(state.emotion, state.dynamicConfig);
  const isSpeaking = Boolean(state.isSpeaking);
  const isMusicActive = Boolean(state.musicState?.isActive);
  const isQuestioning = Boolean(state.isQuestioning);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const face = createCatFace(svg);
    faceRef.current = face;
    face.setIdle(true);

    const initialEmotion = mapEmoStateToEngineEmotion(state.emotion, state.dynamicConfig);
    lastEmotionRef.current = initialEmotion;
    face.setEmotion(initialEmotion.name, initialEmotion.level);
    face.setSpeaking(Boolean(state.isSpeaking));
    face.setMusicSway(Boolean(state.musicState?.isActive));
    face.setCuriousEyes(Boolean(state.isQuestioning));

    return () => {
      face.destroy();
      faceRef.current = null;
      lastEmotionRef.current = null;
    };
  }, []);

  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;

    const prev = lastEmotionRef.current;
    if (!prev || prev.name !== mappedEmotion.name || prev.level !== mappedEmotion.level) {
      lastEmotionRef.current = mappedEmotion;
      face.setEmotion(mappedEmotion.name, mappedEmotion.level);
    }
  }, [mappedEmotion.name, mappedEmotion.level]);

  useEffect(() => {
    const face = faceRef.current;
    if (!face) return;
    face.setSpeaking(isSpeaking);
  }, [isSpeaking]);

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
    </div>
  );
};