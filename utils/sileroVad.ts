export const SILERO_VOICE_DEBUG = false;
export const SILERO_SAMPLE_RATE = 16000;
export const SILERO_FRAME_SAMPLES = 512;
export const SILERO_CONTEXT_SAMPLES = 64;
export const SILERO_MAX_FRAME_MS = 5;
export const SILERO_LOCAL_MODEL_URL = '/silero_vad_v5.onnx';
export const SILERO_CDN_MODEL_URL =
  'https://cdn.jsdelivr.net/npm/@ricky0123/vad-web@0.0.22/dist/silero_vad_v5.onnx';
export const SILERO_WASM_FILENAME = 'ort-wasm-simd-threaded.wasm';
export const SILERO_LOCAL_WASM_URL = `/ort/${SILERO_WASM_FILENAME}`;
export const SILERO_CDN_WASM_URL = `https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/${SILERO_WASM_FILENAME}`;
export const SILERO_LOCAL_WASM_PATHS = '/ort/';
export const SILERO_CDN_WASM_PATHS =
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';

export interface FrameChunker {
  push: (chunk: Float32Array) => Float32Array[];
  getBufferedSamplesCount: () => number;
  reset: () => void;
}

/**
 * Re-chunks arbitrary-length 16 kHz audio callbacks (e.g. ~683 samples from 2048 @ 48 kHz)
 * into exact `frameSize`-sample frames, keeping leftover samples for the next block.
 */
export function createFrameChunker(frameSize: number = SILERO_FRAME_SAMPLES): FrameChunker {
  let leftover = new Float32Array(0);

  const push = (chunk: Float32Array): Float32Array[] => {
    if (!chunk || chunk.length === 0) return [];
    const total = leftover.length + chunk.length;
    const combined = new Float32Array(total);
    if (leftover.length > 0) {
      combined.set(leftover, 0);
    }
    combined.set(chunk, leftover.length);

    const frameCount = Math.floor(total / frameSize);
    const frames: Float32Array[] = [];
    let offset = 0;
    for (let i = 0; i < frameCount; i++) {
      frames.push(combined.slice(offset, offset + frameSize));
      offset += frameSize;
    }
    leftover = offset < total ? combined.slice(offset) : new Float32Array(0);
    return frames;
  };

  const reset = () => {
    leftover = new Float32Array(0);
  };

  return {
    push,
    getBufferedSamplesCount: () => leftover.length,
    reset,
  };
}

export interface SileroTensorMetaLike {
  name?: string;
  type?: string;
  shape?: ReadonlyArray<number | string>;
}

export interface SileroSessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  inputMetadata?: readonly SileroTensorMetaLike[];
  outputMetadata?: readonly SileroTensorMetaLike[];
  run: (feeds: Record<string, any>) => Promise<Record<string, any>>;
}

export interface SileroStateSpec {
  inputName: string;
  outputName: string;
  dims: number[];
  size: number;
}

export interface SileroModelSpec {
  inputName: string;
  inputShapeRank: number;
  srName: string | null;
  srDims: number[];
  outputName: string;
  stateSpecs: SileroStateSpec[];
  contextSize: number;
}

function resolveMetadataDims(
  shape: ReadonlyArray<number | string> | undefined,
  fallback: number[]
): number[] {
  if (!shape) return fallback;
  return shape.map((dim) => {
    if (typeof dim === 'number' && Number.isFinite(dim) && dim > 0 && dim <= 65536) {
      return Math.floor(dim);
    }
    return 1;
  });
}

function getMetadataEntry(
  metadata: readonly SileroTensorMetaLike[] | undefined,
  names: readonly string[],
  targetName: string
): SileroTensorMetaLike | undefined {
  if (!metadata || metadata.length === 0) return undefined;
  const byName = metadata.find((entry) => entry?.name === targetName);
  if (byName) return byName;
  const idx = names.indexOf(targetName);
  return idx >= 0 ? metadata[idx] : undefined;
}

/**
 * Reads the real input/output names and shapes directly from the loaded ONNX session
 * instead of assuming hardcoded names or shapes.
 */
