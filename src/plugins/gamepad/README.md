# Game controller

Hand a visitor a controller and let them explore. Controller mode has only the hands-on parts of KeepTrack: flying around, camera views, satellites, planets, looks and time. Analysis and tool panels are hidden on purpose. Moving the mouse or pressing a key brings the full app back.

Open KeepTrack in a focused browser tab and press **A** when the start button appears. The first input from a connected pad turns controller mode on.

Prompts at the bottom of the screen show the buttons that work right now, drawn in the colors of the connected pad: Xbox, PlayStation or Nintendo. An unknown pad gets Xbox pictures. The names below are Xbox names. Other pads use the button in the same position.

## Controls

| Control | On the globe | In menus |
| --- | --- | --- |
| Left stick | Spin the view, look around, or fly | Move |
| Right stick | Move the aiming ring, or look around | |
| LT / RT | Zoom out / in. In Free flight, down / up | |
| A | Pick the object under the ring | Choose |
| B | Back one step: view, planet, group, then selection | Back |
| X | Surprise me: jump to a random satellite | Delete a letter while searching |
| Y | Search | Find |
| LB / RB | Tap for the previous / next satellite. Hold LB for the wheel | Previous / next page of results |
| D-pad left / right | Previous / next camera view | Move |
| D-pad up / down | Time faster / slower | Move |
| View | Pause or play. Hold for live time | |
| Menu | Open the menu | Close it |
| Left stick click | Reset the camera | |

## Camera views

| View | What it does |
| --- | --- |
| Orbit Earth | Spin the globe |
| Follow satellite | Circle around a satellite |
| Ride along | Stay with the satellite as it turns around Earth |
| Satellite's eye | Look out from the satellite |
| Stand on Earth | Look up at the sky. Needs the Planetarium plugin (Pro). Uses Maui when no site is selected |
| Free flight | Fly anywhere |

The satellite views use the last satellite, or the Space Station if there is none.

## Wheel

Hold **LB** to open two wheels. Point the **left stick** at a category to open the right wheel, point the **right stick** at an item, then let go of **LB**. The slice you are pointing at lights up. Each wheel remembers its last aim, so the sticks can return to center first. **B** cancels.

The wheel also works with the D-pad alone: left/right changes category, up/down changes item, **A** chooses. For players who cannot hold a button and aim, open the menu and set **Wheel opens** to **One press**.

Items stay in fixed places. One that is not available is dimmed, and the center of the wheel says so.

## Next visitor

**Menu → Start over** returns to Earth and live time, and restores the colors, layers and look the page had when controller mode began.

The limited presentation preset keeps its existing D-pad rotation controls and does not open the menu.

## Code

`gamepad.ts` only reads the pad. The rest is in `src/app/ui/controller/`:

- `controller-panel.ts`: screens and what each button does
- `controller-demo.ts`: the actions, and the lists of views, satellites, planets, groups and looks
- `controller-wheel.ts`: the wheel
- `controller-glyphs.ts`: button pictures

Text is about 20 px at 1080p, the size most PC games use, rather than a larger size meant for a TV.
