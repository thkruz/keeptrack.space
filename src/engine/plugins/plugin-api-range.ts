/**
 * Registration-time check of the Plugin API range a community plugin declares (`pluginApi` in its manifest) against
 * the API version this host provides. Community plugins must declare a range; the caller decides which plugins are community.
 */

export type PluginApiRangeResult = 'match' | 'minor-ahead' | 'major-mismatch' | 'invalid' | 'missing';

interface Version {
  major: number;
  minor: number;
}

const COMPARATOR = /^(\^|~|>=|<=|>|<|=)?v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-[\w.]+)?$/u;

const isWild_ = (s: string | undefined): boolean => typeof s === 'undefined' || s === 'x' || s === 'X' || s === '*';

/** Whether the host major satisfies one comparator, judged on the major number; `lowerMinor` is set for lower bounds. */
function judgeComparator_(token: string, host: Version): { ok: boolean; lowerMinor: number | null } | null {
  const m = COMPARATOR.exec(token);

  if (!m) {
    return null;
  }
  const op = m[1] ?? '=';

  if (isWild_(m[2])) {
    return { ok: true, lowerMinor: null };
  }
  const major = Number(m[2]);
  const minor = isWild_(m[3]) ? 0 : Number(m[3]);

  switch (op) {
    case '^':
      return { ok: major === host.major, lowerMinor: major === host.major ? minor : null };
    case '~':
    case '=':
      // `~2.3` and `2.3` pin the minor: a newer host minor is outside the range. A bare major (`~2`) means any 2.x.
      return { ok: major === host.major && (isWild_(m[3]) || host.minor <= minor), lowerMinor: major === host.major ? minor : null };
    case '>=':
      return { ok: host.major >= major, lowerMinor: major === host.major ? minor : null };
    case '>':
      return { ok: host.major >= major, lowerMinor: major === host.major ? minor : null };
    case '<=':
      return { ok: host.major <= major, lowerMinor: null };
    default:
      return { ok: host.major < major || (host.major === major && !isWild_(m[3]) && host.minor < minor), lowerMinor: null };
  }
}

/**
 * Compare a declared range with the host API version. The check is on the major number: a different major means a
 * removed or changed export. A plugin that needs a newer minor than the host has still registers (`minor-ahead`),
 * because the host cannot tell which export it uses.
 */
export function checkDeclaredPluginApi(range: string | undefined, hostVersion: string): PluginApiRangeResult {
  if (typeof range === 'undefined') {
    return 'missing';
  }
  const hv = /^(\d+)\.(\d+)/u.exec(hostVersion);

  if (typeof range !== 'string' || !hv || range.trim().length === 0) {
    return 'invalid';
  }
  const host: Version = { major: Number(hv[1]), minor: Number(hv[2]) };
  let sawValid = false;

  for (const alternative of range.split('||')) {
    const verdicts = alternative
      .trim()
      .split(/\s+/u)
      .filter(Boolean)
      .map((t) => judgeComparator_(t, host));

    if (verdicts.length === 0 || verdicts.includes(null)) {
      continue;
    }
    sawValid = true;
    if (verdicts.every((v) => v?.ok)) {
      const ahead = verdicts.some((v) => v?.lowerMinor !== null && (v?.lowerMinor ?? 0) > host.minor);

      return ahead ? 'minor-ahead' : 'match';
    }
  }

  return sawValid ? 'major-mismatch' : 'invalid';
}
