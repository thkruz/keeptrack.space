#!/usr/bin/env node
/**
 * Guard for raw HTML writes (#591). Finds `.innerHTML =`, `.outerHTML =` and `insertAdjacentHTML(` in src and
 * compares the number of sites per file with the audited baseline in scripts/innerhtml-allowlist.json.
 *
 *   node scripts/check-innerhtml.mjs            fail when a file has more raw HTML writes than its audited count
 *   node scripts/check-innerhtml.mjs --table    print the audit table (markdown) for docs/security/innerhtml-audit.md
 *   node scripts/check-innerhtml.mjs --update   rewrite the allowlist counts (only after auditing the new sites)
 *
 * A site without interpolation (plain string literal, template with no `${}`) never counts. Everything else must be
 * escaped (escapeHtml / textContent) or static (locale strings, numbers) and be recorded in the allowlist.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const allowPath = join(root, 'scripts', 'innerhtml-allowlist.json');
const SINK = /(\.innerHTML\s*=(?!=)|\.outerHTML\s*=(?!=)|insertAdjacentHTML\s*\()/u;
const SKIP_DIR = /(^|\/)(__tests__|node_modules|docs|dist|e2e-agents|\.worktrees)(\/|$)/u;

const walk = (dir, out) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const rel = relative(root, full).replaceAll('\\', '/');

    if (SKIP_DIR.test(rel)) {
      continue;
    }
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (/\.(ts|tsx|mjs|js)$/u.test(name) && !/\.(test|spec|d)\.ts$/u.test(name)) {
      out.push(rel);
    }
  }
};

/** Statement text from the sink line to the terminating semicolon (bounded). */
const statementAt = (lines, i) => {
  let text = '';

  for (let j = i; j < Math.min(lines.length, i + 60); j++) {
    text += `${lines[j]}\n`;
    if (/;\s*(\/\/.*)?$/u.test(lines[j])) {
      break;
    }
  }

  return text;
};

const classify = (stmt) => {
  const sink = /(\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML\s*\()/u.exec(stmt);
  const rhs = sink ? stmt.slice(sink.index + sink[0].length) : stmt;
  // insertAdjacentHTML('position', <html>): drop the position argument
  const body = rhs.replace(/^\s*['"][a-z]+['"]\s*,/u, '').replace(/^\s*\(?\s*/u, '');
  const literalStart = /^(html)?['"`]/u.test(body);

  if (/^(''|""|``)\s*\)?;?\s*$/u.test(body)) {
    return 'static';
  }
  if (literalStart && !/\$\{/u.test(body) && !/['"`]\s*\+\s*[A-Za-z_(]/u.test(body) && !/[A-Za-z_)]\s*\+\s*['"`]/u.test(body)) {
    return 'static';
  }

  return /escapeHtml|escapeHtmlAttr|textContent/u.test(rhs) ? 'escaped' : 'review';
};

const scan = () => {
  const files = [];

  walk(join(root, 'src'), files);
  const result = {};

  for (const file of files) {
    const lines = readFileSync(join(root, file), 'utf8').split('\n');

    lines.forEach((line, i) => {
      if (!SINK.test(line) || /^\s*(\/\/|\*|\/\*)/u.test(line)) {
        return;
      }
      const cls = classify(statementAt(lines, i));

      if (cls === 'static') {
        return;
      }
      result[file] ??= [];
      result[file].push({ line: i + 1, cls });
    });
  }

  return result;
};

const found = scan();
const allow = JSON.parse(readFileSync(allowPath, 'utf8'));
const mode = process.argv[2];

if (mode === '--update') {
  const next = {};

  for (const [file, sites] of Object.entries(found)) {
    next[file] = { count: sites.length, status: allow[file]?.status ?? 'unaudited', source: allow[file]?.source ?? '' };
  }
  writeFileSync(allowPath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`allowlist updated: ${Object.keys(next).length} files`);
  process.exit(0);
}

if (mode === '--table') {
  console.log('| File | Sites | Status | Source of interpolated values |\n|---|---|---|---|');
  for (const file of Object.keys(found).sort((a, b) => a.localeCompare(b))) {
    const a = allow[file] ?? { status: 'unaudited', source: '' };

    console.log(`| ${file} | ${found[file].length} | ${a.status} | ${a.source} |`);
  }
  process.exit(0);
}

let failed = 0;

for (const [file, sites] of Object.entries(found)) {
  const allowed = allow[file]?.count ?? 0;

  if (sites.length > allowed) {
    failed++;
    console.error(`${file}: ${sites.length} raw HTML writes with interpolation, ${allowed} audited. Lines: ${sites.map((s) => s.line).join(', ')}`);
  }
}
if (failed > 0) {
  console.error(
    '\nRaw innerHTML/insertAdjacentHTML with interpolation must escape external values (escapeHtml from @app/engine/utils/escape-html) or use textContent.\n' +
      'After auditing, record the file in scripts/innerhtml-allowlist.json (see docs/security/innerhtml-audit.md).'
  );
  process.exit(1);
}
console.log(`check-innerhtml: ok (${Object.keys(found).length} audited files)`);
