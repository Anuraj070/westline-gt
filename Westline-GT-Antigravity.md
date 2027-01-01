# WESTLINE GT
## Master build prompt for Antigravity

Act as the lead gameplay programmer, vehicle dynamics engineer, environment artist, audio designer and playtester on my racing game. Work directly in my open project. Write the code, build the assets, run the game, inspect it in motion, fix problems and leave me a playable build. A plan alone is insufficient.

I want the pleasure of a premium circuit racer. I should admire the car while it is parked, feel its weight the first time I brake, and want another lap the moment I see my time. Use the precision and attention to cars in Gran Turismo as a broad quality reference. Give this game its own identity, cars, tracks, interface, sounds, branding and code.

### 1. Own the first playable release

Build one exceptionally good offline racing event on my Mac. Use these creative defaults unless my existing project already has a clear direction.

- **Westline GT** is the working title. **Sona Headland** is a fictional permanent circuit on India's Konkan coast. **Veyra S6** is an original front-engine, rear-wheel-drive sports coupe. The car carries number 27.
- **Quick Race** puts me fifth on a six-car grid for three laps against five computer drivers. **Time Trial** offers unlimited flying laps, sectors, a personal best and a ghost of my fastest valid lap.
- The priority order is responsive driving, stable performance, a complete race, convincing car and scenery, then refinements. Protect the full loop from starting the game to retrying after the finish.
- Aim for a polished, believable small game. Save online play, an open world, a large garage, career economy, dynamic weather, damage simulation and extensive tuning for later. Keep them out of the menus until they work.

### 2. Start safely and choose a stack

Inspect the project instructions, files, Git status, dependencies, available tools, existing assets and launch process. Preserve my work. If a working engine project exists, extend it in place and translate this brief into its native approach. If the folder is empty, use Vite, strict TypeScript, Three.js with WebGL 2, HTML/CSS for the interface and native browser audio and input. Use the existing package manager or npm with a lockfile. Use compatible installed versions and verify uncertain API calls.

For a new web project, make the game run locally on macOS with one development command after installation. Serve all runtime assets locally. Avoid cloud services, accounts, paid dependencies and required external API keys. Never overwrite unrelated files, publish, purchase or deploy anything. Start with a short implementation plan and proceed straight into the first playable milestone. Resolve routine decisions yourself.

### 3. Give the first minute a rhythm

Open on an actual rendered rear three-quarter view of the car in a shaded pit bay. The warm sky should trace the roof and left fender. Through the opening I can see the start gantry, a stripe of ocean and a moving flag. A single primary button, **Race now**, launches the default event. I can choose Time Trial or Settings without navigating several screens. The first interaction unlocks sound.

Cut to a low shot across the front wheels, then settle into chase view before the lights go out. The sequence is skippable. A row of start lamps lights up and extinguishes together. Let me rev on the grid while holding the car still. Release control and start the race clock on the same simulation step. A brief control hint disappears once I drive.

By the first corner I should have heard at least one upshift, seen the car ahead brake, understood where to turn and felt a difference between braking early and braking late. On the next lap I should recognize the same braking point without an arrow.

### 4. Build a circuit worth learning

Use the closed course in the appendix. Create one continuous road mesh with distance-based UVs, consistent normals, solid shoulders, continuous curbs, runoff, guardrails and terrain that meets the road. Keep the asphalt about 12 m wide. Widen runoff where braking mistakes are likely. The racing surface, collision limits, grid, checkpoints, AI, minimap, scenery placement and ghost progress must all use the same sampled path. Keep enough room outside corners to recover.

| Distance from the line | Driver experience and art direction |
| --- | --- |
| 0–540 m | Pit wall on the right, coastal view on the left. Approach a long right turn beside a cream lighthouse with a red cap. Place readable 150, 100 and 50 m braking boards before turn-in. |
| 540–950 m | Climb through linked bends between red laterite banks and palms. Leave the next apex visible. The sea drops away behind the car. |
| 950–1,280 m | A tight right hairpin at the high point. Make two lines possible here. A deep runoff area and a striped outside wall frame the turn. |
| 1,280–1,780 m | Descend through a flowing left bend toward a faster right. Individual shadows cross the road. A marshal post marks the change of direction. |
| 1,780–2,280 m | Enter a short rock tunnel around 1,850 m. Exit around 2,120 m, heading west toward a sunlit ocean horizon. Give the driver time to see the braking zone ahead. |
| 2,280–2,650 m | A left-right chicane rewards a patient entry. Place contrasting curbs, clear track limits and a short coastal viaduct on the exit. |
| 2,650 m–finish | A broad final right opens onto the main straight. A good exit carries speed across the line. Give the pit building and grandstand a recognizable silhouette. |

