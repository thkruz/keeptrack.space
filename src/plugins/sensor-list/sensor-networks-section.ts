import {
  clearSecondarySensors,
  clearSelectedSensors,
  EventBus,
  EventBusEvent,
  getEl,
  getSensors,
  keepTrackApi,
  SoundNames,
  selectSensor,
  ToastMsgType,
  t7e,
} from '@keeptrack/plugin-api';
import { getSavedSites, onSavedSitesChanged, SensorNetworks, type SensorNetworkView } from '@keeptrack/plugin-api/catalog';

/** What the open editor holds; kept apart from the page so a redraw never loses what the user typed. */
interface Draft {
  /** The network being changed, or undefined for a new one. */
  id?: string;
  name: string;
  siteIds: Set<string>;
}

const l = (key: string): string => t7e(`plugins.SensorListPlugin.${key}` as Parameters<typeof t7e>[0]);

/** Select network `id` in place of every sensor in use. Returns false when it is gone or has no saved site left. */
export function useSensorNetwork(id: string): boolean {
  const selection = SensorNetworks.selectionName(id);

  if ((getSensors().getSensorList(selection) ?? []).length === 0) {
    keepTrackApi.getUiManager().toast(l('errorMsgs.networkHasNoSites'), ToastMsgType.caution);

    return false;
  }
  clearSecondarySensors();
  selectSensor(selection);

  return true;
}

/**
 * The "My Networks" part of the Sensor List menu: the user's own networks, and the form that makes or
 * changes one from the saved custom sites. Names are user text, so everything is built with textContent.
 */
export class SensorNetworksSection {
  private draft_: Draft | null = null;

  /** @param onUsed Called after a network was selected from this section. */
  constructor(private readonly onUsed: () => void) {}

  /** Draw the section and keep it up to date. Call once, when the menu is in the page. Returns the function that stops it. */
  init(): () => void {
    const render = () => this.render();
    const stops = [
      onSavedSitesChanged(() => {
        SensorNetworksSection.refreshSelection_();
        render();
      }),
      SensorNetworks.onChanged(() => {
        SensorNetworksSection.refreshSelection_();
        render();
      }),
    ];

    render();
    EventBus.getInstance().on(EventBusEvent.setSensor, render);
    EventBus.getInstance().on(EventBusEvent.resetSensor, render);

    return () => {
      for (const stop of stops) {
        stop();
      }
      EventBus.getInstance().unregister(EventBusEvent.setSensor, render);
      EventBus.getInstance().unregister(EventBusEvent.resetSensor, render);
    };
  }

  /** The selected network was changed or deleted: select it again as it is now, or nothing. */
  private static refreshSelection_(): void {
    const sm = getSensors();
    const id = sm.selectedNetworkId;

    if (id === null) {
      return;
    }
    const network = SensorNetworks.getAll().find((n) => n.id === id);
    const members = network ? (sm.getSensorList(SensorNetworks.selectionName(id)) ?? []) : [];

    if (!network || members.length === 0) {
      clearSelectedSensors();
    } else if (network.name !== sm.sensorTitle || members.length !== sm.currentSensors.length || members.some((sensor, i) => sensor !== sm.currentSensors[i])) {
      selectSensor(SensorNetworks.selectionName(id));
    }
  }

  render(): void {
    const section = getEl('sensor-networks-section', true);

    if (!section) {
      return;
    }
    const networks = SensorNetworks.getAll();
    const sites = getSavedSites();
    // The form is redrawn with the rest, so the keyboard focus goes back to where it was
    const focusedId = section.contains(document.activeElement) ? document.activeElement?.id : '';

    section.replaceChildren();
    if (sites.length === 0) {
      this.draft_ = null;
    }
    section.style.display = networks.length === 0 && sites.length === 0 ? 'none' : '';
    if (networks.length === 0 && sites.length === 0) {
      return;
    }
    const label = document.createElement('div');

    label.className = 'kt-section-label';
    label.textContent = l('labels.myNetworks');
    section.append(label);

    const savedIds = new Set(sites.map((site) => site.id));

    for (const network of networks) {
      section.append(this.networkRow_(network, network.siteIds.filter((id) => savedIds.has(id)).length));
    }
    if (this.draft_) {
      section.append(this.editor_(this.draft_, sites));
    } else if (sites.length > 0) {
      const add = this.button_('kt-action waves-effect', () => this.edit_({ name: '', siteIds: new Set() }));
      const addLabel = document.createElement('span');

      add.id = 'sensor-network-new';
      addLabel.className = 'kt-action-label';
      addLabel.textContent = l('buttons.newNetwork');
      add.append(addLabel);
      section.append(add);
    }
    if (focusedId) {
      getEl(focusedId, true)?.focus();
    }
  }

  private button_(className: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement('button');

    button.type = 'button';
    button.className = className;
    button.addEventListener('click', () => {
      keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
      onClick();
    });

    return button;
  }

