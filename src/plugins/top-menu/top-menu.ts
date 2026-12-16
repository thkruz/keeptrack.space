import {
  adviceManagerInstance,
  EventBus,
  EventBusEvent,
  getEl,
  html,
  KeepTrackPlugin,
  keepTrackApi,
  TOP_NAV_WRAPPER_ID,
  TOP_RIGHT_NAV_ID,
  TOP_SEARCH_RESULT_ID,
  t7e,
} from '@keeptrack/plugin-api';
import { attachTopMenuNavHost, getTopMenuNavItems, type TopMenuNavItem } from '@keeptrack/plugin-api/internal';
import fullscreenPng from '@public/img/icons/fullscreen.png';

export class TopMenu extends KeepTrackPlugin {
  protected override onDestroy(): void {
    // The <nav> wrapper has no id, so ownedElementIds_ cannot reach it.
    const nav = document.getElementById(TopMenu.NAV_WRAPPER_ID)?.parentElement;

    if (nav?.tagName === 'NAV') {
      nav.remove();
    }
  }

  protected override readonly ownedElementIds_ = [
    'nav-wrapper',
    'nav-top-right',
    'fullscreen-icon',
    'help-outer-container',
    'help-screen',
    'help-inner-container',
    'help-header',
    'help-text',
  ];

  readonly id = 'TopMenu';
  dependencies_ = [];
  static readonly SEARCH_RESULT_ID = TOP_SEARCH_RESULT_ID;
  static readonly TOP_CENTER_ID = 'nav-top-center';
  static readonly TOP_RIGHT_ID = TOP_RIGHT_NAV_ID;
  static readonly NAV_WRAPPER_ID = TOP_NAV_WRAPPER_ID;

  /** This plugin's own buttons (fullscreen, plus what dependent plugins such as sound add). App buttons come from the nav registry. */
  navItems: TopMenuNavItem[] = [
    {
      id: 'fullscreen-btn',
      order: 4,
      class: 'top-menu-icons__blue-img',
      icon: fullscreenPng,
      tooltip: t7e('TopMenu.toggleFullscreen'),
    },
  ];

  addHtml() {
    super.addHtml();
    // App features (layers, search) and the plugin drawer reach the nav list through this host, not this class.
    this.scope_.track(attachTopMenuNavHost(() => this.navItems));
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      getEl('keeptrack-header')?.insertAdjacentHTML(
        'beforeend',
        html`
            <nav>
              <div id="${TopMenu.NAV_WRAPPER_ID}" class="nav-wrapper" style="display: flex; justify-content: flex-end;">
          <ul id="nav-top-right" class="right">
            ${getTopMenuNavItems() // NOSONAR
              .map(
                (item) => `
                  <li>
                    <a id="${item.id}" class="top-menu-icons ${item.class ? `${item.class}` : ''}"
                      kt-tooltip="${item.tooltip}"
                    >
                      <div class="top-menu-icons ${item.classInner ? `${item.classInner}` : ''}">
                        <img
                          id="${item.id.replace('-btn', '-icon')}"
                          src="${item.icon}"
                        />
                      </div>
                    </a>
                  </li>
                `
              )
              .join('')}
            <div id="search-holder" class="menu-item search-slide-up">
              <input id="search" type="search" name="search" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" placeholder="${t7e('TopMenu.searchPlaceholder')}" required />
            </div>
          </ul>
              </div>
            </nav>
          `
      );

      adviceManagerInstance.init();
    });
  }

  addJs() {
    super.addJs();

    EventBus.getInstance().on(EventBusEvent.setSensor, this.updateSensorName.bind(this));
  }

  updateSensorName() {
    const sensorSelectedDom = getEl('sensor-selected', true);

    if (sensorSelectedDom) {
      const sensorTitle = keepTrackApi.getSensorManager()?.sensorTitle;

      // If this.sensorTitle is empty hide the div
      if (!sensorTitle || sensorTitle === '') {
        sensorSelectedDom.parentElement!.style.display = 'none';
      } else {
        sensorSelectedDom.innerText = sensorTitle;
        sensorSelectedDom.title = sensorTitle;
        sensorSelectedDom.parentElement!.style.display = 'block';
      }
    }
  }
}

// biome-ignore lint/plugin: reviewed exception, see biome-plugins/first-party-plugin-api-exceptions.json
declare module '@keeptrack/plugin-api' {
  interface PluginApiMap {
    TopMenu: TopMenu;
  }
}
