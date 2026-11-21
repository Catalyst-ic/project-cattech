interface SpeechTranscriptionConfig {
  onTranscript: (transcript: string, isFinal: boolean) => void;
  onListeningChange?: (isListening: boolean) => void;
  onError?: (message: string) => void;
}

type SpeechRecognitionInstance = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: any) => void) | null;
  onresult: ((event: any) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

export class SpeechTranscriptionService {
  private readonly config: SpeechTranscriptionConfig;
  private recognition: SpeechRecognitionInstance | null = null;
  private isRunning = false;
  private shouldKeepRunning = false;

  constructor(config: SpeechTranscriptionConfig) {
    this.config = config;
  }

  static isSupported(): boolean {
    if (typeof window === 'undefined') {
      return false;
    }

    return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  }

  async start(): Promise<boolean> {
    if (!SpeechTranscriptionService.isSupported()) {
      return false;
    }

    if (!this.recognition) {
      this.createRecognition();
    }

    if (!this.recognition || this.isRunning) {
      return this.isRunning;
    }

    this.shouldKeepRunning = true;

    try {
      this.recognition.start();
      this.isRunning = true;
      return true;
    } catch {
      this.isRunning = false;
      this.shouldKeepRunning = false;
      this.config.onError?.('Speech transcription could not start.');
      return false;
    }
  }

  stop() {
    this.shouldKeepRunning = false;

    if (!this.recognition) {
      this.isRunning = false;
      return;
    }

    try {
      this.recognition.stop();
    } catch {
      this.recognition.abort();
    }

    this.isRunning = false;
    this.config.onListeningChange?.(false);
  }

  destroy() {
    this.shouldKeepRunning = false;
    this.isRunning = false;

    if (!this.recognition) {
      return;
    }

    try {
      this.recognition.abort();
    } catch {
      // Ignore teardown failures.
    }

    this.recognition.onstart = null;
    this.recognition.onend = null;
    this.recognition.onerror = null;
    this.recognition.onresult = null;
    this.recognition = null;
  }

  private createRecognition() {
    const RecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!RecognitionCtor) {
      return;
    }

    const recognition = new RecognitionCtor() as SpeechRecognitionInstance;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      this.isRunning = true;
      this.config.onListeningChange?.(true);
    };

    recognition.onend = () => {
      this.isRunning = false;
      this.config.onListeningChange?.(false);

      if (!this.shouldKeepRunning) {
        return;
      }

      window.setTimeout(() => {
        if (!this.shouldKeepRunning || this.isRunning || !this.recognition) {
          return;
        }

        try {
          this.recognition.start();
        } catch {
          // If the browser rejects a restart, keep the feature quiet and let the
          // existing audio path continue operating.
        }
      }, 75);
    };

    recognition.onerror = (event: any) => {
      const errorType = event?.error || 'unknown';
       // Only stop listening for permission errors
       // Other errors like 'no-speech' are handled by onend handler
       if (errorType === 'not-allowed' || errorType === 'service-not-allowed') {
         this.shouldKeepRunning = false;
         this.isRunning = false;
         this.config.onListeningChange?.(false);
         this.config.onError?.(`Speech transcription error: ${errorType}`);
         return;
       }

       // For other errors like 'no-speech', just log but continue listening
       // The onend handler will restart automatically
       if (errorType !== 'no-speech') {
         console.warn(`[SpeechTranscription] Non-fatal error: ${errorType}`);
       }
    };

    recognition.onresult = (event: any) => {
      // Only process changed results so stale history is not replayed.
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const resultTranscript = event.results[i][0].transcript?.trim();
        if (!resultTranscript) {
          continue;
        }

        const isFinal = !!event.results[i].isFinal;
        this.config.onTranscript(resultTranscript, isFinal);
      }
    };

    this.recognition = recognition;
  }
}