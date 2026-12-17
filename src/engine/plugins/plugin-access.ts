/**
 * Host-only record of which plugin classes and instances came from a community install (the generated external manifest),
 * and which plugins sit behind the login gate. Community plugins reach other plugins only through the public views and
 * commands; `requirePlugin_` / `optionalPlugin_` hand out live first-party instances (account state, write-capable
 * members) and refuse a community caller at any time, field initializers and the constructor included. Nothing here is
 * exported through the public plugin API.
 *
 * Origin is deny by default: an instance is first-party only when the host loader registered the exact class it was
 * constructed from (see markFirstPartyPluginClass). Everything else, wherever it is constructed, is community.
 */
const communityClasses_ = new WeakSet<object>();
const community_ = new WeakSet<object>();
const loginRequired_ = new WeakSet<object>();
const firstPartyClasses_ = new WeakSet<object>();
const testGrantedClasses_ = new WeakSet<object>();
const firstPartyIds_ = new Set<string>();
let constructing_: object | null = null;
const firstPartyInstances_ = new WeakSet<object>();
let isUnregisteredFirstParty_ = false;

/** Mark a plugin class as community code. Called by the plugin manager before the class is constructed. */
export const markCommunityPluginClass = (pluginClass: object): void => {
  communityClasses_.add(pluginClass);
};

/** Mark an instance as a community plugin. */
export const markCommunityPlugin = (plugin: object): void => {
  community_.add(plugin);
};

/**
 * Host only: the exact constructor the host loader resolved from the first-party plugin table. First-party status is
 * granted only to instances constructed from such a class (`new.target` is the class that was constructed, so a
 * subclass, a second class in the same module and a hand-made object do not inherit it).
 */
export const markFirstPartyPluginClass = (pluginClass: object): void => {
  firstPartyClasses_.add(pluginClass);
  // Unit tests build and construct their own classes; they are granted at construction. Production grants only through
  // constructFirstPartyPlugin, so a held constructor does not mint a first-party instance.
  if (typeof process !== 'undefined' && process.env?.VITEST !== undefined) {
    testGrantedClasses_.add(pluginClass);
  }
};

/**
 * Host loader only: registers the exact class and constructs it inside the construction window. First-party status is
 * granted to an instance only while this function runs its constructor; a later `new` of the same class is community.
 */
export const constructFirstPartyPlugin = <T extends object>(PluginClass: new () => T): T => {
  const previous = constructing_;

  firstPartyClasses_.add(PluginClass);
  constructing_ = PluginClass;
  try {
    return new PluginClass();
  } finally {
    constructing_ = previous;
  }
};

/** Host loader only: ids of every first-party plugin, enabled or not, loaded or not. */
export const registerFirstPartyPluginIds = (ids: Iterable<string>): void => {
  for (const id of ids) {
    firstPartyIds_.add(id);
  }
};

/** True when `id` belongs to a first-party plugin (loaded or not). */
export const isFirstPartyPluginId = (id: string): boolean => firstPartyIds_.has(id);

/** True when the host loader registered this exact class as first-party. */
export const isFirstPartyPluginClass = (pluginClass: object): boolean => firstPartyClasses_.has(pluginClass);

/** Called by the `KeepTrackPlugin` constructor with `new.target`; records the origin of the instance once, at birth. */
export const recordPluginOrigin = (plugin: object, constructed: unknown): void => {
  if (typeof constructed === 'function' && firstPartyClasses_.has(constructed) && (constructed === constructing_ || testGrantedClasses_.has(constructed))) {
    firstPartyInstances_.add(plugin);
  }
};

/**
 * Unit tests only: instances of classes a test builds by hand count as first-party unless marked community, the way
 * they did before the loader registered first-party classes. Refuses to run outside a test runner. Hostile tests turn
 * it off again with `false`.
 */
export const setUnregisteredPluginsFirstPartyForTests = (value: boolean): void => {
  const isTestRunner = typeof process !== 'undefined' && process.env?.VITEST !== undefined;

  if (!isTestRunner) {
    throw new Error('setUnregisteredPluginsFirstPartyForTests is available only in a test runner');
  }
  isUnregisteredFirstParty_ = value;
};

/** True unless the host loader registered the exact class this instance was constructed from. Deny by default. */
export const isCommunityPlugin = (plugin: object): boolean => {
  if (community_.has(plugin)) {
    return true;
  }
  if (firstPartyInstances_.has(plugin)) {
    return false;
  }
  if (!isUnregisteredFirstParty_) {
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

/** Unit tests only: true while hand-built plugin classes count as first-party (the default in the shared test setup). */
export const isTestLegacyOriginMode = (): boolean => isUnregisteredFirstParty_;
