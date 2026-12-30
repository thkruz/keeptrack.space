import { type CloseApproach, html, settingsManager, t7e } from '@keeptrack/plugin-api';
import { apiFetch } from '@keeptrack/plugin-api/catalog';
import { bodySize, envelope, type Pass, parseScreen, views } from './near-miss';

const labels = (key: string) => t7e(`plugins.Collisions.screen.${key}` as Parameters<typeof t7e>[0]);
const tabs = ['other', 'all', 'internal', 'slow'] as const;
type Tab = (typeof tabs)[number];
type Results = ReturnType<typeof views>;
const maxBytes = 12 * 1024 * 1024;
const pageSize = 10;

export function approachUrl(view: 'latest' | 'compact') {
  return new URL(`/v4/close-approaches/${view}`, settingsManager.apiServer || 'https://api.keeptrack.space').href;
}

export function screenSection(): string {
  return html`
    <section class="kt-section kt-screen" id="kt-near">
      <div class="kt-section-label">KeepTrack · ${labels('title')}</div>
      <input type="file" id="kt-near-file" accept=".json,application/json" hidden />
      <button type="button" class="kt-action" id="kt-near-open"><span class="kt-action-label">${labels('open')}</span></button>
      <button type="button" class="kt-action" id="kt-near-refresh" hidden><span class="kt-action-label">${t7e('plugins.Collisions.toolbar.refresh')}</span></button>
      <button type="button" class="kt-action" id="kt-near-compact" hidden><span class="kt-action-label">${labels('compact')}</span></button>
      <div role="status" id="kt-near-loading" hidden>${labels('title')}…</div>
      <div role="alert" id="kt-near-error" hidden>${labels('error')}</div>
      <div id="kt-near-view" hidden>
        <p id="kt-near-source"></p>
        <div id="kt-near-tabs"></div>
        <p id="kt-near-note"></p>
        <p id="kt-near-warning">${labels('warning')}</p>
        <input id="kt-near-search" type="search" placeholder="${labels('search')}" aria-label="${labels('search')}" />
        <div id="kt-near-results"></div>
        <div id="kt-near-pages">
          <button type="button" id="kt-near-prev" aria-label="${labels('prev')}">‹</button>
          <span id="kt-near-count" role="status"></span>
          <button type="button" id="kt-near-next" aria-label="${labels('next')}">›</button>
        </div>
      </div>
      <button type="button" id="kt-near-close" hidden>${labels('close')}</button>
    </section>
  `;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text: string) {
  const el = document.createElement(tag);

  el.textContent = text;

  return el;
}

function button(text: string, click: () => void) {
  const el = element('button', text);

  el.type = 'button';
  el.addEventListener('click', click);

  return el;
}

function score(n: number) {
  return n === 1 ? '1' : n.toPrecision(4);
}

/** The id that the app gives to a pass of the daily screen, which has none of its own */
export const passId = (pass: Pass) => `kt-${pass.a}-${pass.b}-${pass.utc}`;

type PassAction = (approach: CloseApproach) => HTMLElement | null;

function passRow(data: Results, pass: Pass, jump: (event: Pass) => void, action?: PassAction): HTMLElement {
  const row = passButton(data, pass, jump);
  const first = data.bodies.get(pass.a)!;
  const second = data.bodies.get(pass.b)!;
  const extra = action?.({
    id: passId(pass),
    first: { noradId: first.id, name: first.name },
    second: { noradId: second.id, name: second.name },
    utc: pass.utc,
    timeMs: Date.parse(pass.utc),
    missDistanceKm: pass.missM / 1000,
    maxProbability: pass.pMax,
  });

  if (!extra) {
    return row;
  }
  // Beside the row, not in it: a button cannot hold another control
  const group = element('div', '');

  group.className = 'kt-near-row';
  group.append(row, extra);

  return group;
}

function passButton(data: Results, pass: Pass, jump: (event: Pass) => void) {
  const el = button('', () => jump(pass));
  const first = data.bodies.get(pass.a);
  const second = data.bodies.get(pass.b);

  if (!first || !second) {
    throw new Error('Missing screening object');
  }
  const speed = pass.pMax === null ? `${pass.speedMps.toFixed(3)} m/s` : `${(pass.speedMps / 1000).toFixed(4)} km/s`;

  el.className = 'kt-near-pass';
  el.append(element('strong', `${first.id} ${first.name} / ${second.id} ${second.name}`), element('span', `${pass.utc.replace('T', ' ')} · ${pass.missM.toFixed(2)} m · ${speed}`));
  if (pass.pMax !== null) {
    const sizes = [bodySize(first), bodySize(second)];
    const explain = sizes.map((size) => `${size.radiusM.toFixed(2)} m (${labels(size.basis)})`);
    const description = explain[0] === explain[1] ? `2 × ${explain[0]}` : explain.join(' + ');

    el.append(element('span', `Pmax ${score(pass.pMax)} · R = ${description}`));
    if (typeof pass.extentPmax === 'number') {
      const radius = envelope(first).radiusM + envelope(second).radiusM;

      el.append(element('small', `${labels('extent')} · R = ${radius.toFixed(2)} m · Pmax ${score(pass.extentPmax)}`));
    }
  }

  return el;
}

function slowGroup(data: Results, passes: Pass[], jump: (event: Pass) => void, action?: PassAction) {
  const details = document.createElement('details');
  const first = passes[0];

  details.append(element('summary', `${first.a} / ${first.b} · ×${passes.length} · ${first.missM.toFixed(2)} m`));
  details.addEventListener('toggle', () => {
    if (details.open && details.childElementCount === 1) {
      for (const event of passes) {
        details.append(passRow(data, event, jump, action));
      }
    }
  });

  return details;
}