Treat the tunnel exit as the signature shot. The sky reflection should travel across the roof, the engine echo should fall away, and the next curb must remain visible even with glare. Test it at racing speed. Place trackside features in deliberate groups with occasional open stretches. Use nearby fence posts for speed, mid-distance trees for depth and hazy headlands far away.

### 5. Make the car desirable from the chase camera

Give the S6 a low, wide stance, long hood, muscular rear arches, compact cabin, clipped tail, two thin interrupted taillights and a dark diffuser. Use pearl ivory paint, a single offset vermilion stripe, graphite wheels and a small hand-designed number panel. Give the opponents other restrained paint schemes and different numbers. Make the brake lights readable in direct sunlight.

Prefer an original authored mesh or a suitable licensed model with separated wheels. If no suitable model is available, make a reusable procedural body using shaped cross-sections, tapered shoulders, rounded panel edges and real wheel openings. Model the glasshouse, pillars, mirrors, lights, tires, rims, discs, calipers, splitter, exhaust and underbody. Fit the wheels to the road at full lock. Verify from the rear, front, side and low angles. Replace any early box body before calling the visuals finished.

Use physically based materials with distinct roughness for clear-coated paint, glass, asphalt, rubber and brushed metal. Give paint a readable environment to reflect. Use inexpensive environment reflections and local lighting changes in the tunnel. Add a grounded contact shadow and a directional sun shadow. Animate front steering, wheel spin, restrained suspension motion, pitch and roll from vehicle state. Brake calipers stay fixed relative to their uprights.

Use a dry late-afternoon setting with a low western sun, cooler shaded asphalt, warm rock and a pale blue sea. Show fine pavement grain, patches, rubber near braking zones and worn edge paint at a believable scale. Use subtle tone mapping, antialiasing and restrained highlights. Avoid heavy bloom, permanent lens dirt, aggressive color filters, prominent speed streaks and excessive camera shake. Every frame should keep the road legible.

### 6. Make driving enjoyable before adding polish

Build a balanced simulation with approachable controls. A beginner should complete a lap on a keyboard. A practiced driver should gain time with earlier throttle, smoother steering and better braking.

- Work in meters, seconds, kilograms and radians. For a custom web implementation use a fixed physics step of 1/120 s with interpolated rendering, a capped catch-up loop and a safe reset of accumulated time after focus loss. If an existing engine uses another stable fixed step, validate it first. Keep game logic independent of render rate.
- Let the player drive freely across and beyond the racing line. A practical first model is a dynamic bicycle model with longitudinal and lateral velocity, heading, yaw rate, front and rear slip angles, tire forces and combined braking/cornering grip. Blend into stable low-speed steering near walking speed. Road elevation and camber should affect the car consistently. Use road contact or suspension probes for wheel heights. Keep visual body motion separate from the collision body.
- Model torque versus RPM, gear ratios, final drive, driveline losses, engine braking, shift interruption, rolling resistance, aerodynamic drag and limited tire traction. Let braking shift load forward. Front saturation should widen a turn. Too much power on exit should be able to rotate the rear progressively. Provide a recoverable slide. Avoid sudden grip switches or forced alignment with the road.
- Tune the automatic gearbox with shift thresholds and hysteresis. It should hold a useful gear through corners. Offer manual shifts with protection against over-revving. Couple engine sound, tachometer, gear and wheel speed to the same physics state.
- Keyboard steering builds and unwinds smoothly, changes direction promptly and scales down at high speed. Preserve fine analog steering with a configurable dead zone and response curve. Make throttle and brake progressive on keyboard. A tap at 180 km/h should let me adjust my line. Holding full steering at parking speed should let me turn around.
- Default to ABS on, moderate traction control and mild stability assistance. Let me reduce them independently. The assists should act through braking, power or stabilizing forces. Show a small indicator only when an assist engages. Make the suggested braking line optional.
- Give asphalt, curbs, grass and gravel different grip, rolling resistance, sound and feedback. Resolve car contacts and wall impacts with swept tests or adequate substeps, sliding friction and low restitution. A glancing scrape should cost speed while preserving control. A direct hit must not launch, tunnel through a wall or leave a car embedded.

