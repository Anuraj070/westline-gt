import * as THREE from 'three';
import {
  BRAKING_BOARDS,
  TUNNEL_END_S,
  TUNNEL_START_S,
  VIADUCT_END_S,
  VIADUCT_START_S,
} from '../config/trackData.ts';
import type { TrackModel } from '../track/trackModel.ts';
import type { TextureBundle } from './textures.ts';

export interface EnvironmentResult {
  group: THREE.Group;
  skyMesh: THREE.Mesh;
  oceanMesh: THREE.Mesh;
  gantryLights: THREE.MeshStandardMaterial[];
  sunDirection: THREE.Vector3;
  flagMesh: THREE.Mesh;
  update: (time: number) => void;
  setGantryState: (litCount: number, allOut: boolean) => void;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Generates a late-afternoon golden-hour Konkan coast sky dome with a low
 * western sun over the Arabian Sea, subtle warm horizon haze, and cool zenith.
 */
function buildSkyDome(sunDir: THREE.Vector3): { mesh: THREE.Mesh; material: THREE.ShaderMaterial; geo: THREE.BufferGeometry } {
  const geo = new THREE.SphereGeometry(2600, 32, 20);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenithColor: { value: new THREE.Color('#2c5884') },
      uMidColor: { value: new THREE.Color('#6f96b8') },
      uHorizonColor: { value: new THREE.Color('#e8be8e') },
      uSunColor: { value: new THREE.Color('#fff2d2') },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunColor;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 sky = mix(uHorizonColor, uMidColor, pow(h, 0.48));
        sky = mix(sky, uZenithColor, pow(h, 1.25));

        float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
        // Restrained warm golden glow (no blown-out neon glare!)
        sky += uSunColor * pow(sunDot, 10.0) * 0.24;
        sky += uSunColor * pow(sunDot, 180.0) * 0.85;
        sky += vec3(1.0, 0.96, 0.88) * smoothstep(0.9985, 0.9996, sunDot) * 1.4;

        // Soft warm sea-level fade below horizon
        if (d.y < 0.0) {
          sky = mix(uHorizonColor * 0.72, vec3(0.18, 0.30, 0.40), clamp(-d.y * 4.0, 0.0, 1.0));
        }
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, material);
  return { mesh, material, geo };
}

