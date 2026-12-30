import { MenuMode } from '@app/engine/core/interfaces';

/**
 * The drawer's groups, named for what the user is trying to do. The order of the groups and of the
 * plugins inside each one is the order they appear in the drawer.
 *
 * MenuMode stays as it is because external plugins declare it (plugin-api). A plugin that is not
 * listed here lands in the task group its first MenuMode maps to, so nothing can go missing.
 */
export const DRAWER_TASK_GROUPS = {
  'task-find': [
    'WatchlistPlugin',
    'WatchlistOverlay',
    'FilterMenuPlugin',
    'SearchSettingsPlugin',
    'FindSatPlugin',
    'SatConstellations',
    'CountriesMenu',
    'MostTracked',
    'CatalogBrowserPlugin',
    'HistoricCatalogPlugin',
    'TimeMachine',
    'CatalogManagementPlugin',
  ],
  'task-passes': [
    'LookAnglesPlugin',
    'MultiSensorLookAnglesPlugin',
    'BestPassPlugin',
    'PolarPlotPlugin',
    'AccessTimelinePlugin',
    'SensorTimeline',
    'SatelliteTimeline',
    'SiteAccessSearchPlugin',
    'OverflightPlugin',
    'ImagingOpportunities',
    'TipAndCuePlanner',
  ],
  'task-sensors': [
    'SensorListPlugin',
    'SensorInfoPlugin',
    'CustomSensorPlugin',
    'ShortTermFences',
    'DopsPlugin',
    'CoverageAnalysis',
    'AzRangeHeatmap',
    'LinkBudgetPlugin',
    'TransponderChannelData',
  ],
  'task-sky': ['VisibleTonight', 'ObservabilityPlanner', 'EclipseSolarAnalysis', 'LightCurvePlugin', 'OpticalSimulation', 'TransitFinderPlugin', 'StarManagementPlugin'],
  'task-compare': [
    'ObjectComparisonPlugin',
    'TrajectoryComparePlugin',
    'Time2LonPlots',
    'Lat2LonPlots',
    'Inc2LonPlots',
    'Inc2AltPlots',
    'AltIncHeatmap',
    'RicPlot',
    'EciPlot',
    'EcfPlot',
    'NeighborhoodHistoryPlugin',
    'ReportsPlugin',
    'Calculator',
  ],
  'task-approaches': ['Collisions', 'DebrisScreening', 'CloseObjectsPlugin', 'TocaPocaPlugin', 'ProximityOps', 'NeighborhoodWatch', 'CovarianceStatsPlugin'],
  'task-events': [
    'KtocNoticesPlugin',
    'TheSpaceDevLaunchCalendarPlugin',
    'Reentries',
    'BreakupAnalysis',
    'SatellitePhotos',
    'AuroraPlugin',
    'NaturalEventsPlugin',
    'SeismicActivityPlugin',
    'SantaTrackerPlugin',
  ],
  'task-build': [
    'CreateSat',
    'EditSat',
    'NewLaunch',
    'ManeuverPlugin',
    'Breakup',
    'MissileSimulatorPlugin',
    'SatelliteInterceptor',
    'InitialOrbitDeterminationPlugin',
    'OemReaderPlugin',
    'StkFileHandler',
    'ObservationReaderPlugin',
  ],
  'task-view': ['ColorMenu', 'SymbologyPlugin', 'StereoMap', 'MultiView', 'PlanetsMenuPlugin', 'DeepSpaceMissionsPlugin', 'SatelliteFov', 'DrawLinesPlugin'],
  'task-share': ['Screenshot', 'PhotoMode', 'ScreenRecorder', 'VideoDirectorPlugin', 'ShareMenuPlugin', 'ScenarioManagementMenu', 'OfflineBundle'],
  'task-settings': ['SettingsMenuPlugin', 'GraphicsMenuPlugin', 'ColorSchemeEditorPlugin', 'ShortcutEditor'],
  'task-other': [],
} as const satisfies Record<string, readonly string[]>;

export type DrawerTaskGroupKey = keyof typeof DRAWER_TASK_GROUPS;

/** Where a plugin with no entry above goes, by its first MenuMode. */
const MODE_FALLBACK_: Partial<Record<MenuMode, DrawerTaskGroupKey>> = {
  [MenuMode.CATALOG]: 'task-find',
  [MenuMode.SENSORS]: 'task-sensors',
  [MenuMode.EVENTS]: 'task-events',
  [MenuMode.CREATE]: 'task-build',
  [MenuMode.ANALYSIS]: 'task-compare',
  [MenuMode.CONJUNCTIONS]: 'task-approaches',
  [MenuMode.DISPLAY]: 'task-view',
  [MenuMode.SETTINGS]: 'task-settings',
};

interface TaskPlacement {
  readonly group: DrawerTaskGroupKey;
  readonly rank: number;
}

const PLACEMENTS_: ReadonlyMap<string, TaskPlacement> = new Map(
  Object.entries(DRAWER_TASK_GROUPS).flatMap(([group, ids]) => ids.map((id, rank): [string, TaskPlacement] => [id, { group: group as DrawerTaskGroupKey, rank }]))
);

/** Task group and position for a plugin. Unlisted plugins sort after the listed ones in their group. */
export function drawerTaskPlacement(pluginId: string, menuModes: readonly MenuMode[]): TaskPlacement {
  const listed = PLACEMENTS_.get(pluginId);

  if (listed) {
    return listed;
  }

  const mode = menuModes.find((m) => m !== MenuMode.ALL) ?? MenuMode.CATALOG;

  return { group: MODE_FALLBACK_[mode] ?? 'task-other', rank: Number.MAX_SAFE_INTEGER };
}
