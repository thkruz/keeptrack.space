import type { SkyCardCredit } from './sky-card';

export interface BodyMap {
  /** Key of a remark on what the map does and does not show. */
  noteKey?: 'mapEnhancedColor' | 'mapUnseenSouth' | 'mapTitan';
  credits: readonly SkyCardCredit[];
}

const PUBLIC_DOMAIN = { license: 'Public domain', licenseUrl: null };
const NASA_DATA = { license: 'NASA open data', licenseUrl: 'https://science.data.nasa.gov/about/license' };
const CC_BY = { license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
const USGS = 'https://astrogeology.usgs.gov/search/map/';
const NEW_HORIZONS: SkyCardCredit = {
  text: 'NASA / JHUAPL / SwRI / LPI, New Horizons',
  url: 'https://doi.org/10.26007/qc8b-6p65',
  ...NASA_DATA,
};
const dawn = (page: string): SkyCardCredit => ({
  text: 'NASA / JPL-Caltech / UCLA / MPS / DLR / IDA, Dawn',
  url: `https://sbn.psi.edu/pds/resource/dawn/${page}.html`,
  ...NASA_DATA,
});

/** Who made the maps that the bodies are drawn with. Titan's have a license that requires this. */
export const BODY_MAPS: Readonly<Record<string, BodyMap | undefined>> = {
  Mercury: {
    noteKey: 'mapEnhancedColor',
    credits: [{ text: 'MESSENGER Team / Arizona State University / USGS', url: `${USGS}mercury_messenger_mdis_global_color_mosaic_665m`, ...PUBLIC_DOMAIN }],
  },
  Moon: { credits: [{ text: "NASA's Scientific Visualization Studio, LROC, LOLA", url: 'https://science.nasa.gov/svs/cgi-moon-kit/', ...PUBLIC_DOMAIN }] },
  Mars: { credits: [{ text: 'NASA Ames / USGS, Viking and MOLA', url: `${USGS}mars_viking_colorized_global_mosaic_232m`, ...PUBLIC_DOMAIN }] },
  Phobos: { credits: [{ text: 'ESA / DLR / FU Berlin / USGS, Mars Express and Viking', url: `${USGS}phobos_mars_express_src_global_mosaic_12m`, ...PUBLIC_DOMAIN }] },
  Ceres: { credits: [dawn('dwnvfcmosaics')] },
  Vesta: { credits: [dawn('dwncfcmosaics')] },
  Enceladus: { credits: [{ text: 'NASA / JPL-Caltech / SSI / USGS, Cassini', url: `${USGS}enceladus_cassini_global_mosaic_110m`, ...PUBLIC_DOMAIN }] },
  Titan: {
    noteKey: 'mapTitan',
    credits: [
      { text: 'Lopes et al. (2020), data by A. Schoenfeld', url: 'https://doi.org/10.17632/f6jrtyfp66.2', ...CC_BY },
      { text: 'Lucas et al. (2014), Cassini RADAR', url: 'https://doi.org/10.5281/zenodo.528545', ...CC_BY },
    ],
  },
  Pluto: { noteKey: 'mapUnseenSouth', credits: [NEW_HORIZONS] },
  Charon: { noteKey: 'mapUnseenSouth', credits: [NEW_HORIZONS] },
};
