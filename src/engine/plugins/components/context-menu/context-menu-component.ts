/**
 * /////////////////////////////////////////////////////////////////////////////
 *
 * https://keeptrack.space
 *
 * @Copyright (C) 2025 Kruczek Labs LLC
 *
 * KeepTrack is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * KeepTrack is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * KeepTrack. If not, see <http://www.gnu.org/licenses/>.
 *
 * /////////////////////////////////////////////////////////////////////////////
 */

import { ServiceLocator } from '@app/engine/core/service-locator';
import { shortcutHintHtml } from '@app/engine/core/shortcut-hints';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { getEl } from '@app/engine/utils/get-el';
import { ContextMenuGroupId, IContextMenuConfig, RmbMenuContext } from '../../core/plugin-capabilities';
import { addContextMenuGroupLevel1, addContextMenuGroupLevel2, registerContextMenuGroup, releaseContextMenuGroup } from './context-menu-groups';

/**
 * Default values for context menu configuration.
 */
const DEFAULTS = {
  L1_CONTAINER_ID: 'right-btn-menu-ul',
  L2_CONTAINER_ID: 'rmb-wrapper',
  ORDER: 100,
} as const;

/**
 * Context menu item registration info for the InputManager.
 */
export interface ContextMenuItemInfo {
  elementIdL1: string;
  /**
   * Empty string for single-action items (no submenu).
   */
  elementIdL2: string;
  order: number;
  isRmbOnEarth: boolean;
  isRmbOffEarth: boolean;
  isRmbOnSat: boolean;
  /**
   * Overrides the boolean flags when provided.
   */
  isVisible?: (ctx: RmbMenuContext) => boolean;
  /**
   * Shared group submenu this item lives in, if any.
   */
  group?: ContextMenuGroupId;
  /**
   * True for a group's own top-level entry.
   */
  isGroup?: boolean;
}

/**
 * Callbacks that can be provided to the ContextMenuComponent.
 */
export interface ContextMenuCallbacks {
  /**
   * Called when a context menu action is triggered.
   * @param targetId The ID of the menu item clicked.
   * @param clickedSatId The ID of the satellite that was right-clicked, if any.
   */
  onAction: (targetId: string, clickedSatId?: number) => void;

  /**
   * Called each time the context menu opens, before it is displayed.
   */
  onOpen?: (ctx: RmbMenuContext) => void;
}

/**
 * Component that manages a context menu (right-click menu) for a plugin.
 *
 * This component encapsulates all the logic for:
 * - Creating level 1 (main) and level 2 (submenu) DOM elements
 * - Registering visibility conditions (on earth, off earth, on satellite)
 * - Handling menu item actions
 */
export class ContextMenuComponent {
  private readonly config: Required<Omit<IContextMenuConfig, 'isVisible' | 'group'>> & Pick<IContextMenuConfig, 'isVisible' | 'group'>;
  private readonly pluginId: string;
  private readonly callbacks: ContextMenuCallbacks;

  private isInitialized = false;
  private level1Element: HTMLElement | null = null;
  private level2Element: HTMLElement | null = null;

  /**
   * Creates a new ContextMenuComponent.
   * @param pluginId The ID of the plugin this menu belongs to.
   * @param config The configuration for the context menu.
   * @param callbacks Callbacks for menu events.
   */
  constructor(pluginId: string, config: IContextMenuConfig, callbacks: ContextMenuCallbacks) {
    this.pluginId = pluginId;
    this.callbacks = callbacks;

    // Apply defaults to config
    this.config = {
      level1Html: config.level1Html,
      level1ElementName: config.level1ElementName,
      level2Html: config.level2Html ?? '',
      level2ElementName: config.level2ElementName ?? '',
      order: config.order ?? DEFAULTS.ORDER,
      isVisible: config.isVisible,
      group: config.group,
      shortcutHints: config.shortcutHints,
      isVisibleOnEarth: config.isVisibleOnEarth ?? false,
      isVisibleOffEarth: config.isVisibleOffEarth ?? false,
      isVisibleOnSatellite: config.isVisibleOnSatellite ?? false,
    };
  }

  /**
   * Gets the menu item info for registration with InputManager.
   */
  getMenuItemInfo(): ContextMenuItemInfo {
    return {
      elementIdL1: this.config.level1ElementName,
      elementIdL2: this.config.level2ElementName,
      order: this.config.order,
      isRmbOnEarth: this.config.isVisibleOnEarth,
      isRmbOffEarth: this.config.isVisibleOffEarth,
      isRmbOnSat: this.config.isVisibleOnSatellite,
      isVisible: this.config.isVisible,
      ...(this.config.group ? { group: this.config.group } : {}),
    };
  }

  /**
   * Initialize the component by creating DOM elements and registering events.
   */
  init(): void {
    if (this.isInitialized) {
      throw new Error(`ContextMenuComponent for ${this.pluginId} is already initialized.`);
    }

    this.registerLevel1Creation();
    this.registerLevel2Creation();
    this.registerActionHandler();
    this.registerOpenHandler();
    this.registerWithInputManager();

    this.isInitialized = true;
  }

