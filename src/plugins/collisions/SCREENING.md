# KeepTrack close approaches

Open **Collisions** to load [the daily screen](https://api.keeptrack.space/v4/close-approaches/latest) with the usual KeepTrack API key. Refresh reloads the feed. **Top 20** shows the compact review list with the same data and retains Pro exports. Set `settingsOverride.plugins.Collisions` to `{ enabled: true, keepTrackScreen: false }` to start in compact mode. In compact mode, select **Close approaches** to switch back to the daily screen. The daily screen is the default for both builds.

Offline mode keeps both API views disconnected. **Open screening file** reads an archive locally. Closing it returns to the selected mode. Select a pass to jump to 30 seconds before its predicted closest approach. The simulator uses its current catalog, so positions can differ from an earlier forecast.

The daily job uses the entire USSPACECOM [Space-Track.org GP catalog](https://www.space-track.org/documentation) and independent [GCAT](https://planet4589.org/space/gcat/) dimensions and owners. WGS-72 SGP4 propagates the original GP fields. The `coverage` section reports input records, usable objects, unique pairs and exclusions. Exclude decay records, epochs older than 30 days or over a day ahead, and orbits that fail the state checks during the week. A 30-second interval search with padded swept bounds and range-rate root refinement may miss multiple extrema inside one interval. Neither the publisher nor the client substitutes another provider if data are unavailable. The API rejects a cutoff older than 48 hours.

## Producing a snapshot

The publisher supplies predictions, never observed impacts. Run the screen from one frozen catalog, with a common time cutoff and a maximum seven-day window. Retain close approaches within 5 km. Use `bodySize`, `operatingFleet` and `slowLimit` from near-miss.ts before truncating results. Calculate encounter-plane maximum probability for fast passes using the sum of the nominal radii. The reference calculation projects radial, in-track and cross-track standard deviations of 100, 300 and 100 m for each participant. It preserves the projected axis ratio and optimizes orientation and scale. This number depends on the chosen geometry. It is unsuitable for maneuver decisions. See [Alfano, pp. 2–6](https://celestrak.org/socrates/AIAA-03-548.pdf).

- **Review** keeps fast encounters unless both are GP payloads (or fully operational (+) for archive files), with recognized names in the same Starlink or OneWeb family and corroborating owner codes in the General Catalog of Artificial Space Objects (GCAT). The codes are SPXS for Starlink and ONEWEB, ONEWEBN or ONEWEBE for OneWeb. Unknown owners stay in Review. GP does not establish operational status. Archive files require + on both objects. The owner directory can lag new launches. Neither catalog number width nor the mere absence of size data decides fleet membership.
- **Within fleet** shows the fast encounters set aside from Review. Keep the highest 500 scores from each list separately, breaking ties by ascending UTC, first ID and second ID. **All fast** merges these lists and takes the top 500. A truncated global list alone cannot reconstruct Review.
- **Slow pairs** includes every encounter below 100 m/s. Keep every individual time with null Pmax. Group by unordered IDs and sort by closest distance. The threshold is a screening heuristic. Higher speeds alone do not establish that the linear encounter assumptions hold.

## Size assumptions

Use half the diagonal of available length, diameter and deployed span in metres as an approximate radius. Flag incomplete dimensions. For slender tethers, wire antennas or booms, set `slender` to omit the span and identify the result as body only. Unknown sizes default to 1 m. These estimates are neither measured collision cross sections nor bounds on every orientation.

Use a consistent nominal 10 m radius per numbered Starlink to avoid changing the fleet scenario with catalog completeness. Where the catalog envelope differs, include a second `extentPmax` using `envelope(a).radiusM + envelope(b).radiusM`. This is a sensitivity estimate outside the nominal ranking. The extent estimate may be smaller or larger than the nominal estimate.

The Hubble model (20580) uses a 13.2 × 4.2 m telescope with two 7.1 m panels, approximating a deployed width of 18.4 m. The ISS (25544) uses a 109 × 73 m deployed rectangle instead of the dimensions of one module. These are simplified geometries. Sources include NASA’s [Hubble design](https://science.nasa.gov/mission/hubble/observatory/design/), [solar array specifications](https://science.nasa.gov/mission/hubble/observatory/design/electrical-power/) and [ISS size and mass](https://www.nasa.gov/international-space-station/space-station-facts-and-figures/).

## Version 1 exchange

Use UTF-8 JSON, at most 12 MiB, 50,000 unique objects and 50,000 events. Timestamps use canonical UTC ISO strings with three fractional digits. The interval includes its start and excludes its end. The daily source is `spacetrack-gp` with a boolean `gpPayload` and empty status on every object. Archives also support `mixed` or `spacetrack` (the Space-Track subset) without `gpPayload`. The producer is responsible for the actual provenance, completeness, scores and freshness. The client checks the format, radius agreement, speed class, event range and uniqueness before displaying a file.

```json
{
  "schema": "keeptrack.close-approaches/1",
  "source": "mixed",
  "cutoff": "2026-06-01T12:00:00.000Z",
  "start": "2026-06-01T13:00:00.000Z",
  "end": "2026-06-08T13:00:00.000Z",
  "objects": [
    { "id": 12345, "name": "EXAMPLE A", "status": "+", "lengthM": 3, "diameterM": 4, "spanM": 12 },
    { "id": 123456, "name": "EXAMPLE B", "status": "" }
  ],
  "events": [
    { "a": 12345, "b": 123456, "utc": "2026-06-02T07:30:28.243Z", "missM": 35, "speedMps": 12, "radiusM": 7.5, "pMax": null }
  ]
}
```

For a scored encounter use a numeric `pMax` in [0, 1]. Optional `gcatOwner` is an owner code on an object. Preserve unknown status as the empty string. Use positive dimensions only. Do not infer missing verification from a fleet name.
