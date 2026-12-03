import { getPresetOpenGroups } from '@app/app/ui/drawer-presets';
import { ToastMsgType } from '@app/engine/core/interfaces';
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { KeepTrackPlugin } from '@app/engine/plugins/base-plugin';
import { ICommandPaletteCommand, IStatusBarItem, IStatusBarItemHandle } from '@app/engine/plugins/core/plugin-capabilities';
import { t7e } from '@app/locales/keys';
import { loadOnboardingState, saveOnboardingState } from '@app/plugins/onboarding/onboarding-state';
import { StatusBar } from '@app/plugins/status-bar/status-bar';
import { ThemeSwitcher } from '@app/plugins/theme-switcher/theme-switcher';
import { BUILT_IN_LAYOUTS, LayoutStore, SavedLayout } from './layout-store';
import './layouts.css';

const l = (key: string): string => t7e(`plugins.Layouts.${key}` as Parameters<typeof t7e>[0]);

const PANEL_ID = 'layouts-panel';
const ITEM_ID = 'Layouts.active';

/**
 * Named layouts: the open side menus, color scheme, sensor, status bar state, theme and drawer role
 * saved together and restored in one step. Three built-in layouts follow the drawer roles; the
 * user's own are saved to the account. Everything is restored through the owning plugin's public
 * API; parts whose plugin or sensor is missing are skipped and named in one toast.
 */
export class Layouts extends KeepTrackPlugin {
  readonly id = 'Layouts';
  dependencies_: string[] = [];

  /** Name of the layout applied or saved most recently this session. */
  private static activeName_ = '';
  private itemHandle_: IStatusBarItemHandle | null = null;
  private panelEl_: HTMLElement | null = null;
  private readonly onDocPointerDown_ = (evt: PointerEvent): void => {
    const target = evt.target as HTMLElement | null;

    if (this.panelEl_ && target && !this.panelEl_.contains(target) && !target.closest?.(`[data-item-id="${ITEM_ID}"]`)) {
      this.closePanel();
    }
  };
  private readonly onDocKeyDown_ = (evt: KeyboardEvent): void => {
    if (evt.key === 'Escape' && this.panelEl_) {
      evt.stopPropagation();
      this.closePanel();
    }
  };

  static resetForTests(): void {
    Layouts.activeName_ = '';
  }

  get isOpen(): boolean {
    return this.panelEl_ !== null;
  }

  /** Display name of a layout; built-ins are localized. */
  layoutName(layout: SavedLayout): string {
    return layout.isBuiltIn ? l(`builtIn.${layout.id.slice('builtin:'.length)}`) : layout.name;
  }

  /** Built-ins first, then the user's layouts. */
  getLayouts(): SavedLayout[] {
    return [...BUILT_IN_LAYOUTS, ...LayoutStore.loadUserLayouts()];
  }

  addJs(): void {
    super.addJs();
    EventBus.getInstance().on(EventBusEvent.uiManagerFinal, () => this.refreshItem_());
  }

  /** Read the current interface state into a layout (not yet stored). */
  capture(name: string): Omit<SavedLayout, 'id'> {
    const statusBar = PluginRegistry.getPluginByName<StatusBar>('StatusBar');
    const theme = PluginRegistry.getPluginByName<ThemeSwitcher>('ThemeSwitcher');
    const layout: Omit<SavedLayout, 'id'> = {
      name,
      role: loadOnboardingState().persona,
      menus: PluginRegistry.plugins.filter((p) => p.isMenuButtonActive && p.bottomIconElementName && p.sideMenuElementName && p.id !== this.id).map((p) => p.id),
      colorScheme: ServiceLocator.getColorSchemeManager()?.currentColorScheme?.id,
      sensor: ServiceLocator.getSensorManager()?.getSensor()?.objName ?? null,
    };

    if (statusBar) {
      layout.statusBar = { visible: statusBar.isVisible, hiddenItems: statusBar.hiddenItemIds };
    }
    if (theme) {
      layout.theme = theme.theme;
    }

    return layout;
  }

  /** Capture the current state and store it under a name. Returns null when the name is empty or taken by a built-in. */
  saveCurrent(name: string): SavedLayout | null {
    const trimmed = name.trim();

    if (trimmed === '' || BUILT_IN_LAYOUTS.some((b) => this.layoutName(b).toLowerCase() === trimmed.toLowerCase())) {
      return null;
    }
    const stored = LayoutStore.save(this.capture(trimmed));

    Layouts.activeName_ = stored.name;
    this.refreshItem_();
    this.toast_(l('toasts.saved').replace('{name}', stored.name));

    return stored;
  }

  deleteLayout(id: string): boolean {
    const layout = LayoutStore.getById(id);
    const isDeleted = LayoutStore.delete(id);

    if (isDeleted && layout && Layouts.activeName_ === layout.name) {
      Layouts.activeName_ = '';
      this.refreshItem_();
    }

    return isDeleted;
  }

