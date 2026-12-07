import { expect, type Locator, type Page } from '@playwright/test';
import { drawerGroupOf, type DrawerItemKey } from './keeptrack-fixtures';

export interface DrawerItemOptions {
  /** Use touch taps instead of mouse clicks (phone emulation). */
  touch?: boolean;
  /** Attribute that identifies the item. Defaults to data-plugin-id; top-bar links use data-top-menu-id. */
  by?: DrawerItemKey;
}

/**
 * Opens the plugin drawer when closed, expands the `.drawer-group` that holds the item through its
 * header when collapsed, and returns the item locator. The group comes from `drawerGroupOf`, never a
 * hard-coded key, because the Pro and OSS bundles put the same item in different groups.
 */
export const openDrawerItem = async (page: Page, pluginId: string, options: DrawerItemOptions = {}): Promise<Locator> => {
  const by = options.by ?? 'plugin-id';
  const press = async (locator: Locator) => (options.touch ? locator.tap({ timeout: 10_000 }) : locator.click({ timeout: 10_000 }));

  if (!(await page.locator('#plugin-drawer.open').count())) {
    await press(page.locator('#drawer-hamburger'));
  }

  const itemSelector = `.drawer-item[data-${by}="${pluginId}"]`;

  await expect(page.locator(itemSelector).first()).toBeAttached({ timeout: 10_000 });

  const group = drawerGroupOf(page, pluginId, by);

  // Items outside a group (pinned rows) have nothing to expand.
  if ((await group.count()) === 0) {
    return page.locator(itemSelector).first();
  }

  const items = group.locator('.drawer-group-items');

  if (await items.isHidden()) {
    // The drawer panel scrolls and the Pro groups sit below the fold; click-time scrolling alone misses them.
    await group.locator('.drawer-group-header').scrollIntoViewIfNeeded({ timeout: 10_000 });
    await press(group.locator('.drawer-group-header'));
    await expect(items).toBeVisible({ timeout: 2_000 });
  }

  const item = group.locator(itemSelector);

  await item.scrollIntoViewIfNeeded({ timeout: 10_000 });

  return item;
};
