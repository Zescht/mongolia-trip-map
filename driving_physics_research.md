# Driving physics research

## Purpose

This document records research into believable animation of a car following a GPX route on a tilted interactive map. It focuses on the steering problem in the current Mongolia trip journal: the Land Cruiser follows the route, but its chassis and front wheels can rotate in ways that do not agree with its visible direction of travel.

The desired result is a visually convincing journey animation, not a tyre-level vehicle simulator. The original GPX line must remain geographically faithful, the vehicle must stay visually attached to the route, and the implementation must remain practical for a browser running Leaflet and Three.js.

## Executive conclusion

The current problem is primarily architectural rather than a matter of tuning constants.

The existing implementation combines two different approaches:

1. A path-driven animation places the vehicle directly on a smoothed version of the route.
2. A vehicle controller independently calculates and damps chassis yaw and front-wheel steering.

Those approaches are not coupled. Steering does not determine the next vehicle position, yet the chassis is allowed to lag behind the direction in which that position moves. The result can look like lateral sliding, delayed turns, excessive counter-steering, or front wheels that disagree with the body.

For this project, the recommended solution is a **curvature-driven path animation**:

- Position and chassis heading should come from the same smoothed trajectory.
- Chassis heading should follow the trajectory tangent without an independent real-time yaw-rate controller.
- Front-wheel steering should visualize the signed curvature of that trajectory.
- Wheel rotation, pitch, and roll should use the visible motion produced by the animation.
- The raw GPX route and the existing short connector to the car should remain unchanged.

This preserves the visual truth of the journey while ensuring that every part of the vehicle describes the same motion.

## Current implementation

The current implementation deliberately separates three geometries:

1. **Raw route** — the original GPX polyline drawn by Leaflet.
2. **Vehicle trajectory** — a locally smoothed route used to suppress GPS micro-zigzags.
3. **Trail connector** — a short cubic Bézier curve connecting the raw GPX reveal point to the vehicle trajectory.

That separation is sound and should be retained.

At each animation frame, `placeJourneyVehicle()` currently:

1. Converts progress into a length on the SVG route.
2. Samples a smoothed position for the vehicle.
3. Samples points behind and ahead of the vehicle for a chassis heading.
4. Samples a farther look-ahead point.
5. Applies a pure-pursuit-style curvature calculation to the look-ahead point.
6. Sends a heading target and steering target to the Three.js vehicle.
7. Independently damps chassis yaw, front-wheel steering, speed, pitch, and roll.

The main tuning values are currently:

| Behaviour | Current value |
| --- | ---: |
| Journey animation duration | 18 seconds |
| Trajectory smoothing radius | 20–44 SVG units |
| Chassis half-chord | 20–26 SVG units |
| Steering look-ahead | 58–104 SVG units |
| Visual wheelbase | 44 screen pixels |
| Steering limit | approximately ±0.36 radians |
| Chassis yaw-rate limit | 1.35–1.8 radians per real second |

## Relevant map-animation examples

### Threebox animated truck

The closest public example is Threebox's `05-logistics.html`. It loads a 3D truck, requests a driving route from the Mapbox Directions API, and passes the route to a single `followPath()` operation.

Source:

- <https://github.com/jscastro76/threebox/blob/master/examples/05-logistics.html>

Important lesson: translation and orientation belong to one path-following operation. The object is not placed by one subsystem while a separate controller attempts to rotate it toward the path.

Threebox is useful as a reference but is not recommended as a new dependency for this project. Its documented examples target much older Three.js and Mapbox releases, while the current project already has a working Leaflet/Three.js integration.

### Mapbox animated 3D model

Mapbox's official 3D route example samples the model's position and bearing from the same route segment. It interpolates the model's position between two coordinates and uses the bearing of those same coordinates for its orientation.

Source:

- <https://docs.mapbox.com/mapbox-gl-js/example/add-3d-model-and-animate-along-route/>

Important lesson: the pose is internally consistent because position and orientation share the same geometric source.

### MapLibre point along a route

MapLibre's route example first resamples a line into evenly spaced positions. On every frame, it moves the object to the next position and calculates its bearing from the current and next samples.

Source:

- <https://maplibre.org/maplibre-gl-js/docs/examples/animate-point-along-route/>

Important lessons:

- Distance-based resampling produces more stable motion than advancing through irregular raw vertices.
- Orientation should be derived from the same samples that drive position.

### Cesium velocity-derived orientation

Cesium provides `VelocityOrientationProperty`, which evaluates a model rotation directly from the velocity of its position property.

Source:

- <https://cesium.com/learn/cesiumjs/ref-doc/VelocityOrientationProperty.html>