/** Separate local data from the remote feed and its attribution, sorts and exports. */
export function bindScreen(root: HTMLElement, hosted: boolean, jump: (event: Pass) => void, openCompact?: () => void, action?: PassAction) {
  const get = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector(`#kt-near-${key}`) as T;
  const file = get<HTMLInputElement>('file');
  const search = get<HTMLInputElement>('search');
  const previous = get<HTMLButtonElement>('prev');
  const next = get<HTMLButtonElement>('next');
  let daily = hosted;
  let loadedAt = 0;
  let data: Results | undefined;
  let tab: Tab = 'other';
  let page = 0;
  let revision = 0;

  function draw() {
    if (!data) {
      return;
    }
    const query = search.value.trim();
    const selected = data[tab].filter((row) => {
      const pass = Array.isArray(row) ? row[0] : row;

      return String(pass.a).includes(query) || String(pass.b).includes(query);
    });
    const count = selected.length;
    const start = page * pageSize;

    get('note').textContent = labels(tab === 'slow' ? 'slowNote' : 'fastNote');
    get('warning').hidden = tab === 'slow';
    get('count').textContent = count ? `${start + 1}–${Math.min(start + pageSize, count)} / ${count}` : '0';
    previous.disabled = !page;
    next.disabled = start + pageSize >= count;
    const fragment = document.createDocumentFragment();

    for (const row of selected.slice(start, start + pageSize)) {
      fragment.append(Array.isArray(row) ? slowGroup(data, row, jump, action) : passRow(data, row, jump, action));
    }
    get('results').replaceChildren(fragment);
    for (const item of get('tabs').querySelectorAll('button')) {
      item.setAttribute('aria-pressed', String(item.dataset.view === tab));
    }
  }

  function reset() {
    page = 0;
    draw();
  }

  const active = () => settingsManager.offlineMode || daily || !get('close').hidden;
  const remoteActive = () => daily && get('close').hidden && !settingsManager.offlineMode;

  function syncControls() {
    get('refresh').hidden = settingsManager.offlineMode;
    get('compact').hidden = !openCompact || !remoteActive();
    root.parentElement?.classList.toggle('kt-near-active', active());
    get('refresh').querySelector('span')!.textContent = daily ? t7e('plugins.Collisions.toolbar.refresh') : labels('title');
  }

  function clear() {
    revision++;
    data = undefined;
    get('loading').hidden = true;
    get('view').hidden = true;
    get('results').replaceChildren();
    get('error').hidden = true;
    get('close').hidden = true;
    syncControls();
  }

  async function load(read: () => Promise<Blob>, remote = false) {
    clear();
    const current = revision;

    get('close').hidden = remote;
    get('loading').hidden = false;
    syncControls();
    try {
      const blob = await read();

      if (blob.size > maxBytes) {
        throw new Error('Large screening file');
      }
      const text = await blob.text();

      if (current !== revision) {
        return;
      }
      const screen = parseScreen(JSON.parse(text));

      if (remote && (screen.source !== 'spacetrack-gp' || Date.now() - Date.parse(screen.cutoff) > 48 * 3600000)) {
        throw new Error('Missing or outdated GP screen');
      }
      loadedAt = Date.now();
      data = views(screen);
      tab = 'other';
      search.value = '';
      const utc = (stamp: string) => stamp.slice(0, 19).replace('T', ' ');

      const provider = screen.source === 'spacetrack-gp' ? 'USSPACECOM / Space-Track.org · GP' : labels(screen.source);

      get('source').textContent = `${provider} · ${labels('cutoff')} ${utc(screen.cutoff)} UTC\n${utc(screen.start)} – ${utc(screen.end)} UTC`;
      get('view').hidden = false;
      reset();
    } catch {
      if (current === revision) {
        get('error').textContent = labels(remote ? 'networkError' : 'error');
        get('error').hidden = false;
      }
    } finally {
      if (current === revision) {
        get('loading').hidden = true;
      }
    }
  }

  get('tabs').replaceChildren(
    ...tabs.map((key) => {
      const el = button(labels(key), () => {
        tab = key;
        reset();
      });

      el.dataset.view = key;

      return el;
    })
  );
  previous.addEventListener('click', () => {
    page--;
    draw();
  });
  next.addEventListener('click', () => {
    page++;
    draw();
  });
  search.addEventListener('input', reset);
  get('open').addEventListener('click', () => file.click());

  file.addEventListener('change', () => {
    const selected = file.files?.[0];

    file.value = '';
    if (selected) {
      load(() => Promise.resolve(selected));
    }
  });

  const refresh = () => {
    if (settingsManager.offlineMode) {
      return undefined;
    }
    daily = true;

    return load(async () => {
      const response = await apiFetch(approachUrl('latest'), { cache: 'no-store', credentials: 'omit', redirect: 'error' }, { warnOnUnauthorized: false });

      if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) {
        throw new Error('Screening download failed');
      }

      return response.blob();
    }, true);
  };

  get('close').addEventListener('click', () => {
    if (daily && !settingsManager.offlineMode) {
      refresh();
    } else {
      clear();
    }
  });
  get('compact').addEventListener('click', () => {
    if (!remoteActive()) {
      return;
    }
    daily = false;
    clear();
    openCompact?.();
  });
  get('refresh').addEventListener('click', refresh);
  syncControls();

  return {
    active,
    onLogin: () => {
      if (remoteActive() && !data) {
        refresh();
      }
    },
    onOpen: () => {
      syncControls();
      if (remoteActive() && get('loading').hidden && (!data || Date.now() - loadedAt > 3600000)) {
        return refresh();
      }

      return undefined;
    },
  };
}
