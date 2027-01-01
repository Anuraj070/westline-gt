# WESTLINE GT — Sona Headland

Offline 3D GT circuit racer built with Vite, strict TypeScript, Three.js (WebGL 2), native Web Audio API, and Gamepad API. Runs entirely locally with zero external runtime downloads, accounts, or API keys.

## Quick Start

```bash
npm install
npm run dev       # Development server (http://127.0.0.1:5173)
```

Production build & preview:

```bash
npm run build     # TypeScript strict check + Vite bundle into dist/
npm run preview   # Serve dist/ at http://127.0.0.1:4173
```

Automated acceptance tests:

```bash
npm test          # Vitest suite (track, physics calibration, race rules, 3 AI races)
```

## Event Modes

- **Quick Race**: Start P5 on a staggered 6-car grid for 3 laps at **Sona Headland** (Konkan coast, India) against 5 distinct AI drivers (`Easy`, `Sport`, `Expert`).
- **Time Trial**: Unlimited flying laps starting on the final straight, sector splits (~950 m & ~2,120 m), signed live deltas, versioned local personal bests, and a translucent non-colliding ghost of your fastest valid lap.

## Controls

| Action | Keyboard | Controller |
| --- | --- | --- |
| Throttle / Brake | `W` / `S` or `↑` / `↓` | Right / Left trigger |
| Steer | `A` / `D` or `←` / `→` | Left stick |
| Handbrake | `Space` | South face button |
| Shift Up / Down (Manual) | `E` / `Q` | RB / LB |
| Cycle Camera | `C` | North face button |
| Look Back | Hold `V` | Hold right stick click |
| Recover to Track | Hold `R` (0.7 s) | Hold east face button |
| Pause / Resume | `Escape` | Menu button |
| Toggle Ghost (Time Trial) | `G` | West face button |
| Development Overlay | `` ` `` or `F3` | — |

## Architecture & Tuning Locations

- **Track centerline & zones**: `src/config/trackData.ts`, `src/track/spline.ts`, `src/track/trackModel.ts`, `src/track/gates.ts`
- **Vehicle physics & tuning**: `src/config/vehicleConfig.ts`, `src/physics/vehicle.ts`, `src/physics/collisions.ts`, `src/physics/simulation.ts`
- **Assists, input & AI difficulty**: `src/config/assistConfig.ts`, `src/input/inputManager.ts`, `src/ai/racingLine.ts`, `src/ai/driver.ts`
- **Camera rig**: `src/config/cameraConfig.ts`, `src/camera/cameraRig.ts`
- **Rendering & procedural assets**: `src/render/textures.ts`, `src/render/carModel.ts`, `src/render/trackMesh.ts`, `src/render/environmentMesh.ts`
- **Race rules, ghost & persistence**: `src/race/rules.ts`, `src/race/ghost.ts`, `src/storage/persistence.ts`
- **Procedural audio**: `src/audio/engineAudio.ts`
- **UI**: `src/ui/styles.css`, `src/ui/hud.ts`, `src/ui/menus.ts`

## Troubleshooting

- **No sound**: Browser audio unlocks on the first click (`Race now`, `Time Trial`, or `Settings`). Check that your system audio is unmuted and the **Master** slider in Settings is raised.
- **Frame rate drops on Retina / battery**: Switch **Graphics Preset** in Settings from `Balanced` to `Performance` (caps pixel ratio to `1.0` and reduces shadow map resolution).
- **Reset saved records/settings**: Clear `westline-gt-save-v1` from browser `localStorage`.
- **Inspect landmarks directly**: Append `?inspect=grid`, `?inspect=turn1`, `?inspect=hairpin`, `?inspect=tunnel`, `?inspect=viaduct`, `?inspect=results`, or `?inspect=profile` to the URL.
