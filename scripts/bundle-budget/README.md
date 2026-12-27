# Bundle size budget

Fails CI when the production bundle grows past `baseline.json` plus headroom (10%).

- Metrics: entry chunk (the `js/main.*.js` that `index.html` loads) raw, gzip and brotli; all of `dist/js` raw, gzip and brotli;
  standalone `.css` bytes (0 is normal, CSS is injected by the JS bundle); gzip of all js, css and html as the transfer estimate.
- Check: `pnpm run bundle-budget -- --profile=oss` after a build of that profile (`pnpm exec tsx build/build-manager.ts production --profile=<profile> --skip-locales`; plain `npm run build` is not the oss profile and measures about twice as large). Profiles without a baseline entry only report.
- Update after an intended increase: `pnpm run bundle-budget -- --profile=oss --update`, commit `baseline.json` in the same PR.
- CI: the `build` matrix job runs it per profile and writes a table to the job summary. Pro: `release:check` runs it for the OSS and Pro builds.
- Lives in the public `scripts/` because the OSS CI job runs it without `plugins-pro`.
