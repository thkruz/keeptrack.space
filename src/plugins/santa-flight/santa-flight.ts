import type { KeepTrackPluginsConfiguration } from '@keeptrack/plugin-api';
import './santa-flight.css';

export const isSantaFlight = (plugins: KeepTrackPluginsConfiguration, pro = __IS_PRO__): boolean =>
  pro && !!plugins.SantaTrackerPlugin?.enabled && new URLSearchParams(window.location.search).get('santa') === 'follow';

/** Reuse the tracker's translated follow action, including its selection and camera handling. */
export function mountSantaFlightControls(): void {
  const follow = document.getElementById('santa-tracker-follow');

  if (!follow || document.getElementById('santa-flight-controls')) {
    return;
  }
  const controls = document.createElement('div');
  const fullApp = document.createElement('a');

  controls.id = 'santa-flight-controls';
  fullApp.href = '/';
  fullApp.textContent = 'KeepTrack ↗';
  controls.append(follow, fullApp);
  document.body.append(controls);
  document.documentElement.classList.add('santa-flight');
}
