/**
 * Host-only record of which plugin instances came from a community install (the generated external manifest). Community
 * plugins reach other plugins only through the public views and commands; `requirePlugin_` / `optionalPlugin_` hand out live
 * first-party instances (account state, write-capable members) and refuse a community caller. Nothing here is exported
 * through the plugin API.
 */
const community_ = new WeakSet<object>();

/** Mark an instance as a community plugin. Called by the plugin manager for plugins from the external manifest. */
export const markCommunityPlugin = (plugin: object): void => {
  community_.add(plugin);
};

/** True when the instance came from a community install. */
export const isCommunityPlugin = (plugin: object): boolean => community_.has(plugin);