  /**
   * Clean up the component by removing DOM elements.
   */
  destroy(): void {
    const inputManager = ServiceLocator.getInputManager();

    if (inputManager) {
      inputManager.rmbMenuItems = inputManager.rmbMenuItems.filter((item) => item.elementIdL1 !== this.config.level1ElementName);
    }
    if (this.config.group && inputManager) {
      releaseContextMenuGroup(inputManager.rmbMenuItems, this.config.group);
    }
    if (this.level1Element) {
      this.level1Element.remove();
      this.level1Element = null;
    }
    if (this.level2Element) {
      this.level2Element.remove();
      this.level2Element = null;
    }
    this.isInitialized = false;
  }

  /**
   * Register the level 1 menu item creation.
   */
  private registerLevel1Creation(): void {
    EventBus.getInstance().on(EventBusEvent.rightBtnMenuAdd, () => {
      this.createLevel1Element();
    });
  }

  /** Append the key hint to each row named in config.shortcutHints that is inside `root`. */
  private addShortcutHints_(root: HTMLElement): void {
    for (const { elementId, pluginId } of this.config.shortcutHints ?? []) {
      const row = root.querySelector<HTMLElement>(`[id="${elementId}"]`);
      const hint = shortcutHintHtml(pluginId);

      if (row && hint) {
        (row.querySelector('a') ?? row).insertAdjacentHTML('beforeend', hint);
      }
    }
  }

  /**
   * Create the level 1 (main) menu item.
   */
  private createLevel1Element(): void {
    const item = document.createElement('div');

    item.innerHTML = this.config.level1Html;
    this.addShortcutHints_(item);

    // Trim empty text nodes
    item.childNodes.forEach((child) => {
      if (child.nodeType === 3 && child.textContent?.trim() === '') {
        item.removeChild(child);
      }
    });

    const lastChild = item.lastChild;

    if (lastChild && this.config.group) {
      // Grouped: the entry becomes a row (or a section heading) of the group's submenu.
      addContextMenuGroupLevel1(this.config.group, this.config.level1ElementName, this.config.order, lastChild as HTMLElement, !!this.config.level2ElementName);
      this.level1Element = lastChild as HTMLElement;

      return;
    }

    if (lastChild) {
      const container = getEl(DEFAULTS.L1_CONTAINER_ID);

      if (container) {
        container.appendChild(lastChild);
        this.level1Element = lastChild as HTMLElement;
      }
    }
  }

  /**
   * Register the level 2 submenu creation. Single-action items have no submenu.
   */
  private registerLevel2Creation(): void {
    if (!this.config.level2Html || !this.config.level2ElementName) {
      return;
    }
    EventBus.getInstance().on(EventBusEvent.uiManagerInit, () => {
      this.createLevel2Element();
    });
  }

  /**
   * Create the level 2 (submenu) element.
   */
  private createLevel2Element(): void {
    const item = document.createElement('div');

    item.id = this.config.level2ElementName;
    item.className = 'right-btn-menu';
    item.innerHTML = this.config.level2Html;
    this.addShortcutHints_(item);

    if (this.config.group) {
      addContextMenuGroupLevel2(this.config.group, this.config.level1ElementName, this.config.order, item);
      this.level2Element = item;

      return;
    }

    const container = getEl(DEFAULTS.L2_CONTAINER_ID);

    if (container) {
      container.appendChild(item);
      this.level2Element = item;
    }
  }

  /**
   * Register the action handler for menu item clicks.
   */
  private registerActionHandler(): void {
    EventBus.getInstance().on(EventBusEvent.rmbMenuActions, (targetId: string, clickedSatId?: number) => {
      this.callbacks.onAction(targetId, clickedSatId);
    });
  }

  /**
   * Register the menu-open handler so the plugin can adjust its items per context.
   */
  private registerOpenHandler(): void {
    if (!this.callbacks.onOpen) {
      return;
    }
    EventBus.getInstance().on(EventBusEvent.rightBtnMenuOpen, (ctx: RmbMenuContext) => {
      this.callbacks.onOpen!(ctx);
    });
  }

  /**
   * Register this menu item with the InputManager.
   */
  private registerWithInputManager(): void {
    const inputManager = ServiceLocator.getInputManager();

    if (inputManager) {
      inputManager.rmbMenuItems.push(this.getMenuItemInfo());
      if (this.config.group) {
        registerContextMenuGroup(inputManager.rmbMenuItems, this.config.group);
      }
    }
  }

  /**
   * Get the level 1 DOM element.
   */
  getLevel1Element(): HTMLElement | null {
    return this.level1Element ?? getEl(this.config.level1ElementName);
  }

  /**
   * Get the level 2 DOM element.
   */
  getLevel2Element(): HTMLElement | null {
    if (!this.config.level2ElementName) {
      return null;
    }

    return this.level2Element ?? getEl(this.config.level2ElementName);
  }
}
