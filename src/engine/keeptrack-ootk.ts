// This module runs once in each browser or worker context. Configure the shared
// constructor so Satellite.toTle() and internal OOTK conversions use the same
// improved mode as Sgp4.createSatrec(), including at the epoch of resonant orbits.
import { Sgp4OpsMode, Tle } from '@ootk/src/main';

Tle.defaultOpsMode = Sgp4OpsMode.IMPROVED;
