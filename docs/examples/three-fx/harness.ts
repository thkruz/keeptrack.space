/** Runs an example of a three.js effect without any code of the app. Address: ?gl=1&quality=low&t=12&two=1 */
import { QUALITY_LEVELS, type QualityLevel } from '@keeptrack/plugin-api/three-fx';
import * as THREE from 'three/webgpu';

export interface ExampleStage {
  renderer: THREE.WebGPURenderer;
  quality: QualityLevel;
  width: number;
  height: number;
  /** Value of any other address parameter, for a page with several views */
  param(name: string): string | null;
}

export interface ExampleRun {
  /** Draws one frame into the canvas. `timeS` is seconds since the start. */
  frame(timeS: number): void;
  dispose(): void;
}

export interface ExampleReport {
  backend: 'webgpu' | 'webgl2';
  quality: QualityLevel;
  frames: number;
  /** Median GPU time of a frame (ms). Null when the browser cannot measure it. */
  gpuMs: number | null;
  /** GPU objects that one more run leaves behind after it was freed */
  leaked: { textures: number; geometries: number };
}

declare global {
  interface Window {
    example?: { isReady: boolean; error: string | null; finish(): Promise<ExampleReport> };
  }
}

const FRAMES = 40;

const measure = async (renderer: THREE.WebGPURenderer, frame: () => void): Promise<number | null> => {
  const timer = new THREE.GPUTimer(renderer);
  const times: number[] = [];

  for (let i = 0; i < FRAMES; i++) {
    timer.begin();
    frame();
    const result = await timer.end();

    if (!result) {
      return null;
    }
    times.push(result.delta);
  }
  times.sort((a, b) => a - b);

  return times[times.length >> 1];
};

/** Starts an example page. With ?two=1 a second run is made on the same page and freed again before the first picture. */
export const runExample = async (start: (stage: ExampleStage) => Promise<ExampleRun>): Promise<void> => {
  const params = new URLSearchParams(location.search);
  const quality = (params.get('quality') ?? 'high') as QualityLevel;
  const fixed = params.get('t');
  const state: NonNullable<Window['example']> = {
    isReady: false,
    error: null,
    finish: () => Promise.reject(new Error('Not started')),
  };

  window.example = state;
  try {
    if (!QUALITY_LEVELS.includes(quality)) {
      throw new Error(`Unknown quality "${quality}"`);
    }
    const renderer = new THREE.WebGPURenderer({ antialias: false, forceWebGL: params.get('gl') === '1' });
    const width = innerWidth;
    const height = innerHeight;

    renderer.setSize(width, height);
    document.body.style.margin = '0';
    document.body.append(renderer.domElement);
    await renderer.init();
    const stage: ExampleStage = { renderer, quality, width, height, param: (name) => params.get(name) };
    const run = await start(stage);

    if (params.get('two') === '1') {
      const other = await start(stage);

      other.frame(0);
      other.dispose();
    }
    const began = performance.now();
    let frames = 0;
    const draw = (): void => {
      run.frame(fixed === null ? (performance.now() - began) / 1000 : Number(fixed));
      frames++;
      state.isReady = frames >= FRAMES;
    };

    state.finish = async () => {
      renderer.setAnimationLoop(null);
      const gpuMs = await measure(renderer, draw);

      run.dispose();
      const { textures, geometries } = renderer.info.memory;
      const again = await start(stage);

      again.frame(0);
      again.frame(0.1);
      again.dispose();
      const left = renderer.info.memory;

      return {
        backend: (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2',
        quality,
        frames,
        gpuMs,
        leaked: { textures: left.textures - textures, geometries: left.geometries - geometries },
      };
    };
    renderer.setAnimationLoop(draw);
  } catch (error) {
    state.error = String((error as Error).stack ?? error);
    throw error;
  }
};
