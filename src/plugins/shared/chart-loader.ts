import { errorManagerInstance, type PluginScope } from '@keeptrack/plugin-api';

type Library = typeof import('echarts');
let library: Library | undefined;
let has3d = false;
const pending = new WeakMap<HTMLElement, () => void>();

/** Only the ECI and ECF plots use scatter3D. Keep the GL extension out of 2D views. */
export async function loadCharts(needs3d = false): Promise<void> {
  const [charts] = await Promise.all([import('echarts'), needs3d ? import('echarts-gl') : undefined]);

  library = charts;
  has3d ||= needs3d;
}

export function getCharts(): Library {
  if (!library) {
    throw new Error('Chart library has not loaded');
  }

  return library;
}

/**
 * Retry the latest draw for this target once its modules arrive. A resize or
 * selection change supersedes the previous request. On retry the caller checks
 * its menu state again. Subsequent draws stay synchronous.
 */
export function deferChart(target: HTMLElement, scope: PluginScope, draw: () => void, needs3d = false): boolean {
  if (library && (!needs3d || has3d)) {
    return false;
  }
  const loading = pending.has(target);

  pending.set(target, draw);
  if (!loading) {
    target.setAttribute('aria-busy', 'true');
    loadCharts(needs3d).then(
      () => {
        const latest = pending.get(target);

        pending.delete(target);
        target.removeAttribute('aria-busy');
        if (!scope.isDisposed && target.isConnected) {
          latest?.();
        }
      },
      (error) => {
        pending.delete(target);
        target.removeAttribute('aria-busy');
        errorManagerInstance.warn(String(error));
      }
    );
  }

  return true;
}
