/**
 * Finds string literals that reach user-visible DOM text without a t7e lookup.
 *
 * Flags English-looking string/template literals assigned to textContent, innerText,
 * innerHTML, outerHTML, title, placeholder, ariaLabel, or passed to insertAdjacentHTML,
 * setAttribute('title'|'aria-label'|'placeholder'|'alt'). Literals inside call expressions
 * (t7e(), l(), helpers) are treated as lookups and skipped.
 *
 * Usage:
 *   npx tsx scripts/find-hardcoded-strings.ts [--area=command-palette,hover,info-box|all|src] [--json]
 *
 * `all` = the three named areas, `src` = every file under src/.
 * Suppress a reviewed hit with a `// i18n-ignore: <reason>` comment on the same or previous line.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript-api';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const AREAS: Record<string, RegExp> = {
  'command-palette': /plugins-pro[\\/]command-palette[\\/]/,
  hover: /app[\\/]ui[\\/]hover-manager\.ts$/,
  'info-box': /(?:plugins[\\/]sat-info-box[^\\/]*[\\/])|(?:ktoc-notices-info-box\.ts$)/,
};

const TEXT_PROPS = new Set(['textContent', 'innerText', 'innerHTML', 'outerHTML', 'title', 'placeholder', 'ariaLabel']);
const ATTR_NAMES = new Set(['title', 'aria-label', 'placeholder', 'alt']);

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'locales' || name === '__tests__' || name === '.git') {
      continue;
    }
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (/\.ts$/.test(name) && !/\.(test|spec|d)\.ts$/.test(name)) {
      out.push(full);
    }
  }
}

function visibleText(raw: string): string {
  return raw.replace(/\$\{[^}]*\}/g, ' ').replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
}
function looksEnglish(raw: string): boolean {
  const v = visibleText(raw);
  return /[A-Za-z]{3,}/.test(v) && !/^[a-z0-9_.-]+$/.test(v);
}

interface Hit { file: string; line: number; kind: string; text: string }

function stringsIn(node: ts.Node): string[] {
  const found: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      return;
    }
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      found.push(n.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

function scanFile(file: string): Hit[] {
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const hits: Hit[] = [];
  const add = (node: ts.Node, kind: string, parts: string[]): void => {
    const text = parts.join(' ');
    if (!looksEnglish(text)) {
      return;
    }
    const line = sf.getLineAndCharacterOfPosition(node.getStart()).line;
    if (/i18n-ignore/.test(lines[line] ?? '') || /i18n-ignore/.test(lines[line - 1] ?? '')) {
      return;
    }
    hits.push({ file: path.relative(root, file).replace(/\\/g, '/'), line: line + 1, kind, text: visibleText(text).slice(0, 90) });
  };
  const visit = (n: ts.Node): void => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(n.left)) {
      const prop = n.left.name.text;
      if (TEXT_PROPS.has(prop)) {
        add(n, prop, stringsIn(n.right));
      }
    } else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const m = n.expression.name.text;
      if (m === 'insertAdjacentHTML' && n.arguments[1]) {
        add(n, m, stringsIn(n.arguments[1]));
      } else if (m === 'setAttribute' && n.arguments.length >= 2 && ts.isStringLiteral(n.arguments[0]) && ATTR_NAMES.has(n.arguments[0].text)) {
        add(n, `setAttribute(${n.arguments[0].text})`, stringsIn(n.arguments[1]));
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hits;
}

const args = process.argv.slice(2);
const areaArg = args.find((a) => a.startsWith('--area='))?.slice(7) ?? 'all';
const asJson = args.includes('--json');
const files: string[] = [];
walk(path.join(root, 'src'), files);
const names = areaArg === 'all' ? Object.keys(AREAS) : areaArg === 'src' ? ['src'] : areaArg.split(',');
const hits: Hit[] = [];
for (const f of files) {
  if (areaArg === 'src' || names.some((nm) => AREAS[nm]?.test(f))) {
    hits.push(...scanFile(f));
  }
}
if (asJson) {
  console.log(JSON.stringify(hits, null, 2));
} else {
  for (const h of hits) {
    console.log(`${h.file}:${h.line}  [${h.kind}]  ${h.text}`);
  }
  console.log(`\n${hits.length} hit(s) in areas: ${names.join(', ')}`);
}
process.exitCode = hits.length > 0 ? 1 : 0;
