import { SoundNames } from '@app/engine/audio/sounds';
import { t7e } from '@app/engine/locales/keys';
import { ServiceLocator } from '../core/service-locator';
import { html } from '../utils/development/formatter';
import { escapeHtml } from '../utils/escape-html';
import { DraggableModal } from './draggable-modal';

interface ConfirmModalOptions {
  title?: string;
  /** Plain text, rendered with textContent: callers pass raw values (names, labels) unescaped. */
  message?: string;
  /**
   * Trusted markup for the message (lists, emphasis); overrides `message`. The caller owns
   * escaping: every external value (catalog, API, URL, user input) goes through escapeHtml first.
   */
  messageHtml?: string;
  confirmText?: string;
  cancelText?: string;
  confirmButtonClass?: string;
  isDestructive?: boolean;
}

export class ModalConfirm extends DraggableModal {
  private static readonly id = 'modal-confirm';
  private static instance_: ModalConfirm | null = null;

  private onConfirm: (() => void) | null = null;
  private options: ConfirmModalOptions = {};
  /** Bound once so close() can actually remove the listener added by open(). */
  private readonly keyDownHandler_ = (event: KeyboardEvent): void => this.handleKeyDown(event);

  private constructor() {
    if (ModalConfirm.instance_) {
      throw new Error('Use getInstance() instead of new.');
    }

    super(ModalConfirm.id, {
      title: t7e('modalConfirm.confirmAction'),
      width: '400px',
    });
  }

  static getInstance(): ModalConfirm {
    this.instance_ ??= new ModalConfirm();

    return this.instance_;
  }

  /** The title is plain text; the base class writes this string into HTML. */
  protected override getBoxTitleHtml(): string {
    return escapeHtml(this.title);
  }

  protected getModalContentHtml(): string {
    const { confirmText = t7e('modalConfirm.yes'), cancelText = t7e('modalConfirm.no'), isDestructive = false } = this.options;
    const message = this.options.messageHtml ?? escapeHtml(this.options.message ?? t7e('modalConfirm.defaultMessage'));

    return html`
      <div class="confirm-modal">
        <div class="confirm-modal__content">
          <p class="confirm-modal__message">${message}</p>
        </div>

        <div class="confirm-modal__actions">
          <button
            id="confirm-action-btn"
            type="button"
            class="confirm-modal__btn ${isDestructive ? 'confirm-modal__btn--destructive' : 'confirm-modal__btn--primary'}"
          >
            ${escapeHtml(confirmText)}
          </button>

          <button
            id="cancel-action-btn"
            type="button"
            class="confirm-modal__btn confirm-modal__btn--secondary"
          >
            ${escapeHtml(cancelText)}
          </button>
        </div>
      </div>
    `;
  }

  protected onOpen(): void {
    super.onOpen();
    this.initializeEventListeners();
  }

  protected override getInitialFocusElement_(): HTMLElement | null {
    return this.getElement('cancel-action-btn');
  }

  private initializeEventListeners(): void {
    const confirmButton = this.getElement('confirm-action-btn') as HTMLButtonElement;
    const cancelButton = this.getElement('cancel-action-btn') as HTMLButtonElement;

    if (cancelButton) {
      cancelButton.addEventListener('click', () => this.handleCancel());
    }

    if (confirmButton) {
      confirmButton.addEventListener('click', () => this.handleConfirm());
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.boxEl?.isConnected && this.boxEl.style.display !== 'none') {
      // Escape belongs to the confirm while it is up, not to menus or overlays underneath it.
      event.preventDefault();
      event.stopImmediatePropagation();
      this.handleCancel();
    }
  }