Use these fictional starting values as tuning inputs. Measure the outcome in the game and adjust them together.

| Parameter | Starting value |
| --- | --- |
| Mass, wheelbase, effective wheel radius | 1,380 kg, 2.67 m, 0.34 m |
| Torque curve in RPM / Nm | 900 / 195, 2,000 / 320, 3,500 / 435, 5,000 / 470, 6,500 / 440, 7,500 / 365 |
| Gears, final drive, redline | 3.18, 2.15, 1.58, 1.23, 1.00, 0.82. Final drive 3.90. Redline 7,600 RPM. |
| Initial dry-road targets | 0–100 km/h in about 4.5–5.5 s. Braking from 100 km/h to rest in about 34–40 m. |

Use a flat test stretch for the two measurements. Report actual results separately from design targets. These are game tuning goals, never claims of validated real-world physics.

### 7. Make the race fair and replayable

Use a staggered two-column grid entirely behind the line. Leave enough room to launch side by side. For each driver track the last legal checkpoint, distance along the current route, lap number, sector times, finish time and last safe recovery pose. Separate pre-start grid distance from completed laps. The first crossing starts lap one. The next three valid crossings finish the three laps. The race clock runs from lights out.

Place ordered gates every 80–120 m and additional gates around corners that could be cut. Detect directional crossings between successive positions, including at high speed. Keep projection local to recent progress to avoid jumping between nearby roads. Use wrapped distance for the track seam and unwrapped legal progress for ranking. Freeze the order of finished drivers by finish time. Display a clear wrong-way warning with a short delay.

In Time Trial, start on the final straight with enough distance to build speed. Begin timing at the line. Put sectors around 950 m and 2,120 m. Interpolate crossing times within a physics tick. Compare against my best valid lap at the same distance. Save a compact, time-indexed sequence of poses and progress for a translucent, non-colliding ghost. Fade it when it overlaps my car. Let me hide it. Keep the first lap's comparison blank until a reference exists.

Invalidate a trial lap for a reset, missed gate or sustained four-wheels-off shortcut. Explain why immediately and allow the next clean lap. In races, prevent gaining positions through a missed section by requiring recovery behind the missed gate. A reset returns me to a safe, correctly oriented point behind my last valid progress, with the timer running and brief collision protection. Avoid spawning on top of traffic. Keep records separate by circuit version and relevant assist configuration.

For AI drivers, generate a smooth line with sensible turn-in, apex and exit targets. Estimate corner speed from curvature and usable grip, then work backwards through the speed profile to place braking points. Look ahead farther at higher speed. Use the same vehicle limits and contact rules as the player. AI must steer, brake and accelerate.

Give rivals small differences in braking caution, consistency and passing intent. They should look for an open inside or outside line, check alongside space, hold a chosen lane while overlapping, and abandon a blocked pass. Provide recovery for spins and stuck cars. Easy, Sport and Expert should vary pace and consistency within believable limits. Avoid hidden speed boosts, teleporting to catch the player or forcing a dramatic finish.

### 8. Put the driver in control

| Action | Keyboard | Standard controller where supported |
| --- | --- | --- |
| Throttle, brake | W / S or up / down | Right / left trigger |
| Steer | A / D or left / right | Left stick |
| Handbrake | Space | South face button |
| Shift up / down in manual | E / Q | Right / left shoulder |
| Cycle camera | C | North face button |
| Look back | Hold V | Hold right stick click |
| Recover | Hold R for 0.7 s | Hold east face button |
| Pause / resume | Escape | Menu button |
| Toggle ghost in trial | G | West face button |

In automatic mode, require a short hold at rest before selecting reverse with the brake key. Require release and a fresh press if braking down from speed. In manual mode allow neutral and reverse only near rest. Prevent browser shortcuts and page scrolling only while the game owns the relevant input. Handle controller disconnect, window blur and tab switching without stuck controls, lost time or sudden movement on return.

