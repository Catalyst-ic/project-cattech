import React, { useEffect, useRef, useState } from 'react';
import { EmoEmotion, EmoState } from '../types';

interface CatTechFaceProps {
    state: EmoState;
    blinkTrigger: number;
    outputLevelRef: React.RefObject<number>;
}

export const CatTechFace: React.FC<CatTechFaceProps> = ({ state, blinkTrigger, outputLevelRef }) => {
    const [blink, setBlink] = useState(false);
    const [isBlinkOpening, setIsBlinkOpening] = useState(false);
    const [thinkingPhase, setThinkingPhase] = useState(0);
    const [isBreathing, setIsBreathing] = useState(false);

    // Listening Animation State
    const [listeningPhase, setListeningPhase] = useState(0);

    // Sleepy Eyelid State
    const [lidHeight, setLidHeight] = useState(0);
    const [isLidDrooping, setIsLidDrooping] = useState(false);
    const [eyeDirection, setEyeDirection] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [gaze, setGaze] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [isYawning, setIsYawning] = useState(false);

    // Nap Animation State
    const [zzzParticles, setZzzParticles] = useState<{ id: number, left: number }[]>([]);

    const rafRef = useRef<number | null>(null);
    const mouthContainerRef = useRef<HTMLDivElement | null>(null);
    const pillMouthRef = useRef<HTMLDivElement | null>(null);
    const belowThresholdSinceRef = useRef<number | null>(null);
    const blinkSuppressRef = useRef(false);
    const prevBlinkTriggerRef = useRef(blinkTrigger);
    const triggerBlinkFnRef = useRef<((allowDouble?: boolean) => void) | null>(null);
    const thinkingTimeoutRef = useRef<any>(null);
    const lidTimeoutRef = useRef<any>(null);
    const listeningTimeoutRef = useRef<any>(null);
    const zzzIntervalRef = useRef<any>(null);

    blinkSuppressRef.current =
        state.emotion === EmoEmotion.NAP ||
        state.emotion === EmoEmotion.SLEEPY ||
        state.emotion === EmoEmotion.SURPRISED ||
        state.emotion === EmoEmotion.SCARED ||
        (state.emotion === EmoEmotion.DYNAMIC && state.dynamicConfig?.animation === 'freeze');

    // Blinking logic (timer never resets on emotion changes)
    useEffect(() => {
        let blinkTimeout: ReturnType<typeof setTimeout> | null = null;
        let blinkEndTimeout: ReturnType<typeof setTimeout> | null = null;
        let openPhaseTimeout: ReturnType<typeof setTimeout> | null = null;
        let doubleBlinkTimeout: ReturnType<typeof setTimeout> | null = null;
        let doubleBlinkEndTimeout: ReturnType<typeof setTimeout> | null = null;
        let doubleOpenPhaseTimeout: ReturnType<typeof setTimeout> | null = null;

        const fireSingleBlink = (allowDouble = false) => {
            if (blinkSuppressRef.current) return;

            if (blinkEndTimeout) clearTimeout(blinkEndTimeout);
            if (openPhaseTimeout) clearTimeout(openPhaseTimeout);
            if (doubleBlinkTimeout) clearTimeout(doubleBlinkTimeout);
            if (doubleBlinkEndTimeout) clearTimeout(doubleBlinkEndTimeout);
            if (doubleOpenPhaseTimeout) clearTimeout(doubleOpenPhaseTimeout);

            setIsBlinkOpening(false);
            setBlink(true);

            blinkEndTimeout = setTimeout(() => {
                setBlink(false);
                setIsBlinkOpening(true);
                openPhaseTimeout = setTimeout(() => setIsBlinkOpening(false), 160);

                if (allowDouble && Math.random() < 0.15) {
                    doubleBlinkTimeout = setTimeout(() => {
                        if (blinkSuppressRef.current) return;
                        setIsBlinkOpening(false);
                        setBlink(true);
                        doubleBlinkEndTimeout = setTimeout(() => {
                            setBlink(false);
                            setIsBlinkOpening(true);
                            doubleOpenPhaseTimeout = setTimeout(() => setIsBlinkOpening(false), 160);
                        }, 110);
                    }, 140);
                }
            }, 110);
        };

        triggerBlinkFnRef.current = fireSingleBlink;

        const scheduleNext = () => {
            const nextDelay = 2500 + Math.random() * 3500;
            blinkTimeout = setTimeout(() => {
                fireSingleBlink(true);
                scheduleNext();
            }, nextDelay);
        };

        scheduleNext();
        return () => {
            triggerBlinkFnRef.current = null;
            if (blinkTimeout) clearTimeout(blinkTimeout);
            if (blinkEndTimeout) clearTimeout(blinkEndTimeout);
            if (openPhaseTimeout) clearTimeout(openPhaseTimeout);
            if (doubleBlinkTimeout) clearTimeout(doubleBlinkTimeout);
            if (doubleBlinkEndTimeout) clearTimeout(doubleBlinkEndTimeout);
            if (doubleOpenPhaseTimeout) clearTimeout(doubleOpenPhaseTimeout);
        };
    }, []);

    useEffect(() => {
        if (prevBlinkTriggerRef.current === blinkTrigger) return;
        prevBlinkTriggerRef.current = blinkTrigger;
        if (!blinkSuppressRef.current) {
            triggerBlinkFnRef.current?.(false);
        }
    }, [blinkTrigger]);

    // Real audio-level mouth animation driven by outputLevelRef via DOM refs
    useEffect(() => {
        const THRESHOLD = 0.012;
        const CLOSE_HOLD_MS = 120;

        const updateMouth = (now: number) => {
            const rawLevel = outputLevelRef.current ?? 0;
            const isAbove = rawLevel > THRESHOLD;

            if (isAbove) {
                belowThresholdSinceRef.current = null;
            } else if (belowThresholdSinceRef.current === null) {
                belowThresholdSinceRef.current = now;
            }

            const isClosed = !isAbove && (now - (belowThresholdSinceRef.current ?? now) >= CLOSE_HOLD_MS);
            const normalized = isClosed ? 0 : Math.min(1, Math.max(0, (rawLevel - THRESHOLD) / 0.18));

            if (mouthContainerRef.current) {
                if (isClosed) {
                    mouthContainerRef.current.style.transform = 'scaleY(1)';
                } else {
                    const scaleY = 1 + normalized * 0.9;
                    mouthContainerRef.current.style.transform = `scaleY(${scaleY.toFixed(3)})`;
                }
            }

            if (pillMouthRef.current) {
                if (isClosed) {
                    pillMouthRef.current.style.height = '0vmin';
                    pillMouthRef.current.style.opacity = '0';
                } else {
                    const heightVmin = Math.max(0.8, normalized * 8);
                    pillMouthRef.current.style.height = `${heightVmin.toFixed(2)}vmin`;
                    pillMouthRef.current.style.opacity = '0.9';
                }
            }

            rafRef.current = requestAnimationFrame(updateMouth);
        };

        rafRef.current = requestAnimationFrame(updateMouth);
        return () => {
            if (rafRef.current !== null) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };
    }, [outputLevelRef]);

    // Generic Thinking Animation Loop (Purple Face)
    useEffect(() => {
        if (state.emotion === EmoEmotion.THINKING) {
            const loop = () => {
                setThinkingPhase(prev => (prev + 1) % 3);
                thinkingTimeoutRef.current = setTimeout(loop, 1500 + Math.random() * 1000);
            };
            loop();
        } else {
            setThinkingPhase(0);
            if (thinkingTimeoutRef.current) clearTimeout(thinkingTimeoutRef.current);
        }
        return () => {
            if (thinkingTimeoutRef.current) clearTimeout(thinkingTimeoutRef.current);
        };
    }, [state.emotion]);

    // Active Listening Micro-Gestures
    useEffect(() => {
        if (state.isListening && !state.isSpeaking && !state.isThinking) {
            const listeningLoop = () => {
                const nextPhase = Math.floor(Math.random() * 3);
                setListeningPhase(nextPhase);
                listeningTimeoutRef.current = setTimeout(listeningLoop, 2000 + Math.random() * 2000);
            };
            listeningLoop();
        } else {
            setListeningPhase(0);
            if (listeningTimeoutRef.current) clearTimeout(listeningTimeoutRef.current);
        }
        return () => {
            if (listeningTimeoutRef.current) clearTimeout(listeningTimeoutRef.current);
        };
    }, [state.isListening, state.isSpeaking, state.isThinking]);

    // Directional Eye Movement Based on Robot Movement
    useEffect(() => {
        if (state.isMoving && state.movementVector) {
            setEyeDirection({
                x: state.movementVector.x * 40,
                y: -state.movementVector.y * 30
            });
            return;
        }
        if (state.isMoving && state.movementDirection) {
            const dir = state.movementDirection;

            switch (dir) {
                case 'forward':
                    setEyeDirection({ x: 0, y: -30 });
                    break;
                case 'backward':
                    setEyeDirection({ x: 0, y: 30 });
                    break;
                case 'left':
                    setEyeDirection({ x: -40, y: 0 });
                    break;
                case 'right':
                    setEyeDirection({ x: 40, y: 0 });
                    break;
                case 'stop':
                default:
                    setEyeDirection({ x: 0, y: 0 });
                    break;
            }
        } else if (!state.isMoving) {
            setEyeDirection({ x: 0, y: 0 });
        }
    }, [state.isMoving, state.movementDirection, state.movementVector]);

    // Idle Gaze Loop
    useEffect(() => {
        const shouldCenter =
            state.isMoving ||
            state.isSpeaking ||
            state.emotion === EmoEmotion.NAP ||
            state.emotion === EmoEmotion.SLEEPY;

        if (shouldCenter) {
            setGaze(prev => (prev.x === 0 && prev.y === 0 ? prev : { x: 0, y: 0 }));
            return;
        }

        const maxX = state.isListening ? 1 : 3;
        const maxY = state.isListening ? 1 : 2;

        if (state.isListening) {
            setGaze(prev => {
                const clampedX = Math.max(-1, Math.min(1, prev.x));
                const clampedY = Math.max(-1, Math.min(1, prev.y));
                return clampedX === prev.x && clampedY === prev.y ? prev : { x: clampedX, y: clampedY };
            });
        }

        let timer: ReturnType<typeof setTimeout> | null = null;

        const pickCentered = (max: number) => {
            const sample = (Math.random() - Math.random()) * max;
            return Number(sample.toFixed(2));
        };

        const scheduleNext = () => {
            const delay = 1500 + Math.random() * 3500;
            timer = setTimeout(() => {
                const returnToCenter = Math.random() < 0.35;
                const next = returnToCenter
                    ? { x: 0, y: 0 }
                    : { x: pickCentered(maxX), y: pickCentered(maxY) };
                setGaze(prev => (prev.x === next.x && prev.y === next.y ? prev : next));
                scheduleNext();
            }, delay);
        };

        scheduleNext();
        return () => {
            if (timer) clearTimeout(timer);
        };
    }, [state.isMoving, state.isSpeaking, state.isListening, state.emotion]);

    // Idle Yawn (40s idle -> one ~1.8s yawn)
    useEffect(() => {
        const canIdleYawn =
            !state.isListening &&
            !state.isSpeaking &&
            !state.isThinking &&
            !state.isMoving &&
            state.emotion !== EmoEmotion.NAP &&
            state.emotion !== EmoEmotion.SLEEPY;

        if (!canIdleYawn) {
            setIsYawning(false);
            return;
        }

        let endTimer: ReturnType<typeof setTimeout> | null = null;
        const startTimer = setTimeout(() => {
            setIsYawning(true);
            endTimer = setTimeout(() => {
                setIsYawning(false);
            }, 1800);
        }, 40000);

        return () => {
            clearTimeout(startTimer);
            if (endTimer) clearTimeout(endTimer);
            setIsYawning(false);
        };
    }, [state.isListening, state.isSpeaking, state.isThinking, state.isMoving, state.emotion]);

    // Sleepy Breathing Loop
    useEffect(() => {
        if (state.emotion === EmoEmotion.SLEEPY) {
            const interval = setInterval(() => {
                setIsBreathing(prev => !prev);
            }, 3000);
            return () => clearInterval(interval);
        } else {
            setIsBreathing(false);
        }
    }, [state.emotion]);

    // Nap "Zzz" Particle System
    useEffect(() => {
        if (state.emotion === EmoEmotion.NAP) {
            const spawnZzz = () => {
                const id = Date.now();
                const left = 30 + Math.random() * 40; // Random horizontal position
                setZzzParticles(prev => [...prev.slice(-3), { id, left }]);
            };

            zzzIntervalRef.current = setInterval(spawnZzz, 2500);
            spawnZzz(); // Initial spawn
        } else {
            setZzzParticles([]);
            if (zzzIntervalRef.current) clearInterval(zzzIntervalRef.current);
        }
        return () => {
            if (zzzIntervalRef.current) clearInterval(zzzIntervalRef.current);
        };
    }, [state.emotion]);

    // Sleepy Drooping Eyelid Logic
    useEffect(() => {
        if (state.emotion === EmoEmotion.SLEEPY) {
            const runDroopCycle = () => {
                setIsLidDrooping(false);
                const awakeLevel = 30 + Math.random() * 20;
                setLidHeight(awakeLevel);

                const stayAwakeTime = 300 + Math.random() * 400;
                lidTimeoutRef.current = setTimeout(() => {
                    setIsLidDrooping(true);
                    const asleepLevel = 85 + Math.random() * 10;
                    setLidHeight(asleepLevel);

                    const sleepTime = 2000 + Math.random() * 5000;
                    lidTimeoutRef.current = setTimeout(runDroopCycle, sleepTime);
                }, stayAwakeTime);
            };

            runDroopCycle();
        } else {
            setLidHeight(0);
            if (lidTimeoutRef.current) clearTimeout(lidTimeoutRef.current);
        }
        return () => {
            if (lidTimeoutRef.current) clearTimeout(lidTimeoutRef.current);
        };
    }, [state.emotion]);

    const getEyeStyles = (isLeft: boolean) => {
        const overflow = (state.emotion === EmoEmotion.HAPPY || state.emotion === EmoEmotion.FUNNY || state.emotion === EmoEmotion.EXCITED || state.emotion === EmoEmotion.RELIEVED) ? "overflow-visible" : "overflow-hidden";
        let durationClass = "duration-[400ms]";
        if (blink) {
            durationClass = "duration-[90ms]";
        } else if (isBlinkOpening) {
            durationClass = "duration-[150ms]";
        } else {
            switch (state.emotion) {
                case EmoEmotion.SURPRISED:
                case EmoEmotion.SCARED:
                case EmoEmotion.EXCITED:
                    durationClass = "duration-[150ms]";
                    break;
                case EmoEmotion.ANGRY:
                    durationClass = "duration-[250ms]";
                    break;
                case EmoEmotion.HAPPY:
                case EmoEmotion.FUNNY:
                case EmoEmotion.MISCHIEVOUS:
                case EmoEmotion.CURIOUS:
                case EmoEmotion.CONFUSED:
                    durationClass = "duration-[350ms]";
                    break;
                case EmoEmotion.SAD:
                case EmoEmotion.RELIEVED:
                case EmoEmotion.SLEEPY:
                case EmoEmotion.THINKING:
                    durationClass = "duration-[800ms]";
                    break;
                case EmoEmotion.NAP:
                    durationClass = "duration-[1200ms]";
                    break;
                default:
                    durationClass = "duration-[400ms]";
                    break;
            }
        }
        const base = `absolute top-1/2 -translate-y-1/2 transition-all ${durationClass} ease-[cubic-bezier(0.2,0,0,1)] ${overflow}`;
        let pos = isLeft ? "left-[18%]" : "right-[18%]";

        // Default Neutral
        let width = "w-[22vmin]";
        let height = "h-[32vmin]";
        let color = "bg-cyan-400";
        let shadow = "shadow-[0_0_5vmin_rgba(34,211,238,0.5)]";
        let borderRadius = "rounded-[5vmin]";
        let transform = "";

        // Check if we are listening (and not speaking)
        const isListeningMode = state.isListening && !state.isSpeaking && !state.isThinking;

        switch (state.emotion) {
            case EmoEmotion.HAPPY:
                height = isListeningMode ? "h-[18vmin]" : "h-[14vmin]";
                width = "w-[26vmin]";
                color = "bg-emerald-400";
                shadow = "shadow-[0_0_6vmin_rgba(52,211,153,0.8)]";
                borderRadius = "rounded-t-full";
                transform = isLeft ? "-rotate-[15deg] translate-y-[2vmin]" : "rotate-[15deg] translate-y-[2vmin]";
                if (isListeningMode) transform += " scale-105";
                break;

            case EmoEmotion.FUNNY:
                height = isListeningMode ? "h-[18vmin]" : "h-[14vmin]";
                width = "w-[26vmin]";
                color = "bg-orange-400";
                shadow = "shadow-[0_0_6vmin_rgba(251,146,60,0.8)]";
                borderRadius = "rounded-t-full";
                transform = isLeft ? "-rotate-[15deg] translate-y-[2vmin]" : "rotate-[15deg] translate-y-[2vmin]";
                break;

            case EmoEmotion.SAD:
                height = "h-[24vmin]";
                width = "w-[26vmin]";
                color = "bg-blue-500";
                shadow = "shadow-[0_0_6vmin_rgba(59,130,246,0.6)]";
                borderRadius = "rounded-[8vmin]";
                transform = isLeft
                    ? (isListeningMode ? "rotate-[4deg] translate-y-[2vmin]" : "rotate-[8deg] translate-y-[2vmin]")
                    : (isListeningMode ? "-rotate-[4deg] translate-y-[2vmin]" : "-rotate-[8deg] translate-y-[2vmin]");
                if (isListeningMode) height = "h-[26vmin]";
                break;

            case EmoEmotion.ANGRY:
                height = isListeningMode ? "h-[12vmin]" : "h-[18vmin]";
                width = "w-[28vmin]";
                color = "bg-gradient-to-b from-red-600 to-black";
                shadow = "shadow-[0_0_8vmin_rgba(220,38,38,0.9),inset_0_0_4vmin_rgba(0,0,0,0.8)]";
                borderRadius = "rounded-t-[2vmin] rounded-b-[100vmin]";
                transform = isLeft ? "rotate-[18deg] translate-y-[2vmin]" : "-rotate-[18deg] translate-y-[2vmin]";
                break;

            case EmoEmotion.SCARED:
                height = "h-[28vmin]";
                width = "w-[20vmin]";
                color = "bg-indigo-400";
                shadow = "shadow-[0_0_4vmin_rgba(129,140,248,0.6)]";
                borderRadius = "rounded-[6vmin]";
                transform = isLeft ? "rotate-[5deg]" : "-rotate-[5deg]";
                if (isListeningMode) width = "w-[22vmin]";
                break;

            case EmoEmotion.SURPRISED:
                width = "w-[24vmin]";
                height = "h-[24vmin]";
                color = "bg-yellow-300";
                shadow = "shadow-[0_0_5vmin_rgba(253,224,71,0.6)]";
                borderRadius = "rounded-full";
                transform = "scale-105";
                break;

            case EmoEmotion.RELIEVED:
                height = isListeningMode ? "h-[16vmin]" : "h-[12vmin]";
                width = "w-[26vmin]";
                color = "bg-teal-300";
                shadow = "shadow-[0_0_5vmin_rgba(94,234,212,0.6)]";
                borderRadius = "rounded-b-[10vmin] rounded-t-[2vmin]";
                transform = isLeft ? "-rotate-[5deg] translate-y-[4vmin]" : "rotate-[5deg] translate-y-[4vmin]";
                break;

            case EmoEmotion.SLEEPY:
                height = isListeningMode ? "h-[18vmin]" : "h-[14vmin]";
                width = "w-[24vmin]";
                color = "bg-purple-400";
                shadow = isBreathing
                    ? "shadow-[0_0_4vmin_rgba(168,85,247,0.5)]"
                    : "shadow-[0_0_1vmin_rgba(168,85,247,0.2)]";
                borderRadius = "rounded-full";
                transform = isBreathing
                    ? "translate-y-[6vmin]"
                    : "translate-y-[7vmin]";
                break;

            case EmoEmotion.NAP:
                height = "h-[1vmin]";
                width = "w-[22vmin]";
                color = "bg-purple-300";
                shadow = "shadow-[0_0_3vmin_rgba(216,180,254,0.4)]";
                borderRadius = "rounded-full";
                transform = "translate-y-[4vmin]";
                break;

            case EmoEmotion.CURIOUS:
                if (isLeft) {
                    height = isListeningMode ? "h-[38vmin]" : "h-[36vmin]";
                    width = "w-[26vmin]";
                    borderRadius = "rounded-full";
                    transform = "-translate-y-[2vmin]";
                } else {
                    height = "h-[12vmin]";
                    width = "w-[24vmin]";
                    borderRadius = "rounded-[2vmin]";
                    transform = "translate-y-[2vmin]";
                }
                break;

            case EmoEmotion.CONFUSED:
                if (isLeft) {
                    height = "h-[28vmin]";
                    width = "w-[28vmin]";
                    borderRadius = "rounded-full";
                    transform = "translate-y-[2vmin]";
                } else {
                    height = "h-[8vmin]";
                    width = "w-[26vmin]";
                    borderRadius = "rounded-full";
                    transform = "translate-y-[2vmin]";
                }
                break;

            case EmoEmotion.THINKING:
                height = isListeningMode ? "h-[20vmin]" : "h-[24vmin]";
                width = "w-[24vmin]";
                color = "bg-violet-500";
                shadow = "shadow-[0_0_6vmin_rgba(139,92,246,0.6)]";
                borderRadius = "rounded-full";

                if (thinkingPhase === 0) {
                    transform = "-translate-y-[5vmin] -translate-x-[3vmin]";
                } else if (thinkingPhase === 1) {
                    transform = "-translate-y-[5vmin] translate-x-[3vmin]";
                } else {
                    transform = "-translate-y-[6vmin]";
                }
                break;

            case EmoEmotion.MISCHIEVOUS:
                height = isListeningMode ? "h-[24vmin]" : "h-[20vmin]";
                width = "w-[28vmin]";
                color = "bg-fuchsia-600";
                shadow = "shadow-[0_0_6vmin_rgba(192,38,211,0.7)]";
                borderRadius = "rounded-t-[2vmin] rounded-b-[10vmin]";
                transform = isLeft ? "rotate-[8deg]" : "-rotate-[8deg]";
                break;

            case EmoEmotion.EXCITED:
                height = "h-[30vmin]";
                width = "w-[30vmin]";
                color = "bg-pink-500";
                shadow = "shadow-[0_0_10vmin_rgba(236,72,153,0.9)]";
                borderRadius = "rounded-full";
                transform = "scale-110";
                break;

            case EmoEmotion.DYNAMIC:
                if (state.dynamicConfig) {
                    const { eyeColor, eyeShape } = state.dynamicConfig;
                    if (eyeColor) color = eyeColor;

                    if (eyeShape === 'squint') {
                        height = "h-[14vmin]"; width = "w-[26vmin]"; borderRadius = "rounded-t-full";
                        transform = isLeft ? "-rotate-[5deg]" : "rotate-[5deg]";
                    } else if (eyeShape === 'wide') {
                        height = "h-[36vmin]"; width = "w-[30vmin]"; borderRadius = "rounded-full";
                        transform = "scale-105";
                    } else if (eyeShape === 'sad') {
                        height = "h-[22vmin]"; borderRadius = "rounded-t-[6vmin] rounded-b-[14vmin]";
                        transform = isLeft ? "rotate-[15deg]" : "-rotate-[15deg]";
                    } else if (eyeShape === 'angry') {
                        height = "h-[22vmin]"; borderRadius = "rounded-t-[1vmin] rounded-b-[8vmin]";
                        transform = isLeft ? "-rotate-12" : "rotate-12";
                    } else if (eyeShape === 'flat_top') {
                        height = "h-[20vmin]"; borderRadius = "rounded-t-lg rounded-b-[8vmin]";
                    } else if (eyeShape === 'flat_bottom') {
                        height = "h-[20vmin]"; borderRadius = "rounded-t-[8vmin] rounded-b-lg";
                    } else if (eyeShape === 'circle') {
                        height = "h-[26vmin]"; width = "w-[26vmin]"; borderRadius = "rounded-full";
                    } else if (eyeShape === 'line') {
                        height = "h-[4vmin]"; width = "w-[28vmin]"; borderRadius = "rounded-full";
                    } else if (eyeShape === 'wink_left') {
                        if (isLeft) { height = "h-[3vmin]"; width = "w-[28vmin]"; borderRadius = "rounded-full"; transform = "rotate-[5deg]"; }
                        else { height = "h-[26vmin]"; width = "w-[26vmin]"; borderRadius = "rounded-full"; }
                    } else if (eyeShape === 'wink_right') {
                        if (!isLeft) { height = "h-[3vmin]"; width = "w-[28vmin]"; borderRadius = "rounded-full"; transform = "-rotate-[5deg]"; }
                        else { height = "h-[26vmin]"; width = "w-[26vmin]"; borderRadius = "rounded-full"; }
                    }

                    shadow = `shadow-[0_0_5vmin_currentColor] text-opacity-50`;
                }
                break;

            default: // NEUTRAL
                if (isListeningMode) {
                    height = "h-[34vmin]";
                    width = "w-[23vmin]";
                }
                break;
        }

        if (isYawning && !blink) {
            const halfHeightMap: Record<string, string> = {
                'h-[38vmin]': 'h-[19vmin]',
                'h-[36vmin]': 'h-[18vmin]',
                'h-[34vmin]': 'h-[17vmin]',
                'h-[32vmin]': 'h-[16vmin]',
                'h-[30vmin]': 'h-[15vmin]',
                'h-[28vmin]': 'h-[14vmin]',
                'h-[26vmin]': 'h-[13vmin]',
                'h-[24vmin]': 'h-[12vmin]',
                'h-[22vmin]': 'h-[11vmin]',
                'h-[20vmin]': 'h-[10vmin]',
                'h-[18vmin]': 'h-[9vmin]',
                'h-[16vmin]': 'h-[8vmin]',
                'h-[14vmin]': 'h-[7vmin]',
                'h-[12vmin]': 'h-[6vmin]',
                'h-[8vmin]': 'h-[4vmin]',
                'h-[4vmin]': 'h-[2vmin]',
                'h-[3vmin]': 'h-[2vmin]',
            };
            height = halfHeightMap[height] || "h-[16vmin]";
        }

        if (blink) {
            height = "!h-[1.5vmin]";
            borderRadius = "!rounded-full";
            transform = "translate-y-[4vmin]";
            shadow = "none";
        }

        return `${base} ${pos} ${width} ${height} ${color} ${shadow} ${borderRadius} ${transform}`;
    };

    const renderPupil = (isLeft: boolean) => {
        // No pupils in Nap Mode
        if (state.emotion === EmoEmotion.NAP) return null;

        const isListeningMode = state.isListening && !state.isSpeaking && !state.isThinking;

        // Happy eyes have sparkles
        if (state.emotion === EmoEmotion.HAPPY) {
            return (
                <>
                    <div className={`absolute -top-[2vmin] ${isLeft ? '-left-[2vmin]' : '-right-[2vmin]'} text-yellow-200 animate-pulse`} style={{ fontSize: '4vmin' }}>✦</div>
                    <div className={`absolute -bottom-[1vmin] ${isLeft ? '-right-[2vmin]' : '-left-[2vmin]'} text-white animate-[soft-float_3s_ease-in-out_infinite]`} style={{ fontSize: '3vmin' }}>✧</div>
                </>
            );
        }

        if (state.emotion === EmoEmotion.RELIEVED) {
            if (!isLeft) {
                return (
                    <div className="absolute -top-[5vmin] -right-[4vmin] text-cyan-200 animate-[soft-float_3s_ease-in-out_infinite]" style={{ fontSize: '6vmin', opacity: 0.8 }}>
                        💧
                    </div>
                );
            }
            return null;
        }

        if (state.emotion === EmoEmotion.ANGRY) {
            const pupilSize = isListeningMode ? "w-[8%] h-[50%]" : "w-[12%] h-[65%]";
            return (
                <div className="absolute inset-0 flex items-center justify-center transition-all duration-300">
                    <div className={`${pupilSize} bg-black rounded-full shadow-[0_0_3vmin_rgba(0,0,0,0.8)] animate-[pulse_0.5s_infinite]`}>
                        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[30%] h-[60%] bg-red-900/80 rounded-full blur-[1px]"></div>
                    </div>
                </div>
            );
        }

        if (state.emotion === EmoEmotion.FUNNY) {
            return (
                <div className={`absolute -bottom-[1.5vmin] ${isLeft ? '-left-[1vmin]' : '-right-[1vmin]'} text-cyan-300`} style={{ fontSize: '3vmin' }}>💧</div>
            );
        }

        if (state.emotion === EmoEmotion.SAD) {
            return (
                <>
                    <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[50%] h-[50%] bg-blue-700/50 rounded-full blur-[2px]"></div>
                    <div className="absolute top-[35%] right-[35%] w-[15%] h-[15%] bg-white/20 rounded-full"></div>
                    <div className="absolute bottom-[-5%] left-[-10%] w-[120%] h-[25%] bg-white rounded-[50%] animate-pulse opacity-90"></div>
                    <div className="absolute bottom-[-2%] right-[-10%] w-[80%] h-[20%] bg-white rounded-[50%] animate-[soft-float_3s_ease-in-out_infinite] opacity-80"></div>
                    <div className={`absolute top-[20%] ${isLeft ? 'right-[30%]' : 'left-[30%]'} w-[15%] h-[15%] bg-white rounded-full rounded-tr-none -rotate-45 animate-tearFall`} style={{ opacity: 0 }}></div>
                </>
            );
        }

        if (state.emotion === EmoEmotion.MISCHIEVOUS) {
            return <div className={`absolute top-1/2 -translate-y-1/2 w-[15%] h-[65%] bg-black/80 rounded-full ${isLeft ? 'right-[20%]' : 'right-[20%]'}`}></div>;
        }

        if (state.emotion === EmoEmotion.SCARED) {
            return <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[15%] h-[15%] bg-black rounded-full animate-[shiver_0.1s_infinite]"></div>;
        }

        if (state.emotion === EmoEmotion.EXCITED) {
            if (blink) return null;
            return (
                <div
                    className="absolute inset-0 flex items-center justify-center pointer-events-none"
                    style={{ animation: 'popIn 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) forwards' }}
                >
                    <div className="text-yellow-200 animate-spin" style={{ fontSize: '14vmin', animationDuration: '3s' }}>⭐</div>
                    <div className="absolute top-[15%] right-[15%] text-white animate-pulse" style={{ fontSize: '4vmin' }}>✦</div>
                    <div className="absolute bottom-[20%] left-[15%] text-white animate-[soft-float_3s_ease-in-out_infinite]" style={{ fontSize: '3vmin', animationDelay: '0.5s' }}>✨</div>
                </div>
            );
        }

        if (state.emotion === EmoEmotion.THINKING) {
            return (
                <div className="absolute inset-0 flex items-center justify-center">
                    <div className="w-[40%] h-[40%] border-[0.6vmin] border-white/20 border-t-white rounded-full animate-spin" style={{ animationDuration: '1.5s' }}></div>
                    <div className="absolute w-[10%] h-[10%] bg-white rounded-full animate-pulse"></div>
                </div>
            );
        }

        if (state.emotion === EmoEmotion.CONFUSED) {
            return (
                <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-white text-[8vmin] font-bold animate-[pulse_2s_infinite]">?</span>
                </div>
            );
        }

        if (state.emotion === EmoEmotion.DYNAMIC && state.dynamicConfig && !blink) {
            const { pupilType } = state.dynamicConfig;
            if (pupilType === 'none') return null;
            if (pupilType === 'slit') return <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[10%] h-[70%] bg-black rounded-full"></div>;
            if (pupilType === 'cat') return <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[8%] h-[85%] bg-black rounded-full border border-white/20"></div>;
            if (pupilType === 'star') return <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-white animate-spin text-[8vmin]">⭐</div>;
            if (pupilType === 'heart') return <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-pink-500 animate-pulse text-[8vmin]">♥</div>;
            if (pupilType === 'tear') return <div className="absolute bottom-0 right-0 text-blue-300 text-[6vmin]">💧</div>;
            if (pupilType === 'square') return <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[25%] h-[25%] bg-black rotate-45"></div>;
            if (pupilType === 'hypno') {
                return (
                    <div className="absolute inset-0 flex items-center justify-center">
                        <div className="w-[70%] h-[70%] border-[1vmin] border-black/50 rounded-full animate-[spin_3s_linear_infinite]"></div>
                        <div className="absolute w-[40%] h-[40%] border-[1vmin] border-black/80 rounded-full animate-[spin_2s_linear_infinite_reverse]"></div>
                    </div>
                );
            }
        }

        if (blink || state.emotion === EmoEmotion.SLEEPY) return null;

        const defaultSize = isListeningMode ? "w-[35%] h-[35%]" : "w-[25%] h-[25%]";

        const pupilX = state.isMoving ? (eyeDirection.x || 0) : 0;
        const pupilY = state.isMoving ? (eyeDirection.y || 0) : 0;

        let className = `absolute bg-black/20 blur-[2px] rounded-full transition-all duration-500 ${defaultSize}`;

        let style: React.CSSProperties = {
            left: `${50 + pupilX}%`,
            top: `${50 + pupilY}%`,
            transform: 'translate(-50%, -50%)'
        };

        if (state.emotion === EmoEmotion.SURPRISED) {
            className = `absolute bg-black rounded-full transition-all duration-300 w-[10%] h-[10%]`;
            style = {
                left: `${50 + pupilX * 0.3}%`,
                top: `${50 + pupilY * 0.3}%`,
                transform: 'translate(-50%, -50%)'
            };
        } else if (state.emotion === EmoEmotion.CURIOUS) {
            className = `absolute bg-black/20 rounded-full transition-all duration-500 ${defaultSize}`;
            style = isLeft
                ? { right: `${20 - pupilX}%`, top: `${40 + pupilY}%`, transform: 'translate(0, 0)' }
                : { left: `${20 + pupilX}%`, top: `${40 + pupilY}%`, transform: 'translate(0, 0)' };
        }

        return <div className={className} style={style}></div>;
    };

    const renderEyelid = () => {
        if (state.emotion !== EmoEmotion.SLEEPY) return null;
        return (
            <div
                className={`absolute top-0 left-0 w-full bg-black z-20 transition-all ease-[cubic-bezier(0.4,0,0.2,1)] ${isLidDrooping ? 'duration-[4000ms]' : 'duration-200'}`}
                style={{ height: `${lidHeight}%` }}
            />
        );
    };

    const renderMouth = () => {
        // NAP MOUTH: Small "o" to indicate snore/breathing
        if (state.emotion === EmoEmotion.NAP) {
            return <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[3vmin] h-[3vmin] border-[0.6vmin] border-purple-300 rounded-full opacity-60 animate-[pulse_3s_infinite]" />;
        }

        // IDLE YAWN MOUTH: Small open "o"
        if (isYawning) {
            return <div className="absolute bottom-[18%] left-1/2 -translate-x-1/2 w-[5vmin] h-[5vmin] border-[0.8vmin] border-white rounded-full opacity-90 transition-opacity duration-300 ease-out" />;
        }

        // BRIDGE STATE: Minimal circular mouth during the interaction gap
        if (state.isThinking && !state.isSpeaking) {
            return (
                <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[5vmin] h-[5vmin] border-[1vmin] border-white rounded-full opacity-80" />
            );
        }

        const renderEmotionMouthShape = () => {
            // VAST DYNAMIC MOUTHS
            if (state.emotion === EmoEmotion.DYNAMIC && state.dynamicConfig) {
                const { mouthType } = state.dynamicConfig;
                if (mouthType === 'smile') return <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[16vmin] h-[8vmin] bg-white rounded-b-full shadow-[0_0_3vmin_rgba(255,255,255,0.5)]" />;
                if (mouthType === 'frown') return <div className="absolute bottom-[18%] left-1/2 -translate-x-1/2 w-[12vmin] h-[6vmin] border-t-[1.5vmin] border-current rounded-t-full opacity-90" />;
                if (mouthType === 'line') return <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[12vmin] h-[1vmin] bg-white rounded-full" />;
                if (mouthType === 'open') return <div className="absolute bottom-[18%] left-1/2 -translate-x-1/2 w-[6vmin] h-[6vmin] bg-black border border-white rounded-full" />;
                if (mouthType === 'small_o') return <div className="absolute bottom-[18%] left-1/2 -translate-x-1/2 w-[4vmin] h-[4vmin] border-[0.5vmin] border-white rounded-full" />;
                if (mouthType === 'wavy') return <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[14vmin] h-[2vmin] bg-transparent border-b-2 border-white rounded-[50%]" />;
                if (mouthType === 'zigzag') return (
                    <svg className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[16vmin] h-[4vmin] overflow-visible" viewBox="0 0 100 20">
                        <path d="M0,10 L10,0 L20,10 L30,0 L40,10 L50,0 L60,10 L70,0 L80,10 L90,0 L100,10" fill="none" stroke="white" strokeWidth="5" strokeLinecap="round" />
                    </svg>
                );
                if (mouthType === 'teeth') return (
                    <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[16vmin] h-[6vmin] bg-white rounded-[1vmin] overflow-hidden flex items-center justify-center">
                        <div className="w-full h-[0.5vmin] bg-black"></div>
                        <div className="absolute top-0 left-[20%] w-[0.5vmin] h-full bg-black"></div>
                        <div className="absolute top-0 left-[40%] w-[0.5vmin] h-full bg-black"></div>
                        <div className="absolute top-0 left-[60%] w-[0.5vmin] h-full bg-black"></div>
                        <div className="absolute top-0 left-[80%] w-[0.5vmin] h-full bg-black"></div>
                    </div>
                );
                if (mouthType === 'smirk') return (
                    <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[12vmin] h-[4vmin] border-b-[1vmin] border-white rounded-full rotate-[-10deg]">
                        <div className="absolute -right-[1vmin] -top-[1vmin] w-[2vmin] h-[1vmin] bg-white rounded-full rotate-45"></div>
                    </div>
                );
            }

            switch (state.emotion) {
                case EmoEmotion.HAPPY:
                    return <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[16vmin] h-[8vmin] bg-white rounded-b-full shadow-[0_0_3vmin_rgba(255,255,255,0.5)]" />;
                case EmoEmotion.EXCITED:
                    return <div className="absolute bottom-[18%] left-1/2 -translate-x-1/2 w-[18vmin] h-[11vmin] bg-white rounded-b-[6vmin] rounded-t-[1vmin] shadow-[0_0_4vmin_rgba(255,255,255,0.7)]" />;
                case EmoEmotion.FUNNY:
                    return (
                        <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[16vmin] h-[8vmin] bg-white rounded-b-full shadow-[0_0_3vmin_rgba(255,255,255,0.5)] overflow-hidden">
                            <div className="absolute bottom-0 right-[20%] w-[7vmin] h-[7vmin] bg-red-400 rounded-t-full origin-bottom rotate-12 animate-pulse"></div>
                        </div>
                    );
                case EmoEmotion.SAD:
                    return <div className="absolute bottom-[18%] left-1/2 -translate-x-1/2 w-[12vmin] h-[6vmin] border-t-[1.5vmin] border-white rounded-t-full opacity-90 animate-pulse" />;
                case EmoEmotion.SURPRISED:
                    return <div className="absolute bottom-[15%] left-1/2 -translate-x-1/2 w-[6vmin] h-[6vmin] border-[1vmin] border-yellow-300 rounded-full" />;
                case EmoEmotion.CURIOUS:
                    return <div className="absolute bottom-[18%] left-1/2 -translate-x-1/2 w-[5vmin] h-[5vmin] border-[0.8vmin] border-cyan-200 rounded-[30%]" />;
                case EmoEmotion.CONFUSED:
                    return <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[12vmin] h-[3vmin] border-b-[1vmin] border-cyan-400 rounded-[50%] rotate-[-5deg]" />;
                case EmoEmotion.MISCHIEVOUS:
                    return <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[10vmin] h-[4vmin] border-b-[1.2vmin] border-white rounded-[50%] -rotate-12 opacity-90" />;
                case EmoEmotion.SCARED:
                    return <div className="absolute bottom-[18%] left-1/2 -translate-x-1/2 w-[4vmin] h-[4vmin] border-[1vmin] border-white rounded-full animate-[shiver_0.1s_infinite]" />;
                case EmoEmotion.RELIEVED:
                    return <div className="absolute bottom-[22%] left-1/2 -translate-x-1/2 w-[10vmin] h-[5vmin] border-b-[1vmin] border-white rounded-full opacity-90" />;
                case EmoEmotion.ANGRY:
                    return (
                        <div className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[28vmin] h-[12vmin]">
                            <svg viewBox="0 0 100 40" className="w-full h-full overflow-visible">
                                <path d="M2,20 L15,5 L25,35 L40,5 L50,35 L65,5 L80,35 L98,20" fill="none" stroke="#ef4444" strokeWidth="5" strokeLinecap="square" strokeLinejoin="bevel" />
                            </svg>
                        </div>
                    );
                default:
                    return null;
            }
        };

        const emotionMouth = renderEmotionMouthShape();
        if (emotionMouth) {
            return (
                <div
                    ref={mouthContainerRef}
                    className="absolute inset-0 pointer-events-none"
                    style={{ transformOrigin: '50% 78%' }}
                >
                    {emotionMouth}
                </div>
            );
        }

        // Emotions with no mouth: show small white pill only while audio level is above threshold
        return (
            <div
                ref={pillMouthRef}
                className="absolute bottom-[20%] left-1/2 -translate-x-1/2 w-[12vmin] bg-white rounded-full shadow-[0_0_3vmin_rgba(255,255,255,0.6)] pointer-events-none"
                style={{ height: '0vmin', opacity: 0 }}
            />
        );
    };

    const renderHands = () => {
        if (state.dynamicConfig?.showHands === 'up') {
            return (
                <>
                    <div className="absolute -bottom-[4vmin] left-[10%] w-[16vmin] h-[24vmin] bg-gradient-to-b from-gray-100 to-gray-400 rounded-t-[5vmin] border-[0.5vmin] border-white/60 shadow-[0_0_6vmin_rgba(255,255,255,0.2),inset_0_2vmin_4vmin_rgba(255,255,255,0.8)] animate-[hand-slide-up_0.6s_ease-out_forwards] z-20 flex flex-col items-center pt-[3vmin]">
                        <div className="flex gap-[1vmin] mb-[2vmin]">
                            <div className="w-[0.5vmin] h-[3vmin] bg-black/10 rounded-full"></div>
                            <div className="w-[0.5vmin] h-[4vmin] bg-black/10 rounded-full"></div>
                            <div className="w-[0.5vmin] h-[3vmin] bg-black/10 rounded-full"></div>
                        </div>
                        <div className="w-[8vmin] h-[8vmin] bg-gray-200 rounded-full shadow-[inset_0_0_2vmin_rgba(0,0,0,0.2)] flex items-center justify-center border border-white/20">
                            <div className="w-[5vmin] h-[5vmin] bg-cyan-400 rounded-full blur-[4px] opacity-60 animate-pulse"></div>
                        </div>
                    </div>
                    <div className="absolute -bottom-[4vmin] right-[10%] w-[16vmin] h-[24vmin] bg-gradient-to-b from-gray-100 to-gray-400 rounded-t-[5vmin] border-[0.5vmin] border-white/60 shadow-[0_0_6vmin_rgba(255,255,255,0.2),inset_0_2vmin_4vmin_rgba(255,255,255,0.8)] animate-[hand-slide-up_0.6s_ease-out_forwards] z-20 flex flex-col items-center pt-[3vmin]" style={{ animationDelay: '0.1s' }}>
                        <div className="flex gap-[1vmin] mb-[2vmin]">
                            <div className="w-[0.5vmin] h-[3vmin] bg-black/10 rounded-full"></div>
                            <div className="w-[0.5vmin] h-[4vmin] bg-black/10 rounded-full"></div>
                            <div className="w-[0.5vmin] h-[3vmin] bg-black/10 rounded-full"></div>
                        </div>
                        <div className="w-[8vmin] h-[8vmin] bg-gray-200 rounded-full shadow-[inset_0_0_2vmin_rgba(0,0,0,0.2)] flex items-center justify-center border border-white/20">
                            <div className="w-[5vmin] h-[5vmin] bg-cyan-400 rounded-full blur-[4px] opacity-60 animate-pulse"></div>
                        </div>
                    </div>
                </>
            );
        }
        return null;
    };

    const renderThoughtBubble = () => {
        if (state.emotion === EmoEmotion.THINKING && !state.isSpeaking) {
            return (
                <div className="absolute top-[12%] right-[18%] z-40 animate-[thinking-float_3s_ease-in-out_infinite] opacity-90 transition-opacity duration-300">
                    <div className="relative drop-shadow-[0_0_2vmin_rgba(255,255,255,0.4)]">
                        <div className="w-[14vmin] h-[9vmin] bg-white rounded-[4vmin]"></div>
                        <div className="absolute -top-[4vmin] left-[2vmin] w-[7vmin] h-[7vmin] bg-white rounded-full"></div>
                        <div className="absolute -top-[2vmin] right-[1vmin] w-[6vmin] h-[6vmin] bg-white rounded-full"></div>
                        <div className="absolute bottom-[0vmin] -left-[2vmin] w-[2.5vmin] h-[2.5vmin] bg-white rounded-full"></div>
                        <div className="absolute -bottom-[3vmin] -left-[4vmin] w-[1.5vmin] h-[1.5vmin] bg-white rounded-full opacity-80"></div>
                    </div>
                </div>
            );
        }
        return null;
    };

    const renderZzz = () => {
        if (state.emotion !== EmoEmotion.NAP) return null;
        return (
            <>
                {zzzParticles.map((z, i) => (
                    <div
                        key={z.id}
                        className="absolute text-purple-200 font-bold font-mono z-40"
                        style={{
                            left: `${z.left}%`,
                            top: '40%',
                            fontSize: `${4 + (i % 2)}vmin`,
                            animation: `zzz-float 3s linear forwards`
                        }}
                    >
                        Z
                    </div>
                ))}
            </>
        );
    };

    const getContainerStyle = () => {
        let style = "w-full h-full relative overflow-hidden bg-black transition-all duration-700 ease-[cubic-bezier(0.2,0,0,1)] ";

        if (state.isListening && !state.isSpeaking && state.emotion !== EmoEmotion.ANGRY && !state.isThinking && state.emotion !== EmoEmotion.NAP) {
            style += "scale-105 ";
            if (listeningPhase === 1) style += "rotate-2 ";
            if (listeningPhase === 2) style += "translate-y-[2vmin] ";
        } else if (state.isListening && state.emotion === EmoEmotion.ANGRY) {
            style += "scale-110 ";
        }

        if (state.emotion === EmoEmotion.DYNAMIC && state.dynamicConfig?.animation) {
            const anim = state.dynamicConfig.animation;
            if (anim === 'freeze') style += "scale-100 ";
            if (anim === 'zoom') style += "scale-125 ";
            if (anim === 'tilt_left') style += "-rotate-12 ";
            if (anim === 'tilt_right') style += "rotate-12 ";
        }

        if (state.emotion === EmoEmotion.NAP) {
            style += "scale-95 ";
        }

        switch (state.emotion) {
            case EmoEmotion.CURIOUS: style += "rotate-6 scale-95"; break;
            case EmoEmotion.THINKING: style += "-rotate-3"; break;
            case EmoEmotion.EXCITED: style += "scale-105"; break;
            case EmoEmotion.ANGRY: style += "scale-110"; break;
            case EmoEmotion.SAD: style += "translate-y-[4vmin] scale-95"; break;
            case EmoEmotion.SCARED: style += "scale-95"; break;
            case EmoEmotion.RELIEVED: style += "translate-y-[2vmin]"; break;
        }
        return style;
    };

    const getContainerAnimationStyle = () => {
        let animClass = "";

        if (state.emotion === EmoEmotion.DYNAMIC && state.dynamicConfig?.animation) {
            const anim = state.dynamicConfig.animation;
            if (anim === 'shake') animClass += "animate-[shake_0.5s_infinite] ";
            if (anim === 'shiver') animClass += "animate-[shiver_0.2s_infinite] ";
            if (anim === 'bounce') animClass += "animate-[soft-float_3s_ease-in-out_infinite] ";
            if (anim === 'nod') animClass += "animate-[nod_1s_ease-in-out_infinite] ";
            if (anim === 'dizzy') animClass += "animate-[spin_4s_linear_infinite] ";
            if (anim === 'breathe') animClass += "animate-[breathe_4s_ease-in-out_infinite] ";
        }

        if (state.emotion === EmoEmotion.NAP) {
            animClass += "animate-[breathe_5s_ease-in-out_infinite] ";
        }

        switch (state.emotion) {
            case EmoEmotion.FUNNY: animClass += "animate-[giggle_0.4s_infinite]"; break;
            case EmoEmotion.CONFUSED: animClass += "animate-[confused-sway_3s_infinite_ease-in-out]"; break;
            case EmoEmotion.SCARED: animClass += "animate-[shiver_0.15s_infinite]"; break;
        }
        return animClass;
    };

    return (
        <div className={getContainerStyle()}>
            <style>{`
         @keyframes popIn {
           0% { transform: scale(0); opacity: 0; }
           100% { transform: scale(1); opacity: 1; }
         }
         @keyframes shake {
             0%, 100% { transform: translateX(0); }
             25% { transform: translateX(-5px) rotate(-1deg); }
             75% { transform: translateX(5px) rotate(1deg); }
         }
         @keyframes shiver {
             0%, 100% { transform: translate(0,0); }
             25% { transform: translate(1px, 1px); }
             50% { transform: translate(-1px, -1px); }
             75% { transform: translate(1px, -1px); }
         }
         @keyframes tearFall {
            0% { transform: translateY(0) rotate(-45deg); opacity: 0; }
            20% { opacity: 1; }
            100% { transform: translateY(20vmin) rotate(-45deg); opacity: 0; }
         }
         @keyframes giggle {
             0%, 100% { transform: translateY(0) scale(1); }
             50% { transform: translateY(-1vmin) scale(1.02); }
         }
         @keyframes confused-sway {
             0%, 100% { transform: rotate(-5deg); }
             50% { transform: rotate(5deg); }
         }
         @keyframes hand-slide-up {
            0% { transform: translateY(100%); opacity: 0; }
            100% { transform: translateY(-3vmin); opacity: 1; }
         }
         @keyframes nod {
            0%, 100% { transform: translateY(0); }
            50% { transform: translateY(2vmin); }
         }
         @keyframes thinking-float {
            0%, 100% { transform: translateY(0); }
            50% { transform: translateY(-1.5vmin); }
         }
         @keyframes soft-float {
            0%, 100% { transform: translateY(0); }
            50% { transform: translateY(-0.5vmin); }
         }
         @keyframes zzz-float {
            0% { transform: translateY(0) scale(0.5); opacity: 0; }
            20% { opacity: 1; transform: translateY(-2vmin) scale(1); }
            100% { transform: translateY(-15vmin) translateX(2vmin) scale(1.5); opacity: 0; }
         }
         @keyframes breathe {
            0%, 100% { transform: scale(0.95); }
            50% { transform: scale(0.98); }
         }
       `}</style>

            <div className={`w-full h-full relative ${getContainerAnimationStyle()}`}>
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
                        <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[80vmin] h-[80vmin] rounded-full blur-[100px] pointer-events-none transition-colors duration-1000 ${state.emotion === EmoEmotion.ANGRY ? "bg-red-950/60 animate-pulse" :
                                state.emotion === EmoEmotion.HAPPY ? "bg-green-900/20" :
                                    state.emotion === EmoEmotion.SAD ? "bg-blue-900/20" :
                                        state.emotion === EmoEmotion.FUNNY ? "bg-orange-900/20" :
                                            state.emotion === EmoEmotion.EXCITED ? "bg-pink-900/20" :
                                                state.emotion === EmoEmotion.MISCHIEVOUS ? "bg-fuchsia-900/20" :
                                                    state.emotion === EmoEmotion.SCARED ? "bg-indigo-900/30" :
                                                        state.emotion === EmoEmotion.RELIEVED ? "bg-teal-900/20" :
                                                            state.emotion === EmoEmotion.NAP ? "bg-purple-950/40" :
                                                                "bg-cyan-900/10"
                            }`}></div>

                        <div
                            className="absolute inset-0 pointer-events-none"
                            style={{
                                transform: `translate3d(${gaze.x}vmin, ${gaze.y}vmin, 0)`,
                                transition: 'transform 120ms ease-out',
                            }}
                        >
                            <div className={getEyeStyles(true)}>
                                {renderEyelid()}
                                {renderPupil(true)}
                            </div>
                            <div className={getEyeStyles(false)}>
                                {renderEyelid()}
                                {renderPupil(false)}
                            </div>
                        </div>

                        {renderMouth()}
                    </div>
                </div>

                {renderThoughtBubble()}
                {renderHands()}
                {renderZzz()}
            </div>
        </div>
    );
};