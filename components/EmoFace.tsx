import React, { useEffect, useRef } from 'react';
import { EmoState } from '../types';
import { createCatFace } from '../utils/catFaceEngine';
import { mapDynamicFaceOverrides, mapEmoStateToEngineEmotion } from '../utils/emotionMapper';

interface EmoFaceProps {
  state: EmoState;
}

type CatFaceInstance = ReturnType<typeof createCatFace>;

export const EmoFace: React.FC<EmoFaceProps> = ({ state }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const faceRef = useRef<CatFaceInstance | null>(null);
  const lastEmotionRef = useRef<{ name: string; level: number; dynKey: string } | null>(null);

  const mappedEmotion = mapEmoStateToEngineEmotion(state.emotion, state.dynamicConfig);
  const dynamicOverrides = mapDynamicFaceOverrides(state.emotion, state.dynamicConfig);
  const dynamicKey = dynamicOverrides?.key ?? '';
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
    const initialDynamic = mapDynamicFaceOverrides(state.emotion, state.dynamicConfig);
    lastEmotionRef.current = { ...initialEmotion, dynKey: initialDynamic?.key ?? '' };
    face.setEmotion(initialEmotion.name, initialEmotion.level, initialDynamic);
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
    <div className="relative w-80 h-64 bg-black rounded-[3rem] border-8 border-gray-800 shadow-2xl flex items-center justify-center animate-float">
      {/* Screen Glare/Reflection */}
      <div className="absolute top-4 right-8 w-16 h-8 bg-white opacity-5 rounded-full rotate-[-20deg] blur-md z-10 pointer-events-none"></div>

      {/* Face Container */}
      <div className="relative w-full h-full">
        <svg
          ref={svgRef}
          preserveAspectRatio="xMidYMid meet"
          style={{ width: '100%', height: '100%', display: 'block' }}
        />
      </div>

      {/* Status LED (Listening Indicator) */}
      {state.isListening && (
        <div className="absolute bottom-4 right-1/2 translate-x-1/2 w-2 h-2 bg-red-500 rounded-full animate-ping"></div>
      )}
    </div>
  );
};