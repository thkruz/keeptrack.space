import { KtTabs } from '../kt-tabs';

describe('KtTabs', () => {
  let bar: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `
      <ul id="t" class="tabs">
        <li class="tab"><a href="#p1" class="active">One</a></li>
        <li class="tab"><a href="#p2">Two</a></li>
        <li class="tab disabled"><a href="#p3">Three</a></li>
      </ul>
      <div id="p1"></div><div id="p2"></div><div id="p3"></div>`;
    bar = document.getElementById('t') as HTMLElement;
    KtTabs.init(bar);
  });

  afterEach(() => {
    KtTabs.getInstance(bar)?.destroy();
    document.body.innerHTML = '';
  });

  const link = (n: number) => bar.querySelectorAll<HTMLAnchorElement>('li.tab > a')[n];
  const panel = (id: string) => document.getElementById(id) as HTMLElement;

  it('shows only the active panel at init and adds an indicator', () => {
    expect(panel('p1').style.display).toBe('block');
    expect(panel('p2').style.display).toBe('none');
    expect(bar.querySelector('li.indicator')).not.toBeNull();
  });

  it('switches panel and active link on click, ignoring bar whitespace and disabled tabs', () => {
    link(1).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(link(1).classList.contains('active')).toBe(true);
    expect(link(0).classList.contains('active')).toBe(false);
    expect(panel('p1').style.display).toBe('none');
    expect(panel('p2').style.display).toBe('block');

    bar.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    link(2).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(link(1).classList.contains('active')).toBe(true);
  });

  it('select() activates by panel id and arrow keys move between enabled tabs', () => {
    KtTabs.getInstance(bar)?.select('p2');
    expect(panel('p2').style.display).toBe('block');
    link(1).focus();
    link(1).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(link(0).classList.contains('active')).toBe(true);
    expect(document.activeElement).toBe(link(0));
  });
});