  /** Restore a layout piece by piece. Returns the labels of the parts that could not be restored. */
  apply(layout: SavedLayout): string[] {
    const skipped: string[] = [];

    this.applyRole_(layout);
    this.applyTheme_(layout, skipped);
    this.applyStatusBar_(layout, skipped);
    this.applyColorScheme_(layout, skipped);
    this.applySensor_(layout, skipped);
    this.applyMenus_(layout, skipped);

    Layouts.activeName_ = this.layoutName(layout);
    this.refreshItem_();
    const done = l('toasts.applied').replace('{name}', Layouts.activeName_);

    this.toast_(skipped.length > 0 ? `${done} ${l('toasts.skipped').replace('{items}', skipped.join(', '))}` : done);

    return skipped;
  }

  applyById(id: string): string[] | null {
    const layout = LayoutStore.getById(id);

    return layout ? this.apply(layout) : null;
  }

  getStatusBarItems(): IStatusBarItem[] {
    return [
      {
        id: ITEM_ID,
        name: l('statusBar.name'),
        alignment: 'right',
        priority: -60,
        text: this.itemText_(),
        tooltip: l('statusBar.tooltip'),
        onClick: () => this.togglePanel(),
        update: (item) => {
          this.itemHandle_ ??= item;
          item.setText(this.itemText_());
        },
      },
    ];
  }

  getCommandPaletteCommands(): ICommandPaletteCommand[] {
    const keywords = ['layout', 'workspace', 'preset', 'role'];
    const commands: ICommandPaletteCommand[] = [
      {
        id: 'Layouts.save',
        label: l('commands.save'),
        category: 'View',
        keywords,
        callback: () => this.openPanel(true),
      },
    ];

    for (const layout of this.getLayouts()) {
      commands.push({
        id: `Layouts.apply.${layout.id}`,
        label: `${l('commands.apply')} ${this.layoutName(layout)}`,
        category: 'View',
        keywords,
        callback: () => {
          this.apply(layout);
        },
      });
    }
    for (const layout of LayoutStore.loadUserLayouts()) {
      commands.push({
        id: `Layouts.delete.${layout.id}`,
        label: `${l('commands.delete')} ${layout.name}`,
        category: 'View',
        keywords,
        callback: () => {
          this.deleteLayout(layout.id);
        },
      });
    }

    return commands;
  }

  togglePanel(): void {
    if (this.panelEl_) {
      this.closePanel();
    } else {
      this.openPanel(false);
    }
  }

  /** Open the layouts menu; with `isSaveFocus` the name field is focused for a "save as" request. */
  openPanel(isSaveFocus: boolean): void {
    if (!this.panelEl_) {
      const panel = document.createElement('div');

      panel.id = PANEL_ID;
      panel.className = 'kt-layouts-panel';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', l('panel.title'));
      document.body.appendChild(panel);
      this.panelEl_ = panel;
      document.addEventListener('pointerdown', this.onDocPointerDown_, true);
      document.addEventListener('keydown', this.onDocKeyDown_, true);
    }
    this.renderPanel_();
    if (isSaveFocus) {
      this.panelEl_.querySelector<HTMLInputElement>('.kt-layouts-name')?.focus();
    }
  }

  closePanel(): void {
    this.panelEl_?.remove();
    this.panelEl_ = null;
    document.removeEventListener('pointerdown', this.onDocPointerDown_, true);
    document.removeEventListener('keydown', this.onDocKeyDown_, true);
  }

  private itemText_(): string {
    return Layouts.activeName_ || l('statusBar.text');
  }

  private refreshItem_(): void {
    this.itemHandle_?.setText(this.itemText_());
  }

  private toast_(message: string): void {
    ServiceLocator.getUiManager()?.toast(message, ToastMsgType.normal);
  }

  private applyRole_(layout: SavedLayout): void {
    if (layout.role === undefined) {
      return;
    }
    const state = loadOnboardingState();

    state.persona = (layout.role as typeof state.persona) ?? null;
    saveOnboardingState(state);
    ServiceLocator.getUiManager()?.pluginDrawer?.setDefaultOpenGroups(getPresetOpenGroups(layout.role));
  }

  private applyTheme_(layout: SavedLayout, skipped: string[]): void {
    if (!layout.theme) {
      return;
    }
    const plugin = PluginRegistry.getPluginByName<ThemeSwitcher>('ThemeSwitcher');

    if (plugin) {
      plugin.setTheme(layout.theme);
    } else {
      skipped.push(l('parts.theme'));
    }
  }

  private applyStatusBar_(layout: SavedLayout, skipped: string[]): void {
    if (!layout.statusBar) {
      return;
    }
    const plugin = PluginRegistry.getPluginByName<StatusBar>('StatusBar');

    if (!plugin) {
      skipped.push(l('parts.statusBar'));

      return;
    }
    const wanted = new Set(layout.statusBar.hiddenItems);

    for (const id of plugin.hiddenItemIds) {
      if (!wanted.has(id)) {
        plugin.setItemHidden(id, false);
      }
    }
    for (const id of wanted) {
      plugin.setItemHidden(id, true);
    }
    plugin.setVisible(layout.statusBar.visible);
  }

