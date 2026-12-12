import { ServiceLocator } from '@app/engine/core/service-locator';
import { getEl } from '@app/engine/utils/get-el';
import { CatalogManagementPlugin } from '@app/plugins/catalog-management/catalog-management';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

const dragEvent = (props: Record<string, unknown>) => Object.assign(new Event('x', { cancelable: true }), props) as unknown as DragEvent;
const file = (name: string) => ({ name }) as File;

describe('CatalogManagementPlugin drag and drop handlers', () => {
  let plugin: CatalogManagementPlugin;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => plugin as any;
  let dropzone: HTMLElement;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    plugin = new CatalogManagementPlugin();
    websiteInit(plugin);
    p().isMenuButtonActive = true;
    dropzone = getEl('cm-dropzone')!;
    dropzone.classList.remove('visible');
    p().docDragEnterCount_ = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('onDocDragEnter_', () => {
    it('ignores drags that carry no files', () => {
      const e = dragEvent({ dataTransfer: { types: ['text/plain'] } });

      p().onDocDragEnter_(dropzone, e);

      expect(e.defaultPrevented).toBe(false);
      expect(p().docDragEnterCount_).toBe(0);
      expect(dropzone.classList.contains('visible')).toBe(false);
    });

    it('counts a file drag, prevents default and shows the dropzone while the menu is open', () => {
      const e = dragEvent({ dataTransfer: { types: ['Files'] } });

      p().onDocDragEnter_(dropzone, e);

      expect(e.defaultPrevented).toBe(true);
      expect(p().docDragEnterCount_).toBe(1);
      expect(dropzone.classList.contains('visible')).toBe(true);
    });

    it('counts a file drag but keeps the dropzone hidden while the menu is closed', () => {
      p().isMenuButtonActive = false;

      p().onDocDragEnter_(dropzone, dragEvent({ dataTransfer: { types: ['Files'] } }));

      expect(p().docDragEnterCount_).toBe(1);
      expect(dropzone.classList.contains('visible')).toBe(false);
    });
  });

  describe('onDocDragLeave_', () => {
    beforeEach(() => {
      dropzone.classList.add('visible');
    });

    it('hides the dropzone and resets the count when the pointer leaves the window', () => {
      p().docDragEnterCount_ = 3;
      const e = dragEvent({ clientX: 0, clientY: 0 });

      p().onDocDragLeave_(e);

      expect(e.defaultPrevented).toBe(true);
      expect(p().docDragEnterCount_).toBe(0);
      expect(dropzone.classList.contains('visible')).toBe(false);
    });

    it('keeps the dropzone while nested enters remain', () => {
      p().docDragEnterCount_ = 2;

      p().onDocDragLeave_(dragEvent({ clientX: 50, clientY: 60 }));

      expect(p().docDragEnterCount_).toBe(1);
      expect(dropzone.classList.contains('visible')).toBe(true);
    });

    it('hides the dropzone when the last nested enter is left', () => {
      p().docDragEnterCount_ = 1;

      p().onDocDragLeave_(dragEvent({ clientX: 50, clientY: 60 }));

      expect(p().docDragEnterCount_).toBe(0);
      expect(dropzone.classList.contains('visible')).toBe(false);
    });
  });

  describe('onDropzoneDrop_', () => {
    let importFile: ReturnType<typeof vi.spyOn>;
    let toast: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      importFile = vi.spyOn(p(), 'handleImportFile_').mockImplementation(() => undefined);
      toast = vi.fn();
      vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
      dropzone.classList.add('visible');
      p().docDragEnterCount_ = 2;
    });

    it('stops the event, resets the drag state and imports nothing for an empty drop', () => {
      const e = dragEvent({ dataTransfer: { files: [] } });
      const stop = vi.spyOn(e, 'stopPropagation');

      p().onDropzoneDrop_(e);

      expect(e.defaultPrevented).toBe(true);
      expect(stop).toHaveBeenCalledTimes(1);
      expect(p().docDragEnterCount_).toBe(0);
      expect(dropzone.classList.contains('visible')).toBe(false);
      expect(importFile).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    });

    it('ignores a drop with no dataTransfer', () => {
      p().onDropzoneDrop_(dragEvent({}));

      expect(importFile).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    });

    it('toasts when no dropped file has a supported extension', () => {
      p().onDropzoneDrop_(dragEvent({ dataTransfer: { files: [file('a.png'), file('b.csv')] } }));

      expect(importFile).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledTimes(1);
    });

    it.each(['catalog.tce', 'catalog.txt', 'catalog.tle'])('imports the first supported file (%s)', (name) => {
      const wanted = file(name);

      p().onDropzoneDrop_(dragEvent({ dataTransfer: { files: [file('a.png'), wanted, file('z.tle')] } }));

      expect(importFile).toHaveBeenCalledTimes(1);
      expect(importFile).toHaveBeenCalledWith(wanted);
      expect(toast).not.toHaveBeenCalled();
    });
  });

  describe('initDragAndDrop_ wiring', () => {
    it('routes document and dropzone events to the handlers, and hides the zone on a document drop', () => {
      const enter = vi.spyOn(p(), 'onDocDragEnter_');
      const leave = vi.spyOn(p(), 'onDocDragLeave_');
      const drop = vi.spyOn(p(), 'onDropzoneDrop_').mockImplementation(() => undefined);

      // websiteInit already wired the listeners once; wiring again must still route to the handlers
      p().initDragAndDrop_();
      document.dispatchEvent(Object.assign(new Event('dragenter', { cancelable: true }), { dataTransfer: { types: ['Files'] } }));
      expect(enter).toHaveBeenCalled();
      expect(enter.mock.calls[0][0]).toBe(dropzone);
      document.dispatchEvent(Object.assign(new Event('dragleave', { cancelable: true }), { clientX: 0, clientY: 0 }));
      expect(leave).toHaveBeenCalled();

      dropzone.classList.add('visible');
      p().docDragEnterCount_ = 4;
      document.dispatchEvent(new Event('drop'));
      expect(p().docDragEnterCount_).toBe(0);
      expect(dropzone.classList.contains('visible')).toBe(false);

      dropzone.dispatchEvent(new Event('drop', { cancelable: true }));
      expect(drop).toHaveBeenCalled();

      const over = new Event('dragover', { cancelable: true });

      dropzone.dispatchEvent(over);
      expect(over.defaultPrevented).toBe(true);
    });

    it('does nothing when the dropzone element is missing', () => {
      dropzone.remove();
      const add = vi.spyOn(document, 'addEventListener');

      p().initDragAndDrop_();

      expect(add).not.toHaveBeenCalled();
    });
  });
});
