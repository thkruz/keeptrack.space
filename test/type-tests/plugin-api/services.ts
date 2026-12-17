/**
 * Compile-time contract of the P9b services (Plugin API 2.0). Checked by `npm run typecheck`; never executed. Each
 * getter returns its service interface; members outside it are type errors, and the manager classes are not exported.
 */
import { keepTrackApi, type SearchService, SoundNames, ToastMsgType, type UiService } from '@keeptrack/plugin-api';
import type { ColorSchemeService, HoverService, LineService, SoundService } from '@keeptrack/plugin-api/rendering';
// @ts-expect-error -- the LineManager class is internal
import { LineManager } from '@keeptrack/plugin-api/rendering';
// @ts-expect-error -- the shared LineManager instance is internal
import { lineManagerInstance } from '@keeptrack/plugin-api/rendering';

const ui: UiService = keepTrackApi.getUiManager();
const search: SearchService = ui.searchManager;
const sound: SoundService | null = keepTrackApi.getSoundManager();
const hover: HoverService = keepTrackApi.getHoverManager();
const lines: LineService = keepTrackApi.getLineManager();
const colors: ColorSchemeService = keepTrackApi.getColorSchemeManager();

ui.toast('x', ToastMsgType.normal);
ui.hideSideMenus();
export const open: boolean = search.isResultsOpen;
sound?.play(SoundNames.CLICK);
export const hovered: number = hover.hoveringSat;
// @ts-expect-error -- clearing every plugin's lines is not a public command
lines.clear();
colors.calculateColorBuffers();

// @ts-expect-error -- the plugin drawer is not part of the UI service (use setDrawerDefaultOpenGroups)
export const drawer = ui.pluginDrawer;
// @ts-expect-error -- the last toast text is UI manager state
export const lastToast = ui.lastToast;
// @ts-expect-error -- the result group is not part of the search service (use getSearchResultIds)
search.getLastResultGroup();
// @ts-expect-error -- read-only: the results dropdown opens through doSearch
search.isResultsOpen = true;
/** Sound may be absent: the getter's result includes null. */
export const soundMayBeNull: null extends ReturnType<typeof keepTrackApi.getSoundManager> ? true : never = true;
// @ts-expect-error -- only play and toggleMute are part of the sound service
export const loaded = sound?.sounds;
// @ts-expect-error -- read-only: hover state is set by the input handlers
hover.hoveringSat = 3;
// @ts-expect-error -- the line list is read-only; add lines with add()
lines.lines.push(lines.lines[0]);
// @ts-expect-error -- GPU attribute state of the line manager is internal
export const attribs = lines.attribs;
// @ts-expect-error -- the colour worker is internal
export const worker = colors.colorCruncher_;
// @ts-expect-error -- read-only: switch schemes with setColorScheme or applyColorScheme
colors.currentColorScheme = colors.currentColorScheme;
// @ts-expect-error -- removed from the public object (no plugin use); first-party code uses /internal
keepTrackApi.getSensorMath();
// @ts-expect-error -- removed from the public object
keepTrackApi.getMeshManager();
// @ts-expect-error -- removed from the public object
keepTrackApi.getSatLabelManager();
// @ts-expect-error -- removed from the public object
keepTrackApi.getViewportManager();

const renderer = keepTrackApi.getRenderer();
// @ts-expect-error -- no WebGL context on the public renderer (first-party draw code uses requireMainGl from /internal)
renderer.gl;
// @ts-expect-error -- no canvas on the public renderer
renderer.domElement;
export const frameMs: number = renderer.dt;
// @ts-expect-error -- the frame loop is the host's (first-party render passes use getHostRenderer from /internal)
renderer.render();
// @ts-expect-error -- read-only
renderer.isCapturing = true;

// Scene (P9d): views and commands, never the scene graph.
const sceneService = keepTrackApi.getScene();
export const sunX: number = sceneService.sun.eci.x;
export const sunPos: number = sceneService.sun.position[0];
export const moonRadius: number | undefined = sceneService.getBody('Moon')?.radiusKm;
export const shift: number = sceneService.worldShift[0];
// @ts-expect-error -- the earth is a first-party graphics hook (/internal), not part of the scene service
sceneService.earth;
// @ts-expect-error -- mesh factories are reached through setFovCone / setFovFrustum / listFovMeshes
sceneService.coneFactory;
// @ts-expect-error -- bodies come back as views through getBody
sceneService.getBodyById('Moon');
// @ts-expect-error -- read-only
sceneService.sun.position[0] = 1;
// @ts-expect-error -- read-only view
sceneService.getBody('Moon')!.zoomFloorRadiusKm = 1;
// @ts-expect-error -- the host frame loop is not a scene member
sceneService.update(new Date());

export const unused = [LineManager, lineManagerInstance];
