import {
  clearAllSimulations as clearAllSimulationsCommand,
  escapeHtml,
  keepTrackApi,
  ModalConfirm,
  type PluginScope,
  SimulationCleaners,
  ToastMsgType,
  t7e,
} from '@keeptrack/plugin-api';
import { registerBuiltInSimulationCleaners } from './builtin-cleaners';

/** Remove everything the registered cleaners own, then toast the result. Returns the total removed. `scope` is the calling first-party plugin's. */
export const clearAllSimulations = (scope: PluginScope): number => {
  registerBuiltInSimulationCleaners();
  const cleared = clearAllSimulationsCommand(scope);
  const total = cleared.reduce((sum, c) => sum + c.count, 0);

  keepTrackApi.getUiManager().doSearch('');
  keepTrackApi
    .getUiManager()
    .toast(
      total > 0 ? t7e('simulationCleaners.cleared').replace('{count}', total.toString()) : t7e('simulationCleaners.nothingToClear'),
      total > 0 ? ToastMsgType.normal : ToastMsgType.standby
    );

  return total;
};

/** Confirmation text: one line per category with its count. */
export const buildClearAllMessage = (): string => {
  const lines = SimulationCleaners.getActive()
    .map((c) => `<li>${escapeHtml(c.label)}: ${c.count}</li>`)
    .join('');

  return `${t7e('simulationCleaners.confirmMessage')}<ul>${lines}</ul>`;
};

/** Entry point for the command palette command and menu buttons. */
export const confirmAndClearAllSimulations = (scope: PluginScope): void => {
  registerBuiltInSimulationCleaners();

  if (SimulationCleaners.totalCount() === 0) {
    keepTrackApi.getUiManager().toast(t7e('simulationCleaners.nothingToClear'), ToastMsgType.standby);

    return;
  }

  ModalConfirm.getInstance().open(() => clearAllSimulations(scope), {
    title: t7e('simulationCleaners.confirmTitle'),
    messageHtml: buildClearAllMessage(),
    confirmText: t7e('simulationCleaners.confirmButton'),
    cancelText: t7e('modalConfirm.cancel'),
    isDestructive: true,
  });
};