export function inspectSileroModelSpec(session: SileroSessionLike): SileroModelSpec {
  const inputNames = [...(session.inputNames || [])];
  const outputNames = [...(session.outputNames || [])];

  const srName =
    inputNames.find((name) => /^sr$/i.test(name)) ??
    inputNames.find((name) => getMetadataEntry(session.inputMetadata, inputNames, name)?.type === 'int64') ??
    null;

  const stateInputNames = inputNames.filter(
    (name) =>
      name !== srName &&
      (/state/i.test(name) || /^h$/i.test(name) || /^c$/i.test(name))
  );

  const inputName =
    inputNames.find((name) => /^input$/i.test(name)) ??
    inputNames.find((name) => name !== srName && !stateInputNames.includes(name)) ??
    inputNames[0];

  const audioMeta = getMetadataEntry(session.inputMetadata, inputNames, inputName);
  const inputShapeRank = audioMeta?.shape ? Math.max(1, audioMeta.shape.length) : 2;

  const srMeta = srName ? getMetadataEntry(session.inputMetadata, inputNames, srName) : undefined;
  const srDims = srMeta?.shape ? resolveMetadataDims(srMeta.shape, []) : [];

  const outputName =
    outputNames.find((name) => /^output$/i.test(name) || /prob/i.test(name)) ??
    outputNames.find((name) => !/state|hn|cn/i.test(name)) ??
    outputNames[0];

  const stateOutputCandidates = outputNames.filter((name) => name !== outputName);
  const stateSpecs: SileroStateSpec[] = stateInputNames.map((stateInName, index) => {
    const meta = getMetadataEntry(session.inputMetadata, inputNames, stateInName);
    const dims = resolveMetadataDims(meta?.shape, [2, 1, 128]);
    const size = Math.max(1, dims.reduce((acc, d) => acc * d, 1));
    const matchedOutName =
      stateOutputCandidates.find((outName) => outName.toLowerCase().startsWith(stateInName.toLowerCase())) ??
      stateOutputCandidates[index] ??
      outputNames[index + 1] ??
      stateInName;
    return {
      inputName: stateInName,
      outputName: matchedOutName,
      dims,
      size,
    };
  });

  // Silero VAD v5 uses a single [2, 1, 128] state tensor and requires 64 samples of STFT context at 16 kHz.
  const isV5SingleState =
    stateSpecs.length === 1 &&
    stateSpecs[0].dims.length >= 2 &&
    stateSpecs[0].dims[stateSpecs[0].dims.length - 1] === 128;

  return {
    inputName,
    inputShapeRank,
    srName,
    srDims,
    outputName,
    stateSpecs,
    contextSize: isV5SingleState ? SILERO_CONTEXT_SAMPLES : 0,
  };
}

export interface SileroVad {
  load: () => Promise<boolean>;
  reset: () => void;
  prob: (frame512: Float32Array) => Promise<number | null>;
  isAvailable: () => boolean;
}

export interface CreateSileroVadOptions {
  modelUrl?: string;
  cdnModelUrl?: string;
  wasmUrl?: string;
  cdnWasmUrl?: string;
  wasmPaths?: string;
  cdnWasmPaths?: string;
  modelBytes?: Uint8Array;
  wasmBytes?: Uint8Array;
}

function isValidWasmBinary(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x61 &&
    bytes[2] === 0x73 &&
    bytes[3] === 0x6d
  );
}

async function fetchBinaryWithFallback(
  primaryUrl: string,
  fallbackUrl: string,
  validate: (bytes: Uint8Array, contentType: string | null) => boolean
): Promise<Uint8Array> {
  const tryFetch = async (url: string): Promise<Uint8Array> => {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
    const contentType = resp.headers?.get?.('content-type') ?? null;
    const bytes = new Uint8Array(await resp.arrayBuffer());
    if (!validate(bytes, contentType)) {
      throw new Error(`Invalid binary payload from ${url} (${contentType || 'unknown'})`);
    }
    return bytes;
  };

  try {
    return await tryFetch(primaryUrl);
  } catch {
    return await tryFetch(fallbackUrl);
  }
}

