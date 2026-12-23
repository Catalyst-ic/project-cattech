
export enum EmoEmotion {
  NEUTRAL = 'neutral',
  HAPPY = 'happy',
  SAD = 'sad',
  ANGRY = 'angry',
  SURPRISED = 'surprised',
  CURIOUS = 'curious',
  THINKING = 'thinking',
  SLEEPY = 'sleepy',
  EXCITED = 'excited',
  CONFUSED = 'confused',
  FUNNY = 'funny',
  MISCHIEVOUS = 'mischievous',
  SCARED = 'scared',
  RELIEVED = 'relieved',
  PLAYFUL = 'playful',
  WORRIED = 'worried',
  SHY = 'shy',
  AFFECTION = 'affection',
  DYNAMIC = 'dynamic',
  NAP = 'nap',
}

export interface DynamicFaceConfig {
  label?: string; // e.g. "scared", "relieved"
  intensity?: 'soft' | 'normal' | 'strong';
  eyeColor?: string; // tailwind class
  eyeShape?: 'normal' | 'squint' | 'wide' | 'sad' | 'angry' | 'flat_top' | 'flat_bottom' | 'wink_left' | 'wink_right' | 'circle' | 'line';
  pupilType?: 'normal' | 'slit' | 'star' | 'heart' | 'tear' | 'none' | 'square' | 'hypno' | 'cat';
  mouthType?: 'smile' | 'frown' | 'line' | 'open' | 'wavy' | 'small_o' | 'zigzag' | 'teeth' | 'smirk';
  showHands?: 'none' | 'up' | 'down';
  animation?: 'none' | 'shake' | 'bounce' | 'pulse' | 'shiver' | 'freeze' | 'nod' | 'dizzy' | 'zoom' | 'tilt_left' | 'tilt_right' | 'breathe';
}

export interface VoiceConfig {
  timbre: number;   // EQ HighShelf gain. Default 0
  robotic: number;  // Delay feedback mix. Default 0.0
  scramble: number; // Reserved for future granulization. Default 0.0
}

export interface QueueItem {
  query: string;
  title?: string;
  artist?: string;
  coverUrl?: string;
}

export type MusicPlaybackAction = 'pause' | 'resume' | 'restart' | 'seek';

export interface MusicPlaybackRequest {
  action: MusicPlaybackAction;
  seconds?: number;
  offsetSeconds?: number;
  nonce: number;
}

export interface VideoChapter {
  timeSec: number;
  label: string;
}

export interface VideoChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestampSec?: number;
}

export interface MusicState {
  isActive: boolean;
  mediaType?: 'music' | 'video';
  songName?: string;
  artist?: string;
  tempo?: number;
  genre?: string;
  chordProgression?: string[]; // e.g. ["Am", "G", "C", "F"]
  musicKey?: string; // e.g. "C Major"
  coverArtUrl?: string;
  audioUrl?: string;
  videoId?: string;
  candidates?: string[];
  durationSec?: number;
  mode?: 'original' | 'karaoke';
  startOffset?: number;
  playbackRequest?: MusicPlaybackRequest;
  queue?: QueueItem[];
  history?: QueueItem[];
  currentQuery?: string;
  album?: string;
  year?: string;
  isVideoFullscreen?: boolean;
  description?: string;
  publishedAt?: string;
  chapters?: VideoChapter[];
}

export interface EmoState {
  emotion: EmoEmotion;
  dynamicConfig?: DynamicFaceConfig;
  isListening: boolean;
  isSpeaking: boolean;
  isThinking: boolean;
  isQuestioning?: boolean;
  isConnected: boolean;
  volumeLevel: number; // 0-1 for mic visualization
  isMoving?: boolean;
  movementDirection?: string;
  movementVector?: { x: number; y: number };
  obstacleDetected?: boolean;
  obstacleDirection?: string;
  avoidanceEnabled?: boolean;
  musicState?: MusicState;
  edgeDetected?: boolean;
  edgeDirection?: 'front' | 'back' | 'left' | 'right';
  edgeDistance?: number;
}

export type SetEmotionFn = (emotion: EmoEmotion) => void;