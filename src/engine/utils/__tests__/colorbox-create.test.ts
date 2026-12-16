import { createColorbox } from '@app/engine/utils/colorbox';
import { errorManagerInstance } from '@app/engine/utils/errorManager';
import { KeepTrack } from '@app/keeptrack';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('createColorbox', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    root.remove();
    vi.restoreAllMocks();
  });

  it('builds the container, header, hint, iframe and image inside the container root', () => {
    KeepTrack.getInstance().containerRoot = root;
    createColorbox();

    const box = root.querySelector('#colorbox-div');

    expect(box).not.toBeNull();
    expect(box?.querySelector('#colorbox-container #colorbox-header #colorbox-title')?.textContent).toBe('');
    expect((root.querySelector('#colorbox-hint') as HTMLElement).style.display).toBe('none');
    expect(box?.querySelector('#colorbox-open-button')?.getAttribute('aria-label')).toBeTruthy();
    expect(box?.querySelector('#colorbox-iframe')?.tagName).toBe('IFRAME');
    expect((root.querySelector('#colorbox-img') as HTMLElement).style.objectFit).toBe('cover');
  });

  it('warns and builds nothing when there is no container root', () => {
    const warn = vi.spyOn(errorManagerInstance, 'warn').mockImplementation(() => undefined);

    KeepTrack.getInstance().containerRoot = null as never;
    createColorbox();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(document.getElementById('colorbox-div')).toBeNull();
  });

  it('the new-tab button opens the iframe source only when it has one', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    KeepTrack.getInstance().containerRoot = root;
    createColorbox();
    const button = root.querySelector('#colorbox-open-button') as HTMLButtonElement;
    const iframe = root.querySelector('#colorbox-iframe') as HTMLIFrameElement;

    button.click();
    expect(open).not.toHaveBeenCalled();

    iframe.src = 'https://example.com/page';
    button.click();
    expect(open).toHaveBeenCalledWith('https://example.com/page', '_blank', 'noopener,noreferrer');
  });
});
