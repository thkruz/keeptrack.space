import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import dropGameText from '../lib/drop-game-text-loader.mjs';
import { assertNoGameInDist, findGameFiles } from '../lib/game-files';

describe('the game stays in its own build', () => {
  let dist = '';

  beforeEach(() => {
    dist = mkdtempSync(join(tmpdir(), 'game-files-'));
    mkdirSync(join(dist, 'js'));
    writeFileSync(join(dist, 'js/main.js'), 'const maker = "Kruczek Labs", site = "keeptrack.space";');
  });
  afterEach(() => rmSync(dist, { recursive: true, force: true }));

  it('accepts a build without the game', () => {
    expect(() => assertNoGameInDist(dist, 'pro')).not.toThrow();
  });
  it.each([
    ['js/12.js', 'x={configKey:"KruczekSpacePlugin"}'],
    ['js/13.js', 'open("craftworks/")'],
    ['index.html', '<title>Kruczek Space</title>'],
    ['kruczek-space-moon.craftworks', ''],
  ])('refuses %s', (file, text) => {
    writeFileSync(join(dist, file), text);

    expect(findGameFiles(dist)).toEqual([file]);
    expect(() => assertNoGameInDist(dist, 'pro')).toThrow(file);
    expect(() => assertNoGameInDist(dist, 'kruczek-space')).not.toThrow();
  });
  it('refuses to pass when there is nothing to check', () => {
    expect(() => assertNoGameInDist(join(dist, 'missing'), 'pro')).toThrow('No build');
    rmSync(join(dist, 'js'), { recursive: true });
    expect(() => assertNoGameInDist(dist, 'pro')).toThrow('No files');
  });
  it('drops only the text of the game plugins', () => {
    const source = JSON.stringify({ plugins: { CraftworksPlugin: { title: 'a' }, KruczekSpacePlugin: { title: 'b' }, Watchlist: { title: 'c' } }, time: 'd' });

    expect(JSON.parse(dropGameText(source))).toEqual({ plugins: { Watchlist: { title: 'c' } }, time: 'd' });
    expect(dropGameText("export const Keys = [\n  'time',\n  'plugins.CraftworksPlugin.title',\n  'plugins.Watchlist.title',\n];\n")).toBe(
      "export const Keys = [\n  'time',\n  'plugins.Watchlist.title',\n];\n",
    );
  });
});
