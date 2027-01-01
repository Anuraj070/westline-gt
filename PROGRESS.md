# PROGRESS.md — WESTLINE GT (Sona Headland)

**Last Verified Milestone:** Milestone 4 — Automated Tests, Live Visual Review (Passes 1–3), Production Build & Profiling Complete.
**Live Preview URL:** `http://127.0.0.1:4173/` (`npm run preview`)

---

## Completed Milestones

- **Milestone 1 — Drive One Lap**
  - Vite + strict TypeScript + Three.js (WebGL 2) + Vitest scaffolded; `Westline-GT-Antigravity.md` preserved untouched.
  - Closed centripetal Catmull–Rom track (`alpha = 0.5`), arc-length resampled at ~1 m spacing (`src/track/spline.ts`, `src/track/trackModel.ts`, `src/track/gates.ts`).
  - Deterministic `1/120 s` fixed-step vehicle physics (`src/physics/vehicle.ts`, `collisions.ts`, `simulation.ts`) with dynamic bicycle model, load transfer, Pacejka-inspired combined-slip ellipse, ABS/TC/ESC, automatic/manual transmission with hysteresis & over-rev protection, and low-speed Ackermann blend.
  - Fixed two real defects caught by Vitest: low-speed tire force fade (stationary steered wheel previously pushed the car backward at light throttle) and `recoverVehicle` lateral-clearance threshold (`4.2^2 < 18` previously caused fallback to offset `0`).

- **Milestone 2 — Finish a Race**
  - Staggered 6-car grid behind `s = 0` (player at P5), skippable intro sweep, 5-lamp start gantry countdown, simultaneous release & race clock start.
  - Ordered directional gates + anti-cut apex gates, sub-tick crossing interpolation, wrong-way detection, recovery (`Hold R` 0.7 s) with invulnerability, Pause/Confirm-abandon/Restart/Results without page reload.
  - Time Trial solo flying laps, sector deltas, versioned `localStorage` persistence (`westline-gt-save-v1`), and translucent proximity-fading ghost (`src/race/ghost.ts`).
  - Curvature-relaxed racing line + backward braking profile + 5 physics-bound AI rivals with lane-aware passing & stuck recovery (`src/ai/racingLine.ts`, `src/ai/driver.ts`).

- **Milestone 3 — Make It Memorable**
  - Sculpted procedural **Veyra S6** coupe (`src/render/carModel.ts`) with clearcoat PBR paint, `#27` Pearl Ivory + offset Vermilion stripe livery + 5 AI liveries, recessed dark wheel liners, ducktail, diffuser, twin exhausts, daylight-readable taillights/brake lamps, fixed non-spinning calipers, and merged 10-spoke rims.
  - Late-afternoon Konkan Coast world (`src/render/environmentMesh.ts`, `src/render/trackMesh.ts`): golden-hour sky dome + PMREM live reflections, Arabian Sea GLSL shader, undulating distant headlands, seamless heightfield terrain, red laterite climb banks, concrete pit bay & warm strip lights, grandstand, fluttering coastal flag, cream lighthouse with red cap, striped hairpin chevron wall, marshal post, coastal viaduct, rock tunnel (`1,845–2,120 m`) with warm interior strips, `150/100/50` braking boards, and instanced fence posts / 8-frond coconut palms / multi-lobed coastal trees.
  - Procedural Web Audio engine (`src/audio/engineAudio.ts`), Camera Rig (`src/camera/cameraRig.ts`: close chase, far chase, hood, look-back, tunnel roof & wall clamping), and responsive motorsport HUD & Settings (`src/ui/*`).

- **Milestone 4 — Prove It Works**
  - Production build (`tsc --noEmit && vite build`) passes cleanly (`429 ms`, `dist/assets/index-Bn9wn8Yg.js` 626.69 kB).
  - Full Vitest suite passes (`14/14` tests across 4 files).
  - Live browser visual QA (Passes 1–3 + final micro-check) and real frame profiling completed at `http://127.0.0.1:4173/`.

---

## Verified Measurements (Actual Observed Values vs. Targets)

