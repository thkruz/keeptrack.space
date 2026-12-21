import { FrameProfiler, GpuStage, type RotationGpuTrace } from './frame-profiler';

type View = 'Default' | 'Close';
type Span = { tMs: number; durationMs: number };

// Installed only during an armed diagnostic drag. The engine calls this at the actual send site.
export let recordCameraWorkerSend: ((start: number, end: number) => void) | undefined;

interface RotationTrace {
  view: View;
  startZoom: number;
  gpu: RotationGpuTrace;
  workerAvailable: boolean;
  cameraWorkerSends: Span[];
  positionWorkerMessages: Span[];
  longTasks: Span[] | null;
  touches: { type: string; tMs: number; xCssPx: number; yCssPx: number }[];
  frames: { tMs: number; callbackMs: number; yawRad: number; zoom: number }[];
}

export function installRotationRecorder(canvas: HTMLElement, camera: { camYaw: number; zoomLevel: number }, getWorker: () => Worker | null): void {
  const panel = document.createElement('section');

  panel.ariaLabel = 'Rotation diagnostic';
  panel.style.cssText = 'position:fixed;bottom:76px;left:6px;z-index:99999;background:#15181d;color:white;padding:6px;font:13px system-ui;max-width:94vw;border-radius:5px';
  const info = document.createElement('div');
  const results = document.createElement('div');
  const saved: Partial<Record<View, RotationTrace>> = {};
  let finishing = false;
  const profiler = FrameProfiler.getInstance();
  let armed: View | undefined;
  let active: RotationTrace | undefined;
  let startMs = 0;
  let raf = 0;
  let timeout = 0;

  let worker: Worker | null = null;
  let receivedAt = 0;
  let observer: PerformanceObserver | undefined;

  // The capturing listener precedes the worker's onmessage handler. The bubbling
  // listener registered after onmessage measures synchronous main-thread handling.
  function beginMessage(): void {
    receivedAt = performance.now();
  }

  function endMessage(): void {
    active?.positionWorkerMessages.push({ tMs: receivedAt - startMs, durationMs: performance.now() - receivedAt });
  }

  function collectTasks(entries: PerformanceEntry[]): void {
    for (const entry of entries) {
      if (entry.startTime + entry.duration >= startMs) {
        active?.longTasks?.push({ tMs: entry.startTime - startMs, durationMs: entry.duration });
      }
    }
  }

  function button(label: string, click: () => void): HTMLButtonElement {
    const el = document.createElement('button');

    el.type = 'button';
    el.textContent = label;
    el.style.cssText = 'padding:6px;margin:2px';
    el.onclick = click;
    panel.append(el);

    return el;
  }

  for (const view of ['Default', 'Close'] as const) {
    button(view, () => {
      if (finishing) {
        return;
      }
      armed = view;
      info.textContent = `${view} armed. Drag with one finger, then lift.`;
    });
  }
  const download = button('Save JSON', () => {
    const link = document.createElement('a');
    const blob = new Blob([JSON.stringify({ schemaVersion: 3, gpuStages: Object.values(GpuStage), traces: saved })], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    link.href = url;
    link.download = 'keeptrack-rotation.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  });

  download.disabled = true;
  info.textContent = 'Choose a zoom label, then drag.';
  panel.append(info, results);
  document.body.append(panel);
  window.dispatchEvent(new Event('rotation-recorder-ready'));

  async function finish(keep: boolean): Promise<void> {
    cancelAnimationFrame(raf);
    clearTimeout(timeout);
    const trace = active;

    if (observer) {
      collectTasks(observer.takeRecords());
      observer.disconnect();
      observer = undefined;
    }
    recordCameraWorkerSend = undefined;
    worker?.removeEventListener('message', beginMessage, true);
    worker?.removeEventListener('message', endMessage);
    worker = null;
    active = undefined;
    if (!trace) {
      return;
    }
    finishing = true;
    download.disabled = true;
    info.textContent = 'Finishing GPU measurements...';
    await profiler.finishRotationGpuTrace();
    finishing = false;
    download.disabled = Object.keys(saved).length === 0;
    if (!keep || trace.frames.length < 3 || !trace.touches.some((sample) => sample.type === 'touchmove')) {
      info.textContent = 'Capture discarded. Choose a label and drag again.';

      return;
    }
    saved[trace.view] = trace;
    download.disabled = false;
    info.textContent = trace.gpu.supported ? 'Captured. Adjust zoom before the next drag.' : 'GPU timer unavailable in this browser. Frame timings saved.';
    results.textContent = Object.values(saved)
      .map((run) => {
        const gaps = run.frames
          .slice(1)
          .map((frame, i) => frame.tMs - run.frames[i].tMs)
          .sort((a, b) => a - b);
        const p95 = gaps[Math.ceil(gaps.length * 0.95) - 1];

        return `${run.view} p95 ${p95.toFixed(1)} ms`;
      })
      .join(' · ');
  }

  function frame(t: number): void {
    if (active) {
      active.frames.push({ tMs: t - startMs, callbackMs: performance.now() - startMs, yawRad: camera.camYaw, zoom: camera.zoomLevel });
      raf = requestAnimationFrame(frame);
    }
  }

  function record(event: TouchEvent): void {
    if (active && (event.touches.length > 1 || event.type === 'touchcancel')) {
      finish(false);

      return;
    }
    if (!active && !finishing && armed && event.type === 'touchstart' && event.touches.length === 1 && event.target === canvas) {
      startMs = event.timeStamp;
      worker = getWorker();
      const hasLongTasks = typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask');

      active = {
        view: armed,
        startZoom: camera.zoomLevel,
        workerAvailable: !!worker,
        gpu: profiler.startRotationGpuTrace(startMs),
        cameraWorkerSends: [],
        positionWorkerMessages: [],
        longTasks: hasLongTasks ? [] : null,
        touches: [],
        frames: [],
      };
      recordCameraWorkerSend = (start, end) => active?.cameraWorkerSends.push({ tMs: start - startMs, durationMs: end - start });
      worker?.addEventListener('message', beginMessage, true);
      worker?.addEventListener('message', endMessage);
      if (hasLongTasks) {
        observer = new PerformanceObserver((list) => collectTasks(list.getEntries()));
        observer.observe({ type: 'longtask' });
      }
      armed = undefined;
      info.textContent = 'Recording rotation…';
      raf = requestAnimationFrame(frame);
      timeout = window.setTimeout(() => finish(true), 15000);
    }
    const touch = event.changedTouches[0];

    if (active && touch) {
      active.touches.push({ type: event.type, tMs: event.timeStamp - startMs, xCssPx: touch.clientX, yCssPx: touch.clientY });
      if (event.type === 'touchend') {
        finish(true);
      }
    }
  }

  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) {
    window.addEventListener(type, record, { passive: true, capture: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      armed = undefined;
      finish(false);
    }
  });
}