  private applyColorScheme_(layout: SavedLayout, skipped: string[]): void {
    if (!layout.colorScheme) {
      return;
    }
    const manager = ServiceLocator.getColorSchemeManager();
    const scheme = (manager?.colorSchemeInstances as Record<string, unknown> | undefined)?.[layout.colorScheme];

    if (!manager || !scheme) {
      skipped.push(l('parts.colorScheme').replace('{name}', layout.colorScheme));

      return;
    }
    if (manager.currentColorScheme?.id !== layout.colorScheme) {
      manager.setColorScheme(scheme as Parameters<typeof manager.setColorScheme>[0]);
    }
  }

  private applySensor_(layout: SavedLayout, skipped: string[]): void {
    if (layout.sensor === undefined) {
      return;
    }
    const manager = ServiceLocator.getSensorManager();

    if (!manager) {
      skipped.push(l('parts.sensor').replace('{name}', layout.sensor ?? ''));

      return;
    }
    if (layout.sensor === null) {
      if (manager.isSensorSelected()) {
        manager.resetSensorSelected();
      }

      return;
    }
    const sensor = manager.getAllSensors().find((s) => s.objName === layout.sensor) ?? null;

    if (!sensor) {
      skipped.push(l('parts.sensor').replace('{name}', layout.sensor));

      return;
    }
    if (manager.getSensor()?.objName !== layout.sensor) {
      manager.setSensor(sensor);
    }
  }

  private applyMenus_(layout: SavedLayout, skipped: string[]): void {
    if (!layout.menus) {
      return;
    }
    const wanted = new Set(layout.menus);

    // Close menus the layout does not list, then open the ones it does.
    for (const plugin of PluginRegistry.plugins) {
      if (plugin.isMenuButtonActive && plugin.bottomIconElementName && plugin.sideMenuElementName && plugin.id !== this.id && !wanted.has(plugin.id)) {
        plugin.bottomMenuClicked();
      }
    }
    for (const id of wanted) {
      const plugin = PluginRegistry.getPluginByName(id);

      if (!plugin?.bottomIconElementName) {
        skipped.push(l('parts.menu').replace('{name}', id));
        continue;
      }
      if (!plugin.isMenuButtonActive) {
        plugin.bottomMenuClicked();
        if (!plugin.isMenuButtonActive) {
          skipped.push(l('parts.menu').replace('{name}', id));
        }
      }
    }
  }

  private renderPanel_(): void {
    const panel = this.panelEl_;

    if (!panel) {
      return;
    }
    const title = document.createElement('div');

    title.className = 'kt-layouts-title';
    title.textContent = l('panel.title');

    const list = document.createElement('ul');

    list.className = 'kt-layouts-list';
    for (const layout of this.getLayouts()) {
      const row = document.createElement('li');

      row.className = 'kt-layouts-row';
      const apply = document.createElement('button');

      apply.type = 'button';
      apply.className = 'kt-layouts-apply';
      apply.dataset.layoutId = layout.id;
      apply.textContent = this.layoutName(layout);
      apply.setAttribute('aria-current', String(this.layoutName(layout) === Layouts.activeName_));
      apply.addEventListener('click', () => {
        this.apply(layout);
        this.renderPanel_();
      });
      row.appendChild(apply);
      if (layout.isBuiltIn) {
        const tag = document.createElement('span');

        tag.className = 'kt-layouts-tag';
        tag.textContent = l('panel.builtIn');
        row.appendChild(tag);
      } else {
        const del = document.createElement('button');

        del.type = 'button';
        del.className = 'kt-layouts-delete';
        del.setAttribute('aria-label', `${l('commands.delete')} ${layout.name}`);
        del.textContent = '\u00d7';
        del.addEventListener('click', () => {
          this.deleteLayout(layout.id);
          this.renderPanel_();
        });
        row.appendChild(del);
      }
      list.appendChild(row);
    }

    const form = document.createElement('form');

    form.className = 'kt-layouts-form';
    const input = document.createElement('input');

    input.type = 'text';
    input.className = 'kt-layouts-name';
    input.maxLength = 40;
    input.placeholder = l('panel.namePlaceholder');
    input.setAttribute('aria-label', l('panel.namePlaceholder'));
    const save = document.createElement('button');

    save.type = 'submit';
    save.className = 'kt-layouts-save';
    save.textContent = l('panel.save');
    form.append(input, save);
    form.addEventListener('submit', (evt) => {
      evt.preventDefault();
      if (this.saveCurrent(input.value)) {
        this.renderPanel_();
      } else {
        input.classList.add('kt-layouts-invalid');
      }
    });
    input.addEventListener('input', () => input.classList.remove('kt-layouts-invalid'));

    panel.replaceChildren(title, list, form);
  }
}