Important lesson: deriving orientation from the derivative of position structurally prevents the model from pointing in a direction inconsistent with its movement.

### deck.gl TripsLayer

deck.gl's `TripsLayer` represents trips with paths and a timestamp for every waypoint. The animation playhead and the path timestamps use the same time domain.

Source:

- <https://deck.gl/docs/api-reference/geo-layers/trips-layer>

Important lesson: geometry, distance, and time should have explicit and consistent parameterization.

## Vehicle-controller research

### Pure pursuit

Pure pursuit selects a point ahead of the vehicle, transforms it into the vehicle's local coordinate frame, and calculates a curvature that would cause a vehicle to intercept that point.

Foundational report:

- R. Craig Coulter, *Implementation of the Pure Pursuit Path Tracking Algorithm*: <https://publications.ri.cmu.edu/implementation-of-the-pure-pursuit-path-tracking-algorithm>

The simplified geometry is:

```text
curvature = 2 * sin(alpha) / lookAheadDistance
steering  = atan(wheelbase * curvature)
```

where `alpha` is the bearing of the look-ahead point in the vehicle frame.

Pure pursuit is a **closed-loop tracking controller**. Its curvature command must influence the vehicle's next pose. The vehicle moves under that command, its new position and heading are measured, and the next command corrects the remaining path error.

The current journal uses the pure-pursuit equation only to animate the front wheels. The resulting steering angle does not determine the vehicle's position or chassis heading. This removes the feedback relationship on which the algorithm depends.

Look-ahead tuning also has an inherent trade-off. A short look-ahead follows a path tightly but can oscillate; a long look-ahead is smoother but cuts corners. MathWorks documents the same behaviour:

- <https://www.mathworks.com/help/nav/ref/purepursuit.html>

Modern implementations make look-ahead depend on more than speed. Autoware includes velocity, lateral-error, and curvature terms, resamples the input path, and can smooth it before control:

- <https://autowarefoundation.github.io/autoware_universe/main/control/autoware_pure_pursuit/>

ROS Navigation's regulated pure-pursuit controller similarly supports speed-scaled look-ahead, interpolation between sparse path poses, and curvature-based velocity regulation:

- <https://docs.ros.org/en/iron/p/nav2_regulated_pure_pursuit_controller/standard_docs/README.html>

These are valuable references if the project later adopts a genuinely integrated vehicle pose. They are more machinery than the current path-constrained journal animation needs.

### Stanley controller

The Stanley controller combines path-heading error with cross-track error. Its basic steering law is:

```text
steering = headingError + atan(gain * crossTrackError / speed)
```

Source:

- Stanford Racing Team, *Stanley: The Robot that Won the DARPA Grand Challenge*: <https://robots.stanford.edu/papers/thrun.stanley05.pdf>

Stanley is appropriate when an independently moving vehicle must converge toward a reference path. In the current animation, the car is deliberately constrained to the trajectory, so its cross-track error is effectively zero. Adding a Stanley controller would introduce complexity without addressing the basic inconsistency between path-forced position and independently lagged orientation.

### Kinematic bicycle model

A kinematic bicycle model represents the two front wheels as one steerable wheel and the two rear wheels as one fixed wheel. Its state is position and heading, while its inputs are forward speed and steering angle.

Reference:

- <https://www.mathworks.com/help/robotics/ref/bicyclekinematics.html>

For a wheelbase `L`, steering angle `delta`, forward speed `v`, and path curvature `kappa`:

```text
kappa   = tan(delta) / L
delta   = atan(L * kappa)
yawRate = v * kappa
```

This is the correct geometric relationship between trajectory curvature, front-wheel angle, and heading change. It can be used in two ways:

1. Integrate speed and steering to simulate a freely moving vehicle.
2. When the path already determines the pose, invert the relationship and derive the visible steering angle from the path curvature.

The second approach is the appropriate one for this project.

## Causes of the current unnatural steering

### 1. Position and yaw are controlled independently

The vehicle is moved directly to the current smoothed route point. Its chassis yaw then approaches a separately calculated heading under a real-time damping and yaw-rate limit.

If the route direction changes faster than the yaw controller permits, the position moves sideways relative to the chassis. A real non-slipping car cannot behave this way: its forward velocity and yaw rate are coupled through its steering geometry.

### 2. Recorded time and presentation time are different

A complete recorded day is presented in 18 seconds. Recorded speed is nevertheless used to choose smoothing and look-ahead distances, while yaw response is limited in radians per real browser second.

Consequently, the vehicle can traverse a large amount of geographic curvature in a fraction of a second even when its yaw controller is deliberately prevented from rotating that quickly. Increasing the yaw-rate limit would reduce the lag but would not remove the inconsistent time domains.

