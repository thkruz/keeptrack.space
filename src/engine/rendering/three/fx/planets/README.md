# Planets

Shading functions for a planet or moon: ground or cloud tops, a cloud layer, thin air, broad rings and thin rings. They
return colors for a material that you make, so there is nothing to dispose. Call them once for each material.

All vectors are in scene axes; directions are unit vectors. `camera` is measured from the middle of the body in km, and
the shape of the body must be in km too. Colors are display colors: the functions do no conversion.
`PlanetPicture` is a texture node of three.js: `texture(map) as unknown as PlanetPicture`.

## `planetSurface(input)`: opaque

The shape needs `normal` and `uv`; v = 0 is the north pole, and u = 0 to 1 goes once around toward the east.

| Input | Unit | Meaning |
|---|---|---|
| `map` | color | The whole body |
| `mapTiles` | | Optional. Sharper pictures: `tiles` (array texture), `table`, `gutter` (share of a tile), `isGray` |
| `toSun`, `camera` | -, km | |
| `tint` | color | Multiplies the map |
| `finish` | | `plain`, `jupiter`, `mars`, `moon` or `saturn`: how the ground sends light back |
| `rings` | | Needed by `saturn`: `pole`, `radiiKm` and `ringRadiiKm` (km), `opacity`, `hasRings` (0 or 1) |
| `relief` | | Optional. `heights` with `scaleKm` (height of white) and `radiusKm`, or `slopes` with `scale` and `pole`, and `tiles` |
| `quality` | | `potato` leaves the relief out. The default draws all of the input. |

For ground with a shape of its own, `planetGroundColor({ map, mapTiles }, uv)`, `planetSlopeAt({ picture, tiles }, uv)`,
`PLANET_NIGHT_LIGHT` and `PLANET_FINISHES` are the same steps one by one. They keep its color equal to the smooth body.

## `planetCloudDeck(input)`: mix by alpha

`map`, `toSun`, `camera` (km), `tint`, `opacity` (0 to 1, looking straight down). It closes up toward the edge of the disk.

## `planetAir(input)`: the color is already weighted by alpha

For a camera outside the air. The shape is a closed shell around the body; only its near side is drawn.

| Input | Unit | Meaning |
|---|---|---|
| `toSun`, `camera`, `pole` | -, km, - | |
| `radiusKm` | km | At the equator |
| `stretch` | - | Radius at the equator over radius at the pole, minus 1 |
| `scaleHeightKm` | km | Height in which the air gets thinner by a factor of e |
| `opticalDepth` | - | Of the whole air, looking straight down |
| `dayColor`, `twilightColor`, `edgeColor` | color | High Sun, low Sun, and the thin air above the edge |
| `forward` | - | How much brighter the air gets with the Sun behind it |

## `planetRings(input)`: the color is already weighted by alpha

Rings of ice with the shadow of the planet on them. The shape is a flat ring; u runs outward. `map` and `opacity` (red)
run from the outer edge inward. Also `toSun`, `camera` (km), `pole`, and `radiiKm` (equator and pole of the planet, km).

## `thinPlanetRings(input)`: mix by alpha

`rings` is a list of radius (km), width (km) and optical depth. Also `toSun` and `planetRadiusKm`. A ring that is thinner
than a pixel gets fainter instead of broken.

## Example

`docs/examples/three-fx/planets.ts` draws all five. `?view=night` puts the Sun behind the planet.
