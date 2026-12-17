/**
 * Host-only record of which plugin classes and instances came from a community install (the generated external manifest),
 * and which plugins sit behind the login gate. Community plugins reach other plugins only through the public views and
 * commands; `requirePlugin_` / `optionalPlugin_` hand out live first-party instances (account state, write-capable
 * members) and refuse a community caller at any time, field initializers and the constructor included. Nothing here is
 * exported through the public plugin API.
 *
 * The class is marked before it is constructed, so an instance is community from its first line of code. An instance
 * counts as community when its class or any class it extends was marked.
 */
const communityClasses_ = new WeakSet<object>();
const community_ = new WeakSet<object>();
const loginRequired_ = new WeakSet<object>();

/** Mark a plugin class as community code. Called by the plugin manager before the class is constructed. */
export const markCommunityPluginClass = (pluginClass: object): void => {
  communityClasses_.add(pluginClass);
};

/** Mark an instance as a community plugin. */
export const markCommunityPlugin = (plugin: object): void => {
  community_.add(plugin);
};

/** True when the instance, or the class it was constructed from, came from a community install. */
export const isCommunityPlugin = (plugin: object): boolean => {
  if (community_.has(plugin)) {
    return true;
  }
  for (let proto = Object.getPrototypeOf(plugin) as object | null; proto; proto = Object.getPrototypeOf(proto) as object | null) {
    const ctor = Object.getOwnPropertyDescriptor(proto, 'constructor')?.value as object | undefined;

    if (ctor && communityClasses_.has(ctor)) {
      return true;
    }
  }

  return false;
};

/** Host only: put a first-party plugin behind (or release it from) the login gate. Plugin code cannot write the flag. */
export const setPluginLoginRequired = (plugin: object, isRequired: boolean): void => {
  if (isRequired && isCommunityPlugin(plugin)) {
    return;
  }
  if (isRequired) {
    loginRequired_.add(plugin);
  } else {
    loginRequired_.delete(plugin);
  }
};

/** True when the host put this plugin behind the login gate. */
export const isPluginLoginRequired = (plugin: object): boolean => loginRequired_.has(plugin);