### 3. Pure-pursuit steering is cosmetic

The current front-wheel angle represents the command that a hypothetical vehicle might use to intercept a look-ahead point. The displayed vehicle does not follow that command; it is placed on the route regardless.

This explains why the wheels can turn early, remain turned after the body has aligned, or point away from the visible instantaneous direction of travel.

### 4. Several coordinate systems are mixed

The current controller uses:

- SVG path length for trajectory sampling and look-ahead.
- Post-transform screen pixels for bearing and curvature.
- A fixed screen-pixel wheelbase for steering.
- A fixed-size Three.js canvas for the car.

The map is subjected to a CSS perspective transform. That transform changes local screen scale with vertical position, so a fixed distance in SVG coordinates does not correspond to a fixed distance on screen. A fixed 44-pixel wheelbase therefore has a changing relationship to the route geometry.

### 5. A moving-average position is not an explicit differentiable trajectory

`smoothPathPoint()` averages several samples around the current route length. It suppresses GPS noise effectively, but the controller then estimates heading, look-ahead bearing, and curvature from separate collections of samples. Those estimates can respond differently around sharp or irregular geometry.

A single resampled trajectory with explicit tangent and curvature provides a more stable source for all parts of the pose.

## Recommended design

### Principle: one trajectory, one pose

Create one visual vehicle trajectory for each animated route. At a distance `s` along that trajectory, derive:

```text
position(s)
tangent(s)
heading(s)
curvature(s)
```

Every visible vehicle response should originate from those values.

### Step 1: retain the raw GPX line

The Leaflet route remains untouched and continues to reveal the original GPX geometry. No spline or smoothing operation should change the journal's displayed historical line.

### Step 2: build a visual vehicle trajectory

Project route coordinates into one stable two-dimensional map plane and resample them at uniform arc-length intervals. Remove zero-length duplicates and obvious single-point GPS spikes before smoothing.

Two practical smoothing options are:

1. Retain the existing centred weighted moving average, but apply it once to the uniformly resampled path.
2. Build a centripetal Catmull–Rom curve from a reduced set of control points.

Three.js provides `CatmullRomCurve3` and uses the centripetal curve type by default:

- <https://threejs.org/docs/pages/CatmullRomCurve3.html>

Centripetal Catmull–Rom is preferable to a uniform spline because it is less prone to loops and cusps around unevenly spaced control points. It still needs corner-cutting tests against the original route.

### Step 3: parameterize by arc length

Animation progress should map to distance `s`, not to a raw vertex index or an arbitrary spline parameter. A lookup table can map normalized progress to accumulated distance.

The existing GPX time profile can continue to determine how quickly `s` advances. Stops and relative speed changes can therefore remain visible, while pose geometry stays independent of recorded-versus-presentation time compression.

### Step 4: derive chassis heading from the tangent

Estimate the tangent symmetrically around the current distance:

```text
behind = position(s - headingWindow)
ahead  = position(s + headingWindow)
tangent = normalize(ahead - behind)
heading = atan2(tangent.y, tangent.x)
```

The heading window should be defined in a consistent distance domain. If final visual alignment is calculated in screen space, select samples that are approximately a fixed visible distance apart instead of using a fixed SVG length.

Unwrap heading across the `-pi`/`pi` boundary. If additional smoothing is necessary, smooth heading as a function of **distance along the route**, not with a yaw-rate limit in real browser seconds. This ensures the same corner looks the same at different animation durations and frame rates.

### Step 5: derive steering from signed curvature

Estimate signed curvature using three symmetrically spaced trajectory positions or derivatives of the smoothed curve.

For three points, use a robust circumcircle calculation. The sign comes from the two-dimensional cross product of the incoming and outgoing segments. Straight or nearly collinear samples produce zero curvature.

Then calculate:

```text
steeringTarget = atan(visualWheelbase * signedCurvature)
```

Clamp the result to the model's useful visual range. Apply modest frame-independent damping and a steering-rate limit to the wheel pivots only. The body itself remains aligned with the trajectory tangent.

This means the wheels:

- Turn before and through a bend according to the bend's geometry.
- Return toward centre as curvature approaches zero.
- Cannot disagree with a body whose heading is derived from the same curve.

### Step 6: use visible motion for secondary dynamics

Measure distance travelled in the final presentation plane per frame:

```text
visibleSpeed = travelPixels / deltaTime
visibleAcceleration = changeInVisibleSpeed / deltaTime
visibleYawRate = changeInHeading / deltaTime
```

Use these presentation-domain signals for:

- Wheel roll from `travelPixels / wheelRadiusPixels`.
- Pitch from filtered visible acceleration.
- Roll from filtered lateral acceleration, approximately `visibleSpeed² * curvature` after normalization.

