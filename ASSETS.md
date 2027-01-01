# ASSETS.md — WESTLINE GT

All runtime visual and audio assets in **WESTLINE GT** are **100% original and procedurally generated locally** at runtime. Zero external textures, 3D models, fonts, sound files, CDNs, or third-party licensed assets are loaded.

| Category | Asset | Source / License | Notes |
| --- | --- | --- | --- |
| 3D Vehicle | Veyra S6 (#27 & 5 AI liveries) | Original procedural geometry (`src/render/carModel.ts`) | Lofted coupe shell with outward signed-volume winding check, fastback glasshouse, recessed dark wheel liners, ducktail, diffuser, twin exhausts, fixed brake calipers, merged 10-spoke concave rims. |
| Car Liveries & Panels | `#27` Pearl Ivory/Vermilion + `#14`, `#08`, `#42`, `#73`, `#91` | Original HTML5 Canvas textures (`src/render/textures.ts`) | `1024 × 1024` metallic grain paint map with single offset stripe + `256 × 192` door & rear number plates. |
| Track Surfaces | Asphalt (albedo, roughness, bump), curbs, gravel, grass, laterite, basalt, hairpin chevrons, checkered line | Original HTML5 Canvas textures (`src/render/textures.ts`) | Tiled cleanly with distance-based UVs and vertex-colored braking-zone rubber marks. |
| Signage | `150`, `100`, `50` braking marker boards | Original HTML5 Canvas textures (`src/render/textures.ts`) | High-contrast motorsport marker boards placed before Turn 1, Hairpin, and Chicane. |
| Environment | Konkan Coast heightfield, Arabian Sea shader, golden-hour sky dome, pit bay, grandstand, lighthouse, marshal post, rock tunnel, coastal viaduct, 8-frond coconut palms, coastal trees | Original procedural Three.js geometry & GLSL shaders (`src/render/environmentMesh.ts`) | Instanced fence posts, palms, and coastal trees; smooth undulating distant headlands. |
| Audio | Engine harmonics, lift-off burble, shift cut, transmission whine, tire scrub, wind, gravel, curb rumble, impacts, tunnel slapback echo, 2 stereo-panned rival voices | Original procedural Web Audio API synthesis (`src/audio/engineAudio.ts`) | No external audio samples; dynamics limiter protects against clipping. |
| Typography | System sans-serif stack (`-apple-system`, `SF Pro Display`, `Helvetica Neue`) | OS-provided local fonts | Tabular numeric rendering via `font-variant-numeric: tabular-nums`. |

## Honest Visual Limitations

- Because no external CAD/Blender `.glb` coupe model was present, the Veyra S6 is a procedural lofted coupe silhouette without sculpted door-handle seams, brake cooling ducts, wipers, or a full cockpit interior dashboard (hence hood view is provided instead of cockpit view).
- Environmental foliage uses instanced multi-frond palms and multi-lobed coastal canopy trees rather than alpha-mapped botanical cards.
- There is no dynamic weather, wet-track shader, tire smoke particle emitter, or soft-body crash deformation in this first release.
