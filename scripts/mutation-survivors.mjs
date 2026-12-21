#!/usr/bin/env node
/**
 * Summarise a Stryker JSON report.
 *
 *   node scripts/mutation-survivors.mjs [--report reports/mutation/mutation.json] [--file <path>] [--out <md>]
 *
 * Without --file: per-file counts (Killed / Survived / NoCoverage / Timeout / Ignored / errors) and score.
 * With --file (substring match on the path): each Survived or NoCoverage mutant, one line each.
 * --out writes the same text as Markdown instead of printing it.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);

  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const reportPath = opt('--report', 'reports/mutation/mutation.json');
const fileFilter = opt('--file', null);
const outPath = opt('--out', null);

const report = JSON.parse(readFileSync(reportPath, 'utf-8'));
const norm = (p) => p.replace(/\\/g, '/');
const clip = (s, n = 160) => {
  const one = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();

  return one.length > n ? `${one.slice(0, n - 3)}...` : one;
};
const originalSnippet = (source, loc) => {
  const lines = source.split(/\r?\n/);
  const { start, end } = loc;

  if (start.line === end.line) {
    return lines[start.line - 1].slice(start.column - 1, end.column - 1);
  }
  const parts = [lines[start.line - 1].slice(start.column - 1)];

  for (let l = start.line + 1; l < end.line; l++) {
    parts.push(lines[l - 1]);
  }
  parts.push(lines[end.line - 1].slice(0, end.column - 1));

  return parts.join(' ');
};

const out = [];
const md = Boolean(outPath);
const emit = (s = '') => out.push(s);
const entries = Object.entries(report.files)
  .map(([p, f]) => [norm(p), f])
  .sort(([a], [b]) => a.localeCompare(b));

const KEYS = ['Killed', 'Survived', 'NoCoverage', 'Timeout', 'Ignored'];
const count = (mutants) => {
  const c = Object.fromEntries(KEYS.map((k) => [k, 0]));

  c.errors = 0;
  for (const m of mutants) {
    if (m.status in c) {
      c[m.status]++;
    } else {
      c.errors++; // CompileError, RuntimeError, Pending
    }
  }
  // Stryker's score ignores Ignored and error mutants; Timeout counts as detected.
  const detected = c.Killed + c.Timeout;
  const valid = detected + c.Survived + c.NoCoverage;

  c.score = valid ? (detected / valid) * 100 : NaN;

  return c;
};

if (!fileFilter) {
  const rows = entries.map(([p, f]) => [p, count(f.mutants)]);
  const total = count(entries.flatMap(([, f]) => f.mutants));
  const fmt = (c) => (Number.isNaN(c.score) ? '  n/a' : `${c.score.toFixed(1)}%`);

  if (md) {
    emit('| File | Killed | Survived | NoCoverage | Timeout | Ignored | Errors | Score |');
    emit('|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const [p, c] of [...rows, ['TOTAL', total]]) {
      emit(`| ${p} | ${c.Killed} | ${c.Survived} | ${c.NoCoverage} | ${c.Timeout} | ${c.Ignored} | ${c.errors} | ${fmt(c)} |`);
    }
  } else {
    emit(['Killed', 'Surv', 'NoCov', 'Timeout', 'Ignored', 'Err', 'Score', 'File'].map((h, i) => (i < 7 ? h.padStart(8) : h)).join(' '));
    for (const [p, c] of [...rows, ['TOTAL', total]]) {
      emit([c.Killed, c.Survived, c.NoCoverage, c.Timeout, c.Ignored, c.errors].map((n) => String(n).padStart(8)).join(' ') + ` ${fmt(c).padStart(8)} ${p}`);
    }
  }
} else {
  const wanted = norm(fileFilter);
  const matches = entries.filter(([p]) => p.includes(wanted));

  if (matches.length === 0) {
    console.error(`No file in report matches "${fileFilter}".`);
    process.exit(1);
  }
  for (const [p, f] of matches) {
    const bad = f.mutants
      .filter((m) => m.status === 'Survived' || m.status === 'NoCoverage')
      .sort((a, b) => a.location.start.line - b.location.start.line || a.location.start.column - b.location.start.column);

    emit(md ? `## ${p}` : `# ${p}`);
    emit(`${bad.length} surviving or uncovered mutants`);
    emit();
    for (const m of bad) {
      const loc = `${m.location.start.line}:${m.location.start.column}`;
      const orig = clip(originalSnippet(f.source, m.location), 70);
      const repl = clip(m.replacement, 70);
      const line = `${m.status === 'NoCoverage' ? 'NOCOV' : 'SURV '} #${m.id} ${loc} ${m.mutatorName}: \`${orig}\` -> \`${repl}\``;

      emit(md ? `- ${clip(line)}` : clip(line));
    }
    emit();
  }
}

if (outPath) {
  writeFileSync(outPath, `${out.join('\n')}\n`);
  console.log(`wrote ${outPath}`);
} else {
  console.log(out.join('\n'));
}