Recorded `speedKph` can still influence the playback profile or subtle styling, but it should not be mixed directly with screen-space wheelbase and real-time yaw limits.

### Step 7: preserve the rear-anchor connector

The current projected rear-ground anchor and cubic connector solve a separate visual alignment problem. They should remain in place.

The connector should continue to join:

- The raw GPX reveal point.
- The rear attachment point of the car following the smoothed trajectory.

Changing the pose controller does not require restoring route gaps or fixed canvas offsets.

## Optional later improvements

### True Ackermann wheel angles

The inner and outer front wheels of a real car do not steer by exactly the same angle. Once the central steering angle is stable, separate angles can be calculated from wheelbase `L`, track width `W`, and turn radius `R`:

```text
inner = atan(L / (R - W / 2))
outer = atan(L / (R + W / 2))
```

This is a refinement, not a solution to the current chassis/trajectory mismatch.

### Curvature-based presentation speed

If sharp corners still appear rushed, reduce presentation speed as curvature increases. This is similar in spirit to the curvature regulation used by ROS Navigation's regulated pure pursuit controller. It should be subtle so that the animation still reflects the GPX timing profile.

### Fully integrated bicycle simulation

A true alternative would integrate a kinematic bicycle pose under pure-pursuit or Stanley steering. That would produce genuine closed-loop path tracking, but the car would no longer be guaranteed to remain exactly on the visual route. It would also require cross-track recovery, start alignment, endpoint handling, and more connector movement.

This approach is not recommended unless the design goal changes from “animate the recorded journey” to “simulate a driver attempting to follow the recorded road.”

## Proposed implementation sequence

1. Add a reusable trajectory builder that removes duplicate points and resamples at uniform arc length.
2. Generate a smoothed visual trajectory without changing the Leaflet GPX layer.
3. Expose a sampler returning position, tangent, signed curvature, and progress distance.
4. Replace the look-ahead steering target with `atan(wheelbase * curvature)`.
5. Remove independent real-time yaw-rate limiting from the chassis.
6. Keep angle unwrapping and use only light distance-domain heading smoothing if necessary.
7. Drive wheel roll, pitch, and roll from visible per-frame motion.
8. Preserve and revalidate the projected rear anchor and Bézier connector.
9. Add debug overlays before final tuning.

## Debugging instrumentation

During implementation, provide a development-only overlay showing:

- Current vehicle point.
- Symmetric tangent samples.
- Curvature samples.
- Chassis tangent.
- Front-wheel direction.
- Signed curvature value.
- Steering target and displayed steering.
- Visible speed and yaw rate.
- Rear-anchor attachment error.

This will make steering errors geometric and measurable rather than subjective.

## Validation plan

### Visual cases

Review at least:

1. A long straight section — wheels should be centred and the body should not weave.
2. A broad bend — wheels should turn gradually and the body should remain tangent to motion.
3. A tight bend — steering should reach its clamp smoothly without the chassis sliding sideways.
4. An S-curve — steering should cross zero once, without repeated oscillation.
5. A noisy GPX section — the raw route may wiggle, but the car should remain calm.
6. Start and finish — heading and steering should settle without endpoint jumps.
7. Desktop and mobile layouts — perspective and viewport changes should not reverse or amplify steering.

### Automated measurements

Add browser assertions for:

- Heading error between chassis forward direction and trajectory tangent below a small tolerance.
- Correct steering sign for left and right curvature.
- Near-zero steering on low-curvature segments.
- Bounded steering angle and steering rate.
- No discontinuity when heading crosses `-pi`/`pi`.
- Rear-anchor attachment error below one screen pixel.
- Equivalent pose at a fixed route progress across different frame-rate simulations.

### Comparison modes

For tuning, support a temporary side-by-side or toggle comparison:

- Existing hybrid pure-pursuit controller.
- New curvature-driven path controller.

Use fixed progress checkpoints and screenshots so changes can be assessed consistently.

## Decision summary

| Question | Decision |
| --- | --- |
| Replace Leaflet or Three.js? | No |
| Adopt Threebox? | No; use it only as a reference |
| Modify the raw GPX display? | No |
| Continue using pure pursuit for cosmetic wheel steering? | No |
| Simulate a free vehicle pose? | Not for the current journal design |
| Source chassis heading | Tangent of the visual vehicle trajectory |
| Source front-wheel steering | Signed curvature of the same trajectory |
| Chassis smoothing domain | Distance along the route |
| Secondary body-motion domain | Visible presentation motion |
| Preserve the projected rear anchor and connector? | Yes |

The central rule for the next implementation is simple: **position, body heading, and wheel steering must all describe the same trajectory.**

