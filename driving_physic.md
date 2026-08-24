# Driving physics and GPX line animation

This document describes how the journey animation in `src/app.js` makes the Toyota Land Cruiser look as though it is driving, while the orange line continues to represent the original GPX recording.

The implementation is a visual, kinematic vehicle simulation. It is not a full rigid-body or tyre-friction physics engine. The objective is to preserve the recorded journey, produce believable acceleration and steering, and keep the line visibly attached to a rotating 3D vehicle.

## System overview

The animation deliberately separates three related concepts:

1. **Recorded route:** the untouched GPX polyline displayed by Leaflet.
2. **Displayed vehicle trajectory:** a locally smoothed version of the same route, used to prevent GPS noise from making the car wiggle.
3. **Visual connection:** a short, continuously updated connector between the current GPX point and the car's smoothed trajectory point.

The final frame is composed like this:

```text
Recorded GPX line -> current raw GPX point -> curved connector -> projected rear axle of 3D car
```

The car can therefore move smoothly without rewriting or visually smoothing the historical GPX line.

## 1. Reading the recorded journey

`parseGpx()` reads every track point and retains its latitude, longitude, timestamp, elevation, and other GPX fields.

`createRoutePlayback()` then creates a time-based playback profile:

- Consecutive coordinates are measured with the haversine formula.
- Each sample stores cumulative distance in kilometres.
- GPX timestamps remain the authoritative journey clock.
- Invalid or non-increasing timestamps are discarded.
- Speed is estimated with a symmetric 15-sample window instead of using one point-to-point measurement.
- Implausible visual speed spikes are capped at 140 km/h.

The wider speed window is important. GPS coordinates often move slightly while a vehicle is stationary, and individual samples can imply extreme instantaneous speed changes.

`routePlaybackAt()` uses binary search to locate the two GPX samples surrounding the current playback time. It interpolates their distance and speed, producing a monotonic route-progress value from `0` to `1`.

## 2. Natural acceleration and deceleration

Driving the SVG and car directly from raw GPX progress created abrupt changes. The current implementation passes recorded progress through a critically damped second-order response.

For each animation frame:

```text
omega        = 2 / smoothTime
displacement = displayedProgress - targetProgress
decay        = exp(-omega * deltaTime)
step         = (velocity + omega * displacement) * deltaTime

newVelocity  = (velocity - omega * step) * decay
newProgress  = targetProgress + (displacement + step) * decay
```

The current smoothing time is `0.48` seconds. Frame time is clamped to `0.001-0.05` seconds so a slow frame or restored browser tab cannot create a large movement jump.

The response does not overshoot the target. It produces progressive acceleration when the route begins, smooth changes while following recorded speed variation, and gradual deceleration at the end. The animation can use up to two additional seconds to settle onto the final point.

Displayed speed is derived from the damped progress velocity:

```text
speedKph = progressVelocity
         * totalDistanceKm
         * animationDurationSeconds
         / recordedDurationHours
```

This makes the body dynamics, wheel rotation, and visible forward movement use the same motion state.

## 3. Keeping the line faithful to the GPX data

The orange Leaflet path remains the original GPX geometry. It is revealed with an SVG dash rather than replaced by a newly generated route.

At the start:

```js
path.style.strokeDasharray = `${length} ${length}`;
path.style.strokeDashoffset = `${length}`;
```

During playback:

```js
path.style.strokeDashoffset = `${length * (1 - displayedProgress)}`;
```

At progress `0`, the complete line is hidden. At progress `1`, the dash offset reaches zero and the complete original line is visible.

An earlier version added or subtracted a fixed dash gap to make the line appear beneath the vehicle. That was incorrect: it made the line visibly lead or trail the model, especially on turns. The current version never offsets GPX progress for visual alignment.

## 4. Smoothing the car without smoothing the line

The vehicle does not use the raw point tangent because small GPX direction changes made the large 3D model oscillate.

`smoothPathPoint()` samples nine positions around the requested SVG path length with these weights:

```text
1, 2, 3, 4, 5, 4, 3, 2, 1
```

The sampling radius changes with speed:

```text
radius = clamp(20 + speedKph * 0.2, 20, 44)
```

At higher speeds the model ignores a wider range of short route irregularities. At the start and finish, the smoothed result blends back to the exact endpoint so the vehicle does not jump.

Only the vehicle trajectory is smoothed. The orange line still exposes the raw GPX path.

