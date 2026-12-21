import {
  EventBus,
  EventBusEvent,
  getEl,
  html,
  type IBottomIconConfig,
  type ISideMenuConfig,
  KeepTrackPlugin,
  keepTrackApi,
  MenuMode,
  type SearchableFields,
  type SearchableTypes,
  saveSettings,
  settingsManager,
  ToastMsgType,
  t7e,
  updateSearchSettings,
} from '@keeptrack/plugin-api';
import { PersistenceManager, registerAccountKeyApplier, StorageKey } from '@keeptrack/plugin-api/storage';
import searchGearPng from '@public/img/icons/search-gear.png';
import './search-settings.css';
import {
  DEFAULT_SEARCHABLE_FIELDS,
  DEFAULT_SEARCHABLE_TYPES,
  MIN_SEARCH_CHARS_DEFAULT,
  parseBool,
  parseMaxResults,
  parseMinSearchChars,
  parseSearchableFields,
  parseSearchableTypes,
  SEARCH_LIMIT_DEFAULT,
  SHOW_DECAYED_DEFAULT,
  SHOW_VIMPEL_DEFAULT,
  serializeSearchableFields,
  serializeSearchableTypes,
} from './search-settings-core';

const SEARCH_KEYS_ = [
  StorageKey.SETTINGS_SEARCH_LIMIT,
  StorageKey.SETTINGS_SHOW_DECAYED_IN_SEARCH,
  StorageKey.SETTINGS_MINIMUM_SEARCH_CHARACTERS,
  StorageKey.SETTINGS_SHOW_VIMPEL_IN_SEARCH,
  StorageKey.SETTINGS_SEARCHABLE_FIELDS,
  StorageKey.SETTINGS_SEARCHABLE_TYPES,
] as const;

type T7eKey = Parameters<typeof t7e>[0];
const l = (key: string): string => t7e(`plugins.SearchSettingsPlugin.${key}` as T7eKey);

/** The searchable-field toggles, in display order, paired with their DOM ids. */
const SEARCHABLE_FIELD_KEYS: (keyof SearchableFields)[] = ['name', 'altName', 'bus', 'noradId', 'intlDes', 'launchVehicle'];

/** The searchable object-type toggles, in display order, paired with their DOM ids. */
const SEARCHABLE_TYPE_KEYS: (keyof SearchableTypes)[] = ['satellite', 'missile', 'star', 'sensor', 'launchSite', 'planet'];

export class SearchSettingsPlugin extends KeepTrackPlugin {
  readonly id = 'SearchSettingsPlugin';
  dependencies_ = [];

  getBottomIconConfig(): IBottomIconConfig {
    return {
      elementName: 'search-settings-bottom-icon',
      label: l('bottomIconLabel'),
      image: searchGearPng,
      menuMode: [MenuMode.SETTINGS, MenuMode.ALL],
    };
  }

  getSideMenuConfig(): ISideMenuConfig {
    return {
      elementName: 'search-settings-menu',
      title: l('title'),
      html: this.buildSideMenuHtml_(),
    };
  }

  private buildSideMenuHtml_(): string {
    return html`
      <div id="search-settings-menu" class="side-menu-parent start-hidden kt-ui-v13">
        <div class="side-menu">
          <form id="search-settings-menu-form" class="kt-menu-body">
            ${this.wrapSection_(l('sections.resultLimits'), this.resultLimitsBody_())}
            ${this.wrapSection_(l('sections.objectTypes'), this.searchTypesBody_())}
            ${this.wrapSection_(l('sections.searchFields'), this.searchFieldsBody_())}
            ${this.wrapSection_(l('sections.filters'), this.filtersBody_())}
            ${this.wrapSection_(l('sections.actions'), this.actionsBody_())}
          </form>
        </div>
      </div>
    `;
  }

  /** Wrap a section's controls in a titled v13 card. */
  private wrapSection_(title: string, body: string): string {
    return html`
      <section class="kt-section">
        <div class="kt-section-label">${title}</div>
        ${body}
      </section>
    `;
  }

