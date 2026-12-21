/**
 * Tab bar controller for `<ul class="tabs">` markup (`li.tab > a[href="#panelId"]`).
 *
 * Replaces Materialize's Tabs: the same DOM, the same `active` class on the link, panels shown with
 * `display: block` / `none`, and an `li.indicator` underline positioned in pixels. Links stay native anchors,
 * so Tab focuses them and Enter activates them; Left/Right/Home/End move between enabled tabs.
 */
export class KtTabs {
  private static readonly instances_ = new WeakMap<HTMLElement, KtTabs>();

  private readonly indicator_: HTMLElement;

  private constructor(private readonly el_: HTMLElement) {
    el_.setAttribute('role', 'tablist');
    this.indicator_ = el_.querySelector<HTMLElement>(':scope > li.indicator') ?? document.createElement('li');
    this.indicator_.classList.add('indicator');
    if (!this.indicator_.parentElement) {
      el_.appendChild(this.indicator_);
    }

    const links = this.links_();
    const active = links.find((a) => a.classList.contains('active')) ?? links.find((a) => !a.parentElement?.classList.contains('disabled'));

    for (const a of links) {
      a.setAttribute('role', 'tab');
      this.panelOf_(a)?.style.setProperty('display', a === active ? 'block' : 'none');
      a.classList.toggle('active', a === active);
      a.setAttribute('aria-selected', String(a === active));
    }

    el_.addEventListener('click', this.onClick_);
    el_.addEventListener('keydown', this.onKeyDown_);
    this.updateTabIndicator();
  }

  static init(el: HTMLElement): KtTabs {
    return KtTabs.instances_.get(el) ?? KtTabs.create_(el);
  }

  static getInstance(el: HTMLElement): KtTabs | undefined {
    return KtTabs.instances_.get(el);
  }

  private static create_(el: HTMLElement): KtTabs {
    const tabs = new KtTabs(el);

    KtTabs.instances_.set(el, tabs);

    return tabs;
  }

  /** Activate the tab whose panel id is `panelId` (with or without a leading `#`). */
  select(panelId: string): void {
    const id = panelId.replace(/^#/u, '');
    const link = this.links_().find((a) => a.getAttribute('href') === `#${id}`);

    if (link) {
      this.activate_(link);
    }
  }

  /** Position the underline under the active tab. Skipped while the bar is hidden. */
  updateTabIndicator(): void {
    const active = this.links_().find((a) => a.classList.contains('active'));
    const li = active?.closest<HTMLElement>('li.tab');

    if (!li) {
      return;
    }
    const barWidth = this.el_.getBoundingClientRect().width;

    if (barWidth === 0) {
      return;
    }
    this.indicator_.style.left = `${li.offsetLeft}px`;
    this.indicator_.style.right = `${Math.max(0, barWidth - li.offsetLeft - li.offsetWidth)}px`;
  }

  destroy(): void {
    this.el_.removeEventListener('click', this.onClick_);
    this.el_.removeEventListener('keydown', this.onKeyDown_);
    KtTabs.instances_.delete(this.el_);
  }

  private links_(): HTMLAnchorElement[] {
    return Array.from(this.el_.querySelectorAll<HTMLAnchorElement>(':scope > li.tab > a'));
  }

  private panelOf_(link: HTMLAnchorElement): HTMLElement | null {
    const href = link.getAttribute('href');

    return href?.startsWith('#') && href.length > 1 ? document.getElementById(href.slice(1)) : null;
  }

  private isDisabled_(link: HTMLAnchorElement): boolean {
    return !!link.parentElement?.classList.contains('disabled');
  }

  private activate_(link: HTMLAnchorElement): void {
    if (this.isDisabled_(link)) {
      return;
    }
    for (const a of this.links_()) {
      const on = a === link;

      a.classList.toggle('active', on);
      a.setAttribute('aria-selected', String(on));
      this.panelOf_(a)?.style.setProperty('display', on ? 'block' : 'none');
    }
    this.updateTabIndicator();
  }

  private readonly onClick_ = (e: Event): void => {
    // A click on the bar's whitespace (outside any li.tab) has no tab to activate.
    const link = ((e.target as Element | null)?.closest?.('li.tab > a') as HTMLAnchorElement | undefined) ?? null;

    if (!link || !this.el_.contains(link)) {
      return;
    }
    e.preventDefault();
    this.activate_(link);
  };

  private readonly onKeyDown_ = (e: KeyboardEvent): void => {
    const links = this.links_().filter((a) => !this.isDisabled_(a));
    const current = links.indexOf(document.activeElement as HTMLAnchorElement);

    if (current < 0) {
      return;
    }
    let next = -1;

    if (e.key === 'ArrowRight') {
      next = (current + 1) % links.length;
    } else if (e.key === 'ArrowLeft') {
      next = (current - 1 + links.length) % links.length;
    } else if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = links.length - 1;
    }
    if (next >= 0) {
      e.preventDefault();
      links[next].focus();
      this.activate_(links[next]);
    }
  };
}
