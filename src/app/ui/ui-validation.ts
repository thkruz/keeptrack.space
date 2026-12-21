import { getEl } from '../../engine/utils/get-el';

/**
 * App-owned field limits. Plugin forms bind their own limits (the Edit Satellite form does so in its plugin).
 */
export abstract class UiValidation {
  static initUiValidation() {
    UiValidation.bindManualSensorFields_();
  }

  private static bindManualSensorFields_() {
    getEl('ms-lat', true)?.addEventListener('keyup', UiValidation.msLat90_);
    getEl('ms-lon', true)?.addEventListener('keyup', UiValidation.msLon180_);
  }

  private static msLat90_(): void {
    if (Number.parseInt((<HTMLInputElement>getEl('ms-lat')).value) < -90) {
      (<HTMLInputElement>getEl('ms-lat')).value = '-90.000';
    }
    if (Number.parseInt((<HTMLInputElement>getEl('ms-lat')).value) > 90) {
      (<HTMLInputElement>getEl('ms-lat')).value = '90.000';
    }
  }

  private static msLon180_(): void {
    if (Number.parseInt((<HTMLInputElement>getEl('ms-lon')).value) < -180) {
      (<HTMLInputElement>getEl('ms-lon')).value = '-180.000';
    }
    if (Number.parseInt((<HTMLInputElement>getEl('ms-lon')).value) > 180) {
      (<HTMLInputElement>getEl('ms-lon')).value = '180.000';
    }
  }
}
