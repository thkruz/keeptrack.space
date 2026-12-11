type View = 'Default' | 'Close';
interface RotationTrace {
  view: View;
  startZoom: number;
  touches: { type: string; tMs: number; xCssPx: number; yCssPx: number }[];
  frames: { tMs: number; yawRad: number; zoom: number }[];
}

export function installRotationRecorder(canvas: HTMLElement, camera: { camYaw: number; zoomLevel: number }): void {
  const panel = document.createElement('section');

  panel.ariaLabel = 'Rotation diagnostic';
  panel.style.cssText = 'position:fixed;bottom:76px;left:6px;z-index:99999;background:#15181d;color:white;padding:6px;font:13px system-ui;max-width:94vw;border-radius:5px';
  const info = document.createElement('div');
  const results = document.createElement('div');
  const saved: Partial<Record<View, RotationTrace>> = {};
  let armed: View | undefined;
  let active: RotationTrace | undefined;
  let startMs = 0;
  let raf = 0;
  let timeout = 0;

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
      armed = view;
      info.textContent = `${view} armed. Drag with one finger, then lift.`;
    });
  }
  const download = button('Save JSON', () => {
    const link = document.createElement('a');
    const blob = new Blob([JSON.stringify({ schemaVersion: 1, traces: saved })], { type: 'application/json' });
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

  function finish(keep: boolean): void {
    cancelAnimationFrame(raf);
    clearTimeout(timeout);
    const trace = active;

    active = undefined;
    if (!trace) {
      return;
    }
    if (!keep || trace.frames.length < 3 || !trace.touches.some((sample) => sample.type === 'touchmove')) {
      info.textContent = 'Capture discarded. Choose a label and drag again.';

      return;
    }
    saved[trace.view] = trace;
    download.disabled = false;
    info.textContent = 'Captured. Adjust zoom before arming the next drag.';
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
      active.frames.push({ tMs: t - startMs, yawRad: camera.camYaw, zoom: camera.zoomLevel });
      raf = requestAnimationFrame(frame);
    }
  }

  function record(event: TouchEvent): void {
    if (active && (event.touches.length > 1 || event.type === 'touchcancel')) {
      finish(false);

      return;
    }
    if (!active && armed && event.type === 'touchstart' && event.touches.length === 1 && event.target === canvas) {
      startMs = event.timeStamp;
      active = { view: armed, startZoom: camera.zoomLevel, touches: [], frames: [] };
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