  /**
   * The DOM is only built on the first open, so every later open has to write
   * the caller's wording into it. Without this a logout confirm shown after a
   * "Overwrite saved search?" confirm kept the overwrite wording while its
   * button ran the logout callback.
   */
  private renderOptions_(): void {
    const { title = '', message = '', messageHtml, confirmText = '', cancelText = '', isDestructive = false } = this.options;
    const titleEl = this.boxEl?.querySelector('.draggable-box__title h3');
    const messageEl = this.boxEl?.querySelector('.confirm-modal__message');
    const confirmButton = this.getElement('confirm-action-btn');
    const cancelButton = this.getElement('cancel-action-btn');

    if (titleEl) {
      titleEl.textContent = title;
    }
    if (messageEl) {
      if (messageHtml === undefined) {
        messageEl.textContent = message;
      } else {
        messageEl.innerHTML = messageHtml;
      }
    }
    if (confirmButton) {
      confirmButton.textContent = confirmText;
      confirmButton.classList.toggle('confirm-modal__btn--destructive', isDestructive);
      confirmButton.classList.toggle('confirm-modal__btn--primary', !isDestructive);
    }
    if (cancelButton) {
      cancelButton.textContent = cancelText;
    }
  }

  private handleCancel(): void {
    ServiceLocator.getSoundManager()?.play(SoundNames.CLICK);
    this.close();
  }

  private handleConfirm(): void {
    ServiceLocator.getSoundManager()?.play(SoundNames.BUTTON_CLICK);

    if (this.onConfirm) {
      this.onConfirm();
    }

    this.close();
  }

  private getElement(id: string): HTMLElement | null {
    return this.boxEl?.querySelector(`#${id}`) || null;
  }

  /**
   * Opens the confirmation modal with custom options
   */
  open(onConfirm: () => void, options?: ConfirmModalOptions): void {
    this.onConfirm = onConfirm;
    this.options = {
      title: t7e('modalConfirm.defaultTitle'),
      message: t7e('modalConfirm.defaultMessage'),
      confirmText: t7e('modalConfirm.yes'),
      cancelText: t7e('modalConfirm.no'),
      isDestructive: false,
      ...options,
    };

    this.title = this.options.title ?? '';

    super.open();
    this.renderOptions_();

    // Capture phase so the confirm handles Escape before anything underneath it.
    document.removeEventListener('keydown', this.keyDownHandler_, true);
    document.addEventListener('keydown', this.keyDownHandler_, true);
  }

  /**
   * Convenience method for logout confirmation
   */
  openLogoutConfirm(onConfirm: () => void): void {
    this.open(onConfirm, {
      title: t7e('modalConfirm.logoutTitle'),
      message: t7e('modalConfirm.logoutMessage'),
      confirmText: t7e('modalConfirm.logout'),
      cancelText: t7e('modalConfirm.cancel'),
      isDestructive: true,
    });
  }

  /**
   * Convenience method for delete confirmation.
   *
   * @param itemName The item's own name (user data or a proper noun), quoted into the
   * localized message. Pass `{ message }` instead for a fully localized custom message.
   */
  openDeleteConfirm(onConfirm: () => void, itemName?: string | { message: string }): void {
    let message: string;

    if (typeof itemName === 'object') {
      message = itemName.message;
    } else if (itemName) {
      message = t7e('modalConfirm.deleteNamedMessage').replace('{name}', itemName);
    } else {
      message = t7e('modalConfirm.deleteMessage');
    }

    this.open(onConfirm, {
      title: t7e('modalConfirm.deleteTitle'),
      message,
      confirmText: t7e('modalConfirm.delete'),
      cancelText: t7e('modalConfirm.cancel'),
      isDestructive: true,
    });
  }

  /**
   * Convenience method for clearing data confirmation.
   *
   * @param target Prefer `{ message }` with a fully localized message: a bare noun string
   * (legacy) is dropped into "clear all {dataType}", which only reads correctly in English.
   * Omit it for the generic "clear all data" message.
   */
  openClearConfirm(onConfirm: () => void, target?: string | { message: string }): void {
    let message: string;

    if (typeof target === 'object') {
      message = target.message;
    } else if (target) {
      message = t7e('modalConfirm.clearTypedMessage').replace('{dataType}', target);
    } else {
      message = t7e('modalConfirm.clearMessage');
    }

    this.open(onConfirm, {
      title: t7e('modalConfirm.clearTitle'),
      message,
      confirmText: t7e('modalConfirm.clear'),
      cancelText: t7e('modalConfirm.cancel'),
      isDestructive: true,
    });
  }

  close(): void {
    document.removeEventListener('keydown', this.keyDownHandler_, true);

    super.close();

    // Reset state
    this.onConfirm = null;
    this.options = {};
  }
}