  private edit_(draft: Draft | null): void {
    this.draft_ = draft;
    this.render();
    getEl(draft ? 'sensor-network-name' : 'sensor-network-new', true)?.focus();
  }

  private networkRow_(network: SensorNetworkView, siteCount: number): HTMLElement {
    const isCurrent = getSensors().selectedNetworkId === network.id;
    const wrap = document.createElement('div');

    wrap.className = 'saved-site-row';
    const use = this.button_('kt-action waves-effect sensor-row', () => {
      if (useSensorNetwork(network.id)) {
        this.onUsed();
      }
    });

    use.dataset.sensorNetwork = network.id;
    use.setAttribute('aria-pressed', String(isCurrent));
    const text = document.createElement('span');
    const name = document.createElement('span');
    const count = document.createElement('span');

    text.className = 'kt-action-label';
    name.className = 'sensor-name';
    name.textContent = network.name;
    count.className = 'sensor-system';
    count.textContent = l('labels.networkSiteCount').replace('{count}', String(siteCount));
    text.append(name, count);
    use.append(text);
    if (isCurrent) {
      const badge = document.createElement('span');

      badge.className = 'sensor-badge';
      badge.dataset.state = 'current';
      badge.textContent = l('labels.savedSite_current');
      use.append(badge);
    }

    const control = (key: string, symbol: string, onClick: () => void): HTMLButtonElement => {
      const button = this.button_('saved-site-ctl', onClick);
      const title = l(`buttons.${key}`).replace('{name}', () => network.name);

      button.dataset[key] = network.id;
      button.setAttribute('aria-label', title);
      button.title = title;
      button.textContent = symbol;

      return button;
    };

    wrap.append(
      use,
      control('editNetwork', '✎', () => this.edit_({ id: network.id, name: network.name, siteIds: new Set(network.siteIds) })),
      control('removeNetwork', '×', () => {
        if (this.draft_?.id === network.id) {
          this.draft_ = null;
        }
        SensorNetworks.remove(network.id);
      })
    );

    return wrap;
  }

  private editor_(draft: Draft, sites: { id: string; name: string }[]): HTMLFormElement {
    const form = document.createElement('form');

    form.id = 'sensor-network-form';
    form.noValidate = true;

    const field = document.createElement('div');
    const input = document.createElement('input');
    const inputLabel = document.createElement('label');

    field.className = 'input-field';
    input.type = 'text';
    input.id = 'sensor-network-name';
    input.maxLength = 60;
    input.autocomplete = 'off';
    input.value = draft.name;
    input.addEventListener('input', () => {
      draft.name = input.value;
    });
    inputLabel.htmlFor = input.id;
    inputLabel.className = 'active';
    inputLabel.textContent = l('labels.networkName');
    field.append(input, inputLabel);

    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');

    group.className = 'sensor-network-sites';
    legend.textContent = l('labels.networkSites');
    group.append(legend);
    sites.forEach((site, i) => {
      const row = document.createElement('label');
      const box = document.createElement('input');
      const siteName = document.createElement('span');

      box.type = 'checkbox';
      box.className = 'filled-in';
      box.id = `sensor-network-site-${i}`;
      box.value = site.id;
      box.checked = draft.siteIds.has(site.id);
      box.addEventListener('change', () => {
        if (box.checked) {
          draft.siteIds.add(site.id);
        } else {
          draft.siteIds.delete(site.id);
        }
      });
      siteName.textContent = site.name;
      row.append(box, siteName);
      group.append(row);
    });

    const actions = document.createElement('div');
    const save = document.createElement('button');
    const cancel = this.button_('btn btn-ui waves-effect waves-light', () => this.edit_(null));

    actions.className = 'sensor-network-actions';
    save.type = 'submit';
    save.id = 'sensor-network-save';
    save.className = 'btn btn-ui waves-effect waves-light';
    save.textContent = l('buttons.saveNetwork');
    cancel.textContent = l('buttons.cancelNetwork');
    actions.append(save, cancel);

    form.append(field, group, actions);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.save_(draft, sites);
    });

    return form;
  }

  private save_(draft: Draft, sites: { id: string }[]): void {
    const hasSite = sites.some((site) => draft.siteIds.has(site.id));

    if (!draft.name.trim() || !hasSite) {
      keepTrackApi.getSoundManager()?.play(SoundNames.ERROR);
      keepTrackApi.getUiManager().toast(l(hasSite ? 'errorMsgs.networkNeedsName' : 'errorMsgs.networkNeedsSites'), ToastMsgType.caution);

      return;
    }
    keepTrackApi.getSoundManager()?.play(SoundNames.CLICK);
    this.draft_ = null;
    SensorNetworks.save({ id: draft.id, name: draft.name, siteIds: [...draft.siteIds] });
    getEl('sensor-network-new', true)?.focus();
  }
}