## 5. Chassis direction and front-wheel steering

The model uses a simplified bicycle/Ackermann-style controller.

### Chassis heading

The body heading comes from a chord spanning the current vehicle point:

```text
halfWheelbase = clamp(20 + speedKph * 0.05, 20, 26)
rearSample    = smoothPoint(routeLength - halfWheelbase)
frontSample   = smoothPoint(routeLength + halfWheelbase)
bodyTangent   = frontSample - rearSample
```

Using a wheelbase chord is substantially more stable than orienting the body from one tiny GPX segment.

The SVG route is inside a CSS-perspective map. Therefore the heading cannot be calculated reliably in untransformed SVG coordinates. Hidden SVG anchors are placed at the samples, and `getBoundingClientRect()` converts them to their final on-screen coordinates after the map tilt. Heading is then calculated in the same screen plane in which the car is rendered.

### Look-ahead steering

The chassis follows the wheelbase tangent, while the front wheels steer toward a farther point:

```text
lookAheadDistance = clamp(58 + speedKph * 0.42, 58, 104)
```

Longer look-ahead at higher speed reduces steering oscillation. Given the angle `alpha` from the chassis tangent to the look-ahead point and its screen-space distance `Ld`, curvature is:

```text
curvature = 2 * sin(alpha) / Ld
steering  = atan(visualWheelbase * curvature)
```

The visual wheelbase is currently `44` screen pixels. Steering is limited to approximately `±20.6°` (`±0.36` radians).

Separating chassis direction from front-wheel steering was essential. Pointing the whole body directly at the look-ahead target caused the car to slide sideways into turns like a dragged object.

## 6. Frame-independent body response

The Three.js vehicle update receives the `requestAnimationFrame` timestamp and calculates `deltaTime` each frame.

Current response limits are:

- Speed damping rate: `3.2 / second`
- Steering damping rate: `8 / second`
- Body roll and pitch damping rate: `5 / second`
- Low-speed yaw response: `7.5 / second`
- High-speed yaw response: `6 / second`
- Maximum low-speed yaw rate: `1.8 rad/s`
- Maximum high-speed yaw rate: `1.35 rad/s`

Yaw error is wrapped to the shortest angular direction before damping. This prevents a transition such as `359° -> 1°` from rotating the model almost a complete turn.

The car has no cyclic vertical bob. Its height remains fixed on the flat map plane. Small body motions are derived from driving state instead:

- Roll responds to yaw rate and speed.
- Pitch responds to acceleration or braking.
- Both are deliberately limited to a few degrees.

## 7. Wheel rigging and rotation

The downloaded GLB did not provide a convenient named animation rig. After loading, the code:

1. Traverses all model meshes.
2. Identifies the four tyres using their material and circular bounding-box proportions.
3. Collects nearby wheel components.
4. Reparents each wheel assembly beneath a steering pivot and rolling pivot.
5. Adds the two forward wheel pivots to the steering group.

Front steering pivots rotate around the vertical axis. All four rolling pivots spin from actual screen distance travelled:

```text
wheelAngle -= min(24, travelPixels) / 9
```

This makes wheel speed frame-rate independent. It also prevents a restored browser tab from applying an enormous one-frame wheel rotation.

## 8. Making the GPX line emerge from the car

Because the car follows a smoothed trajectory and the line follows the raw GPX path, their current points can differ slightly. `updateJourneyTrailConnector()` bridges them with a short cubic Bézier curve.

The curve is constructed as:

```text
M rawGpxTip
C controlAlongRawRoute,
  controlAgainstCarDirection,
  smoothedCarTip
```

The first control point continues the incoming GPX tangent. The second approaches the car along its wheelbase direction. The connector uses the same colour, stroke width, opacity, round cap, and round join as the Leaflet route.

The connector sits in the map's SVG layer, below the fixed 3D vehicle overlay. Its final portion is therefore hidden beneath the rendered car, making the orange route appear to emerge from underneath the vehicle rather than terminating beside it.

## 9. The alignment problem and final solution

The most difficult bug was caused by aligning the route to a fixed canvas coordinate.

The vehicle canvas is always 132 by 132 pixels, but the Land Cruiser rotates inside that canvas. A fixed anchor such as `(66, 96)` does not remain under the same visible wheel as the model yaws. The route could be mathematically attached to the canvas while still appearing separated from the car.

The final implementation uses an actual 3D point beneath the rear axle:

```js
const rearGroundAnchor = new THREE.Vector3(0, 0.04, 1.35);
```

After applying the current vehicle rotation, pitch, and roll, this point is transformed from vehicle-local space to world space and projected through the same Three.js camera:

```js
const projected = vehicle
  .localToWorld(rearGroundAnchor.clone())
  .project(camera);
```

Normalised device coordinates are converted to canvas pixels:

```text
canvasX = (projectedX * 0.5 + 0.5) * 132
canvasY = (-projectedY * 0.5 + 0.5) * 132
```

The CSS stage displays the canvas at scale `1.12` around an origin of `50% 72%`, so the attachment coordinate is corrected for that transform:

```text
attachmentX = 66    + (canvasX - 66)    * 1.12
attachmentY = 95.04 + (canvasY - 95.04) * 1.12
```

These values are returned from the Three.js update and stored as CSS custom properties:

```css
--vehicle-anchor-x
--vehicle-anchor-y
```

The overlay is positioned so this projected rear-axle point—not the canvas centre—lands exactly on the connector endpoint:

```css
transform: translate3d(
  calc(var(--vehicle-x) - var(--vehicle-anchor-x)),
  calc(var(--vehicle-y) - var(--vehicle-anchor-y)),
  0
);
```

Because the anchor is recalculated every frame, the route remains attached while the vehicle turns. Automated browser checks measured less than `0.01` screen pixels of error near the journey start and less than `0.004` pixels during a later turn.

The arrival animation now changes only opacity. Scaling or translating the stage during arrival would temporarily invalidate the projected attachment calculation and visually disconnect the route again.

## 10. Per-frame update order

The animation performs these operations in order:

1. Convert animation time into target GPX time.
2. Interpolate recorded GPX distance and speed.
3. Apply critically damped progress smoothing.
4. Reveal the raw GPX line to the damped progress point.
5. Calculate the raw GPX tip.
6. Calculate the smoothed car position and wheelbase samples.
7. Convert heading samples to transformed screen coordinates.
8. Calculate body heading, look-ahead curvature, and steering.
9. Update the cubic connector from raw GPX tip to car trajectory.
10. Update yaw, front-wheel steering, wheel roll, body pitch, and body roll.
11. Render the Three.js scene.
12. Project the 3D rear-axle ground point into canvas coordinates.
13. Position the canvas so that projected point lands on the SVG connector endpoint.

## 11. Important tuning values

| Behaviour | Current value | Effect of increasing it |
| --- | ---: | --- |
| Journey draw duration | 18 s | Slower overall playback |
| Progress smooth time | 0.48 s | Softer acceleration, more lag |
| Trajectory radius | 20-44 SVG units | Less GPX wiggle, more corner cutting |
| Look-ahead distance | 58-104 SVG units | More stable steering, earlier turns |
| Visual wheelbase | 44 px | Larger steering response for the same curvature |
| Steering limit | ±0.36 rad | Allows sharper visible wheel angles |
| Yaw-rate limit | 1.35-1.8 rad/s | Allows quicker chassis rotation |
| Wheel roll divisor | 9 px | Larger value makes wheels rotate more slowly |
| Rear ground anchor | `(0, 0.04, 1.35)` | Changes where the line visually meets the model |
| Canvas stage scale | 1.12 | Changes rendered vehicle size and requires anchor correction |

## 12. Useful references

- [CMU: Implementation of the Pure Pursuit Path Tracking Algorithm](https://publications.ri.cmu.edu/implementation-of-the-pure-pursuit-path-tracking-algorithm)
- [ROS 2: Regulated Pure Pursuit Controller](https://docs.ros.org/en/iron/p/nav2_regulated_pure_pursuit_controller/standard_docs/README.html)
- [MathWorks: Bicycle Kinematics](https://www.mathworks.com/help/nav/ref/bicyclekinematics.html)
- [MathWorks: Velocity Profiler](https://uk.mathworks.com/help/driving/ref/velocityprofiler.html)
- [Unity: Mathf.SmoothDamp](https://docs.unity3d.com/ja/current/ScriptReference/Mathf.SmoothDamp.html)
- [Unity: Wheel Collider](https://docs.unity3d.com/kr/2018.3/Manual/class-WheelCollider.html)
- [Three.js: MathUtils](https://threejs.org/docs/pages/MathUtils.html)
- [MDN: requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/window/requestAnimationFrame)
