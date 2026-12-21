import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { PluginManagerPlugin } from '@app/plugins/plugin-manager/plugin-manager';
import { externalPluginMeta } from '@app/plugins/plugin-manifest.external.generated';
import { settingsManager } from '@app/settings/settings';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPlugin = any;

describe('PluginManagerPlugin gates x7', () => {
  let plugin: PluginManagerPlugin;
  const p = (): AnyPlugin => plugin;
  const meta = externalPluginMeta as Record<string, unknown>;
  const toast = vi.fn();

  beforeEach(() => {
    setupStandardEnvironment();
    settingsManager.plugins.PluginManagerPlugin = { enabled: true };
    plugin = new PluginManagerPlugin();
    plugin.init();
    EventBus.getInstance().emit(EventBusEvent.uiManagerInit);
    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
    toast.mockReset();
    vi.spyOn(ServiceLocator, 'getUiManager').mockReturnValue({ toast } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete meta.GatesX7Ext;
    delete meta.GatesX7Ext2;
  });

  describe('buildExternalRow_', () => {
    it('renders a compatible plugin with a source link and its version', () => {
      meta.GatesX7Ext = { packageName: 'Kt-Plugin-X7', version: '1.2.3', compatible: true, repoUrl: 'https://example.invalid/x7' };
      const html = p().buildExternalRow_('GatesX7Ext') as string;

      expect(html).toContain('pm-badge-ok');
      expect(html).not.toContain('pm-badge-warn');
      expect(html).toContain('v1.2.3');
      expect(html).toContain('href="https://example.invalid/x7"');
      expect(html).toContain('data-plugin-name="gatesx7ext kt-plugin-x7"');
      expect(html).toContain('id="pm-toggle-GatesX7Ext"');
    });

    it('renders an incompatible plugin without a source link', () => {
      meta.GatesX7Ext2 = { packageName: 'other', version: '0.1.0', compatible: false };
      const html = p().buildExternalRow_('GatesX7Ext2') as string;

      expect(html).toContain('pm-badge-warn');
      expect(html).not.toContain('pm-badge-ok');
      expect(html).not.toContain('pm-repo-link');
    });

    it('checks the toggle only when the plugin is enabled', () => {
      meta.GatesX7Ext = { packageName: 'p', version: '1', compatible: true };
      vi.spyOn(p(), 'isEnabled_').mockReturnValue(true);
      expect(p().buildExternalRow_('GatesX7Ext')).toContain('checked');
      p().isEnabled_.mockReturnValue(false);
      expect(p().buildExternalRow_('GatesX7Ext')).not.toContain('checked');
    });
  });

  describe('buildRegistryCard_', () => {
    const entry = {
      name: 'n',
      displayName: 'Display <b>',
      repository: 'owner/repo"x',
      configKey: 'GatesX7Ext',
      author: 'Au<th>',
      description: 'Desc & more',
      tags: ['a', 'b<'],
      engine: '>=1',
    };

    it('escapes content and renders an install button for a new plugin', () => {
      p().installerAvailable_ = true;
      const html = p().buildRegistryCard_(entry) as string;

      expect(html).toContain('Display &lt;b&gt;');
      expect(html).toContain('Au&lt;th&gt;');
      expect(html).toContain('Desc &amp; more');
      expect(html).toContain('<span class="pm-tag">b&lt;</span>');
      expect(html).toContain('data-install-repo="owner/repo&quot;x"');
      expect(html).not.toContain('disabled');
    });

    it('renders a disabled button for an installed plugin', () => {
      meta.GatesX7Ext = { packageName: 'p', version: '1', compatible: true };
      const html = p().buildRegistryCard_(entry) as string;

      expect(html).toContain('disabled');
      expect(html).not.toContain('data-install-repo');
    });

    it('falls back to the name and omits the author and tags when absent', () => {
      const html = p().buildRegistryCard_({ name: 'plain', repository: 'r', configKey: 'GatesX7Ext2' }) as string;

      expect(html).toContain('>plain<');
      expect(html).not.toContain('pm-card-author');
      expect(html).not.toContain('pm-tag');
    });

    it('uses a different button label when the installer is unavailable', () => {
      const e = { name: 'plain', repository: 'r', configKey: 'GatesX7Ext2' };

      p().installerAvailable_ = true;
      const withInstaller = p().buildRegistryCard_(e) as string;

      p().installerAvailable_ = false;
      const without = p().buildRegistryCard_(e) as string;

      expect(withInstaller).not.toBe(without);
    });
  });

  describe('loadRegistry_', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
      fetchMock.mockReset();
      vi.stubGlobal('fetch', fetchMock);
      document.getElementById('pm-browse-content')!.innerHTML = '';
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const respond = (data: unknown) =>
      fetchMock.mockImplementation((url: string) => Promise.resolve(url.includes('__plugin/status') ? { ok: true } : { ok: true, json: () => Promise.resolve(data) }));

    it('shows the empty message for a registry with no plugins', async () => {
      respond({});
      await p().loadRegistry_();
      expect(document.getElementById('pm-browse-content')!.innerHTML).toContain('pm-empty');
      expect(p().installerAvailable_).toBe(true);
    });

    it('renders a card per plugin and wires install buttons to installFromRegistry_', async () => {
      respond({
        plugins: [
          { name: 'a', repository: 'o/a', configKey: 'GatesX7Ext' },
          { name: 'b', repository: 'o/b', configKey: 'GatesX7Ext2' },
        ],
      });
      const install = vi.spyOn(p(), 'installFromRegistry_').mockResolvedValue(undefined);

      await p().loadRegistry_();
      const container = document.getElementById('pm-browse-content')!;

      expect(container.querySelectorAll('.pm-card')).toHaveLength(2);
      container.querySelectorAll<HTMLButtonElement>('[data-install-repo]')[1].click();
      expect(install).toHaveBeenCalledTimes(1);
      expect(install.mock.calls[0][0]).toBe('o/b');
    });

    it('uses the install directory as the registry base', async () => {
      respond({ plugins: [] });
      (globalThis as AnyPlugin).settingsManager.installDirectory = '/kt/';
      await p().loadRegistry_();
      expect(fetchMock.mock.calls.map((c) => c[0])).toContain('/kt/data/plugins-registry.json');
    });

    it('shows the error message when the registry cannot be fetched, and notes a missing installer', async () => {
      fetchMock.mockRejectedValue(new Error('offline'));
      await p().loadRegistry_();
      expect(p().installerAvailable_).toBe(false);
      expect(document.getElementById('pm-browse-content')!.innerHTML).toContain('pm-empty');
    });
  });

  describe('installFromRegistry_', () => {
    const makeBtn = () => {
      document.body.insertAdjacentHTML('beforeend', '<button id="x7-btn"><span class="kt-action-label">Install</span></button>');

      return document.getElementById('x7-btn') as HTMLButtonElement;
    };

    afterEach(() => {
      document.getElementById('x7-btn')?.remove();
      vi.unstubAllGlobals();
    });

    it('ignores an empty repository', async () => {
      const copy = vi.spyOn(p(), 'copyCommand_').mockImplementation(() => undefined);

      await p().installFromRegistry_('', makeBtn());
      expect(copy).not.toHaveBeenCalled();
    });

    it('copies the CLI command when the installer is unavailable', async () => {
      const copy = vi.spyOn(p(), 'copyCommand_').mockImplementation(() => undefined);

      p().installerAvailable_ = false;
      await p().installFromRegistry_('o/r', makeBtn());
      expect(copy).toHaveBeenCalledWith('npm run plugin -- add o/r');
    });

    it('posts to the installer, disabling the button while it installs, and reports success', async () => {
      const fetchMock = vi.fn().mockResolvedValue({ json: () => Promise.resolve({ ok: true }) });

      vi.stubGlobal('fetch', fetchMock);
      p().installerAvailable_ = true;
      const btn = makeBtn();

      await p().installFromRegistry_('o/r', btn);
      expect(fetchMock.mock.calls[0][0]).toBe('/__plugin/install');
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ repository: 'o/r' });
      expect(btn.disabled).toBe(true);
      expect(toast).toHaveBeenCalledTimes(1);
    });

    it('re-enables the button and toasts the failure when the request throws', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
      p().installerAvailable_ = true;
      const btn = makeBtn();

      await p().installFromRegistry_('o/r', btn);
      expect(btn.disabled).toBe(false);
      expect(toast).toHaveBeenCalledTimes(1);
    });
  });

  describe('applyInstallResult_', () => {
    const makeBtn = () => {
      const btn = document.createElement('button');

      btn.innerHTML = '<span class="kt-action-label">Install</span>';
      btn.disabled = true;

      return btn;
    };

    it('toasts and keeps the button disabled with the installed label on success', () => {
      const btn = makeBtn();

      (PluginManagerPlugin as AnyPlugin).applyInstallResult_(btn, { ok: true });
      expect(btn.disabled).toBe(true);
      expect(btn.querySelector('.kt-action-label')!.textContent).not.toBe('Install');
      expect(toast).toHaveBeenCalledTimes(1);
    });

    it('toasts the server message and re-enables the button on failure', () => {
      const btn = makeBtn();

      (PluginManagerPlugin as AnyPlugin).applyInstallResult_(btn, { ok: false, message: 'git exploded' });
      expect(btn.disabled).toBe(false);
      expect(toast.mock.calls[0][0]).toBe('git exploded');
    });

    it('falls back to a generic failure message', () => {
      (PluginManagerPlugin as AnyPlugin).applyInstallResult_(makeBtn(), { ok: false });
      expect(toast.mock.calls[0][0]).toBeTruthy();
      expect(toast.mock.calls[0][0]).not.toBe('git exploded');
    });

    it('tolerates a button without a label element', () => {
      const btn = document.createElement('button');

      (PluginManagerPlugin as AnyPlugin).applyInstallResult_(btn, { ok: true });
      expect(btn.disabled).toBe(true);
    });
  });

  describe('copyInstallCommand_', () => {
    const writeText = vi.fn();

    beforeEach(() => {
      writeText.mockReset();
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      (document.getElementById((PluginManagerPlugin as AnyPlugin).INSTALL_INPUT_ID) as HTMLInputElement).value = '  https://example.invalid/repo.git  ';
    });

    it('copies the trimmed command and confirms with a toast', async () => {
      writeText.mockResolvedValue(undefined);
      p().copyInstallCommand_();
      await Promise.resolve();
      await Promise.resolve();
      expect(writeText).toHaveBeenCalledWith('npm run plugin -- add https://example.invalid/repo.git');
      expect(toast).toHaveBeenCalledTimes(1);
      expect(toast.mock.calls[0][0]).not.toContain('npm run plugin');
    });

    it('uses a placeholder when the input is empty', () => {
      (document.getElementById((PluginManagerPlugin as AnyPlugin).INSTALL_INPUT_ID) as HTMLInputElement).value = '';
      writeText.mockResolvedValue(undefined);
      p().copyInstallCommand_();
      expect(writeText).toHaveBeenCalledWith('npm run plugin -- add <git-url>');
    });

    it('shows the command itself in a toast when the clipboard is unavailable', async () => {
      writeText.mockRejectedValue(new Error('denied'));
      p().copyInstallCommand_();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(toast.mock.calls[0][0]).toBe('npm run plugin -- add https://example.invalid/repo.git');
    });
  });
});
