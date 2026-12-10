import { KtToast } from '../kt-toast';

describe('KtToast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<template id="tpl"><div><span class="kt-toast-msg">hi</span></div></template>';
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('clones the template into the shared container', () => {
    const a = new KtToast({ templateId: 'tpl' });
    const b = new KtToast({ templateId: 'tpl' });
    const container = document.getElementById('toast-container') as HTMLElement;

    expect(container.children).toHaveLength(2);
    expect(a.el.classList.contains('toast')).toBe(true);
    expect(b.el.querySelector('.kt-toast-msg')?.textContent).toBe('hi');
  });

  it('dismisses once, removes the card after the exit and drops the empty container', () => {
    const toast = new KtToast({ templateId: 'tpl' });

    toast.dismiss();
    toast.dismiss();
    expect(toast.el.classList.contains('kt-toast-dismissing')).toBe(true);
    expect(document.getElementById('toast-container')).not.toBeNull();
    vi.advanceTimersByTime(400);
    expect(toast.el.isConnected).toBe(false);
    expect(document.getElementById('toast-container')).toBeNull();
  });

  it('dismisses on a swipe past the threshold and springs back on a short drag', () => {
    const toast = new KtToast({ templateId: 'tpl' });
    const fire = (type: string, x: number) => toast.el.dispatchEvent(new MouseEvent(type, { clientX: x, bubbles: true }));

    fire('pointerdown', 0);
    fire('pointermove', 20);
    fire('pointerup', 20);
    expect(toast.el.classList.contains('kt-toast-dismissing')).toBe(false);
    fire('pointerdown', 0);
    fire('pointermove', 150);
    fire('pointerup', 150);
    expect(toast.el.classList.contains('kt-toast-dismissing')).toBe(true);
  });

  it('dismissAll removes every toast and the container', () => {
    new KtToast({ templateId: 'tpl' });
    new KtToast({ templateId: 'tpl' });
    KtToast.dismissAll();
    expect(document.getElementById('toast-container')).toBeNull();
    KtToast.dismissAll();
  });

  it('ignores drags that start on a button or without a pointerdown, and swallows the click after a drag', () => {
    const toast = new KtToast({ templateId: 'tpl' });
    const btn = document.createElement('button');

    toast.el.append(btn);
    const fire = (el: Element, type: string, x: number) => el.dispatchEvent(new MouseEvent(type, { clientX: x, bubbles: true, cancelable: true }));

    fire(toast.el, 'pointermove', 50);
    fire(toast.el, 'pointerup', 50);
    fire(btn, 'pointerdown', 0);
    fire(toast.el, 'pointermove', 90);
    expect(toast.el.style.transform).toBe('');
    fire(toast.el, 'pointerdown', 0);
    fire(toast.el, 'pointermove', 30);
    expect(toast.el.style.transform).toBe('translateX(30px)');
    fire(toast.el, 'pointerup', 30);
    expect(toast.el.style.transform).toBe('');
    const onClick = vi.fn();

    toast.el.addEventListener('click', onClick);
    fire(toast.el, 'click', 30);
    expect(onClick).not.toHaveBeenCalled();
    fire(toast.el, 'click', 30);
    expect(onClick).toHaveBeenCalledOnce();
  });
});