  private resultLimitsBody_(): string {
    return html`
      <div class="kt-field-row">
        <div class="input-field col s12">
          <input value="${settingsManager.searchLimit.toString()}" id="search-settings-maxResults" type="number" min="1" max="10000"
            data-position="top" data-delay="50" data-tooltip="${l('tooltips.maxResults')}" />
          <label for="search-settings-maxResults" class="active">${l('labels.maxResults')}</label>
        </div>
      </div>
      <div class="kt-field-row">
        <div class="input-field col s12">
          <input value="${settingsManager.minimumSearchCharacters.toString()}" id="search-settings-minSearchChars" type="number" min="1" max="10"
            data-position="top" data-delay="50" data-tooltip="${l('tooltips.minSearchChars')}" />
          <label for="search-settings-minSearchChars" class="active">${l('labels.minSearchChars')}</label>
        </div>
      </div>
    `;
  }

  private searchFieldsBody_(): string {
    return SEARCHABLE_FIELD_KEYS.map(
      (key) => html`
      <div class="switch row">
        <label>
          <input id="search-settings-field-${key}" type="checkbox" ${settingsManager.searchableFields[key] ? 'checked' : ''}/>
          <span class="lever"></span>
          ${l(`labels.fields.${key}`)}
        </label>
      </div>
    `
    ).join('');
  }

  private searchTypesBody_(): string {
    return SEARCHABLE_TYPE_KEYS.map(
      (key) => html`
      <div class="switch row">
        <label>
          <input id="search-settings-type-${key}" type="checkbox" ${settingsManager.searchableTypes[key] ? 'checked' : ''}/>
          <span class="lever"></span>
          ${l(`labels.types.${key}`)}
        </label>
      </div>
    `
    ).join('');
  }

  private filtersBody_(): string {
    return html`
      <div class="switch row">
        <label data-position="top" data-delay="50" data-tooltip="${l('tooltips.showDecayed')}">
          <input id="search-settings-showDecayed" type="checkbox" ${settingsManager.isShowDecayedInSearch ? 'checked' : ''}/>
          <span class="lever"></span>
          ${l('labels.showDecayed')}
        </label>
      </div>
      <div class="switch row">
        <label data-position="top" data-delay="50" data-tooltip="${l('tooltips.showVimpel')}">
          <input id="search-settings-showVimpel" type="checkbox" ${settingsManager.isShowVimpelInSearch ? 'checked' : ''}/>
          <span class="lever"></span>
          ${l('labels.showVimpel')}
        </label>
      </div>
    `;
  }

  private actionsBody_(): string {
    return html`
      <button id="search-settings-reset" type="button" class="kt-action waves-effect">
        <span class="kt-action-label">${l('labels.reset')}</span>
      </button>
    `;
  }

  bottomIconCallback = (): void => {
    this.syncUi_();
  };

  addHtml(): void {
    super.addHtml();
  }

