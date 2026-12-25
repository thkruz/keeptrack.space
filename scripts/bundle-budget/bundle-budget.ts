/**
 * Production bundle size budget.
 *
 *   pnpm exec tsx scripts/bundle-budget/bundle-budget.ts --profile=oss            # check dist/ against the baseline
 *   pnpm exec tsx scripts/bundle-budget/bundle-budget.ts --profile=oss --update   # re-measure and rewrite the baseline
 *
 * Measures the entry chunk, all of dist/js, css and the gzip transfer estimate. Fails (exit 1) when a metric is
 * above its baseline plus headroom. The baseline is scripts/bundle-budget/baseline.json; update it in the same
 * PR that grows the bundle on purpose. Appends a table to $GITHUB_STEP_SUMMARY when that is set.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BudgetFile, findViolations, kib, measureDist, summaryTable } from './bundle-budget-lib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASELINE = path.join(HERE, 'baseline.json');
const DEFAULT_HEADROOM = 0.02;

const arg = (name: string, fallback: string): string => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;

const main = async (): Promise<number> => {
  const profile = arg('profile', 'oss');
  const dist = path.resolve(arg('dist', path.join(HERE, '..', '..', 'dist')));
  const actual = await measureDist(dist);
  const file: BudgetFile = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf-8')) : { headroom: DEFAULT_HEADROOM, profiles: {} };

  if (process.argv.includes('--update')) {
    file.profiles[profile] = { measuredOn: new Date().toISOString().slice(0, 10), baseline: actual };
    fs.writeFileSync(BASELINE, `${JSON.stringify(file, null, 2)}\n`);
    console.log(`bundle-budget: baseline for "${profile}" written (entry ${kib(actual.entryJsBytes)}, total JS ${kib(actual.totalJsBytes)})`);

    return 0;
  }
  const entry = file.profiles[profile];
  const table = summaryTable(profile, actual, entry?.baseline, file.headroom);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
  }
  if (!entry) {
    console.log(`bundle-budget: no baseline for profile "${profile}"; reporting only.\n${table}`);

    return 0;
  }
  const violations = findViolations(actual, entry.baseline, file.headroom);

  console.log(table);
  if (violations.length) {
    for (const v of violations) {
      console.error(`bundle-budget FAIL ${profile}: ${v.metric} ${kib(v.actual)} > budget ${kib(v.budget)} (baseline ${kib(v.baseline)} + ${file.headroom * 100}%)`);
    }
    console.error('If the growth is intended, run with --update and commit scripts/bundle-budget/baseline.json.');

    return 1;
  }
  console.log(`bundle-budget OK ${profile} (headroom ${file.headroom * 100}%)`);

  return 0;
};

main().then((code) => {
  process.exitCode = code;
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
