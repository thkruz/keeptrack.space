# Position cruncher worker protocol

Source: `src/webworker/positionCruncher.ts` (worker), `src/app/threads/sat-cruncher-thread-manager.ts` (main thread),
`src/engine/threads/position-cruncher-messages.ts` (message types). Background: the catalog-swap retrospective.

## Worker states

`getWorkerState()` derives the state from existing flags, so the hot path pays nothing.

| State | Meaning | Enters when |
| --- | --- | --- |
| `AWAITING_CATALOG` | No catalog; no cycle is scheduled. | Worker start. |
| `RUNNING` | A catalog is loaded and one cycle is always scheduled. | First `OBJ_DATA`; `PAUSE false`. |
| `PAUSED` | Catalog loaded, loop parked (embed suspend). Time messages only update variables. | `PAUSE true`. |

`OBJ_DATA` in any state loads the catalog, then runs one cycle synchronously. `propagationLoop` reschedules through
`scheduleNextPropagation_`, which clears the pending timer first, so only one loop ever exists. While `PAUSED` the swap
posts one cycle and stays parked.

## Sequence numbers

The main thread increments `currentSeqNum_` in `sendCatalogData` and tags `OBJ_DATA`, `SAT_EDIT`, `SAT_EDIT_BATCH`
and `NEW_MISSILE` with it. The worker keeps `catalogSeqNum` and echoes it on every position message and on `badObjectId`.

| Direction | Rule |
| --- | --- |
| Main to worker | `OBJ_DATA` older than the loaded catalog is dropped (out of order). `SAT_EDIT`, `SAT_EDIT_BATCH` and `NEW_MISSILE` tagged older than the loaded catalog are dropped. Untagged messages are accepted. |
| Worker to main | Any message with `seqNum < currentSeqNum_` is dropped in `onMessage`, including stale `badObjectId`. |

## Messages

| Message | Effect on worker state | Resets on catalog swap? |
| --- | --- | --- |
| `OBJ_DATA` | Rebuilds `objCache`, `satPos`, `satVel`; sets `catalogSeqNum`, `fieldOfViewSetLength`; clears `satInView`, `satInSun`, FOV/overfly reset flags and tier state; runs one cycle. | Yes (this is the swap). |
| `OFFSET` | Updates time variables, forces a full propagation, pulls the next cycle to 0 ms. | Persists. |
| `PAUSE` | Parks or restarts the loop. Resume forces a full propagation. | Persists. |
| `SAT_EDIT`, `SAT_EDIT_BATCH` | Replace satrecs by id; ids outside the catalog are ignored. | Per-catalog (seq guarded). |
| `NEW_MISSILE` | Writes a missile entry into `objCache`. | Per-catalog (seq guarded). |
| `SENSOR`, `SUNLIGHT_VIEW`, `UPDATE_MARKERS`, `SATELLITE_SELECTED`, `CAMERA_DATA` | Update observer and display flags. | Persist (except `fieldOfViewSetLength`, taken from `OBJ_DATA`). |

## Ordering during a swap

`CatalogLoader.parse` calls `timeManager.synchronize()` (sends `OFFSET`; `init()` only on first boot), awaits plugins,
then sends `OBJ_DATA`. The `OFFSET` schedules a 0 ms cycle that the `OBJ_DATA` cycle replaces. Position messages posted
for the old catalog before the worker processed `OBJ_DATA` carry the old `seqNum` and are dropped on the main thread.
The all-zero position check in `SatCruncherThreadManager` stays as a second safeguard.

Output is one message per cycle: `satPos`, `satVel` (both transferred copies), `gmst`, `seqNum` and optional sensor/sun arrays.
The old two-message split (position then velocity) is gone, so the main thread never sees fresh positions with stale velocity.

## Tests

`src/webworker/__tests__/positionCruncher-protocol.test.ts` (worker side, fake timers) and the "catalog swap races" block in
`src/app/threads/__tests__/sat-cruncher-thread-manager.test.ts` (main side) replay the retrospective scenarios with
hand-ordered messages; no real timers.