export function createSileroVad(options: CreateSileroVadOptions = {}): SileroVad {
  const modelUrl = options.modelUrl ?? SILERO_LOCAL_MODEL_URL;
  const cdnModelUrl = options.cdnModelUrl ?? SILERO_CDN_MODEL_URL;
  const localWasmUrl =
    options.wasmUrl ??
    (options.wasmPaths
      ? `${options.wasmPaths.replace(/\/?$/, '/')}${SILERO_WASM_FILENAME}`
      : SILERO_LOCAL_WASM_URL);
  const cdnWasmUrl =
    options.cdnWasmUrl ??
    (options.cdnWasmPaths
      ? `${options.cdnWasmPaths.replace(/\/?$/, '/')}${SILERO_WASM_FILENAME}`
      : SILERO_CDN_WASM_URL);

  let ortModule: any = null;
  let session: SileroSessionLike | null = null;
  let spec: SileroModelSpec | null = null;
  let srTensor: any = null;
  let stateTensors: Record<string, any> = {};
  let contextBuffer = new Float32Array(0);
  let available = false;
  let failedOnce = false;
  let loadPromise: Promise<boolean> | null = null;
  let inferenceChain: Promise<number | null> = Promise.resolve(null);
  let slowFrameLoggedCount = 0;

  const initStateTensors = () => {
    if (!ortModule || !spec) return;
    const nextStates: Record<string, any> = {};
    for (const st of spec.stateSpecs) {
      nextStates[st.inputName] = new ortModule.Tensor(
        'float32',
        new Float32Array(st.size),
        st.dims
      );
    }
    stateTensors = nextStates;
    contextBuffer = spec.contextSize > 0 ? new Float32Array(spec.contextSize) : new Float32Array(0);
  };

  const reset = () => {
    if (session && spec && ortModule) {
      initStateTensors();
    } else if (contextBuffer.length > 0) {
      contextBuffer.fill(0);
    }
  };

  const runSingleFrame = async (
    frame512: Float32Array,
    bypassAvailableCheck = false
  ): Promise<number | null> => {
    if ((!available && !bypassAvailableCheck) || !session || !spec || !ortModule) return null;
    try {
      const exactFrame =
        frame512.length === SILERO_FRAME_SAMPLES
          ? frame512
          : (() => {
              const adjusted = new Float32Array(SILERO_FRAME_SAMPLES);
              adjusted.set(frame512.subarray(0, SILERO_FRAME_SAMPLES));
              return adjusted;
            })();

      let feedBuffer: Float32Array;
      if (spec.contextSize > 0) {
        feedBuffer = new Float32Array(spec.contextSize + SILERO_FRAME_SAMPLES);
        feedBuffer.set(contextBuffer, 0);
        feedBuffer.set(exactFrame, spec.contextSize);
        contextBuffer.set(exactFrame.subarray(SILERO_FRAME_SAMPLES - spec.contextSize));
      } else {
        feedBuffer = exactFrame;
      }

      const inputDims =
        spec.inputShapeRank === 1 ? [feedBuffer.length] : [1, feedBuffer.length];
      const feeds: Record<string, any> = {
        [spec.inputName]: new ortModule.Tensor('float32', feedBuffer, inputDims),
      };
      if (spec.srName && srTensor) {
        feeds[spec.srName] = srTensor;
      }
      for (const st of spec.stateSpecs) {
        feeds[st.inputName] = stateTensors[st.inputName];
      }

      const t0 = performance.now();
      const results = await session.run(feeds);
      const elapsedMs = performance.now() - t0;
      if (elapsedMs > SILERO_MAX_FRAME_MS && slowFrameLoggedCount < 5) {
        slowFrameLoggedCount++;
        console.warn(
          `[sileroVad] Slow frame inference: ${elapsedMs.toFixed(2)} ms (limit ${SILERO_MAX_FRAME_MS} ms)`
        );
      }

      for (const st of spec.stateSpecs) {
        if (results[st.outputName]) {
          stateTensors[st.inputName] = results[st.outputName];
        }
      }

      const outTensor = results[spec.outputName];
      const rawVal = outTensor?.data?.[0];
      const probVal = typeof rawVal === 'number' && Number.isFinite(rawVal) ? rawVal : null;
      if (probVal === null) return null;
      return Math.max(0, Math.min(1, probVal));
    } catch (err) {
      if (!failedOnce) {
        failedOnce = true;
        console.warn('[sileroVad] Inference error, falling back to heuristic VAD:', err);
      }
      available = false;
      return null;
    }
  };

  const load = async (): Promise<boolean> => {
    if (available && session) return true;
    if (loadPromise) return loadPromise;

    loadPromise = (async () => {
      try {
        let ort: any;
        try {
          ort = await import('onnxruntime-web/wasm');
        } catch {
          ort = await import('onnxruntime-web');
        }
        ortModule = ort;

        const wasmSource =
          options.wasmBytes ??
          (await fetchBinaryWithFallback(
            localWasmUrl,
            cdnWasmUrl,
            (bytes) => isValidWasmBinary(bytes)
          ));

        if (ort?.env?.wasm) {
          ort.env.wasm.numThreads = 1;
          ort.env.wasm.proxy = false;
          // Use the bundled inline Emscripten JS glue with pre-fetched wasmBinary
          // so Vite never tries to ES-import .mjs files from /public.
          ort.env.wasm.wasmPaths = undefined;
          ort.env.wasm.wasmBinary = wasmSource;
        }

        const modelSource =
          options.modelBytes ??
          (await fetchBinaryWithFallback(
            modelUrl,
            cdnModelUrl,
            (bytes, contentType) =>
              bytes.byteLength > 10000 &&
              (!contentType || !contentType.toLowerCase().includes('text/html'))
          ));

        const createdSession: SileroSessionLike | null = await ort.InferenceSession.create(
          modelSource,
          {
            executionProviders: ['wasm'],
          }
        );

        if (!createdSession) {
          throw new Error('InferenceSession.create returned null');
        }

        session = createdSession;
        spec = inspectSileroModelSpec(createdSession);

        if (spec.srName) {
          srTensor = new ort.Tensor(
            'int64',
            BigInt64Array.from([BigInt(SILERO_SAMPLE_RATE)]),
            spec.srDims
          );
        } else {
          srTensor = null;
        }

        initStateTensors();

        // Warm up JIT/WASM allocator on a silent frame before exposing `available = true`, then reset recurrent state.
        await runSingleFrame(new Float32Array(SILERO_FRAME_SAMPLES), true);
        slowFrameLoggedCount = 0;
        initStateTensors();
        available = true;

        if (SILERO_VOICE_DEBUG) {
          console.log('[sileroVad] Loaded ONNX model', {
            inputName: spec.inputName,
            srName: spec.srName,
            srDims: spec.srDims,
            outputName: spec.outputName,
            states: spec.stateSpecs,
            contextSize: spec.contextSize,
          });
        }
        return true;
      } catch (err) {
        available = false;
        session = null;
        spec = null;
        if (!failedOnce) {
          failedOnce = true;
          console.warn('[sileroVad] Failed to load neural VAD, falling back to heuristic VAD:', err);
        }
        return false;
      } finally {
        loadPromise = null;
      }
    })();

    return loadPromise;
  };

  const prob = (frame512: Float32Array): Promise<number | null> => {
    if (!available || !session) return Promise.resolve(null);
    if (!frame512 || frame512.length === 0) return Promise.resolve(null);
    const frameCopy = new Float32Array(frame512);
    const nextRun = inferenceChain.then(
      () => runSingleFrame(frameCopy),
      () => runSingleFrame(frameCopy)
    );
    inferenceChain = nextRun.catch(() => null);
    return nextRun;
  };

  return {
    load,
    reset,
    prob,
    isAvailable: () => available,
  };
}