Provide close chase, far chase and hood views. Default to close chase. Begin around 5.6 m behind the car center and 2.1 m above the road, then tune framing by eye. Keep the car in the lower third, with the next turn visible. Use damped translation, near-immediate steering response, slight look-ahead from velocity and a stable horizon. Preserve a sense of slip without a swinging camera. Protect the camera from clipping into terrain, walls and the tunnel roof. Clear smoothing history on recovery.

For a 16:9 screen, try a vertical field of view rising smoothly from 52 to 60 degrees with speed. Allow fixed FOV, camera shake off and reduced motion. Avoid a camera that zooms in and out on every shift. Add cockpit view later if a properly modeled dashboard and interior are available.

### 9. Design the interface like a motorsport display

Use a restrained visual language. Choose warm white type, graphite backing, vermilion accents and tabular numbers. Use a locally available, legible typeface. Let the car and landscape dominate the menu. In a race keep the road, horizon and mirrors unobstructed. Render the interface in screen space with responsive sizing.

- Top left shows position and lap, for example **P5 / 6** and **1 / 3**. In Time Trial give this space to lap count and personal best.
- Top right shows elapsed or current lap time, plus a signed sector delta when meaningful. Use a minus sign for faster times and a plus sign for slower times. Include a text or shape cue alongside color.
- Bottom right shows a large digital speed in km/h, gear, a slim rev arc, shift cue and small input bars. Bottom left shows an accurate, simplified course map with the player's direction and opponent dots.
- Offer a minimal HUD. Put technical data behind a development toggle. Keep prompts brief and suppress them once learned. Never leave a large overlay across the track while driving.
- Pause offers Resume, Restart, Settings and Return to Menu. Confirm abandoning a live run. Results show finishing position, total time, best lap, sectors, personal record if earned, and a prominent Retry action. Let players restart without reloading the page.
- Support keyboard navigation, visible focus, readable contrast, independent sound sliders, sensitivity, assist controls, camera settings and graphics presets. Persist preferences and records locally with versioning and a safe fallback if storage fails.

### 10. Give speed a sound

Use original synthesis or properly licensed, locally stored samples. Blend engine layers by RPM and throttle load with a distinct lift-off sound and short shift cut. Add transmission whine, speed-dependent wind and road noise, tire scrub proportional to slip, curb impacts, gravel and collision sounds. Let nearby opponents move through the stereo field. Blend in short reflections in the tunnel. Use a limiter and smooth volume changes. The car should sound different accelerating and coasting at the same speed.

Prioritize engine and tire feedback. Leave music off for this release. Suspend or mute cleanly on pause. Start and stop sound sources without clicks. Verify that restarting repeatedly does not stack engines.

### 11. Keep the game fast and maintainable

Target 60 FPS at a 1920 × 1080 internal render size on my Mac using a practical preset. Measure before promising it. Cap high-DPI rendering, instance repeated scenery, use distance-based detail, reuse materials, pool effects, cull distant objects and keep per-frame allocations low. Preload assets before the countdown. Keep physics and AI independent of the graphics preset. Reduce reflection cost, shadow range, distant foliage and pixel count before sacrificing control responsiveness or road clarity.

Keep modules focused on input, fixed-step simulation, car data, track sampling, opponent control, race rules, cameras, rendering, audio, interface and persistence. Use one source of truth for each. Expose car, assist, camera and AI settings as editable data. A development overlay should show speed, RPM, gear, throttle, brake, steering, slip, surface, next gate, track distance, frame time and draw calls. Keep it off by default.

Use assets I provide or assets whose license permits this use. Record the source, author, license, modifications and attribution in ASSETS.md. If external assets are unavailable, continue with original procedural assets. Never make a network download necessary to start a race. Document any remaining visual limitations honestly.

### 12. Build in playable milestones

Work in this order. Keep a running build at each checkpoint. Continue automatically while tools and time permit.

