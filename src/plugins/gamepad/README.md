# Xbox controller

Open KeepTrack in a focused browser tab and press **A** when the start button appears. Press **B** on the welcome card to explore on your own. A connected controller activates the overlay on first input. Moving the mouse or pressing a keyboard key returns to desktop controls.

## First orbit

1. Press **Y** to open the satellite finder. Press **Up** from the first key to reach the ISS shortcut, then press **A** to search. Alternatively, enter **25544** using the D-pad and A, then press **Y**.
2. Press **A** on the ISS result to follow it. Orbit with the left stick and adjust the distance with LT and RT.
3. Press **X** and choose **Add to watchlist**. Press **B** to close the panel. In Pro, sign in first to use the active watchlist.
4. Press **View** to pause. Tap **Right** to jump one minute ahead. Hold **View** to return to live time.
5. Press **Menu** and choose **Watchlist**. Press **A** to follow an entry or **X** to remove it.

## Tool wheel

Hold **LB** to open two wheels. Point the **left stick** at a category and the **right stick** at a tool, then let go of **LB** to open it. Each wheel remembers its last aim, so the sticks can return to center first. **B** cancels, and letting go without choosing a tool just closes the wheel. A quick tap of LB still selects the previous satellite.

The wheel also works with the D-pad alone: left/right changes category, up/down changes tool, **A** opens. To avoid holding a button, press **Menu** and set **LB opens tools** to **One press**, or choose **Tool wheel** from the same menu.

Tools stay in fixed places. One that cannot open yet is dimmed, and the center of the wheel says what it needs. A category with more than eight tools ends in **More…**, which lists them all.

## Tool panels

| Control | Moving around | Changing a field |
| --- | --- | --- |
| D-pad or left stick | Next control in that direction | Left/right one step, up/down ten steps |
| A | Press a button or start changing a field | Keep the new value |
| B | Close the panel | Restore the old value |
| X | Type into the field | |
| Y | Run the panel's main action | |
| LB / RB | Previous / next tab, or a page of rows. Hold LB for the tool wheel. | |
| Right stick | Scroll | |

## Side menu

Press **Menu** to open the controller side menu. Move with the D-pad or left stick, choose with **A**, and press **B** to return to the same row. Press **Menu** again to go straight back to the globe.

| Menu item | What you can do |
| --- | --- |
| Find satellites | Type a name or NORAD ID, or move up from 1 for quick picks. |
| Watchlist | Open the active list and add or remove satellites. Pro requires sign-in. |
| Satellite groups | Browse GPS, Galileo, Starlink and other constellations. LB and RB page through long lists in batches of 60. After selecting a result, they cycle through members. |
| Simulation time | Pause, change speed, step in either direction or return to live time. |
| Camera & views | Select a satellite for orbital, inertial and first-person views. In first person, use the left stick to look around and B to return to the prior frame. |
| Map layers | Toggle the grid, daylight, clouds, borders and country names independently. Pro also offers star constellation lines. |
| Colors & appearance | Choose satellite colors, Earth presets or an interface theme. After a change, use the last row of that list to restore the original choice. |
| Catalog filters | Toggle debris, rocket bodies, Starlink and orbital regimes. These use the desktop filter settings. |
| Observer & passes | Choose a site and a satellite. Select Next passes for up to five predicted entries into the site's field of view over 48 simulated hours. A jumps to the selected UTC time. Check the catalog epoch before relying on predictions. |
| Explore | Center on a solar system body. B returns to Earth. |
| Virtual cursor | Point and click ordinary page controls. |

To isolate a satellite, select it, press **X** and choose **Isolate satellite**. Press **B** to bring the other satellites back. Selecting a new target or switching to desktop input also ends isolation.

The side menu lists only controller-ready commands from available plugins. Mouse or keyboard input and controller disconnection restore the desktop drawer. Switching input preserves your plugin configuration.

## Satellite details and Pro timeline

With a satellite selected, click the **right stick** or choose **X → Scroll details**. Use the right stick for smooth scrolling, D-pad up/down for small steps, or LB/RB for a page. Press **B** to return without deselecting.

Click the **left stick** or choose **Menu → Simulation time → Access timeline** to expand the Pro timeline. Use **X** to switch between Watchlist and By sensor. Select a satellite first for By sensor. Watchlist needs an observer and watchlist entries.

- Move up/down between rows. Press **A** on a label to select its satellite or sensor.
- Move right to the first pass, then left/right between passes. The hint shows the time range. Press **A** to jump to the highlighted pass.
- Use LB/RB to zoom the timeline and LT/RT to step simulation time. **View** pauses or resumes. Hold **View** for live time.
- Press **B** to return. The timeline returns to its previous expanded or collapsed state.

## Controls

| Control | Globe | Side menu and lists |
| --- | --- | --- |
| Left stick | Orbit | Move highlight |
| Right stick | Move aiming ring | In cursor mode, move the pointer |
| LT / RT | Zoom out / in | |
| A | Select the highlighted object | Choose |
| B | Deselect | Go back |
| X | Globe actions (rotation, reset, center aim) or satellite actions (watchlist, isolate, follow, deselect) | Toggle watchlist membership on a result, delete a character in the finder |
| Y | Find satellites | Submit a finder query |
| LB / RB | Previous / next in the last result set or watchlist. Hold LB for the tool wheel. | Jump six rows |
| D-pad left / right | Step backward / forward | Move highlight |
| D-pad up / down | Change step size | Move highlight |
| Left / right stick click | Pro timeline / satellite details. Without a timeline or selection, reset camera orientation / center aiming ring respectively. | |
| View | Pause or resume, hold for live time | |
| Menu | Open side menu, hold for cursor | Close side menu |

In **Simulation time**, choose **Slower / reverse** to step through zero into reverse playback, or **Faster / forward** to increase the rate. Step sizes run from one second to one day.

The virtual cursor can activate ordinary page controls with **A** and scroll under the pointer with **Up / Down**. Press **B** to return to the globe. Browser chrome, external sign-in, native operating system prompts and general text entry outside the finder are outside the controller interface.

The limited presentation preset keeps its existing D-pad rotation controls and does not open the side menu.

## Code

`gamepad.ts` only reads the pad. The menus live in `src/app/ui/controller/`: `controller-panel.ts` (screens and button meanings), `controller-wheel.ts` (tool wheel), `controller-form.ts` (tool panels).
