const GAME_KEY = /^\s*'plugins\.(?:CraftworksPlugin|KruczekSpacePlugin)\..*\n/gmu;

/** Leaves the text of plugins that only the game's own build has out of a locale file, and their names out of the list of keys. */
export default function dropGameText(source) {
  if (!source.trimStart().startsWith('{')) {
    return source.replace(GAME_KEY, '');
  }
  const locale = JSON.parse(source);

  delete locale.plugins?.CraftworksPlugin;
  delete locale.plugins?.KruczekSpacePlugin;

  return JSON.stringify(locale);
}