1. **Drive one lap.** Set up the project, generate the complete course, create a controllable car, chase camera, surface grip, barriers, recovery, speed display and working lap timer. Run it. Drive the lap or use a reproducible driving test, and label which you performed. Fix seam jumps, control lag and camera issues before expanding.
2. **Finish a race.** Implement the start sequence, five drivers, passing, legal progress, results, pause, retry and Time Trial with records and ghost. Run a complete event and a record-saving trial. Fix broken states.
3. **Make it memorable.** Finish the coupe, terrain, lighting, tunnel, scenery, sound, alternate views and refined interface. Inspect the actual moving game from driving height. Fix the three most visible weaknesses you observe.
4. **Prove it works.** Run automated checks, build for production, profile a crowded start and solo lap, review captured views and repeat regression checks after fixes. Record what remains.

If the session ends early, keep the latest working build, write the exact last verified step, known failures and next implementation task in PROGRESS.md. On a later run, read it and verify the current build before continuing. Do not restart the project or spend the first session on a menu.

### 13. Acceptance tests and handoff

- Automate tests for track closure, ordered directional gates, grid crossing, lap counts, reverse crossings, shortcuts, wrong-way recovery, reset behavior, race order at the seam, sectors, ghost interpolation, invalid records and pause timing.
- Run a fixed input recording with render pacing at 30, 60 and 120 FPS. Compare the car's final pose and elapsed simulation time at the same simulation tick. Investigate meaningful differences. Check launch, straight braking, slalom, a full-lock low-speed turn, throttle lift mid-corner, grass re-entry, a glancing wall strike and a high-speed impact.
- Run at least three seeded three-lap AI races. Check for stuck rivals, traffic jams, impossible overtakes and missed finishes. Test an entire player race from lights to results and a second race after Retry. Complete a clean trial, beat the ghost, invalidate a lap and reload to check persistence.
- Inspect the grid, first braking zone, hairpin, tunnel exit, finish and results at laptop size and widescreen. Look for floating tires, light leaks, camera clipping, illegible numbers, pop-in, flicker and menu overflow. Test in available browsers. List browser, input devices and views actually tested.
- Measure a warmed-up run with all six cars. Give resolution, preset, sample duration, median and 95th-percentile frame time, plus observed stutters. Check repeated restarts for extra render loops, event handlers, graphics resources or audio nodes. Keep targets separate from observations.
- Provide a short README with setup, exact launch commands, controls, tuning locations, tests and troubleshooting. For a fresh web project include working npm scripts for dev, test, build and preview. If possible, run the preview and give me the actual local URL.
- End with a concise handoff stating what I can play now, what was verified, where the evidence is, the biggest remaining weakness and the best next improvement. If graphics, audio or gamepad testing is unavailable, identify precisely what remains unverified. Never invent test results or screenshots.

### Appendix — Sona Headland centerline

Each row below contains one or more points in travel order. Coordinates are [east, up, south] in meters. Use a closed centripetal Catmull–Rom curve with alpha 0.5. The first point is the timing line. Initial travel is toward negative Z. Do not duplicate the first control point at the end.

```json
[
  [0,8,0], [0,8,-180], [0,8,-310], [9,8,-366], [38,8.5,-407],
  [88,10,-427], [154,13,-419], [236,18,-350], [310,23,-322], [388,28,-344],
  [488,31,-426], [551,32,-446], [595,32,-431], [620,32,-393], [614,31,-352],
  [577,30,-322], [494,26,-285], [451,22,-220], [460,18,-140], [525,15,-77],
  [660,13,-25], [730,12,47], [746,12,136], [720,12,231], [664,12,292],
  [572,12,322], [442,12,322], [388,11,340], [339,10,398], [286,9,414],
  [114,8,414], [51,8,393], [12,8,347], [0,8,286], [0,8,150]
]
```

Sample densely, build a cumulative arc-length table, then resample at roughly 1 m spacing. Use distance along the track for all placement. Uniform spline parameter steps do not give equal distances. At the seam, wrap neighbors, tangents and race progress. Match positions and normals while allowing texture coordinates to repeat cleanly.

The reference centerline is approximately 3,122 m long with 24 m of height difference and a maximum grade near 6.9%. Use these as geometry checks. Keep the start grid on the preceding straight. Check wheel contact, wall clearances and sightlines in the running game. If the driving tests justify changing the layout, update dependent placements and invalidate incompatible records.

Start now by inspecting the project and building milestone one.