export function buildEnvironment(track: TrackModel, textures: TextureBundle): EnvironmentResult {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const d = <T extends { dispose: () => void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  // Low western late-afternoon sun: sits over the ocean when exiting tunnel heading west (-X)
  // and casts warm grazing rim light across the Veyra S6 in the pit bay!
  const sunDirection = new THREE.Vector3(-0.91, 0.27, 0.14).normalize();

  // 1. Sky Dome
  const sky = buildSkyDome(sunDirection);
  d(sky.geo);
  d(sky.material);

  // 2. Arabian Sea Ocean Plane (West & South coastline below the circuit bluff)
  const oceanGeo = d(new THREE.PlaneGeometry(5200, 5200, 1, 1));
  const oceanMat = d(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDirection },
        uDeepColor: { value: new THREE.Color('#235271') },
        uShallowColor: { value: new THREE.Color('#3b738c') },
        uSkyHorizon: { value: new THREE.Color('#d8b893') },
        uSunColor: { value: new THREE.Color('#fff0cf') },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uDeepColor;
        uniform vec3 uShallowColor;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSunColor;
        varying vec3 vWorldPos;
        void main() {
          vec3 V = normalize(cameraPosition - vWorldPos);
          float w1 = sin(vWorldPos.x * 0.045 + uTime * 0.85) * 0.5 + 0.5;
          float w2 = cos(vWorldPos.z * 0.055 - uTime * 0.65 + vWorldPos.x * 0.02) * 0.5 + 0.5;
          vec3 N = normalize(vec3((w1 - 0.5) * 0.06, 1.0, (w2 - 0.5) * 0.06));
          float fresnel = pow(1.0 - max(dot(V, N), 0.0), 3.6);
          vec3 col = mix(uDeepColor, uShallowColor, 0.35 + 0.25 * w1);
          col = mix(col, uSkyHorizon * 0.85, fresnel * 0.72);
          vec3 H = normalize(normalize(uSunDir) + V);
          float spec = pow(max(dot(N, H), 0.0), 140.0);
          col += uSunColor * spec * 0.55;
          // Gentle distance fog blend
          float dist = length(cameraPosition.xz - vWorldPos.xz);
          float fog = smoothstep(550.0, 2200.0, dist);
          col = mix(col, uSkyHorizon * 0.86, fog * 0.82);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    }),
  );
  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.rotation.x = -Math.PI / 2;
  oceanMesh.position.set(180, -0.5, -20);
  group.add(oceanMesh);

  // 3. Seamless Heightfield Konkan Coast Terrain carved cleanly under the road bed
  const terrainW = 1480;
  const terrainD = 1420;
  const segX = 112;
  const segZ = 108;
  const terrainGeo = d(new THREE.PlaneGeometry(terrainW, terrainD, segX, segZ));
  terrainGeo.rotateX(-Math.PI / 2);
  const tCenterX = 360;
  const tCenterZ = -10;
  terrainGeo.translate(tCenterX, 0, tCenterZ);

  const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
  const vCount = posAttr.count;
  const tColors = new Float32Array(vCount * 3);

  // Pre-build a coarse spatial lookup of track points every 6m for fast terrain carving
  const coarseSamples = [];
  for (let i = 0; i < track.count; i += 6) coarseSamples.push(track.samples[i]);

  for (let i = 0; i < vCount; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);

    let bestDistSq = Infinity;
    let nearest = coarseSamples[0];
    for (let j = 0; j < coarseSamples.length; j++) {
      const s = coarseSamples[j];
      const dx = x - s.pos.x;
      const dz = z - s.pos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        nearest = s;
      }
    }
    const dist = Math.sqrt(bestDistSq);

    // Coastal cliff drop-off on the West (x < -16) and South/West ocean view
    const westCliff = smoothstep(-28, 36, x);
    const hillWave =
      Math.sin(x * 0.0085 + 0.4) * Math.cos(z * 0.0075 - 0.3) * 14 +
      Math.sin((x + z) * 0.017) * 5.2 +
      Math.cos(x * 0.025 - z * 0.019) * 2.4;

    // Higher coastal headland mound over the rock tunnel (1845..2120m)
    let tunnelRidgeBoost = 0;
    if (nearest.s >= TUNNEL_START_S - 45 && nearest.s <= TUNNEL_END_S + 45) {
      const tIn = smoothstep(TUNNEL_START_S - 45, TUNNEL_START_S + 35, nearest.s);
      const tOut = 1 - smoothstep(TUNNEL_END_S - 35, TUNNEL_END_S + 45, nearest.s);
      const env = tIn * tOut * (1 - smoothstep(10, 75, dist));
      tunnelRidgeBoost = env * 22;
    }

    // Coastal dip below viaduct (2515..2655m)
    let viaductCut = 0;
    if (nearest.s >= VIADUCT_START_S - 20 && nearest.s <= VIADUCT_END_S + 20) {
      const vIn = smoothstep(VIADUCT_START_S - 20, VIADUCT_START_S + 18, nearest.s);
      const vOut = 1 - smoothstep(VIADUCT_END_S - 18, VIADUCT_END_S + 20, nearest.s);
      viaductCut = vIn * vOut * (1 - smoothstep(0, 48, dist)) * 13.5;
    }

    // Base natural terrain elevation blending smoothly toward track height near corridor
    const naturalY = -6 + westCliff * 14 + Math.max(0, x - 180) * 0.022 + hillWave * westCliff;
    const roadCarveW = Math.max(nearest.barrierLeft, nearest.barrierRight) + 5.0;
    const blend = smoothstep(roadCarveW, roadCarveW + 58, dist);
    let y = (nearest.pos.y - 0.32) * (1 - blend) + naturalY * blend;

    // Ensure terrain never pokes through road corridor, runoff, or tunnel walls
    if (dist < roadCarveW + 2.5 && tunnelRidgeBoost < 0.1) {
      y = Math.min(y, nearest.pos.y - 0.34);
    }

    // Keep terrain cleanly below the road inside the tunnel envelope (dist < 22 m)
    // so coarse grid triangles NEVER slice across the curved tunnel liner!
    if (tunnelRidgeBoost > 0.1) {
      if (dist < 22.0) {
        y = Math.min(y, nearest.pos.y - 0.85);
      } else {
        y = Math.max(y, nearest.pos.y + tunnelRidgeBoost * smoothstep(22.0, 36.0, dist) - 0.5);
      }
    }
    y -= viaductCut;

    // Slight elevated Konkan laterite banks flanking the climbing esses (540..950m)
    if (nearest.s >= 540 && nearest.s <= 955 && dist > 14 && dist < 52) {
      const cEnv = smoothstep(540, 610, nearest.s) * (1 - smoothstep(900, 955, nearest.s));
      y += cEnv * Math.sin(((dist - 14) / 38) * Math.PI) * 9.5;
    }

    // Keep far edges gently dipping under ocean on western/southern coast
    if (x < -120 || z > 520 || z < -540) {
      const edgeFade = Math.max(
        smoothstep(-120, -280, x),
        smoothstep(520, 680, z),
        smoothstep(-540, -680, z),
      );
      y = y * (1 - edgeFade) + (-5.5) * edgeFade;
    }

    posAttr.setY(i, y);

    // Vertex colors: coastal grass vs red laterite cliffs vs warm sandy shoreline
    if (y < 2.2) {
      tColors[i * 3] = 0.72;
      tColors[i * 3 + 1] = 0.64;
      tColors[i * 3 + 2] = 0.50; // warm shore sand
    } else if (
      (nearest.s >= 530 && nearest.s <= 965 && dist > 12 && dist < 58) ||
      (nearest.s >= 1825 && nearest.s <= 2145 && dist < 72)
    ) {
      // Distinctive Konkan red laterite banks & rock ridge
      tColors[i * 3] = 0.62;
      tColors[i * 3 + 1] = 0.34;
      tColors[i * 3 + 2] = 0.24;
    } else {
      const v = 0.90 + Math.sin(x * 0.04 + z * 0.03) * 0.1;
      tColors[i * 3] = 0.42 * v;
      tColors[i * 3 + 1] = 0.54 * v;
      tColors[i * 3 + 2] = 0.30 * v;
    }
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(tColors, 3));
  terrainGeo.computeVertexNormals();

  const terrainMat = d(
    new THREE.MeshStandardMaterial({
      map: textures.grassMap,
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.02,
    }),
  );
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 4. Smooth undulating Konkan Coast headlands on the horizon (organic silhouettes, zero pyramids!)
  const headlandMat = d(
    new THREE.MeshStandardMaterial({
      color: '#71818e',
      roughness: 1.0,
      metalness: 0.0,
    }),
  );
  const headlands: Array<[number, number, number, number, number, number]> = [
    [-760, -480, 480, 58, 260, 0.2],
    [-860, 140, 390, 42, 340, 0.9],
    [-640, 680, 440, 48, 250, 1.4],
    [1220, -640, 560, 82, 310, 0.6],
  ];
  for (const [hx, hz, sx, sy, sz, seed] of headlands) {
    const hGeo = d(new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.55));
    const hp = hGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < hp.count; i++) {
      const vx = hp.getX(i);
      const vy = hp.getY(i);
      const vz = hp.getZ(i);
      const ridge =
        1.0 +
        0.22 * Math.sin(vx * 3.2 + seed) * Math.cos(vz * 2.4 - seed) +
        0.12 * Math.sin((vx + vz) * 5.0 + seed * 2.1);
      hp.setY(i, Math.max(0, vy * ridge));
    }
    hGeo.computeVertexNormals();
    const hMesh = new THREE.Mesh(hGeo, headlandMat);
    hMesh.position.set(hx, -4, hz);
    hMesh.scale.set(sx, sy, sz);
    group.add(hMesh);
  }

  // 5. Signature Rock Tunnel (1,845 - 2,120 m) — arch liner, ribs, portals & warm lights
  const tunnelGroup = new THREE.Group();
  const tunnelMat = d(
    new THREE.MeshStandardMaterial({
      map: textures.tunnelRockMap,
      roughness: 0.94,
      metalness: 0.04,
      side: THREE.BackSide,
    }),
  );
  const tunnelOuterMat = d(
    new THREE.MeshStandardMaterial({
      map: textures.lateriteMap,
      color: '#5a443c',
      roughness: 0.98,
    }),
  );
  const archR = 8.35;
  const archSegs = 12;
  const tPos: number[] = [];
  const tUv: number[] = [];
  const tIdx: number[] = [];
  const tunSamples = [];
  for (let i = 0; i < track.count; i += 3) {
    const s = track.samples[i];
    if (s.s >= TUNNEL_START_S && s.s <= TUNNEL_END_S) tunSamples.push(s);
  }

  for (let i = 0; i < tunSamples.length; i++) {
    const s = tunSamples[i];
    for (let j = 0; j <= archSegs; j++) {
      const ang = (j / archSegs) * Math.PI; // 0 right -> PI left
      const lat = Math.cos(ang) * archR;
      const up = Math.sin(ang) * 6.0;
      tPos.push(
        s.pos.x + s.right.x * lat,
        s.pos.y + up - 0.15,
        s.pos.z + s.right.z * lat,
      );
      tUv.push(j / archSegs, i * 0.45);
    }
  }
  const stride = archSegs + 1;
  for (let i = 0; i < tunSamples.length - 1; i++) {
    for (let j = 0; j < archSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const e = c + 1;
      tIdx.push(a, c, b, b, c, e);
    }
  }
  const tunGeo = d(new THREE.BufferGeometry());
  tunGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  tunGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
  tunGeo.setIndex(tIdx);
  tunGeo.computeVertexNormals();
  const tunMesh = new THREE.Mesh(tunGeo, tunnelMat);
  tunnelGroup.add(tunMesh);

  // Outer thick rock shell covering the tunnel so no sky leaks through!
  const tunOuterMesh = new THREE.Mesh(
    tunGeo,
    d(new THREE.MeshStandardMaterial({ map: textures.lateriteMap, color: '#4c3e37', roughness: 0.98, side: THREE.FrontSide })),
  );
  tunnelGroup.add(tunOuterMesh);

  // Structural ribs & warm sodium ceiling light strips every 18m
  const ribGeo = d(new THREE.TorusGeometry(8.05, 0.24, 6, 16, Math.PI));
  const ribMat = d(new THREE.MeshStandardMaterial({ color: '#393b3e', roughness: 0.85 }));
  const lampGeo = d(new THREE.BoxGeometry(0.45, 0.14, 3.2));
  const lampMat = d(
    new THREE.MeshStandardMaterial({
      color: '#ffe8bf',
      emissive: '#ffb85a',
      emissiveIntensity: 2.2,
    }),
  );
  for (let s = TUNNEL_START_S + 8; s < TUNNEL_END_S - 6; s += 18) {
    const samp = track.sampleAt(s);
    const yaw = Math.atan2(-samp.tangent.x, -samp.tangent.z);
    const rib = new THREE.Mesh(ribGeo, ribMat);
    rib.position.set(samp.pos.x, samp.pos.y - 0.1, samp.pos.z);
    rib.rotation.y = yaw;
    rib.scale.y = 0.72;
    tunnelGroup.add(rib);

    const lamp = new THREE.Mesh(lampGeo, lampMat);
    lamp.position.set(samp.pos.x, samp.pos.y + 5.55, samp.pos.z);
    lamp.rotation.y = yaw;
    tunnelGroup.add(lamp);
  }

  // Dramatic portal stone collars at tunnel entry & exit
  const portalGeo = d(new THREE.TorusGeometry(8.6, 1.35, 8, 18, Math.PI));
  for (const ps of [TUNNEL_START_S + 1, TUNNEL_END_S - 1]) {
    const samp = track.sampleAt(ps);
    const portal = new THREE.Mesh(portalGeo, tunnelOuterMat);
    portal.position.set(samp.pos.x, samp.pos.y - 0.2, samp.pos.z);
    portal.rotation.y = Math.atan2(-samp.tangent.x, -samp.tangent.z);
    portal.scale.y = 0.75;
    tunnelGroup.add(portal);
  }
  group.add(tunnelGroup);

  // 6. Start Gantry with 5 Race Start Lights
  const gantryGroup = new THREE.Group();
  const s0 = track.sampleAt(0);
  const gantryMat = d(new THREE.MeshStandardMaterial({ color: '#24282e', roughness: 0.48, metalness: 0.6 }));
  const fasciaMat = d(new THREE.MeshStandardMaterial({ color: '#1b1f24', roughness: 0.4 }));
  const vermilionMat = d(new THREE.MeshStandardMaterial({ color: '#c93822', roughness: 0.42 }));

  gantryGroup.position.set(s0.pos.x, s0.pos.y, s0.pos.z);
  for (const side of [-1, 1]) {
    const col = new THREE.Mesh(d(new THREE.BoxGeometry(0.9, 8.2, 0.9)), gantryMat);
    col.position.set(side * 9.8, 4.1, 0);
    col.castShadow = true;
    gantryGroup.add(col);
  }
  const bridge = new THREE.Mesh(d(new THREE.BoxGeometry(21.2, 1.45, 1.6)), fasciaMat);
  bridge.position.set(0, 7.6, 0);
  bridge.castShadow = true;
  gantryGroup.add(bridge);
  const stripe = new THREE.Mesh(d(new THREE.BoxGeometry(21.2, 0.18, 1.66)), vermilionMat);
  stripe.position.set(0, 8.25, 0);
  gantryGroup.add(stripe);

  // Start light housing facing approaching cars (+Z toward grid)
  const housing = new THREE.Mesh(d(new THREE.BoxGeometry(5.2, 0.72, 0.35)), gantryMat);
  housing.position.set(0, 6.75, 0.78);
  gantryGroup.add(housing);
  const gantryLights: THREE.MeshStandardMaterial[] = [];
  const lampOrbGeo = d(new THREE.CircleGeometry(0.24, 16));
  for (let i = 0; i < 5; i++) {
    const lMat = d(
      new THREE.MeshStandardMaterial({
        color: '#2b0d0a',
        emissive: '#ff2814',
        emissiveIntensity: 0,
        roughness: 0.2,
      }),
    );
    const orb = new THREE.Mesh(lampOrbGeo, lMat);
    orb.position.set(-1.9 + i * 0.95, 6.75, 0.97);
    gantryGroup.add(orb);
    gantryLights.push(lMat);
  }
  group.add(gantryGroup);

  // 7. Shaded Open Pit Bay (for Title Screen Hero View!), Concrete Apron, Pit Building & Grandstand Silhouette
  const pitMat = d(new THREE.MeshStandardMaterial({ color: '#6b7680', roughness: 0.76 }));
  const pitDarkMat = d(new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.72 }));
  const apronMat = d(new THREE.MeshStandardMaterial({ color: '#6b6f73', roughness: 0.86, metalness: 0.04 }));
  const pitBuilding = new THREE.Group();

  // Wide concrete pit lane apron under hero car & garages (no grass beneath parked car!)
  const apron = new THREE.Mesh(d(new THREE.BoxGeometry(19.0, 0.25, 112)), apronMat);
  apron.position.set(16.0, s0.pos.y - 0.14, 48);
  apron.receiveShadow = true;
  pitBuilding.add(apron);

  // Clean pit lane guide line
  const pitLine = new THREE.Mesh(
    d(new THREE.PlaneGeometry(0.18, 108)),
    d(new THREE.MeshBasicMaterial({ color: '#e6e0d4', transparent: true, opacity: 0.75 })),
  );
  pitLine.rotation.x = -Math.PI / 2;
  pitLine.position.set(10.0, s0.pos.y + 0.015, 48);
  pitBuilding.add(pitLine);

  // Pit garage wall pushed back to x = 22.5 so hero bay feels open & architectural
  const pitBody = new THREE.Mesh(d(new THREE.BoxGeometry(9.0, 8.8, 96)), pitMat);
  pitBody.position.set(23.5, s0.pos.y + 4.4, 52);
  pitBody.castShadow = true;
  pitBody.receiveShadow = true;
  pitBuilding.add(pitBody);

  // Roof overhang casting crisp late-afternoon shade over pit bay
  const overhang = new THREE.Mesh(d(new THREE.BoxGeometry(13.5, 0.55, 100)), pitDarkMat);
  overhang.position.set(18.0, s0.pos.y + 7.4, 52);
  overhang.castShadow = true;
  pitBuilding.add(overhang);

  const roofAccent = new THREE.Mesh(d(new THREE.BoxGeometry(0.24, 0.28, 100)), vermilionMat);
  roofAccent.position.set(11.3, s0.pos.y + 7.4, 52);
  pitBuilding.add(roofAccent);

  // Slim structural steel columns framing the bay opening
  for (let cz = 12; cz <= 92; cz += 16) {
    const col = new THREE.Mesh(d(new THREE.BoxGeometry(0.32, 7.4, 0.32)), pitDarkMat);
    col.position.set(13.2, s0.pos.y + 3.7, cz);
    col.castShadow = true;
    pitBuilding.add(col);
  }

  // Recessed dark garage doors + subtle warm ceiling light strips
  const bayMat = d(new THREE.MeshStandardMaterial({ color: '#262b33', roughness: 0.85 }));
  const bayStripMat = d(new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffdfaa', emissiveIntensity: 1.5 }));
  for (let bz = 18; bz <= 88; bz += 10) {
    const door = new THREE.Mesh(d(new THREE.BoxGeometry(0.35, 3.8, 6.4)), bayMat);
    door.position.set(18.95, s0.pos.y + 1.9, bz);
    pitBuilding.add(door);
  }
  for (let lz = 18; lz <= 82; lz += 12) {
    const strip = new THREE.Mesh(d(new THREE.BoxGeometry(2.6, 0.08, 0.35)), bayStripMat);
    strip.position.set(14.5, s0.pos.y + 7.1, lz);
    pitBuilding.add(strip);
  }
  group.add(pitBuilding);

  // Grandstand silhouette across main straight overlooking final corner & grid
  const standGroup = new THREE.Group();
  const standBase = new THREE.Mesh(d(new THREE.BoxGeometry(12, 8.5, 68)), pitMat);
  standBase.position.set(22, s0.pos.y + 4.25, -52);
  standBase.castShadow = true;
  standGroup.add(standBase);
  const standCanopy = new THREE.Mesh(d(new THREE.BoxGeometry(16, 0.45, 72)), pitDarkMat);
  standCanopy.position.set(19, s0.pos.y + 10.6, -52);
  standCanopy.rotation.z = -0.14;
  standCanopy.castShadow = true;
  standGroup.add(standCanopy);
  group.add(standGroup);

  // Fluttering Coastal Flag visible through the Pit Bay opening on the title screen!
  const flagPole = new THREE.Mesh(d(new THREE.CylinderGeometry(0.08, 0.12, 11, 8)), gantryMat);
  flagPole.position.set(-14.5, s0.pos.y + 5.5, -18);
  group.add(flagPole);
  const flagGeo = d(new THREE.PlaneGeometry(3.4, 1.8, 12, 4));
  flagGeo.translate(1.7, 0, 0);
  const flagMat = d(
    new THREE.MeshStandardMaterial({
      color: '#c93822',
      roughness: 0.65,
      side: THREE.DoubleSide,
    }),
  );
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.position.set(-14.5, s0.pos.y + 10.0, -18);
  group.add(flagMesh);
  const flagBasePos = new Float32Array(flagGeo.attributes.position.array);

  // 8. Cream Lighthouse with Red Cap overlooking Turn 1 (s ≈ 415m, coastal left side)
  const lhSample = track.sampleAt(415);
  const lhGroup = new THREE.Group();
  lhGroup.position.set(lhSample.pos.x + lhSample.right.x * -32, lhSample.pos.y - 2.5, lhSample.pos.z + lhSample.right.z * -32);
  const lhTower = new THREE.Mesh(
    d(new THREE.CylinderGeometry(2.1, 3.6, 23, 18)),
    d(new THREE.MeshStandardMaterial({ color: '#f0eadc', roughness: 0.8 })),
  );
  lhTower.position.y = 11.5;
  lhTower.castShadow = true;
  lhGroup.add(lhTower);
  const lhBand = new THREE.Mesh(d(new THREE.CylinderGeometry(2.45, 2.75, 4.2, 18)), vermilionMat);
  lhBand.position.y = 16.0;
  lhGroup.add(lhBand);
  const lhGallery = new THREE.Mesh(d(new THREE.CylinderGeometry(2.85, 2.85, 0.9, 18)), gantryMat);
  lhGallery.position.y = 23.0;
  lhGroup.add(lhGallery);
  // Recessed windows, a lantern cage and gallery handrails on the coast.
  const details = d(new THREE.InstancedMesh(d(new THREE.BoxGeometry()), gantryMat, 48));
  const fitting = new THREE.Object3D();
  for (let i = 0; i < 12; i++) {
    const angle = (i * Math.PI) / 6;
    fitting.rotation.y = angle;
    const place = (index: number, radius: number, level: number, w: number, h: number, depth: number) => {
      fitting.position.set(Math.sin(angle) * radius, level, Math.cos(angle) * radius);
      fitting.scale.set(w, h, depth);
      fitting.updateMatrix();
      details.setMatrixAt(i * 4 + index, fitting.matrix);
    };
    place(0, 2.64, 23.97, 0.076, 1.16, 0.076);
    place(1, 2.54, 24.52, 1.39, 0.082, 0.082);
    place(2, 1.68, 24.72, 0.14, 2.67, 0.14);
    const level = 5.6 + (i % 3) * 6.9;
    place(3, 3.6 - (level * 1.5) / 23, level, 0.5, 1.3, 0.14);
  }
  lhGroup.add(details);
  const lhLantern = new THREE.Mesh(
    d(new THREE.CylinderGeometry(1.7, 1.7, 2.6, 16)),
    d(new THREE.MeshStandardMaterial({ color: '#fff3d4', emissive: '#ffdfa0', emissiveIntensity: 0.6 })),
  );
  lhLantern.position.y = 24.7;
  lhGroup.add(lhLantern);
  const lhCap = new THREE.Mesh(d(new THREE.ConeGeometry(2.3, 3.2, 18)), vermilionMat);
  lhCap.position.y = 27.6;
  lhCap.castShadow = true;
  lhGroup.add(lhCap);
  group.add(lhGroup);

  // 9. Marshal Post marking change of direction on downhill esses (s ≈ 1,550 m)
  const mpSample = track.sampleAt(1550);
  const mpGroup = new THREE.Group();
  mpGroup.position.set(mpSample.pos.x + mpSample.right.x * 13.5, mpSample.pos.y, mpSample.pos.z + mpSample.right.z * 13.5);
  mpGroup.rotation.y = Math.atan2(-mpSample.tangent.x, -mpSample.tangent.z);
  const mpBase = new THREE.Mesh(d(new THREE.BoxGeometry(3.2, 3.4, 3.8)), pitMat);
  mpBase.position.y = 1.7;
  mpBase.castShadow = true;
  mpGroup.add(mpBase);
  const mpRoof = new THREE.Mesh(d(new THREE.BoxGeometry(3.9, 0.35, 4.5)), vermilionMat);
  mpRoof.position.y = 3.55;
  mpGroup.add(mpRoof);
  group.add(mpGroup);

  // 10. Crisp 150 / 100 / 50 Braking Boards
  const postGeo = d(new THREE.BoxGeometry(0.14, 2.2, 0.14));
  const boardGeo = d(new THREE.PlaneGeometry(1.65, 1.24));
  for (const bb of BRAKING_BOARDS) {
    const samp = track.sampleAt(bb.s);
    const sign = bb.side === 'right' ? 1 : -1;
    const lat = sign * (bb.side === 'right' ? samp.barrierRight + 0.9 : samp.barrierLeft + 0.9);
    const yaw = Math.atan2(-samp.tangent.x, -samp.tangent.z);

    const bg = new THREE.Group();
    bg.position.set(samp.pos.x + samp.right.x * lat, samp.pos.y, samp.pos.z + samp.right.z * lat);
    bg.rotation.y = yaw;
    const p1 = new THREE.Mesh(postGeo, gantryMat);
    p1.position.set(-0.55, 1.1, 0);
    bg.add(p1);
    const p2 = new THREE.Mesh(postGeo, gantryMat);
    p2.position.set(0.55, 1.1, 0);
    bg.add(p2);

    const bMat = d(
      new THREE.MeshStandardMaterial({
        map: textures.brakingBoardMaps[bb.label],
        roughness: 0.45,
        side: THREE.DoubleSide,
      }),
    );
    const face = new THREE.Mesh(boardGeo, bMat);
    face.position.set(0, 1.85, 0.08);
    bg.add(face);
    group.add(bg);
  }

  // 11. Instanced Fence Posts (crisp speed perception along the circuit)
  const fencePositions: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  for (let s = 20; s < track.totalLength; s += 16) {
    const samp = track.sampleAt(s);
    if (samp.inTunnel || samp.onViaduct) continue;
    const yaw = Math.atan2(-samp.tangent.x, -samp.tangent.z);
    if (!(s > 2960 || s < 290)) {
      fencePositions.push({
        x: samp.pos.x + samp.right.x * (samp.barrierRight + 0.55),
        y: samp.pos.y + 1.05,
        z: samp.pos.z + samp.right.z * (samp.barrierRight + 0.55),
        yaw,
      });
    }
    fencePositions.push({
      x: samp.pos.x - samp.right.x * (samp.barrierLeft + 0.55),
      y: samp.pos.y + 1.05,
      z: samp.pos.z - samp.right.z * (samp.barrierLeft + 0.55),
      yaw,
    });
  }
  const fPostGeo = d(new THREE.BoxGeometry(0.11, 2.1, 0.11));
  const fPostMesh = new THREE.InstancedMesh(fPostGeo, gantryMat, fencePositions.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < fencePositions.length; i++) {
    const fp = fencePositions[i];
    dummy.position.set(fp.x, fp.y, fp.z);
    dummy.rotation.set(0, fp.yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    fPostMesh.setMatrixAt(i, dummy.matrix);
  }
  fPostMesh.instanceMatrix.needsUpdate = true;
  group.add(fPostMesh);

  // 12. Instanced Konkan Coconut Palms & Coastal Trees (deliberate clusters with open coastal vistas!)
  const rng = mulberry32(777);
  const palmSpots: Array<{ x: number; y: number; z: number; h: number; lean: number; rot: number }> = [];
  const treeSpots: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];

  for (let s = 320; s < track.totalLength - 220; s += 26) {
    if (s >= TUNNEL_START_S - 25 && s <= TUNNEL_END_S + 25) continue;
    if (s >= VIADUCT_START_S - 18 && s <= VIADUCT_END_S + 18) continue;
    const samp = track.sampleAt(s);
    // Deliberate open stretches for sightlines
    const cluster = Math.sin(s * 0.013) > -0.25;
    if (!cluster) continue;

    for (const side of [-1, 1]) {
      // Keep coastal ocean side open along main straight & Turn 1 lighthouse view
      if (side === -1 && (s < 520 || (s > 2120 && s < 2360))) continue;
      const distOff = (side < 0 ? samp.barrierLeft : samp.barrierRight) + 8 + rng() * 24;
      const tx = samp.pos.x + samp.right.x * side * distOff;
      const tz = samp.pos.z + samp.right.z * side * distOff;
      const ty = samp.pos.y + (s >= 540 && s <= 955 ? 2.2 : 0.2) - 0.6;

      if (rng() < 0.62) {
        palmSpots.push({
          x: tx,
          y: ty,
          z: tz,
          h: 9.5 + rng() * 6.5,
          lean: (rng() - 0.5) * 0.22,
          rot: rng() * Math.PI * 2,
        });
      } else {
        treeSpots.push({
          x: tx,
          y: ty,
          z: tz,
          scale: 2.8 + rng() * 2.6,
          rot: rng() * Math.PI * 2,
        });
      }
    }
  }

  // Palms: curved slender trunks + realistic 8-frond arched coconut palm crowns (merged per crown!)
  const trunkGeo = d(new THREE.CylinderGeometry(0.14, 0.32, 1, 7));
  trunkGeo.translate(0, 0.5, 0);
  const trunkMat = d(new THREE.MeshStandardMaterial({ color: '#6b533e', roughness: 0.94 }));

  // Build single merged 8-frond drooping palm crown geometry
  const frondPos: number[] = [];
  const frondIdx: number[] = [];
  const frondCount = 8;
  for (let f = 0; f < frondCount; f++) {
    const yaw = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.14;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const rx = -sy;
    const rz = cy;
    const segs = 5;
    const baseV = frondPos.length / 3;
    const len = 3.8 + (f % 2) * 0.65;
    const droop = 1.65 + (f % 3) * 0.32;
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      const dist = t * len;
      const y = Math.sin(t * Math.PI * 0.72) * 0.95 - t * t * droop;
      const halfW = Math.sin(t * Math.PI) * 0.52 * (1 - t * 0.35) + 0.04;
      const cx = dist * cy;
      const cz = dist * sy;
      frondPos.push(cx - rx * halfW, y, cz - rz * halfW);
      frondPos.push(cx + rx * halfW, y, cz + rz * halfW);
      if (k < segs) {
        const a = baseV + k * 2;
        frondIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const palmCrownGeo = d(new THREE.BufferGeometry());
  palmCrownGeo.setAttribute('position', new THREE.Float32BufferAttribute(frondPos, 3));
  palmCrownGeo.setIndex(frondIdx);
  palmCrownGeo.computeVertexNormals();
  const foliageMat = d(new THREE.MeshStandardMaterial({ color: '#3e5e2e', roughness: 0.86, side: THREE.DoubleSide }));

  if (palmSpots.length > 0) {
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, palmSpots.length);
    const crowns = new THREE.InstancedMesh(palmCrownGeo, foliageMat, palmSpots.length);
    trunks.castShadow = true;
    crowns.castShadow = true;
    for (let i = 0; i < palmSpots.length; i++) {
      const p = palmSpots[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.lean, p.rot, p.lean * 0.6);
      dummy.scale.set(1, p.h, 1);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      // Exact top of leaned trunk vector
      const topVec = new THREE.Vector3(0, p.h, 0).applyEuler(new THREE.Euler(p.lean, p.rot, p.lean * 0.6));
      dummy.position.set(p.x + topVec.x, p.y + topVec.y - 0.15, p.z + topVec.z);
      dummy.rotation.set(0, p.rot, 0);
      const cScale = 0.85 + (p.h - 9.5) * 0.04;
      dummy.scale.set(cScale, cScale, cScale);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    group.add(trunks);
    group.add(crowns);
  }

  // Multi-lobed rounded coastal tree canopies (soft organic silhouettes instead of low-poly blobs)
  if (treeSpots.length > 0) {
    const bushGeo = d(new THREE.IcosahedronGeometry(1.0, 1));
    const bushMat = d(new THREE.MeshStandardMaterial({ color: '#455f32', roughness: 0.90 }));
    const bushes = new THREE.InstancedMesh(bushGeo, bushMat, treeSpots.length * 2);
    bushes.castShadow = true;
    let bi = 0;
    for (let i = 0; i < treeSpots.length; i++) {
      const t = treeSpots[i];
      dummy.position.set(t.x, t.y + t.scale * 0.62, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.scale * 1.15, t.scale * 0.68, t.scale * 1.05);
      dummy.updateMatrix();
      bushes.setMatrixAt(bi++, dummy.matrix);

      dummy.position.set(t.x + Math.cos(t.rot) * t.scale * 0.65, t.y + t.scale * 0.45, t.z + Math.sin(t.rot) * t.scale * 0.65);
      dummy.scale.set(t.scale * 0.82, t.scale * 0.56, t.scale * 0.85);
      dummy.updateMatrix();
      bushes.setMatrixAt(bi++, dummy.matrix);
    }
    bushes.instanceMatrix.needsUpdate = true;
    group.add(bushes);
  }

  return {
    group,
    skyMesh: sky.mesh,
    oceanMesh,
    gantryLights,
    sunDirection,
    flagMesh,
    update: (time: number) => {
      oceanMat.uniforms.uTime.value = time;
      // Gentle coastal breeze animating the flag seen from the pit bay
      const fp = flagGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < fp.count; i++) {
        const bx = flagBasePos[i * 3];
        const by = flagBasePos[i * 3 + 1];
        const wave = Math.sin(bx * 2.1 - time * 5.2 + by * 0.8) * (bx / 3.4) * 0.28;
        fp.setZ(i, wave);
      }
      fp.needsUpdate = true;
    },
    setGantryState: (litCount: number, allOut: boolean) => {
      for (let i = 0; i < gantryLights.length; i++) {
        gantryLights[i].emissiveIntensity = !allOut && i < litCount ? 4.8 : 0.0;
      }
    },
    dispose: () => {
      for (const x of disposables) x.dispose();
    },
  };
}
