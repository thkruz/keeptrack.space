import {
  Classification,
  type ClassificationString,
  EventBus,
  EventBusEvent,
  errorManagerInstance,
  getContainerRoot,
  getEl,
  html,
  KeepTrackPlugin,
  settingsManager,
} from '@keeptrack/plugin-api';

export class ClassificationBar extends KeepTrackPlugin {
  protected override readonly ownedElementIds_ = ['classification-container', 'classification-string'];

  readonly id = 'ClassificationBar';
  dependencies_ = [];
  private classificationString_: ClassificationString;
  private isClassificationContainerLoaded_ = false;
  private isExpanded_ = false;

  private readonly containerDomId = 'classification-container';
  private readonly textStringDomId = 'classification-string';
  private readonly containerHeight = 20;

  init(): void {
    super.init();
    this.classificationString_ = settingsManager.classificationStr ?? '';
  }

  updateString(classificationString: ClassificationString = this.classificationString_, backgroundColor = '#ffffff', color = '#000000'): void {
    if (!this.isClassificationContainerLoaded_) {
      this.createContainer_();
    }

    if (classificationString === '') {
      getEl(this.containerDomId)!.style.display = 'none';
      this.updateTopMenuHeight_(false);
    } else {
      getEl(this.containerDomId)!.style.display = 'flex';
      this.updateTopMenuHeight_(true);
    }

    const textStringDom = getEl(this.textStringDomId);
    const classificationContainerDom = getEl(this.containerDomId);

    if (!textStringDom || !classificationContainerDom) {
      return;
    }

    textStringDom.textContent = classificationString;
    classificationContainerDom.style.fontWeight = '500';

    if (Classification.isValidClassification(classificationString)) {
      const colors = Classification.getColors(classificationString);

      backgroundColor = colors.backgroundColor;
      color = colors.color;
    }

    classificationContainerDom.style.backgroundColor = backgroundColor;
    classificationContainerDom.style.color = color;

    this.classificationString_ = classificationString;
  }

  addHtml(): void {
    super.addHtml();

    EventBus.getInstance().on(EventBusEvent.uiManagerInit, this.uiManagerInit_.bind(this));
  }

  private createContainer_(): void {
    const node = document.createElement('div');

    node.innerHTML = html`<span id="${this.textStringDomId}"></span>`;
    node.id = this.containerDomId;
    node.style.cssText = `
      height: ${this.containerHeight}px;
      display: flex;
      align-items: center;
      font-family: monospace;
      justify-content: center;
      `;

    const navEl = getContainerRoot().querySelector('nav');

    if (navEl) {
      navEl.insertBefore(node, navEl.firstChild);
    } else {
      getContainerRoot().insertBefore(node, getContainerRoot().firstChild);
    }

    this.isClassificationContainerLoaded_ = true;
  }

  private uiManagerInit_(): void {
    if (settingsManager.classificationStr !== '') {
      this.createContainer_();
      this.updateString();
    } else {
      errorManagerInstance.debug('Classification string is empty so not loading classification bar');
    }
  }

  private updateTopMenuHeight_(isExpanded: boolean): void {
    if (this.isExpanded_ === isExpanded) {
      return;
    }

    document.documentElement.style.setProperty('--classification-bar-height', `${isExpanded ? this.containerHeight : -this.containerHeight}px`);

    this.isExpanded_ = isExpanded;
  }
}

export const classificationBarPlugin = new ClassificationBar();
