import React, { useEffect, useRef, useState } from 'react';
import { EmoEmotion, EmoState } from '../types';

interface EmoFaceProps {
  state: EmoState;
}

export const EmoFace: React.FC<EmoFaceProps> = ({ state }) => {
  const [blink, setBlink] = useState(false);
  const [mouthOpen, setMouthOpen] = useState(0); // 0 to 1
  const rafRef = useRef<number | null>(null);
  
  // Blinking logic
  useEffect(() => {
    let blinkEndTimeout: ReturnType<typeof setTimeout> | null = null;
    const blinkTimeout: { current: ReturnType<typeof setTimeout> | null } = { current: null };

    const triggerBlink = () => {
      setBlink(true);
      blinkEndTimeout = setTimeout(() => setBlink(false), 200);
      const nextBlink = Math.random() * 3000 + 2000; // Random blink between 2s and 5s
      blinkTimeout.current = setTimeout(triggerBlink, nextBlink);
    };

    blinkTimeout.current = setTimeout(triggerBlink, 3000);

    return () => {
      if (blinkTimeout.current) clearTimeout(blinkTimeout.current);
      if (blinkEndTimeout) clearTimeout(blinkEndTimeout);
    };
  }, []);

  // Speaking mouth animation
  useEffect(() => {
    if (state.isSpeaking) {
      const animateMouth = () => {
        // Random mouth movement to simulate talking
        setMouthOpen(Math.random() * 0.8 + 0.2); 
        rafRef.current = requestAnimationFrame(animateMouth);
      };
      animateMouth();
    } else {
      setMouthOpen(0);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    }
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [state.isSpeaking]);

  // CSS classes for Eyes based on Emotion
  const getEyeStyles = (isLeft: boolean) => {
    const base = "w-24 h-32 bg-cyan-400 rounded-3xl shadow-[0_0_30px_rgba(34,211,238,0.6)] transition-all duration-300 absolute top-1/2 transform -translate-y-1/2";
    let specifics = isLeft ? "left-12" : "right-12";
    
    // Emotion Modifications
    switch (state.emotion) {
      case EmoEmotion.HAPPY:
        // Upside down U shape (using clip-path or height reduction from bottom)
        // Simulating with border radius and height
        return `${base} ${specifics} h-20 rounded-t-full rounded-b-none mt-4 bg-green-400 shadow-[0_0_30px_rgba(74,222,128,0.6)]`;
      case EmoEmotion.SAD:
         // U shape
        return `${base} ${specifics} h-24 rounded-b-full rounded-t-lg mt-[-10px] bg-blue-500 shadow-[0_0_30px_rgba(59,130,246,0.6)]`;
      case EmoEmotion.ANGRY:
        // Angled inward
        return `${base} ${specifics} h-28 bg-red-500 shadow-[0_0_30px_rgba(239,68,68,0.6)] ${isLeft ? '-rotate-12' : 'rotate-12'}`;
      case EmoEmotion.SURPRISED:
        return `${base} ${specifics} w-28 h-36 bg-yellow-300 shadow-[0_0_30px_rgba(253,224,71,0.6)] rounded-full`;
      case EmoEmotion.SLEEPY:
        return `${base} ${specifics} h-4 mt-8 bg-purple-400 shadow-[0_0_30px_rgba(192,132,252,0.4)]`;
      case EmoEmotion.CURIOUS:
        // One eye bigger or higher
        if (isLeft) return `${base} ${specifics} -translate-y-[60%] w-28 h-36`;
        return `${base} ${specifics} h-28`;
      case EmoEmotion.CONFUSED:
         // Uneven eyes
         if (isLeft) return `${base} ${specifics} -translate-y-[40%]`;
         return `${base} ${specifics} translate-y-2`;
      case EmoEmotion.THINKING:
         // Looking up right
         return `${base} ${specifics} -translate-y-[70%] translate-x-4 bg-purple-400 shadow-[0_0_30px_rgba(192,132,252,0.6)]`;
      case EmoEmotion.EXCITED:
         // Big and bright
         return `${base} ${specifics} w-28 h-36 bg-pink-400 shadow-[0_0_40px_rgba(244,114,182,0.8)] animate-pulse`;
      default: // NEUTRAL
        return `${base} ${specifics}`;
    }
  };

  // Blink override
  const blinkClass = blink ? "!h-2 !mt-12 !rounded-full !bg-cyan-600" : "";

  // Mouth rendering
  const renderMouth = () => {
    // Simple canvas or SVG mouth
    // EMO often has no visible mouth unless talking or happy, or a small line.
    
    // If speaking, show dynamic wave or circle
    if (state.isSpeaking) {
       return (
         <div 
           className="absolute bottom-16 left-1/2 transform -translate-x-1/2 w-12 bg-white rounded-full transition-all duration-75 shadow-[0_0_20px_rgba(255,255,255,0.8)]"
           style={{ height: `${mouthOpen * 40}px`, opacity: 0.9 }}
         />
       );
    }
    
    if (state.emotion === EmoEmotion.HAPPY) {
      return (
        <div className="absolute bottom-16 left-1/2 transform -translate-x-1/2 w-16 h-8 border-b-4 border-green-400 rounded-b-full shadow-[0_0_10px_rgba(74,222,128,0.4)]" />
      );
    }

    if (state.emotion === EmoEmotion.SAD) {
      return (
         <div className="absolute bottom-12 left-1/2 transform -translate-x-1/2 w-12 h-4 border-t-4 border-blue-500 rounded-t-full opacity-60" />
      );
    }

    return null; // Invisible mouth for neutral
  };

  // Head tilt wrapper based on emotion
  const getContainerStyle = () => {
     switch(state.emotion) {
         case EmoEmotion.CURIOUS: return "rotate-6";
         case EmoEmotion.THINKING: return "-rotate-3";
         case EmoEmotion.SLEEPY: return "translate-y-4";
         default: return "";
     }
  };

  return (
    <div className={`relative w-80 h-64 bg-black rounded-[3rem] border-8 border-gray-800 shadow-2xl flex items-center justify-center transition-transform duration-500 ${getContainerStyle()} animate-float`}>
      {/* Screen Glare/Reflection */}
      <div className="absolute top-4 right-8 w-16 h-8 bg-white opacity-5 rounded-full rotate-[-20deg] blur-md z-10 pointer-events-none"></div>

      {/* Eyes Container */}
      <div className="relative w-full h-full">
         <div className={`${getEyeStyles(true)} ${blinkClass}`}>
           {/* Pupil (Optional, adds depth) */}
           {!blink && state.emotion !== EmoEmotion.SLEEPY && state.emotion !== EmoEmotion.HAPPY && (
             <div className="absolute top-1/3 left-1/3 w-4 h-6 bg-white opacity-80 blur-sm rounded-full"></div>
           )}
         </div>
         <div className={`${getEyeStyles(false)} ${blinkClass}`}>
            {!blink && state.emotion !== EmoEmotion.SLEEPY && state.emotion !== EmoEmotion.HAPPY && (
             <div className="absolute top-1/3 right-1/3 w-4 h-6 bg-white opacity-80 blur-sm rounded-full"></div>
           )}
         </div>
         
         {renderMouth()}
      </div>
      
      {/* Status LED (Listening Indicator) */}
      {state.isListening && (
         <div className="absolute bottom-4 right-1/2 translate-x-1/2 w-2 h-2 bg-red-500 rounded-full animate-ping"></div>
      )}
    </div>
  );
};