  addJs(): void {
    super.addJs();
    this.captureDefaults_();
    this.loadPersistedSettings_();

    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      this.wireListeners_();
    });

    // A profile switch or account sync replaced a search setting: apply it (null: the value this session started with) and re-render
    for (const key of SEARCH_KEYS_) {
      registerAccountKeyApplier(key, (raw) => {
        this.applyKey_(key, raw);

        return this.refreshUi_;
      });
    }
  }

  private wireListeners_() {
    getEl('search-settings-maxResults')?.addEventListener('change', () => {
      this.applyMaxResults_();
    });

    getEl('search-settings-minSearchChars')?.addEventListener('change', () => {
      this.applyMinSearchChars_();
    });

    getEl('search-settings-showDecayed')?.addEventListener('change', () => {
      this.applyShowDecayed_();
    });

    getEl('search-settings-showVimpel')?.addEventListener('change', () => {
      this.applyShowVimpel_();
    });

    this.wireFieldAndTypeListeners_();

    getEl('search-settings-reset')?.addEventListener('click', () => {
      this.resetToDefaults_();
    });
  }

  private wireFieldAndTypeListeners_() {
    SEARCHABLE_FIELD_KEYS.forEach((key) => {
      getEl(`search-settings-field-${key}`)?.addEventListener('change', () => {
        this.applyField_(key);
      });
    });

    SEARCHABLE_TYPE_KEYS.forEach((key) => {
      getEl(`search-settings-type-${key}`)?.addEventListener('change', () => {
        this.applyType_(key);
      });
    });
  }

  private applyShowDecayed_() {
    this.applyShowToggle_('search-settings-showDecayed', SHOW_DECAYED_DEFAULT, (checked) => {
      updateSearchSettings({ isShowDecayedInSearch: checked });
    });
  }

  private applyShowVimpel_() {
    this.applyShowToggle_('search-settings-showVimpel', SHOW_VIMPEL_DEFAULT, (checked) => {
      updateSearchSettings({ isShowVimpelInSearch: checked });
    });
  }

  private applyShowToggle_(inputId: string, fallback: boolean, assign: (checked: boolean) => void) {
    assign((<HTMLInputElement>getEl(inputId))?.checked ?? fallback);
    this.rerunSearch_();
    this.persistSettings_();
  }

  private applyMaxResults_() {
    const uiManagerInstance = keepTrackApi.getUiManager();
    const maxResultsEl = <HTMLInputElement>getEl('search-settings-maxResults');
    const { value, valid } = parseMaxResults(maxResultsEl?.value);

    if (!valid) {
      maxResultsEl.value = settingsManager.searchLimit.toString();
      uiManagerInstance.toast(l('errorMsgs.InvalidMaxResults'), ToastMsgType.critical);

      return;
    }

    updateSearchSettings({ searchLimit: value });
    maxResultsEl.value = value.toString();
    this.rerunSearch_();
    this.persistSettings_();
  }

  private applyMinSearchChars_() {
    const uiManagerInstance = keepTrackApi.getUiManager();
    const minCharsEl = <HTMLInputElement>getEl('search-settings-minSearchChars');
    const { value, valid } = parseMinSearchChars(minCharsEl?.value);

    if (!valid) {
      minCharsEl.value = settingsManager.minimumSearchCharacters.toString();
      uiManagerInstance.toast(l('errorMsgs.InvalidMinSearchChars'), ToastMsgType.critical);

      return;
    }

    updateSearchSettings({ minimumSearchCharacters: value });
    minCharsEl.value = value.toString();
    this.rerunSearch_();
    this.persistSettings_();
  }

  private applyField_(key: keyof SearchableFields) {
    const fieldEl = <HTMLInputElement>getEl(`search-settings-field-${key}`);

    updateSearchSettings({ searchableFields: { ...settingsManager.searchableFields, [key]: fieldEl?.checked ?? true } });
    this.rerunSearch_();
    this.persistSettings_();
  }

  private applyType_(key: keyof SearchableTypes) {
    const typeEl = <HTMLInputElement>getEl(`search-settings-type-${key}`);

    updateSearchSettings({ searchableTypes: { ...settingsManager.searchableTypes, [key]: typeEl?.checked ?? DEFAULT_SEARCHABLE_TYPES[key] } });
    this.rerunSearch_();
    this.persistSettings_();
  }

  private resetToDefaults_() {
    updateSearchSettings({ searchLimit: SEARCH_LIMIT_DEFAULT });
    updateSearchSettings({ minimumSearchCharacters: MIN_SEARCH_CHARS_DEFAULT });
    updateSearchSettings({ isShowDecayedInSearch: SHOW_DECAYED_DEFAULT });
    updateSearchSettings({ isShowVimpelInSearch: SHOW_VIMPEL_DEFAULT });
    updateSearchSettings({ searchableFields: { ...DEFAULT_SEARCHABLE_FIELDS } });
    updateSearchSettings({ searchableTypes: { ...DEFAULT_SEARCHABLE_TYPES } });

    this.syncUi_();
    this.rerunSearch_();
    this.persistSettings_();
    keepTrackApi.getUiManager().toast(l('toasts.reset'), ToastMsgType.normal);
  }

  private rerunSearch_() {
    const searchDom = getEl('search', true) as HTMLInputElement | null;
    const currentSearch = searchDom?.value ?? '';

    if (currentSearch.length > 0) {
      keepTrackApi.getUiManager().searchManager.doSearch(currentSearch);
    }
  }

  private persistSettings_() {
    const persistenceManagerInstance = PersistenceManager.getInstance();

    persistenceManagerInstance.saveItem(StorageKey.SETTINGS_SEARCH_LIMIT, settingsManager.searchLimit.toString());
    persistenceManagerInstance.saveItem(StorageKey.SETTINGS_MINIMUM_SEARCH_CHARACTERS, settingsManager.minimumSearchCharacters.toString());
    persistenceManagerInstance.saveItem(StorageKey.SETTINGS_SHOW_DECAYED_IN_SEARCH, settingsManager.isShowDecayedInSearch.toString());
    persistenceManagerInstance.saveItem(StorageKey.SETTINGS_SHOW_VIMPEL_IN_SEARCH, settingsManager.isShowVimpelInSearch.toString());
    persistenceManagerInstance.saveItem(StorageKey.SETTINGS_SEARCHABLE_FIELDS, serializeSearchableFields(settingsManager.searchableFields));
    persistenceManagerInstance.saveItem(StorageKey.SETTINGS_SEARCHABLE_TYPES, serializeSearchableTypes(settingsManager.searchableTypes));
    saveSettings();
  }

  /** The search settings as this session started, before any stored value loaded: what a profile that stores nothing shows. */
  private defaults_ = {
    searchLimit: SEARCH_LIMIT_DEFAULT as number,
    minimumSearchCharacters: 3 as number,
    isShowDecayedInSearch: SHOW_DECAYED_DEFAULT as boolean,
    isShowVimpelInSearch: SHOW_VIMPEL_DEFAULT as boolean,
  };

  private readonly refreshUi_ = (): void => this.syncUi_();

  private captureDefaults_() {
    this.defaults_ = {
      searchLimit: settingsManager.searchLimit,
      minimumSearchCharacters: settingsManager.minimumSearchCharacters,
      isShowDecayedInSearch: settingsManager.isShowDecayedInSearch,
      isShowVimpelInSearch: settingsManager.isShowVimpelInSearch,
    };
  }

  private loadPersistedSettings_() {
    const persistenceManagerInstance = PersistenceManager.getInstance();

    for (const key of SEARCH_KEYS_) {
      this.applyKey_(key, persistenceManagerInstance.getItem(key));
    }
  }

  /** Apply one stored search value; null (or a value that does not parse) shows this session's starting value. */
  private applyKey_(key: StorageKey, raw: string | null) {
    switch (key) {
      case StorageKey.SETTINGS_SEARCH_LIMIT: {
        const { value, valid } = raw === null ? { value: this.defaults_.searchLimit, valid: true } : parseMaxResults(raw);

        if (valid) {
          updateSearchSettings({ searchLimit: value });
        }
        break;
      }
      case StorageKey.SETTINGS_MINIMUM_SEARCH_CHARACTERS: {
        const { value, valid } = raw === null ? { value: this.defaults_.minimumSearchCharacters, valid: true } : parseMinSearchChars(raw);

        if (valid) {
          updateSearchSettings({ minimumSearchCharacters: value });
        }
        break;
      }
      case StorageKey.SETTINGS_SHOW_DECAYED_IN_SEARCH:
        updateSearchSettings({ isShowDecayedInSearch: parseBool(raw, this.defaults_.isShowDecayedInSearch) });
        break;
      case StorageKey.SETTINGS_SHOW_VIMPEL_IN_SEARCH:
        updateSearchSettings({ isShowVimpelInSearch: parseBool(raw, this.defaults_.isShowVimpelInSearch) });
        break;
      case StorageKey.SETTINGS_SEARCHABLE_FIELDS:
        updateSearchSettings({ searchableFields: parseSearchableFields(raw) });
        break;
      case StorageKey.SETTINGS_SEARCHABLE_TYPES:
        updateSearchSettings({ searchableTypes: parseSearchableTypes(raw) });
        break;
      default:
        break;
    }
  }

  private syncUi_() {
    const maxResultsEl = <HTMLInputElement>getEl('search-settings-maxResults', true);

    if (maxResultsEl) {
      maxResultsEl.value = settingsManager.searchLimit.toString();
    }

    const minCharsEl = <HTMLInputElement>getEl('search-settings-minSearchChars', true);

    if (minCharsEl) {
      minCharsEl.value = settingsManager.minimumSearchCharacters.toString();
    }

    const showDecayedEl = <HTMLInputElement>getEl('search-settings-showDecayed', true);

    if (showDecayedEl) {
      showDecayedEl.checked = settingsManager.isShowDecayedInSearch;
    }

    const showVimpelEl = <HTMLInputElement>getEl('search-settings-showVimpel', true);

    if (showVimpelEl) {
      showVimpelEl.checked = settingsManager.isShowVimpelInSearch;
    }

    SEARCHABLE_FIELD_KEYS.forEach((key) => {
      const fieldEl = <HTMLInputElement>getEl(`search-settings-field-${key}`, true);

      if (fieldEl) {
        fieldEl.checked = settingsManager.searchableFields[key];
      }
    });

    SEARCHABLE_TYPE_KEYS.forEach((key) => {
      const typeEl = <HTMLInputElement>getEl(`search-settings-type-${key}`, true);

      if (typeEl) {
        typeEl.checked = settingsManager.searchableTypes[key];
      }
    });
  }
}