| Check | Measured Value | Target / Spec |
| --- | --- | --- |
| Track centerline length | `3,121.8 m` | ~`3,122 m` |
| Track elevation difference | `24.12 m` | ~`24 m` |
| Track max grade | `6.86%` | ~`6.9%` |
| Flat-stretch `0–100 km/h` | `4.54 s` | `4.5–5.5 s` |
| Flat-stretch `100–0 km/h` braking | `34.90 m` | `34–40 m` |
| Determinism (30 / 60 / 120 FPS) | Exact match at tick 720 (`< 1e-5` delta) | Match at identical tick |
| AI Race `seed=101` (`easy`) | `6/6` finished, total `324.2 s`, best lap `103.52 s`, stuck `0` | All finish, 0 stuck |
| AI Race `seed=202` (`sport`) | `6/6` finished, total `300.3 s`, best lap `96.13 s`, stuck `0` | All finish, 0 stuck |
| AI Race `seed=303` (`expert`) | `6/6` finished, total `286.7 s`, best lap `91.36 s`, stuck `0` | All finish, 0 stuck |
| Frame profile (`1920 × 1200`, `balanced`, 6 cars, `2500 ms`, `150` samples) | median `16.7 ms`, p95 `17.6 ms`, `0` stutters > `33.3 ms`, `461` draw calls | 60 FPS (`16.7 ms`) |
| Restart resource leak check (3 consecutive restarts) | `geometries: 411`, `textures: 27`, `programs: 24`, `audioVoices: 0` identical across restarts 1–3 | No growth |

> Note: Game physics targets are tuning benchmarks for enjoyable circuit racing, not validated real-world vehicle telemetry.

---

## Visual Review Passes & Fixes Applied

1. **Pass 1 (`1280 × 800`)** caught inverted triangle winding on the car shell/glasshouse, black pit wall occlusion on the title screen, intro camera clipping inside the wheel arch, dark asphalt, primitive cone palms, and Settings modal footer overflow.
   - **Fixed:** Outward signed-volume winding check + solid caps, concrete pit apron + shifted bay wall + warm strip lights, wider front-3/4 intro sweep, brighter asphalt grain texture, 8-frond arched coconut palms + multi-lobed trees, merged wheel spokes, and scrollable Settings panel with sticky `Done` footer.
2. **Pass 2 (`1280 × 800` + `?inspect=profile` at `1920 × 1200`)** verified solid car #27, crisp Settings footer, Pause/Results overlays, and captured the real 60 FPS frame profile & 3-restart leak check. Caught pyramid cone headlands, sawtooth barrier normals, overhanging roof cap edge, and `?inspect=turn1` false corner-cut banner.
   - **Fixed:** Smooth undulating coastal headland ridges, continuous explicit wall normals, tucked flush roof cap, brightened satin graphite rims & hemisphere fill, synced gate indices inside `setCarAtS`, moved `?inspect=turn1` to `s=165` and `?inspect=tunnel` to `s=2045`.
3. **Pass 3 (`1280 × 800`)** verified smooth headlands, smooth barrier shading, flush roofline, crisp `100`/`50` boards & lighthouse, zero corner-cut banner, zero tunnel sky leaks — and caught angular terrain wedges poking through the curved tunnel walls.
   - **Fixed:** Kept tunnel-corridor terrain below road height until `dist > 22 m` (`src/render/environmentMesh.ts`).
4. **Final Micro-Check (`1280 × 800`)** verified Time Trial launch (`BEST LAP --:--.---`, `LAP OUT`, clean acceleration on `W`) and confirmed **zero** terrain clipping wedges inside the curved rock tunnel.

---

## Architecture Decisions

- **Pure headless simulation**: `src/track/`, `src/physics/`, `src/race/`, and `src/ai/` have zero DOM or Three.js dependencies, allowing deterministic Node/Vitest execution at `1/120 s`.
- **Single source of truth**: Road mesh, curbs, barriers, physics collisions, gates, grid, AI line, minimap, ghost progress, and landmarks all derive from `TrackModel`.
- **Diagnostic URL views**: `?inspect=grid|turn1|hairpin|tunnel|viaduct|results|profile` enable reproducible landmark inspection and profiling without affecting normal gameplay.

---

## Remaining Limitations & Unverified Items

- **Visual weaknesses remaining:** Backlit asphalt stays dark charcoal straight into the low western sun (muting tire-to-road contrast); car wheels read dark inside shaded pit bay; procedural coupe lacks fine panel seams/cockpit interior; `drawCalls` (`461`) still has headroom for merging static trackside props if targeting lower-power GPUs.
- **Not verified in this automated run:** Physical hardware gamepad input, live audible Web Audio mixing/balance through speakers, full manual 3-lap human playthrough from lights-out to checkered flag, and beating/reloading a persisted Time Trial ghost in the live browser (ghost interpolation, delta, invalidation, and recovery are verified via Vitest).
- **Best next improvement:** Add a subtle procedural cockpit/steering wheel view, tire-smoke & gravel dust pooled particles, and merge remaining static gantry/pier/parapet meshes to cut draw calls under `150`.
