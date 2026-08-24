# Session handoff — Mongolia Trip Map

**Handoff created:** 11 August 2026, 20:17:22 CEST (`UTC+02:00`, Europe/Berlin)  
**Workspace:** `C:\Users\Vincent\Documents\Codex\MongolSite`  
**GitHub repository:** [Zescht/mongolia-trip-map](https://github.com/Zescht/mongolia-trip-map)  
**Working branch:** `agent/initial-trip-map`  
**Latest uploaded commit:** `140173d` — `Add 3D Land Cruiser journey playback`  
**Draft pull request:** [#1 — Build Mongolia trip map with 3D journey playback](https://github.com/Zescht/mongolia-trip-map/pull/1)

## Current outcome

The site is an interactive Mongolia journey map with a cinematic “Start journey” mode. Starting the journey smoothly tilts the Leaflet map into a perspective view, reveals the first day’s original GPX route, and drives a Three.js-rendered Toyota Land Cruiser along it.

The final vehicle animation includes:

- A real GLB vehicle rather than a flat marker.
- A smooth transition from the landing map into the tilted journey view.
- GPX timestamp and distance-based journey progression.
- Damped acceleration and deceleration.
- A locally smoothed vehicle trajectory that avoids reacting to every noisy GPX segment.
- Wheelbase-based chassis heading.
- Speed-scaled look-ahead steering.
- Independent front-wheel steering and four-wheel rolling animation.
- Restrained acceleration pitch and cornering roll.
- No artificial cyclic bouncing.
- An unchanged GPX route line with a short live connector beneath the car.
- A dynamically projected 3D rear-axle anchor that keeps the route visibly attached while the model turns.

The implementation and equations are documented separately in [driving_physic.md](./driving_physic.md).

## Work completed during this session

### 1. Workspace and local development

- Inspected the existing project and continued from the interactive Leaflet/Vite implementation.
- Confirmed that the earlier `codex_apps` MCP startup interruption did not prevent local development or GitHub publishing through the CLI.
- Started and repeatedly verified the site on localhost.
- At handoff time, Vite is listening at [http://127.0.0.1:5173/](http://127.0.0.1:5173/) under process ID `26524`.
- Production builds were run throughout the implementation using `npm.cmd run build`.

### 2. Smooth 3D map transition

The journey no longer switches abruptly into a different presentation. `transitionJourneyTo3d()` coordinates the start sequence with the Leaflet map movement.

The map scene now uses CSS perspective and a smooth transition:

- Desktop journey tilt: approximately `rotateX(34deg)`.
- Desktop scale: `1.34`.
- Mobile journey tilt: approximately `rotateX(29deg)`.
- Mobile scale: `1.27`.
- A subtle map-edge gradient and shadow reinforce the change in depth.
- Reduced-motion users receive an effectively instantaneous transition.

The 3D vehicle is rendered outside the tilted map scene as a fixed overlay, while its screen position is derived from SVG points inside the transformed Leaflet map.

### 3. Land Cruiser model integration

The current runtime asset is:

`toyota_land_cruiser_j200_2017.glb` — 10,695,800 bytes

It is loaded with Three.js and `GLTFLoader`. The file is prefetched while the landing view is visible, and journey playback waits for parsing to complete so users do not briefly see the procedural fallback.

The current model attribution is displayed in the About modal:

- [Toyota Land Cruiser J200 2017 by 506609](https://sketchfab.com/3d-models/toyota-land-cruiser-j200-2017-83c6c2d57b5f4e8386100e18ca1bd9ef)
- License: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Important model note: although a 2017 Land Cruiser Prado was discussed during the session, the asset currently committed and displayed is the supplied **J200 2017 GLB**, not a Prado. The user explicitly directed the implementation to use the GLB already in the repository. If the final production requirement remains a Prado, the asset will still need to be replaced with a correctly licensed Prado model.

### 4. Automatic wheel rigging

The downloaded GLB did not expose a convenient named animation rig. The application therefore constructs one at load time:

- Traverses the GLB mesh hierarchy.
- Detects tyres by material name and circular bounding-box proportions.
- Finds nearby wheel components.
- Reparents each wheel assembly beneath a steering pivot and rolling pivot.
- Identifies the two front wheels using their model-space position.
- Rotates front pivots for steering.
- Rolls all four wheel assemblies from actual travelled screen distance.

The browser checks confirmed that four wheel assemblies were found and updated.

### 5. GPX speed and movement profile

The first-day journey uses recorded GPX timestamps instead of moving at one arbitrary constant speed.

`createRoutePlayback()`:

- Computes cumulative haversine distance.
- Preserves valid increasing GPX timestamps.
- Estimates speed with a symmetric 15-sample window.
- Clamps visual speed spikes to 140 km/h.

`routePlaybackAt()` uses binary search and interpolation to find current recorded distance and speed.

Raw progress was still visually abrupt after time compression, so it is passed through a critically damped second-order response with a `0.48s` smoothing time. This creates progressive acceleration, softer speed changes, and gradual braking without overshooting the target distance.

### 6. Car-like steering and body behaviour

Several earlier attempts made the model look as though it was being dragged:

- Orienting it from one short GPX segment amplified GPS noise.
- Pointing the whole chassis directly at a distant look-ahead point made it slide laterally into curves.
- A perpetual sine-wave vertical offset made it bounce like a toy.
- Per-frame rather than time-based values made behaviour dependent on monitor refresh rate.

The final approach separates chassis and steering behaviour:

- The chassis follows an averaged wheelbase chord around the current route position.
- The front wheels steer toward a farther speed-scaled look-ahead point.
- Pure-pursuit curvature is calculated with `2 * sin(alpha) / lookAheadDistance`.
- Steering is derived with `atan(wheelbase * curvature)` and limited to about `±20.6°`.
- Yaw, steering, speed, pitch, and roll all use frame-time-based damping.
- Maximum yaw rate is reduced at higher speed.
- Wheel rotation is calculated from distance travelled, not frames rendered.
- Vehicle height stays fixed; only small acceleration pitch and cornering roll remain.

### 7. Keeping the car smooth while preserving the GPX line

The car and route intentionally use related but different paths:

- The orange route remains the original Leaflet GPX polyline.
- Its visible portion is controlled only with the SVG dash offset.
- The car uses a nine-sample weighted local trajectory filter to remove small GPX zigzags.
- The filter radius grows with speed.
- Route endpoints remain exact.

The route reveal is:

```js
path.style.strokeDashoffset = `${pathLength * (1 - displayedProgress)}`;
```

No artificial positive or negative gap is applied anymore. Earlier gap-based attempts made the route lead or trail the vehicle on bends.

Because the raw GPX point and smoothed vehicle point can differ slightly, `updateJourneyTrailConnector()` draws a short cubic Bézier connector between them. Its first control point continues the incoming GPX tangent, while the second approaches along the vehicle direction. It uses the same colour, width, opacity, round cap, and round join as the journey line.

### 8. Final route-to-car alignment fix

This was the most important alignment correction of the session.

The initial vehicle overlay used a fixed canvas attachment such as `(66px, 96px)`. That coordinate did not remain beneath a visible wheel as the 3D model rotated inside its 132×132 canvas. The SVG route could therefore be connected to the canvas mathematically while still looking separated from the rendered car.

The final solution defines an actual Three.js point beneath the rear axle:

```js
const rearGroundAnchor = new THREE.Vector3(0, 0.04, 1.35);
```

Every frame, after yaw, pitch, roll, and rendering:

1. The point is transformed from vehicle-local space into world space.
2. It is projected through the same Three.js camera.
3. Normalised device coordinates are converted into 132×132 canvas pixels.
4. The result is corrected for the CSS stage scale of `1.12` and its `50% 72%` transform origin.
5. The projected values are written to `--vehicle-anchor-x` and `--vehicle-anchor-y`.
6. CSS positions the entire canvas so that this actual rear ground point lands on the SVG connector endpoint.

The arrival animation was changed to opacity-only because translating or scaling the stage during arrival would temporarily invalidate the attachment calculation.

Automated browser measurements produced:

- Less than `0.01px` route-to-anchor error near the journey start.
- Approximately `0.0035px` error during a later turn.

### 9. Documentation

Created `driving_physic.md`, which covers:

- GPX parsing and playback timing.
- Speed estimation.
- Critically damped progress equations.
- Vehicle trajectory smoothing.
- Wheelbase and pure-pursuit steering calculations.
- Frame-independent body dynamics.
- Automatic wheel rigging.
- SVG dash-based route drawing.
- Cubic GPX-to-car connector construction.
- Three.js rear-axle projection and CSS positioning.
- Current tuning values and technical references.

### 10. GitHub setup and publishing

- Installed GitHub CLI `2.97.0` with Windows Package Manager.
- Authenticated the CLI as GitHub user `Zescht`.
- Confirmed the existing remote: `https://github.com/Zescht/mongolia-trip-map.git`.
- Continued on the existing branch `agent/initial-trip-map`.
- Committed the implementation as `140173d`.
- Pushed the commit to `origin/agent/initial-trip-map`.
- Confirmed local `HEAD` and the remote tracking branch both resolve to the same commit.
- Updated the existing draft PR title and description to include the 3D journey implementation and validation.

The PR is still a draft and has not been merged into `main`.

## Files included in commit `140173d`

- `src/app.js`
  - Three.js scene and GLB loading.
  - Procedural fallback model.
  - Wheel detection and animation rig.
  - GPX playback and speed profile.
  - Damped motion and steering.
  - Raw route reveal and Bézier connector.
  - Projected rear-axle alignment.
- `src/styles.css`
  - Tilted journey presentation.
  - Fixed Three.js vehicle overlay.
  - Dynamic attachment CSS properties.
  - Opacity-only car arrival.
  - Responsive and reduced-motion rules.
- `index.html`
  - Model attribution in the About modal.
- `package.json` and `package-lock.json`
  - Added Three.js dependency.
- `toyota_land_cruiser_j200_2017.glb`
  - Current runtime vehicle model.
- `driving_physic.md`
  - Detailed technical documentation.

## Validation performed

- `npm.cmd run build` passes.
- Vite transformed 74 modules successfully in the final build.
- The GLB is included in the production bundle.
- Browser verification confirmed:
  - Model identifier `land-cruiser-j200-2017`.
  - Four detected wheel assemblies.
  - Changing wheel angle during travel.
  - Changing recorded/damped speed.
  - Chassis heading and front steering updates.
  - No final browser runtime errors.
  - Correct GPX connector colour and width.
  - Projected rear-axle alignment during multiple headings.

The build reports a non-fatal large-chunk warning. The main JavaScript bundle is roughly 919 kB before gzip, and the GLB is roughly 10.7 MB.

Relevant ignored visual checks remain under `artifacts/`, including:

- `car-projected-anchor-start.png`
- `car-projected-anchor-turn.png`
- `car-gpx-connector-check.png`
- `car-final-motion-check.png`

## Repository state at handoff

The tracked working tree matches the pushed branch. Two local untracked files remain intentionally excluded:

- `9ba0044cb3fea56ba86c5e4e384a0241.mp4`
  - Reference recording used to inspect earlier vehicle motion.
- `to-do.txt`
  - Completed working notes from earlier map refinements.

Neither file is required to build or run the website.

The newly created handoff file itself was written after commit `140173d` and is not yet included in that uploaded commit.

## Known limitations and risks

1. **The current model is a J200, not a Prado.** Replace it if the final requirement is specifically the 2017 Prado.
2. **The GLB is large.** At approximately 10.7 MB, it should eventually be mesh-decimated and texture-compressed for production.
3. **The main JavaScript bundle is large.** Three.js and vehicle code could be loaded dynamically only when the journey starts.
4. **Wheel discovery depends partly on model structure and material naming.** A different GLB will probably require retuning the tyre detection or a properly authored wheel rig.
5. **This is visual kinematics, not full vehicle physics.** It is appropriate for the map presentation but does not simulate tyre slip, suspension, drivetrain, collisions, or terrain elevation.
6. **The visual trajectory can cut very small GPX corners.** The historical orange line remains accurate; only the large vehicle model uses the local smoothing filter.
7. **The pull request is still a draft.** It must be reviewed and merged before the work reaches `main`.
8. **The Three.js loader import is currently tied to the installed module path.** It uses `../node_modules/three/examples/jsm/loaders/GLTFLoader.js` because the standard bare add-on import caused Vite dependency-optimisation problems in this Windows environment. This should be revisited when bundling is optimised.
9. **Design-tool findings are not present as a separate Markdown file.** Watermelon UI, Motion Primitives, and Haikei were discussed earlier, but the repository currently contains only `README.md`, `driving_physic.md`, and this handoff as Markdown documentation.

## Recommended next steps

1. Review the complete journey animation at desktop and mobile viewport sizes.
2. Decide whether the J200 is acceptable or source a correctly licensed 2017 Prado GLB.
3. Optimise the selected GLB with mesh decimation, Draco or Meshopt compression, and compressed textures.
4. Dynamically import Three.js and the GLB only when journey playback is requested.
5. Add a small automated browser test asserting:
   - Four wheels are detected.
   - Wheel rotation changes during travel.
   - Route endpoint and projected rear anchor remain within one pixel.
   - No runtime errors occur.
6. Review `driving_physic.md` whenever motion constants change so the documentation remains accurate.
7. If desired, create the missing design-tool findings document for Watermelon UI, Motion Primitives, and Haikei.
8. Review draft PR #1 and merge it into `main` when satisfied.

## Commands for the next session

```powershell
npm.cmd install
npm.cmd run dev -- --host 127.0.0.1
npm.cmd run build
git status -sb
```

GitHub status:

```powershell
& 'C:\Program Files\GitHub CLI\gh.exe' auth status
& 'C:\Program Files\GitHub CLI\gh.exe' pr view 1 --web
```
