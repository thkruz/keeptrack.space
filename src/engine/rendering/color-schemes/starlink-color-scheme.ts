/* eslint-disable complexity */

import { CameraType } from '@app/engine/camera/camera-type';
import { settingsManager } from '@app/engine/core/engine-settings';
import { ColorInformation, Pickable, rgbaArray } from '@app/engine/core/interfaces';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { t7e } from '@app/engine/locales/keys';
import { MissileObject } from '@app/engine/objects/MissileObject';
import { html } from '@app/engine/utils/development/formatter';
import { BaseObject, PayloadStatus, Satellite, SpaceObjectType } from '@ootk/src/main';
import { ColorScheme } from './color-scheme';
import { legendLabel } from './legend-label';
export class StarlinkColorScheme extends ColorScheme {
  readonly label = t7e('colorSchemes.StarlinkColorScheme.label' as Parameters<typeof t7e>[0]);
  readonly id = 'StarlinkColorScheme';
  static readonly id = 'StarlinkColorScheme';

  static readonly uniqueObjectTypeFlags = {
    starlinkOperational: true,
    starlinkOther: true,
    starlinkNot: true,
  };

  static readonly uniqueColorTheme = {
    starlinkOperational: [0.0, 0.8, 0.0, 0.8] as rgbaArray,
    starlinkOther: [0.8, 0.8, 0.0, 0.8] as rgbaArray,
    starlinkNot: [0.8, 0.0, 0.0, 1.0] as rgbaArray,
  };

  constructor() {
    super(StarlinkColorScheme.uniqueColorTheme);
    this.objectTypeFlags = {
      ...this.objectTypeFlags,
      ...StarlinkColorScheme.uniqueObjectTypeFlags,
    };
  }

  update(obj: BaseObject): ColorInformation {
    const checkFacility = this.checkFacility_(obj);

    if (checkFacility) {
      return checkFacility;
    }

    if (obj.isMarker()) {
      return this.getMarkerColor_();
    }

    if (obj.isSensor() && (this.objectTypeFlags.sensor === false || ServiceLocator.getMainCamera().cameraType === CameraType.PLANETARIUM)) {
      return {
        color: this.colorTheme.deselected,
        pickable: Pickable.No,
      };
    }
    if (obj.isSensor()) {
      return {
        color: this.colorTheme.sensor,
        pickable: Pickable.Yes,
      };
    }

    if (obj.isMissile()) {
      return this.missileColor_(obj as MissileObject);
    }

    if (obj.type === SpaceObjectType.PAYLOAD) {
      if (!settingsManager.isShowPayloads) {
        return {
          color: this.colorTheme.deselected,
          pickable: Pickable.No,
        };
      }
    } else if (obj.type === SpaceObjectType.ROCKET_BODY) {
      if (!settingsManager.isShowRocketBodies) {
        return {
          color: this.colorTheme.deselected,
          pickable: Pickable.No,
        };
      }
    } else if (obj.type === SpaceObjectType.DEBRIS) {
      if (!settingsManager.isShowDebris) {
        return {
          color: this.colorTheme.deselected,
          pickable: Pickable.No,
        };
      }
    }

    if (obj.name.toLocaleLowerCase().startsWith('starlink') && obj.type === SpaceObjectType.PAYLOAD) {
      if ((obj as Satellite).status === PayloadStatus.OPERATIONAL) {
        if (this.objectTypeFlags.starlinkOperational === false) {
          return {
            color: this.colorTheme.deselected,
            pickable: Pickable.No,
          };
        }

        return {
          color: this.colorTheme.starlinkOperational,
          pickable: Pickable.Yes,
        };
      }

      if ((obj as Satellite).status !== PayloadStatus.OPERATIONAL) {
        if (this.objectTypeFlags.starlinkOther === false) {
          return {
            color: this.colorTheme.deselected,
            pickable: Pickable.No,
          };
        }

        return {
          color: this.colorTheme.starlinkOther,
          pickable: Pickable.Yes,
        };
      }
    }

    if (this.objectTypeFlags.starlinkNot === false) {
      return {
        color: this.colorTheme.deselected,
        pickable: Pickable.No,
      };
    }

    return {
      color: this.colorTheme.starlinkNot,
      pickable: Pickable.Yes,
    };
  }

  static get layersHtml(): string {
    return html`
  <ul id="layers-list-starlink">
    <li>
      <div class="Square-Box layers-starlinkOperational-box"></div>
      ${legendLabel('operationalStarlink')}
    </li>
    <li>
      <div class="Square-Box layers-starlinkOther-box"></div>
      ${legendLabel('otherStarlink')}
    </li>
    <li>
      <div class="Square-Box layers-starlinkNot-box"></div>
      ${legendLabel('notStarlink')}
    </li>
  </ul>
  `.trim();
  }
}
