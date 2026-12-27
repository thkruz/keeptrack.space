import { EventBus } from '@app/engine/events/event-bus';
import { setupDefaultHtml } from './standard-env';

/** setupDefaultHtml appends a shell. Start each plugin case with one copy and no stale handlers. */
export function setupFreshPluginHtml() {
  EventBus.getInstance().unregisterAllEvents();
  document.body.replaceChildren();
  setupDefaultHtml();
  expect(document.querySelectorAll('#keeptrack-header')).toHaveLength(1);
}
