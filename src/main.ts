import './ui/styles.css';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TUNNEL_START_S, TUNNEL_END_S, TRACK_NAME, TRACK_LOCATION } from './config/trackData.ts';
import { CAMERA_CONFIG } from './config/cameraConfig.ts';
import { AiDriver } from './ai/driver.ts';
import { buildRacingLine } from './ai/racingLine.ts';
import { EngineAudio } from './audio/engineAudio.ts';
import { CameraRig } from './camera/cameraRig.ts';
import {
  DEFAULT_ASSISTS,
  getAssistKey,
  type CameraMode,
  type GameSettings,
  type GraphicsPreset,
} from './config/assistConfig.ts';
import { AI_LIVERIES, PLAYER_LIVERY, VEYRA_S6_CONFIG } from './config/vehicleConfig.ts';
import { InputManager } from './input/inputManager.ts';
import {
  raceGrid,
  contact,
  makeBarriers,
  stepStint,
  newStint,
  compounds,
  roomCapacity,
  stepGrid,
  type PitRun,
  type Stint,
} from './race/raceSimulation.ts';
import { resolveCarCollisions } from './physics/collisions.ts';
import { FixedStepLoop, interpolateVehiclePose } from './physics/simulation.ts';
import { cloneVehicleState, createVehicleState, stepVehicle, type VehicleState } from './physics/vehicle.ts';
import { computeGhostDeltaAtS, GhostRecorder, interpolateGhost, type GhostRecording } from './race/ghost.ts';
import {
  createDriverProgress,
  recoverVehicle,
  sortStandings,
  updateDriverProgress,
  type DriverProgress,
  type RaceMode,
} from './race/rules.ts';
import { createVeyraS6Model, type CarVisual } from './render/carModel.ts';
import { buildEnvironment } from './render/environmentMesh.ts';
import {admitDrivers,successor,peerIdentifier} from './network/roomRoster.ts';
import { RaceEffects, updateSlipstreamField } from './render/raceEffects.ts';
import { createTextureBundle } from './render/textures.ts';
import { pavementNormal, shadePavement } from './render/roadSurface.ts';
import { buildTrackMeshes } from './render/trackMesh.ts';
import { ReplayAndPhotoStudio } from './race/replaySystem.ts';
import { WeatherDirector, type WeatherMode } from './race/weatherDirector.ts';
import { PersistenceStore } from './storage/persistence.ts';
import { buildGates, getTimeTrialSpawn } from './track/gates.ts';
import { TrackModel } from './track/trackModel.ts';
import { formatTime, RaceHud } from './ui/hud.ts';
import { LeaderboardModal } from './ui/leaderboardModal.ts';
import { GameMenus } from './ui/menus.ts';
import {
  isSupabaseConfigured,
  submitLeaderboardEntry,
  SupabaseRealtimeRoom,
  type RealtimeRoomPeer,
} from './network/supabaseClient.ts';

type GamePhase = 'title' | 'intro' | 'countdown' | 'racing' | 'paused' | 'results';

declare global {
  interface Window {
    __WESTLINE_DEBUG__?: {
      getState: () => Record<string, unknown>;
      setDebugCamera: (pos: [number, number, number], lookAt: [number, number, number], fov?: number) => void;
      clearDebugCamera: () => void;
      setCarAtS: (s: number, d?: number, speedKmh?: number) => void;
      profileFrames: (durationMs?: number) => Promise<Record<string, unknown>>;
      triggerStartQuickRace: () => void;
      triggerStartTimeTrial: () => void;
      triggerRestart: () => void;
      triggerFinishResults: () => void;
      getResourceCounts: () => Record<string, number>;
    };
  }
}

type RoutePoints = ReadonlyArray<readonly [number, number, number]>;
const circuits: { name: string; location: string; description: string; points?: RoutePoints; accent: string }[] = [
  {
    name: TRACK_NAME,
    location: TRACK_LOCATION,
    description: 'Coastal bends and a cliffside hairpin',
    accent: '#ff592b',
  },
  {
    name: 'Kaveri Ring',
    location: 'Tamil Nadu, India',
    description: 'Long straights and high-speed sweepers',
    accent: '#27def5',
    points: [
      [0, 8, 0],
      [0, 8, -180],
      [0, 8, -310],
      [20, 8, -398],
      [85, 9, -466],
      [174, 10, -488],
      [386, 12, -488],
      [802, 17, -488],
      [907, 18, -460],
      [977, 18, -376],
      [996, 17, -278],
      [944, 16, -183],
      [803, 14, -98],
      [747, 13, -12],
      [704, 12, 90],
      [652, 12, 190],
      [540, 12, 273],
      [412, 12, 328],
      [238, 10, 386],
      [124, 9, 406],
      [54, 8, 386],
      [12, 8, 337],
      [0, 8, 274],
      [0, 8, 150],
    ],
  },
  {
    name: 'Nilgiri Pass',
    location: 'Western Ghats, India',
    description: 'Steep climbs and linked switchbacks',
    accent: '#a0ef61',
    points: [
      [0, 8, 0],
      [0, 8, -180],
      [0, 8, -297],
      [19, 9, -357],
      [69, 11, -392],
      [132, 14, -382],
      [165, 17, -330],
      [171, 21, -229],
      [201, 25, -172],
      [260, 28, -156],
      [308, 31, -188],
      [338, 36, -293],
      [386, 41, -402],
      [447, 44, -437],
      [519, 45, -428],
      [569, 44, -380],
      [574, 42, -308],
      [517, 38, -213],
      [506, 35, -146],
      [538, 31, -83],
      [647, 25, -2],
      [688, 21, 75],
      [669, 18, 155],
      [590, 15, 217],
      [448, 13, 235],
      [379, 12, 273],
      [348, 11, 345],
      [304, 10, 402],
      [221, 9, 419],
      [104, 8, 414],
      [43, 8, 389],
      [10, 8, 342],
      [0, 8, 285],
      [0, 8, 150],
    ],
  },
];
// The map, timing gates, racing line and physics share one measured spline.
// Distances along each new spline, measured at the three main turn-ins.
const turnIns = [[], [350, 1190, 2770], [345, 970, 2260]];
const courses = circuits.map((spec, index) => {
  const track = new TrackModel(spec.points);
  if (index !== 0)
    for (const sample of track.samples) {
      const distance = Math.min(...turnIns[index].map((s) => Math.abs(sample.s - s + 20)));
      sample.brakingZoneWeight = 1 - THREE.MathUtils.smoothstep(distance, 0, 130);
    }
  return track;
});
function routeIcon(index: number) {
  const t = courses[index],
    b = t.bounds,
    k = 94 / Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
  const path = t.samples
    .filter((_, i) => i % 10 === 0)
    .map(({ pos }) => [
      (55 + k * (pos.x - (b.minX + b.maxX) / 2)).toFixed(1),
      (55 + k * (pos.z - (b.minZ + b.maxZ) / 2)).toFixed(1),
    ]);
  return `<svg aria-hidden="true" viewBox="0 0 110 110"><path fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="4.5" d="M${path.join(' L')}Z"/><circle cx="${path[0][0]}" cy="${path[0][1]}" fill="${circuits[index].accent}" r="6"/></svg>`;
}
const paints = [
  ['Pearl ivory', '#f6f5ee'],
  ['Vermilion', '#ff4017'],
  ['Solar yellow', '#ffc52e'],
  ['Pacific blue', '#3089ff'],
  ['Graphite', '#343942'],
  ['Jade', '#00dba6'],
  ['Ultraviolet', '#995cff'],
  ['Magenta', '#ff327d'],
];
const rims = [
  ['Silver', '#aeb7c5'],
  ['Bronze', '#dd9134'],
  ['Obsidian', '#262937'],
];
const stripeColors = [
  ['Signal red', '#fa391c'],
  ['Carbon', '#111622'],
  ['Ice white', '#ffffff'],
  ['Solid', ''],
];
const models = [
  { name: 'Veyra S6', kind: 'GT coupé', note: 'Balanced steering and predictable braking', torque: 1, spec: {} },
  {
    name: 'Kite RS',
    kind: 'Rally hatch',
    note: 'Light, quick to turn and grippy in tight bends',
    torque: 0.78,
    spec: {
      id: 'kite-rs',
      mass: 1120,
      wheelbase: 2.403,
      cgFrontDist: 1.179,
      cgRearDist: 1.224,
      length: 4.03,
      width: 1.84,
      height: 1.53,
      trackWidth: 1.57,
      yawInertia: 1570,
      cgHeight: 0.5,
      finalDrive: 4.58,
      dragArea: 0.82,
      maxSteerAngle: 0.62,
      tireMuPeak: 1.27,
      maxLateralG: 1.3,
      tireFrontStiffness: 12.3,
      tireRearStiffness: 12.9,
      brakeMaxTorque: 4750,
    },
  },
  {
    name: 'Astra V10',
    kind: 'Supercar',
    note: 'High straight-line speed, heavier on turn-in',
    torque: 1.32,
    spec: {
      id: 'astra-v10',
      mass: 1525,
      wheelbase: 2.83,
      cgFrontDist: 1.39,
      cgRearDist: 1.44,
      length: 4.75,
      width: 2.02,
      height: 1.16,
      trackWidth: 1.72,
      yawInertia: 2730,
      cgHeight: 0.39,
      finalDrive: 3.57,
      dragArea: 0.6,
      downforceArea: 0.52,
      maxSteerAngle: 0.51,
      tireMuPeak: 1.15,
      maxLateralG: 1.19,
      tireFrontStiffness: 10.7,
      tireRearStiffness: 11.7,
      brakeMaxTorque: 5450,
    },
  },
  {
    name: 'Aero R1',
    kind: 'Formula',
    note: 'Open wheels, high downforce and precise steering',
    torque: 1.27,
    spec: {
      id: 'aero-r1',
      mass: 862,
      wheelbase: 3.39,
      cgFrontDist: 1.68,
      cgRearDist: 1.71,
      length: 5.03,
      width: 2,
      height: 1.04,
      trackWidth: 1.64,
      yawInertia: 1450,
      cgHeight: 0.29,
      finalDrive: 3.42,
      dragArea: 0.82,
      downforceArea: 2.18,
      maxSteerAngle: 0.47,
      tireMuPeak: 1.37,
      maxLateralG: 1.75,
      tireFrontStiffness: 13.7,
      tireRearStiffness: 14.2,
      brakeMaxTorque: 4820,
      shiftCutSeconds: 0.055,
    },
  },
];
const upgrades = [
  { name: 'Sport tyres', detail: '+5% grip', wins: 1 },
  { name: 'Lightweight kit', detail: '−6% mass', wins: 2 },
  { name: 'Race ECU', detail: '+12% torque', wins: 3 },
];
interface Build {
  model: number;
  paint: number;
  stripe: number;
  wheels: number;
  parts: number;
}
function validIndex(x: unknown, length: number, fallback = 0) {
  return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < length ? x : fallback;
}
function cleanBuild(raw?: Partial<Build>, model = validIndex(raw?.model, models.length)): Build {
  return {
    model,
    paint: validIndex(raw?.paint, paints.length, [0, 2, 3, 1][model]),
    stripe: validIndex(raw?.stripe, stripeColors.length, model === 3 ? 2 : model),
    wheels: validIndex(raw?.wheels, rims.length, model === 3 ? 2 : model),
    parts: validIndex(raw?.parts, 1 << upgrades.length),
  };
}
function specFor({ model, parts }: Build): typeof VEYRA_S6_CONFIG {
  const m = models[model],
    base = { ...VEYRA_S6_CONFIG, ...m.spec };
  const grip = parts & 1 ? 1.05 : 1,
    weight = parts & 2 ? 0.94 : 1,
    torque = m.torque * (parts & 4 ? 1.12 : 1);
  return {
    ...base,
    name: m.name,
    mass: base.mass * weight,
    yawInertia: base.yawInertia * weight,
    tireMuPeak: base.tireMuPeak * grip,
    maxLateralG: base.maxLateralG * grip,
    torqueCurve: base.torqueCurve.map(([rpm, nm]) => [rpm, nm * torque] as const),
  };
}
class Garage {
  track = 0;
  model = 0;
  wins = 0;
  builds = models.map((_, i) => cleanBuild(undefined, i));
  get car() {
    return this.builds[this.model];
  }
  get key() {
    return !this.model && !this.car.parts ? '' : '-' + this.model + '-' + this.car.parts;
  }
  constructor() {
    try {
      const raw = JSON.parse(localStorage.getItem('westline-garage-v1') || 'null');
      if (!raw) {
        if (!localStorage.getItem('westline-paint')) {
          this.model = 3;
          return;
        }
        this.car.paint = Math.max(
          0,
          paints.findIndex(([name]) => name === localStorage.getItem('westline-paint')),
        );
        return;
      }
      this.track = validIndex(raw.track, circuits.length);
      this.model = validIndex(raw.model, models.length);
      this.wins = validIndex(raw.wins, Number.MAX_SAFE_INTEGER);
      this.builds = this.builds.map((_, i) => {
        const build = cleanBuild(raw.builds?.[i], i);
        upgrades.forEach((part, j) => {
          if (this.wins < part.wins) build.parts &= ~(1 << j);
        });
        return build;
      });
    } catch {}
  }
  save() {
    try {
      localStorage.setItem('westline-garage-v1', JSON.stringify(this));
    } catch {}
  }
  win() {
    this.wins++;
    this.save();
    const part = upgrades.find((u) => this.wins === u.wins);
    return part ? 'Unlocked ' + part.name + '  ·  Fit in Garage' : this.wins + ' career wins';
  }
}
// Run the game's automatic transmission on level asphalt. Cache the result by
// mechanical setup, so the comparison updates only when performance changes.
const speedTests = new Map<string, number>();
function testSpeed(build: Build) {
  const key = build.model + '-' + build.parts;
  if (!speedTests.has(key)) {
    const car = createVehicleState(specFor(build), 'test', '', true, 0, 0, 0, 0, 0);
    const throttle = { ...idleInput(), throttle: 1 };
    for (let i = 0; i < 120 * 100; i++) stepVehicle(car, throttle, courses[0], DEFAULT_ASSISTS, 1 / 120, true);
    speedTests.set(key, Math.round(car.speed * 3.6));
  }
  return speedTests.get(key)!;
}
function setWheelDetail(car: CarVisual, detailed: boolean, formula: boolean) {
  for (const rotor of car.wheelRotors) {
    for (let j = 2; j < rotor.children.length; j++) {
      const part = rotor.children[j];
      part.visible = detailed && (part.name !== 'formulaRing' || formula);
    }
  }
}

// Original single seater, in metres. The wheels, suspension travel and steering
// remain connected to the same four physics mounts as the road cars.
function bodyPanel(w: number, h: number, d: number) {
  if (Math.max(w, h, d) < 0.23) return new THREE.BoxGeometry(w, h, d);
  const geo = new RoundedBoxGeometry(w, h, d, 1, Math.min(0.036, Math.min(w, h, d) * 0.4));
  geo.setIndex(Array.from({ length: geo.attributes.position.count }, (_, i) => i));
  return geo;
}
function singleSeater(
  car: CarVisual,
  paint: THREE.Material,
  trim: THREE.Material,
  ghost: boolean,
  geometry: THREE.BufferGeometry[],
) {
  const group = new THREE.Group();
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const accent = ghost
    ? paint
    : new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.32, metalness: 0.25 });
  const visor = ghost
    ? trim
    : new THREE.MeshPhysicalMaterial({ color: '#0a2745', metalness: 0.78, roughness: 0.1, clearcoat: 1 });
  const add = (mat: THREE.Material, g: THREE.BufferGeometry) => {
    if (!parts.has(mat)) parts.set(mat, []);
    parts.get(mat)!.push(g);
  };
  function box(
    m: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    add(m, bodyPanel(w, h, d).rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z));
  }
  function oval(m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) {
    add(m, new THREE.SphereGeometry(1, w < 0.11 ? 12 : 22, w < 0.11 ? 7 : 12).scale(w, h, d).translate(x, y, z));
  }
  function rod(a: number[], b: number[], radius: number) {
    const start = new THREE.Vector3(...a),
      end = new THREE.Vector3(...b);
    const axis = end.clone().sub(start);
    const g = new THREE.CylinderGeometry(radius, radius, axis.length(), 10);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize()));
    const mid = start.lerp(end, 0.5);
    add(trim, g.translate(mid.x, mid.y, mid.z));
  }
  // Elliptical sections taper the nose, cockpit tub, sidepods and engine cover.
  function loft(m: THREE.Material, stations: number[][], side = 0) {
    const p: number[] = [],
      idx: number[] = [],
      uv: number[] = [];
    stations.forEach(([z, width, low, high, off = 0], j) => {
      for (let k = 0; k < 24; k++) {
        const theta = (k * Math.PI) / 12,
          c = Math.cos(theta),
          s = Math.sin(theta);
        p.push(
          off * side + width * Math.sign(c) * Math.pow(Math.abs(c), 0.76),
          low + (high - low) * (0.5 + 0.5 * Math.sign(s) * Math.pow(Math.abs(s), 0.8)),
          z,
        );
        uv.push(k / 24, j / stations.length);
        if (!j) continue;
        const a = (j - 1) * 24 + k,
          b = (j - 1) * 24 + ((k + 1) % 24);
        idx.push(a, b, a + 24, b, b + 24, a + 24);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    add(m, g);
  }
  loft(paint, [
    [-2.61, 0.012, 0.21, 0.24],
    [-2.5, 0.116, 0.16, 0.32],
    [-2.1, 0.154, 0.2, 0.44],
    [-1.5, 0.23, 0.22, 0.54],
    [-0.84, 0.33, 0.11, 0.65],
    [-0.45, 0.375, 0.09, 0.68],
    [0.22, 0.39, 0.09, 0.68],
    [0.85, 0.34, 0.1, 0.68],
    [1.59, 0.205, 0.16, 0.5],
    [2.13, 0.14, 0.19, 0.39],
    [2.18, 0.02, 0.25, 0.28],
  ]);
  loft(paint, [
    [0.13, 0.12, 0.51, 0.75],
    [0.27, 0.155, 0.54, 1.007],
    [0.48, 0.192, 0.47, 1.036],
    [0.78, 0.18, 0.43, 0.944],
    [1.3, 0.11, 0.366, 0.725],
    [1.96, 0.05, 0.32, 0.458],
  ]);
  oval(trim, 0.108, 0.095, 0.067, 0, 0.917, 0.279);
  box(trim, 1.54, 0.055, 2.62, 0, 0.098, 0.287);
  box(trim, 1.09, 0.065, 0.89, 0, 0.154, 1.765, -0.15);
  for (let i = -4; i <= 4; i++) box(trim, 0.023, 0.149, 0.668, i * 0.129, 0.16, 1.93, -0.115);
  oval(trim, 0.296, 0.103, 0.461, 0, 0.65, -0.143);
  oval(accent, 0.156, 0.177, 0.188, 0, 0.788, -0.074);
  oval(paint, 0.158, 0.067, 0.191, 0, 0.837, -0.074);
  oval(visor, 0.161, 0.049, 0.17, 0, 0.819, -0.125);
  oval(trim, 0.155, 0.018, 0.178, 0, 0.756, -0.092);
  add(
    trim,
    new THREE.TorusGeometry(0.32, 0.023, 10, 42)
      .rotateX(Math.PI / 2)
      .scale(1, 1, 1.28)
      .translate(0, 0.899, -0.146),
  );
  rod([0, 0.648, -0.6], [0, 0.897, -0.55], 0.021);
  for (const s of [-1, 1]) {
    rod([s * 0.304, 0.672, 0.235], [s * 0.277, 0.9, 0.055], 0.031);
    loft(
      paint,
      [
        [-0.713, 0.01, 0.391, 0.42, 0.485],
        [-0.606, 0.216, 0.251, 0.59, 0.51],
        [-0.435, 0.274, 0.224, 0.608, 0.53],
        [-0.28, 0.287, 0.198, 0.597, 0.53],
        [0.025, 0.288, 0.137, 0.56, 0.53],
        [0.34, 0.284, 0.125, 0.522, 0.516],
        [0.638, 0.246, 0.126, 0.435, 0.473],
        [0.87, 0.196, 0.124, 0.354, 0.411],
        [1.16, 0.155, 0.128, 0.33, 0.345],
        [1.48, 0.04, 0.152, 0.254, 0.24],
      ],
      s,
    );
    oval(trim, 0.162, 0.105, 0.074, s * 0.535, 0.436, -0.591);

    for (let i = 0; i < 5; i++)
      box(trim, 0.267, 0.023, 0.046, 0.523 * s, 0.568 - 0.015 * i, 0.04 + 0.065 * i, 0.16, 0.26 * s);
    rod([s * 0.31, 0.584, -0.53], [s * 0.59, 0.738, -0.536], 0.02);
    oval(paint, 0.094, 0.046, 0.049, 0.59 * s, 0.749, -0.54);
    for (const z of [-1.68, 1.71]) {
      for (const dz of [-0.31, 0.31]) {
        rod([s * 0.166, 0.225, z + dz], [s * 0.812, 0.28, z], 0.021);
        rod([s * 0.184, 0.443, z + dz], [s * 0.78, 0.453, z], 0.019);
      }
      rod([s * 0.211, 0.484, z - 0.09], [s * 0.77, 0.22, z], 0.023);
    }
    box(paint, 0.024, 0.195, 0.54, s * 0.958, 0.179, -2.312, -0.072);
    box(trim, 0.044, 0.45, 0.49, s * 0.584, 0.763, 2.112, 0.025);
    box(accent, 0.047, 0.058, 0.49, s * 0.585, 0.93, 2.105);
    box(car.tailLightsMat, 0.038, 0.206, 0.02, s * 0.585, 0.746, 2.368);
    box(trim, 0.03, 0.572, 0.092, 0.114 * s, 0.551, 2.018, -0.23);
    // Lower beam wing, driveshaft boots and outboard diffuser strakes.
    box(trim, 0.409, 0.024, 0.153, 0.347 * s, 0.405, 2.05, -0.28);
    box(trim, 0.394, 0.018, 0.13, 0.339 * s, 0.471, 2.16, -0.38);
    box(trim, 0.018, 0.142, 0.43, 0.553 * s, 0.188, 2.032, -0.11, 0.13 * s);
    rod([s * 0.154, 0.327, 1.71], [s * 0.812, 0.34, 1.71], 0.026);
    rod([s * 0.181, 0.327, 1.71], [s * 0.268, 0.33, 1.71], 0.047);
    for (let j = 0; j < 3; j++) box(trim, 0.06, 0.013, 0.15, s * 0.512, 0.726 + j * 0.046, 2.209, -0.19);
  }
  // A curved multi-element front wing with raised outboard flaps.
  for (let j = 0; j < 4; j++) {
    const foil = new THREE.BoxGeometry(1.9, 0.024, 0.168, 36, 1, 6);
    const pos = foil.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        z = pos.getZ(i),
        tip = Math.abs(x);
      pos.setXYZ(
        i,
        x,
        0.1 + j * 0.034 + (0.027 + j * 0.028) * Math.sin(tip * 2.9) + z * (0.15 + j * 0.09) - 1.64 * z * z,
        -2.534 + j * 0.126 + z + 0.085 * x * x,
      );
    }
    foil.computeVertexNormals();
    add(j === 2 ? accent : j === 0 ? trim : paint, foil);
  }
  // Split the rear aerofoil into a main plane, slotted flap and Gurney lip.
  const wingSkin = new THREE.BoxGeometry(1.158, 0.055, 0.35, 32, 1, 10);
  const wingPos = wingSkin.attributes.position;
  for (let i = 0; i < wingPos.count; i++) {
    const x = wingPos.getX(i),
      z = wingPos.getZ(i);
    wingPos.setXYZ(i, x, 0.761 + wingPos.getY(i) + 0.23 * x * x + 0.33 * z + 1.35 * z * z, z + 2.024);
  }
  wingSkin.computeVertexNormals();
  add(trim, wingSkin);
  // Articulated upper DRS rear-wing flap (pivots open on fast straights!)
  const drsFlapGeo = bodyPanel(1.154, 0.153, 0.145);
  drsFlapGeo.translate(0, 0, -0.055);
  geometry.push(drsFlapGeo);
  const drsFlap = new THREE.Mesh(drsFlapGeo, paint);
  drsFlap.position.set(0, 0.905, 2.285);
  drsFlap.rotation.x = -0.223;
  drsFlap.castShadow = !ghost;
  group.add(drsFlap);
  car.root.userData.drsFlap = drsFlap;
  box(trim, 1.154, 0.021, 0.056, 0, 0.978, 2.285, -0.223);
  box(trim, 0.047, 0.099, 0.236, 0, 0.963, 2.114, -0.14);
  for (const side of [-1, 1]) {
    // Floor edge, mirrors, cooling ducts, turning vanes, wing fasteners and headrest.
    oval(visor, 0.074, 0.031, 0.015, side * 0.59, 0.747, -0.499);
    box(trim, 0.049, 0.085, 1.75, side * 0.769, 0.142, 0.21, -0.025);
    box(accent, 0.052, 0.016, 1.58, side * 0.767, 0.191, 0.195, -0.025);
    box(trim, 0.068, 0.135, 0.664, side * 0.695, 0.184, -0.582, 0.095, 0.15 * side);
    for (let j = 0; j < 3; j++)
      box(trim, 0.024, 0.078, 0.26, side * (0.54 + 0.074 * j), 0.14, -0.821, 0, -0.35 * side);

    for (const z of [1.92, 2.29]) oval(visor, 0.008, 0.011, 0.011, side * 0.611, 0.912, z);
    oval(trim, 0.098, 0.064, 0.227, side * 0.221, 0.661, -0.055);
    box(trim, 0.014, 0.058, 0.64, side * 0.95, 0.079, -2.277, -0.03);
  }
  // Intake fin and camera pod above the driver's helmet.
  box(paint, 0.034, 0.176, 0.61, 0, 0.876, 0.892, 0.315);
  box(trim, 0.188, 0.039, 0.055, 0, 1.048, 0.403);
  box(accent, 0.066, 0.044, 0.06, 0, 1.05, 0.403);
  box(trim, 0.27, 0.19, 0.132, 0, 0.315, 2.196);
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++) box(car.brakeLightsMat, 0.046, 0.034, 0.014, i * 0.06, 0.314 + j * 0.046, 2.269);
  // Recess the dark exhaust inside a rolled lip, using the existing material batches.
  add(trim, new THREE.CylinderGeometry(0.074, 0.081, 0.26, 24).rotateX(Math.PI / 2).translate(0, 0.509, 1.94));
  add(visor, new THREE.TorusGeometry(0.074, 0.007, 6, 24).translate(0, 0.509, 2.078));
  add(trim, new THREE.TorusGeometry(0.063, 0.006, 6, 24).translate(0, 0.509, 2.076));
  for (const [mat, shapes] of parts) {
    const combined = mergeGeometries(shapes);
    geometry.push(combined);
    shapes.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(combined, mat);
    mesh.castShadow = !ghost;
    mesh.receiveShadow = !ghost;
    group.add(mesh);
  }
  const decals: THREE.Material[] = [];
  const maps: THREE.Texture[] = [];
  if (!ghost) {
    const wing = document.createElement('canvas');
    wing.width = 1024;
    wing.height = 128;
    const ink = wing.getContext('2d')!;
    ink.fillStyle = '#0c1018';
    ink.fillRect(0, 0, 1024, 128);
    ink.fillStyle = '#f6f6f1';
    ink.textAlign = 'center';
    ink.font = 'italic 1000 99px Arial';
    ink.fillText('W E S T L I N E', 512, 101);
    for (let j = 0; j < 7; j++)
      for (const side of [-1, 1]) {
        ink.fillStyle = j % 2 ? '#f04c11' : '#ffba24';
        ink.fillRect(512 + side * (390 + j * 18), 8, 9, 112);
      }
    const map = new THREE.CanvasTexture(wing);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    maps.push(map);
    const logo = new THREE.MeshStandardMaterial({ map, roughness: 0.43, metalness: 0.12 });
    decals.push(logo);
    const label = new THREE.PlaneGeometry(1.1, 0.142);
    geometry.push(label);
    const face = new THREE.Mesh(label, logo);
    face.position.set(0, 0.006, 0.019);
    drsFlap.add(face);
    const number = car.bodyTilt.children.find(
      (p) =>
        p instanceof THREE.Mesh &&
        p.geometry instanceof THREE.PlaneGeometry &&
        Math.abs(p.position.x) > 0.81 &&
        p.position.y > 0.36,
    ) as THREE.Mesh | undefined;
    if (number)
      for (const side of [-1, 1]) {
        const panel = number.clone();
        panel.position.set(0.613 * side, 0.744, 2.108);
        panel.scale.set(0.85, 0.85, 1);
        panel.rotation.y = (side * Math.PI) / 2;
        group.add(panel);
      }
  }
  const racing = { value: 0 },
    flash = { value: new THREE.Color() };
  if (!ghost && paint instanceof THREE.MeshPhysicalMaterial) {
    const print = document.createElement('canvas');
    print.width = 1024;
    print.height = 256;
    const ctx = print.getContext('2d')!;
    ctx.fillStyle = '#10141b';
    ctx.beginPath();
    ctx.moveTo(0, 227);
    ctx.lineTo(126, 23);
    ctx.lineTo(1024, 23);
    ctx.lineTo(898, 227);
    ctx.fill();
    ctx.font = 'italic 900 139px Arial';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('WESTLINE', 512, 175);
    const logo = new THREE.CanvasTexture(print);
    logo.colorSpace = THREE.SRGBColorSpace;
    logo.anisotropy = 8;
    maps.push(logo);
    paint.onBeforeCompile = (shader) => {
      shader.uniforms.logoInk = { value: logo };
      shader.uniforms.flash = flash;
      shader.uniforms.formula = racing;
      shader.vertexShader =
        'varying vec3 panelPos;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        panelPos=position;
      `,
        );
      shader.fragmentShader =
        'uniform sampler2D logoInk;uniform vec3 flash;uniform float formula;varying vec3 panelPos;\n' +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
        #include <map_fragment>
        if(formula>.5){
          vec3 p=panelPos;
          float width=abs(p.x);
          // Darken the sidepod undercut, cooling exits and the underside of the nose.
          float undercut = smoothstep(.1,.54,p.y);
          diffuseColor.rgb *= .46+.54*undercut;
          if(width>.31 && p.z>-.57 && p.z<.92) {
            float edge = abs(p.y + .074*p.z - .544);
            diffuseColor.rgb *= .52+.48*smoothstep(.001,.009,edge);
          }
          float rise=p.y-.288-.055*p.z;
          if(width>.35&&p.z>-.83&&p.z<1.35){
            if(rise<-.017)diffuseColor.rgb=vec3(.012,.015,.022);
            if(abs(rise)<.014||abs(rise-.038)<.005)diffuseColor.rgb=flash;
            vec2 uvp=vec2(.5-(p.z-.006)*sign(p.x)/.78,.5+(p.y-.436)/.184);
            if(width>.55&&min(uvp.x,uvp.y)>0.&&max(uvp.x,uvp.y)<1.){
              vec4 decal=texture2D(logoInk,uvp);
              diffuseColor.rgb=mix(diffuseColor.rgb,decal.rgb,decal.a);
            }
          }
          if(p.z<-.62&&p.z> -2.5&&p.y>.28&&width<.29){
            float line=width/(1.+.268*p.z);
            if(line<.068||abs(line-.094)<.009)diffuseColor.rgb=flash;
          }
          if(p.z>.23&&p.z<1.79&&width<.225&&p.y>.62){
            float cut=p.y+.358*p.z;
            if(cut>1.152)diffuseColor.rgb=vec3(.018,.022,.03);
            if(abs(cut-1.106)<.022||abs(cut-1.062)<.005)diffuseColor.rgb=flash;
          }
        }
      `,
        );
    };
  }

  const rings = car.wheelRotors.map((rotor, i) => {
    const g = new THREE.TorusGeometry(0.262, 0.002, 6, 56);
    geometry.push(g);
    const ring = new THREE.Mesh(g, accent);
    ring.name = 'formulaRing';
    ring.rotation.y = Math.PI / 2;
    ring.position.x = (i % 2 ? 1 : -1) * (i < 2 ? 0.127 : 0.14);
    rotor.add(ring);
    return ring;
  });
  car.bodyTilt.add(group);
  return {
    set(on: boolean, band: string) {
      group.visible = on;
      racing.value = on ? 1 : 0;
      flash.value.set(band);
      if (!ghost) (accent as THREE.MeshStandardMaterial).color.set(band);
      rings.forEach((ring, i) => {
        ring.visible = on;
        car.wheelMounts[i].scale.x = on ? (i < 2 ? 1.21 : 1.34) : 1;
      });
    },
    dispose() {
      if (!ghost) {
        accent.dispose();
        visor.dispose();
        maps.forEach((t) => t.dispose());
        decals.forEach((m) => m.dispose());
      }
    },
  };
}

// The shared running gear carries interchangeable bodywork. Keep both alternate
// roofs and aero kits on the car so switching builds doesn't allocate GPU assets.
function coachwork(car: CarVisual, ghost = false) {
  const body = car.bodyTilt;
  const [shell, glass, cap] = body.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>[];
  const stock = glass.geometry;
  const original = body.children.filter(
    (c) =>
      c.visible &&
      (c.name === 's6' ||
        (c instanceof THREE.Mesh && (c.material === car.tailLightsMat || c.material === car.brakeLightsMat))),
  );
  const geometry: THREE.BufferGeometry[] = [];
  const trim = (body.children.find((item) => item instanceof THREE.Mesh && item.position.y === 0.2) as THREE.Mesh)
    .material as THREE.Material;
  const paint = cap.material;
  if (!ghost) {
    paint.roughness = 0.24;
    paint.clearcoat = 1;
    paint.clearcoatRoughness = 0.095;
    paint.metalness = 0.49;
    if (trim instanceof THREE.MeshStandardMaterial) {
      trim.color.set('#212329');
      trim.roughness = 0.32;
      trim.metalness = 0.49;
      trim.onBeforeCompile = (shader) => {
        shader.vertexShader =
          'varying vec3 fibre;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `
 #include <begin_vertex>
 fibre=position;
 `,
          );
        shader.fragmentShader =
          'varying vec3 fibre;\n' +
          shader.fragmentShader.replace(
            '#include <map_fragment>',
            `
 #include <map_fragment>
 vec2 weave=vec2(fibre.x+fibre.z,fibre.y-fibre.z*.53)*530.;
 float detail=1.-smoothstep(.7,3.,length(fwidth(weave)));
 diffuseColor.rgb*=1.+.42*detail*cos(weave.x+weave.y)*sin(weave.y-weave.x);
 `,
          );
      };
    }
  }
  const kits = [new THREE.Group(), new THREE.Group()];
  const roofs = [stock];
  for (const [i, kit] of kits.entries()) {
    const hatch = i === 0;
    // Seven cross-sections describe the rake, roofline and rear screen.
    const sections = hatch
      ? [
          [-0.87, 0.86, 0.81],
          [-0.25, 1.44, 0.68],
          [-0.08, 1.5, 0.68],
          [0.6, 1.51, 0.68],
          [1.52, 1.5, 0.67],
          [1.8, 1.45, 0.65],
          [2.13, 0.93, 0.72],
        ]
      : [
          [-1.15, 0.83, 0.78],
          [-0.56, 1.04, 0.6],
          [-0.18, 1.13, 0.53],
          [0.35, 1.14, 0.52],
          [0.68, 1.09, 0.54],
          [1.12, 1.0, 0.61],
          [1.45, 0.93, 0.65],
        ];
    const canopy = stock.clone(),
      positions = canopy.attributes.position;
    sections.forEach(([z, h, w], j) => {
      const y = 0.79 + (0.05 * j) / 6;
      for (const [k, x] of [0, 0.82, w, w * 0.65, 0, -w * 0.65, -w, -0.82].entries())
        positions.setXYZ(j * 8 + k, x, k < 2 || k === 7 ? y : h - (k === 2 || k === 6 ? 0.044 : 0), z);
    });
    positions.setXYZ(56, 0, 0.83, sections[0][0]);
    positions.setXYZ(57, 0, 0.89, sections[6][0]);
    canopy.computeVertexNormals();
    geometry.push(canopy);
    roofs.push(canopy);
    const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
    function box(
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0,
    ) {
      if (!parts.has(mat)) parts.set(mat, []);
      parts.get(mat)!.push(bodyPanel(w, h, d).rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z));
    }
    // Recesses around the diffuser and lamp housings follow the bumper taper.
    for (const side of [-1, 1]) {
      box(trim, 0.365, 0.119, 0.053, side * 0.542, 0.531, 2.239, 0, side * 0.068);
      for (let j = 0; j < 3; j++)
        box(trim, 0.35, 0.012, 0.049, side * 0.542, 0.492 + j * 0.037, 2.261, -0.42, side * 0.068);
      box(trim, 0.041, 0.129, 0.315, side * 0.695, 0.329, 2.127, -0.18);
      box(car.tailLightsMat, 0.153, 0.017, 0.017, side * 0.657, 0.434, 2.268);
    }
    box(trim, 1.405, 0.091, 0.196, 0, 0.336, 2.184, -0.16);
    if (hatch) {
      box(paint, 1.35, 0.054, 1.76, 0, 1.495, 0.73);
      box(trim, 1.5, 0.052, 0.39, 0, 1.49, 1.88, -0.12);
      box(car.brakeLightsMat, 0.68, 0.04, 0.03, 0, 1.47, 2.058);
      box(trim, 1.66, 0.145, 0.05, 0, 0.744, 2.24);
      box(trim, 0.52, 0.055, 0.38, 0, 1.54, 0.12, 0.09);
      box(trim, 1.356, 0.028, 0.09, 0, 0.968, 2.12);
      box(trim, 0.51, 0.016, 0.025, 0.152, 1.052, 2.073, -0.33, 0, 0.068);
      for (let j = 0; j < 5; j++) box(trim, 0.025, 0.117, 0.224, (j - 2) * 0.123, 0.258, 2.199, -0.22);
      for (const s of [-1, 1]) {
        box(paint, 0.075, 0.075, 0.86, 0.735 * s, 1.16, -0.556, -0.78, -0.155 * s);
        box(paint, 0.114, 0.63, 0.175, 0.71 * s, 1.18, 1.9, 0.54, 0, 0.19 * s);
        box(trim, 0.055, 0.58, 0.092, 0.752 * s, 1.18, 0.53, 0, 0, 0.23 * s);
        box(trim, 0.076, 0.09, 2.08, 0.928 * s, 0.225, 0);
        box(trim, 0.16, 0.355, 0.065, 0.73 * s, 0.758, 2.223);
        box(car.tailLightsMat, 0.089, 0.29, 0.04, 0.73 * s, 0.754, 2.266);
        box(car.brakeLightsMat, 0.32, 0.064, 0.04, 0.524 * s, 0.777, 2.27);
        box(paint, 0.045, 0.12, 0.41, 0.733 * s, 1.47, 1.88, -0.12);
      }
    } else {
      box(paint, 1.02, 0.042, 0.62, 0, 1.129, 0.1);
      box(trim, 1.73, 0.21, 0.078, 0, 0.731, 2.228);
      box(car.tailLightsMat, 1.63, 0.03, 0.03, 0, 0.752, 2.28);
      box(car.brakeLightsMat, 0.59, 0.031, 0.03, 0, 0.689, 2.28);
      box(trim, 1.84, 0.054, 0.22, 0, 0.98, 2.11, -0.13);
      for (let j = 0; j < 8; j++) box(trim, 1.13, 0.031, 0.085, 0, 1.089 - 0.014 * j, 0.84 + 0.134 * j, 0.17);
      for (const s of [-1, 1]) {
        box(paint, 0.115, 0.118, 1.59, 0.64 * s, 1.033, 1.19, 0.105, 0.105 * s);
        box(trim, 0.089, 0.158, 1.21, 0.917 * s, 0.285, 0.28, -0.11);
        box(trim, 0.055, 0.27, 0.35, 0.956 * s, 0.52, 0.704, -0.42);
        box(trim, 0.049, 0.126, 0.68, 0.82 * s, 0.858, 1.49, 0.18, 0.17 * s);
        for (let j = 0; j < 3; j++) {
          box(car.tailLightsMat, 0.035, 0.11, 0.033, s * (0.53 + j * 0.103), 0.749, 2.282, 0, 0, -0.59 * s);
          box(trim, 0.035, 0.17, 0.32, s * (0.214 + j * 0.159), 0.308, 2.19, -0.2);
        }
      }
    }
    for (const [mat, shapes] of parts) {
      const merged = mergeGeometries(shapes);
      geometry.push(merged);
      shapes.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = mesh.receiveShadow = !ghost;
      kit.add(mesh);
    }
    body.add(kit);
  }
  // Combine permanently attached trim once, before recording model visibility.
  // Leave the selectable aero kits, lamps, moving parts and decal planes independent.
  if (!ghost) {
    const batches = new Map<THREE.Material, THREE.Mesh[]>();
    for (const part of body.children) {
      if (
        !(part instanceof THREE.Mesh) ||
        !part.visible ||
        part === cap ||
        original.includes(part) ||
        !(part.geometry instanceof THREE.BoxGeometry || part.geometry instanceof THREE.CylinderGeometry)
      )
        continue;
      const batch = batches.get(part.material) ?? [];
      batch.push(part);
      batches.set(part.material, batch);
    }
    for (const [material, parts] of batches) {
      if (parts.length < 2) continue;
      const local = parts.map((part) => {
        part.updateMatrix();
        return part.geometry.clone().applyMatrix4(part.matrix);
      });
      const merged = mergeGeometries(local);
      local.forEach((g) => g.dispose());
      geometry.push(merged);
      const combined = new THREE.Mesh(merged, material);
      combined.castShadow = parts.some((p) => p.castShadow);
      combined.receiveShadow = parts.some((p) => p.receiveShadow);
      body.remove(...parts);
      body.add(combined);
    }
  }
  const standard = body.children.map((mesh) => ({ mesh, visible: mesh.visible }));
  const formula = singleSeater(car, paint, trim, ghost, geometry);
  const paintMap = car.paintMat.map as THREE.CanvasTexture;
  const ctx = ghost ? null : (paintMap.image as HTMLCanvasElement).getContext('2d')!;
  const number = ctx?.getImageData(540, 220, 128, 86);
  const stripe = { value: new THREE.Color() };
  const solid = { value: 0 };
  const decorate = car.paintMat.onBeforeCompile.bind(car.paintMat);
  if (!ghost)
    car.paintMat.onBeforeCompile = (shader, renderer) => {
      decorate(shader, renderer);
      shader.uniforms.teamStripe = stripe;
      shader.uniforms.plain = solid;
      shader.fragmentShader =
        'uniform vec3 teamStripe; uniform float plain;\n' +
        shader.fragmentShader
          .replace('if(abs(shell.x)>.81', 'if(plain<.5 && abs(shell.x)>.81')
          .replace('vec3(.92,.038,.006)', 'teamStripe');
    };
  const dispose = car.dispose;
  car.dispose = () => {
    formula.dispose();
    geometry.forEach((g) => g.dispose());
    dispose();
  };
  return (build: Build) => {
    const { model, paint: color, stripe: accent, wheels } = build;
    const open = model === 3;
    standard.forEach(({ mesh, visible }) => (mesh.visible = visible));
    const length = [1, 0.9, 1.06, 1][model],
      width = [1, 0.96, 1.052, 1][model];
    body.scale.set(width, 1, length);
    car.contactShadow.scale.set(1.25 * width, 1.14 * length, 1);
    car.wheelMounts.forEach((wheel, i) => {
      wheel.position.z = open ? (i < 2 ? -1.68 : 1.71) : (i < 2 ? -1.31 : 1.36) * length;
      wheel.position.x = (i % 2 ? 1 : -1) * (open ? 0.82 : 0.864) * width;
    });
    shell.scale.y = model === 2 ? 0.965 : 1;
    glass.geometry = roofs[model] ?? stock;
    cap.visible = false;
    original.forEach((part) => (part.visible = model === 0));
    kits.forEach((kit, i) => (kit.visible = i + 1 === model));
    formula.set(open, stripeColors[accent][1] || paints[color][1]);
    if (open) standard.forEach(({ mesh }) => (mesh.visible = false));
    if (!ctx || !number) return;
    const base = paints[color][1],
      band = stripeColors[accent][1];
    stripe.value.set(band || base);
    solid.value = band ? 0 : 1;
    paint.color.set(base);
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 1024, 1024);
    if (band) {
      ctx.fillStyle = band;
      ctx.fillRect(352, 0, 79, 1024);
      ctx.fillRect(443, 0, 12, 1024);
    }
    ctx.putImageData(number, 540, 220);
    paintMap.needsUpdate = true;
    for (const rotor of car.wheelRotors) {
      const rim = (rotor.children[2] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>).material;
      rim.color.set(rims[wheels][1]);
    }
  };
}
const pitStyle = `
.menu-screen .gt-footer>button{padding:0;text-align:left;gap:1.1vw}
.menu-screen .gt-footer>.gt-car{text-align:right}
.menu-screen .pit-action,.menu-screen .pit-done{display:flex;align-items:center;justify-content:center;gap:10px;padding:14px 19px;background:#182033dd;box-shadow:inset 0 0 0 1px #ffffff4d;font:bold italic 14px Arial;color:white;text-transform:uppercase;transform:skewX(-9deg)}
.gt-footer .pit-action svg,.pit-done svg{width:16px}
.menu-screen .gt-footer button:hover .pit-action,.menu-screen .pit-done{background:#ff4c1c}
.gt-car .pit-action i{width:14px;height:17px;box-shadow:inset 0 0 0 1px #fff4}
.menu-screen.editing>:not(.workshop){visibility:hidden}
.workshop{position:absolute;inset:0;pointer-events:auto;color:#fff;background:linear-gradient(90deg,#050917c9,transparent 57%)}
.pit-panel{position:absolute;top:50%;left:4vw;transform:translateY(-50%);max-height:93%;width:min(39vw,515px);display:flex;flex-direction:column;padding:clamp(14px,2vw,27px);background:linear-gradient(130deg,#101b30f7,#050e1df7);border:1px solid #91aae144;border-top:3px solid #ff5429;box-shadow:0 20px 70px #02071466;gap:clamp(9px,1.8vh,18px)}
.pit-head,.pit-view,.swatches{display:flex;align-items:center}
.pit-head,.pit-view,.pit-panel h3,.pit-panel small,.swatches b{text-transform:uppercase;font-size:11px;letter-spacing:.09em;font-weight:750;color:#c3d1e6}
.pit-head{justify-content:space-between}.pit-panel h2,.pit-tracks strong{font:bold italic clamp(22px,2.4vw,37px) "Arial Black",Arial;letter-spacing:-.04em;color:white;margin:0;text-transform:uppercase}
.pit-scroll{overflow:auto;scrollbar-width:thin;scrollbar-color:#52607b transparent;padding:4px;min-height:0}
.pit-models,.pit-spec,.pit-parts{display:grid;grid-template-columns:repeat(3,1fr);gap:5px}
.pit-models{grid-template-columns:repeat(4,1fr)}.pit-panel small{display:block;font-size:10px;letter-spacing:.04em;margin-top:5px}
.workshop button:not(.pit-done){font:bold 14px Arial;background:#243149;padding:12px 4px}
.workshop button[aria-pressed=true]{background:#36445e;box-shadow:inset 0 -3px #ff5323}
.workshop button:disabled{cursor:default;background:#19243b;color:#e3e9f1}
.workshop button:hover:enabled{filter:brightness(1.4)}
.pit-panel p{color:#bdcbe0;font-size:13px;margin:12px 0 0;line-height:1.45}
.pit-spec{grid-template-columns:repeat(4,1fr);text-align:center;border-block:1px solid #ffffff26;margin:13px 0;padding:12px 0;font:bold italic clamp(13px,1.17vw,17px) Arial}
.swatches{gap:clamp(5px,.68vw,12px);padding:6px 2px}
.swatches b{width:20%;flex-shrink:0}
.menu-screen .swatches button{width:min(3.1vw,38px);height:clamp(20px,3.75vh,34px);padding:0;transform:skew(-9deg);background:linear-gradient(145deg,#fff3,transparent 60%,#0004),var(--chip);box-shadow:inset 0 0 0 1px #ffffff4d}
.swatches button[aria-pressed=true]{outline:2px solid white;outline-offset:2px}
.pit-panel h3{margin:15px 0 10px}.pit-parts b{display:block;color:#67ffe7;margin-top:8px;font-size:12px}.pit-parts button:disabled b{color:#ff9a72}
.menu-screen .pit-done{flex:none;padding:12px;margin:0 5px}
.pit-view{position:absolute;left:68%;bottom:9%;transform:translateX(-50%);gap:18px}
.menu-screen .pit-view button{padding:0;background:#071326bf;width:48px;height:38px;font:bold 26px Arial;border:1px solid #fff4}
.pit-tracks{display:grid;gap:7px}
.menu-screen .pit-tracks button{display:flex;align-items:center;gap:4%;text-align:left;padding:clamp(8px,1.25vh,14px) 3.5%;border-left:3px solid transparent}
.pit-tracks svg{width:17%;color:var(--accent);flex-shrink:0}
.menu-screen .pit-tracks button[aria-pressed=true]{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent);background:#33425c}
.pit-tracks strong{font-size:clamp(15px,1.38vw,20px)}.pit-tracks p{margin:3px 0 0;font-size:12px}
@media(max-width:1050px){
.menu-screen .pit-action{padding:10px;gap:5px;font-size:12px}
.pit-panel{width:44vw;left:2vw}.workshop button:not(.pit-done){font-size:12px}
.pit-spec{font-size:clamp(11px,1.55vw,15px)}.workshop .pit-models button:not(.pit-done){font-size:11px}.pit-models small{font-size:8px;letter-spacing:0}.pit-panel small{font-size:9px}.pit-spec small{font-size:8px}
}
@media(max-aspect-ratio:107/100){
.gt-footer button>span{display:none}.gt-footer .gt-track>svg{width:34px}.gt-footer .pit-action{padding:11px 17px}
.pit-panel{inset:auto 0 0;width:100%;height:55%;transform:none;padding:12px 5vw;gap:6px}
.pit-view{left:50%;bottom:57%}.swatches{gap:7px}.menu-screen .swatches button{width:8vw}
.workshop{background:linear-gradient(0deg,#061121,transparent 60%)}
.pit-tracks svg{width:17%}.menu-screen .pit-tracks button{padding:10px}
}
@media(max-height:520px) and (min-aspect-ratio:108/100){
.gt-footer button>span{display:none}.pit-panel{gap:6px;padding:10px 14px}.pit-panel h2{font-size:20px}
.menu-screen .pit-done{padding:7px}.menu-screen .pit-action{padding:8px 15px}.gt-footer .gt-track>svg{width:29px}
}
`;


const gridColours = [
  ...AI_LIVERIES.slice(0, 4),
  PLAYER_LIVERY,
  AI_LIVERIES[4],
  { ...AI_LIVERIES[0], number: '36' },
  { ...AI_LIVERIES[1], number: '65' },
];

// The original HUD has six opponent dots. Keep its player arrow and extend
// the same projection for the seventh opponent in a full Wi-Fi room.
class GridHud extends RaceHud {
  private readonly extra: SVGCircleElement;
  private readonly project: (x: number, z: number) => [number, number];
  constructor(root: HTMLElement, track: TrackModel) {
    super(root, track);
    const svg = root.querySelector('.hud-minimap svg')!;
    this.extra = svg.querySelector('circle:nth-of-type(2)')!.cloneNode(true) as SVGCircleElement;
    svg.insertBefore(this.extra, svg.querySelector('polygon'));
    const b = track.bounds,
      k = Math.min(146 / (b.maxX - b.minX + 100), 106 / (b.maxZ - b.minZ + 100));
    this.project = (x, z) => [73 + k * (x - (b.maxX + b.minX) / 2), 53 + k * (z - (b.maxZ + b.minZ) / 2)];
  }
  override update(state: Parameters<RaceHud['update']>[0]) {
    const opponents = state.allCars.filter((car) => !car.isPlayer);
    super.update({ ...state, allCars: opponents });
    const last = opponents[6];
    this.extra.setAttribute('visibility', last ? 'visible' : 'hidden');
    if (last) {
      const [x, y] = this.project(last.x, last.z);
      this.extra.setAttribute('cx', String(x));
      this.extra.setAttribute('cy', String(y));
    }
  }
}

const barriers=courses.map(makeBarriers);
function guidedLine(track: TrackModel, config: typeof VEYRA_S6_CONFIG) {
  const line = buildRacingLine(track, config);
  for (const wall of barriers[courses.indexOf(track)])
    for (const point of line) {
      const fade = 1 - THREE.MathUtils.smoothstep(Math.abs(point.s - wall.s), 12, 70);
      if (!fade) continue;
      point.offset = THREE.MathUtils.lerp(point.offset, -wall.side * 1.15, fade);
      const { x, y, z } = track.poseAt(point.s, point.offset);
      Object.assign(point, { x, y, z });
    }
  return line;
}
function wallContact(car: VehicleState, track: TrackModel) {
  contact(car, track, barriers[courses.indexOf(track)]);
}

const pointsScale = [25, 18, 15, 12, 10, 8];
const seasonKey = 'westline-series-1';
interface Season {
  results: number[][];
  grid: number[];
  times: (number | null)[];
  tyre: number;
}
function freshSeason(): Season {
  return { results: [], grid: [], times: [], tyre: 1 };
}
function loadSeason(): Season {
  try {
    const season = JSON.parse(localStorage.getItem(seasonKey) || 'null');
    const order = (ids: number[]) =>
      Array.isArray(ids) && ids.length === 6 && [0, 1, 2, 3, 4, 5].every((i) => ids.includes(i));
    if (
      season &&
      Array.isArray(season.results) &&
      season.results.length <= courses.length &&
      season.results.every(order) &&
      Array.isArray(season.grid) &&
      (!season.grid.length || order(season.grid)) &&
      Array.isArray(season.times) &&
      season.times.length === season.grid.length &&
      season.times.every((n: unknown) => n === null || Number.isFinite(n)) &&
      validIndex(season.tyre, 4, -1) >= 0
    )
      return season;
  } catch {}
  return freshSeason();
}
function seasonTable(results: number[][]) {
  const rows = pointsScale.map((_, id) => {
    const finishes = results.map((r) => r.indexOf(id));
    return {
      id,
      points: finishes.reduce((sum, pos) => sum + pointsScale[pos], 0),
      countback: finishes.slice().sort().join(''),
    };
  });
  return rows.sort((a, b) => b.points - a.points || a.countback.localeCompare(b.countback) || a.id - b.id);
}
function raceLine(track: TrackModel, build: Build, rain: boolean) {
  const line = guidedLine(track, specFor(build));
  if (rain) for (const point of line) point.targetSpeed *= 0.9;
  return line;
}
const seasonStyle = `
.gt-top .conditions{display:flex;gap:8px;min-width:0}
@media(max-aspect-ratio:107/100){
.menu-screen .gt-top .conditions{position:absolute;top:10vh;left:5vw;width:90vw;height:34px;gap:4px}
.menu-screen nav .conditions .light-picker,.menu-screen nav .conditions [data-action=rain]{position:static;height:auto;min-width:0}
.menu-screen nav .conditions .light-picker{flex:1 1 auto}
.menu-screen nav .conditions .light-picker button,.menu-screen nav .conditions [data-action=rain]{justify-content:center;font-size:clamp(8px,2.42vw,11px);letter-spacing:.03em;padding:0 1.25vw;white-space:nowrap}
.menu-screen nav .conditions .light-picker button{flex-grow:1}
}
@media(min-aspect-ratio:107/100) and (max-width:960px){
.menu-screen nav .conditions button{font-size:clamp(8px,1.15vw,11px);padding:0 .85vw;letter-spacing:0}
}

 @media(max-width:600px) and (orientation:portrait){
 .hud>.strategy{top:20%;left:3%}
 .touch-mode.manual .hud .touch-controls>div:last-child{top:calc(20% + 70px)}
 .series .panel .panel-tag{letter-spacing:.06em;font-size:10px}
 .hud .countdown-hint{top:10%}
 }
 @media(max-width:363px){.menu-screen nav .light-picker button{padding:0 8px}}
 @media(max-aspect-ratio:107/100) and (min-width:601px){.hud>.strategy{top:21%}}
 
.menu-screen .gt-event{height:clamp(30px,7.95vh,93px)}
.gt-top [data-action=rain][aria-pressed=true]{background:#205e8f;box-shadow:inset 0 -2px #7ddbff}
.series{z-index:90;padding:8px;background:#020915bd}
.series .panel{overflow:auto;max-height:95dvh;background:linear-gradient(130deg,#172233fa,#090e19fa);gap:13px;font-size:14px}
.series .panel>*{flex-shrink:0}
.series .panel-title{font-style:italic;font-size:26px}
.series table{border-collapse:collapse;font-variant-numeric:tabular-nums}
.series td,.series th{padding:7px;text-align:left;border-bottom:1px solid #9bb6de27}
.series th,.series small{color:#b7c8df;font-weight:500;font-size:11px;letter-spacing:.06em;text-transform:uppercase}
.series td:last-child,.series th:last-child{text-align:right;font-weight:bold}
.series .mine{background:#ff51162e;color:#ff9666;font-weight:bold}
.series .actions,.series .calendar,.series .compound{display:flex;align-items:center;gap:6px}
.series .calendar div{flex:1;padding:10px;background:#8791a51a;font-weight:700;border-left:2px solid #49586f}
.series .calendar .current{background:#2c415e;border-color:#ff5928}
.series small{display:block;margin-top:4px}
.series .teams{white-space:pre;text-align:center;color:#c8d4e9}
.series .compound button{flex:1;padding:9px 2px;color:var(--ink);background:#020b17;cursor:pointer;border:1px solid #ffffff22;font:inherit}
.series .compound [aria-pressed=true]{border-color:var(--ink);background:#314057}
.series .brief{line-height:1.5;color:#c9d3e5}
.series .actions{justify-content:flex-end}
.series .btn{width:auto;min-width:0;padding:11px 16px}
.series .actions .btn:last-child{background:#ff4c1b;color:white}
.strategy{background:#09111fe8;position:absolute;left:2%;top:max(100px,13.5vh);padding:9px 12px;font-size:13px;color:white;border-left:3px solid var(--rubber);font-weight:700;font-variant-numeric:tabular-nums}
.strategy meter{width:100%;height:11px;display:block;accent-color:var(--rubber)}
.strategy meter::-webkit-meter-optimum-value{background:var(--rubber)}
.strategy section{display:flex;gap:4px;margin-top:4px;pointer-events:auto}
.strategy button{font:inherit;flex:1;cursor:pointer;padding:6px;white-space:nowrap;min-width:80px;background:#ffffff1a;color:white;border:none;touch-action:manipulation}
.strategy .queued{background:#d74914}
.strategy [hidden],.strategy[hidden]{display:none}
@media(max-width:1200px){.gt-top button span{display:none}}
@media(max-aspect-ratio:107/100){.menu-screen .gt-event{height:7.6vh}.gt-events .gt-event:first-child{grid-column:span 2}.gt-top [data-action=rain]{position:absolute;top:10vh;right:5vw;height:32px}}
@media(max-width:600px),(max-height:600px){
.series .panel{padding:12px;gap:10px;font-size:12px}
.series .panel-title{font-size:19px}.series .btn{padding:9px;font-size:11px}
.series .calendar div,.series td,.series th{padding:6px 3px}
.series .calendar,.series .calendar small,.series th{font-size:10px;letter-spacing:0}
.strategy{font-size:11px;padding:5px 6px}.strategy button{min-width:62px;padding:6px 4px}
}
@media(max-height:575px) and (orientation:landscape){.strategy{top:36%}.menu-screen .gt-event{height:8.1vh;min-height:20px}.gt-top h1{width:30vw}}
`;

class WestlineApp {
  private rain = false;
  private weatherMode: WeatherMode = 'dry';
  private readonly raceEffects = new RaceEffects();
  private weatherDirector!: WeatherDirector;
  private studio!: ReplayAndPhotoStudio;
  private studioReturnPhase: GamePhase = 'paused';
  private season = loadSeason();
  private cup: 'qualify' | 'race' | null = null;
  private roundTrack = 0;
  private seriesPanel = document.createElement('div');
  private strategy = document.createElement('aside');
  private stints: Stint[] = [];
  private saveError = false;
  private get wet() {
    return this.phase === 'title'
      ? this.rain
      : this.weatherDirector.rainIntensity > 0.12 || this.weatherDirector.trackWetness > 0.18;
  }
  private get activeWetLevel() {
    return this.phase === 'title' ? Number(this.rain) : this.weatherDirector.trackWetness;
  }
  private get distanceRace() {
    return this.mode === 'quick_race' && !this.special;
  }
  private get myStint() {
    return this.stints[this.mode === 'quick_race' ? this.playerIndex : 0];
  }
  private orderPit(box: boolean) {
    const stint = this.myStint;
    if (!stint || stint.pit || !this.distanceRace || !['racing', 'countdown', 'intro'].includes(this.phase))
      return;
    const dp = this.getPlayerProgress();
    if (dp.totalLaps <= 1 || dp.lap >= dp.totalLaps) return;
    if (
      box &&
      dp.startedLap &&
      dp.lap === dp.totalLaps - 1 &&
      this.getPlayerCar().trackS > this.track.totalLength - 188
    )
      return;
    if (box) stint.request = !stint.request;
    else stint.next = (stint.next + 1) % compounds.length;
    if (this.lan.racing) this.lan.sendPlan(stint);
  }
  private showStrategy() {
    const el = this.strategy,
      t = this.myStint,
      dp = this.getPlayerProgress();
    el.hidden = !this.distanceRace && !this.cup;
    if (el.hidden) return;
    const tyre = compounds[t.compound],
      next = compounds[t.next];
    const summary = el.querySelector('div')!,
      meter = el.querySelector('meter')!,
      row = el.querySelector('section')!;
    const q = this.cup === 'qualify';
    const automatic = this.cup && !t.stops && dp.lap === dp.totalLaps - 1;
    const text = q
      ? dp.lapInvalid
        ? 'Invalid · Retry next lap'
        : dp.startedLap
          ? 'Qualifying  /  Flying lap'
          : 'Qualifying  /  Out lap'
      : t.pit
        ? t.pit.done
          ? 'Pit exit  /  Limiter'
          : t.pit.distance >= t.pit.box - 0.001
            ? 'Changing tyres  /  ' + t.pit.service.toFixed(1) + ' s'
            : 'Pit entry  /  Auto'
        : tyre.name +
          '   ' +
          Math.round(100 * t.wear) +
          '% worn   ·   ' +
          (this.cup && !t.stops ? 'Stop due' : t.stops + ' stop' + (t.stops === 1 ? '' : 's'));
    if (summary.textContent !== text) summary.textContent = text;
    el.style.setProperty('--rubber', t.wear > 0.8 ? '#ff593c' : tyre.colour);
    meter.hidden = q;
    meter.value = 1 - t.wear;
    const closed =
      dp.startedLap && dp.lap === dp.totalLaps - 1 && this.getPlayerCar().trackS > this.track.totalLength - 188;
    row.hidden = !!t.pit || q || dp.totalLaps <= 1 || dp.lap >= dp.totalLaps || closed;
    if (!row.hidden) {
      const box = el.querySelector<HTMLButtonElement>('[data-box]')!,
        change = el.querySelector<HTMLButtonElement>('[data-tyre]')!;
      const label = automatic ? 'Auto pit' : t.request ? 'P · Queued' : 'P · Pit';
      box.disabled = !!automatic;
      if (box.textContent !== label) box.textContent = label;
      box.classList.toggle('queued', !!automatic || t.request);
      box.setAttribute('aria-pressed', String(!!automatic || t.request));
      if (change.textContent !== 'T · ' + next.name) change.textContent = 'T · ' + next.name;
      change.style.color = next.colour;
    }
  }
  private saveSeason() {
    try {
      localStorage.setItem(seasonKey, JSON.stringify(this.season));
      this.saveError = false;
    } catch {
      this.saveError = true;
    }
  }
  private startRound(qualify: boolean) {
    this.audio.unlock();
    this.roundTrack = this.season.results.length;
    this.cup = qualify ? 'qualify' : 'race';
    this.switchCircuit(this.roundTrack);
    this.startEvent(qualify ? 'time_trial' : 'quick_race');
  }
  private endSession() {
    this.phase = 'results';
    this.hud.setVisible(false);
    this.input.setOwnsInput(false);
    this.audio.setMuted(true);
  }
  private setGrid(time: number | null) {
    // Run one solo flying lap per rival with the same track limits and weather.
    const circuit = this.season.results.length,
      track = courses[circuit],
      gates = buildGates(track);
    const wet = circuit === 1,
      line = raceLine(track, cleanBuild({ model: 3 }), wet);
    this.season.times = pointsScale.map((_, i) => {
      if (i === 4) return time;
      const spawn = getTimeTrialSpawn(track),
        id = 'qualifier-' + i;
      const car = createVehicleState(
        specFor(this.formulaGrid[i]),
        id,
        '',
        false,
        spawn.x,
        spawn.y,
        spawn.z,
        spawn.yaw,
        spawn.s,
      );
      const dp = createDriverProgress(id, '', String(i), false, 'time_trial', 0, spawn, track);
      const ai = new AiDriver(id, 8100 + circuit, i),
        stint = newStint(car, wet, wet ? 3 : 0),
        solo = [car];
      const dt = 1 / 120;
      for (let frame = 0; frame < 165 * 120; frame++) {
        stepStint(car, dp, stint, track, dt, wet, false, false, i);
        const input = ai.computeInput(car, solo, track, line, this.settings.difficulty, dt);
        stepVehicle(car, input, track, DEFAULT_ASSISTS, dt);
        wallContact(car, track);
        const lap = updateDriverProgress(dp, car, track, gates, frame * dt, (frame + 1) * dt, dt).find(
          (e) => e.type === 'lap_complete',
        );
        if (lap) return lap.valid ? (lap.time ?? null) : null;
      }
      return null;
    });
    const score = (id: number) => this.season.times[id] ?? (id === 4 ? 999 : 998);
    this.season.grid = pointsScale.map((_, i) => i).sort((i, j) => score(i) - score(j));
    this.saveSeason();
    if (time !== null) this.endSession();
    this.showSeries();
  }
  private moveField(playerInput: Parameters<typeof stepVehicle>[1], dt: number) {
    const activeCars = this.cars.filter(
      (c, i) => !this.drivers[i].finished && !this.out.has(c.id) && !this.stints[i].pit,
    );
    updateSlipstreamField(activeCars, this.track, dt);
    const wetLvl = this.activeWetLevel;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (this.drivers[i].finished || this.out.has(c.id)) continue;
      const stint = this.stints[i],
        progress = this.drivers[i];
      if (this.cup && !c.isPlayer && !stint.pit && !stint.stops && progress.lap >= [1, 2, 3, 2, 2, 1][i])
        stint.request = true;
      // Smart AI dynamic-weather pit strategy (switches to Wets in squall or Slicks on drying track)
      if (!c.isPlayer && this.distanceRace && !stint.pit && progress.startedLap && progress.lap < progress.totalLaps) {
        if (wetLvl > 0.52 && stint.compound !== 3) {
          stint.next = 3;
          stint.request = true;
        } else if (wetLvl < 0.24 && stint.compound === 3) {
          stint.next = 0;
          stint.request = true;
        }
      }
      if (stepStint(c, progress, stint, this.track, dt, wetLvl, this.distanceRace, !!this.cup, i, this.stints))
        continue;
      const inp = c.isPlayer
        ? playerInput
        : this.aiDrivers[i].computeInput(
            c,
            activeCars,
            this.track,
            this.aiLines[this.field[i].model],
            this.settings.difficulty,
            dt,
          );
      stepVehicle(c, inp, this.track, c.isPlayer ? this.settings.assists : DEFAULT_ASSISTS, dt);
      wallContact(c, this.track);
    }
    resolveCarCollisions(
      this.cars.filter((c, i) => !this.drivers[i].finished && !this.out.has(c.id) && !this.stints[i].pit),
    );
  }
  private finishRound() {
    this.endSession();
    // Resolve the remaining field off camera. Rank stragglers by distance after 120 s.
    const dt = 1 / 120;
    let clock = this.raceClock;
    const idle = idleInput();
    for (let step = 0; step < 120 * 120 && this.drivers.some((d) => !d.finished); step++) {
      this.moveField(idle, dt);
      for (const [i, dp] of this.drivers.entries())
        if (!dp.finished) updateDriverProgress(dp, this.cars[i], this.track, this.gates, clock, clock + dt, dt);
      clock += dt;
    }
    const order = sortStandings(this.drivers).map((d) => this.drivers.indexOf(d));
    this.season.results.push(order);
    this.season.grid = [];
    this.season.times = [];
    this.season.tyre = this.season.results.length === 1 ? 3 : 1;
    this.saveSeason();
    const pos = order.indexOf(4);
    this.showSeries(
      circuits[this.roundTrack].name +
        '  ·  P' +
        (pos + 1) +
        '  ·  +' +
        pointsScale[pos] +
        ' points' +
        (pos === 0 ? '  ·  ' + this.garage.win() : ''),
    );
  }
  private showSeries(result = '') {
    const panel = this.seriesPanel,
      season = this.season,
      round = season.results.length;
    const final = round === courses.length,
      qualified = !!season.grid.length;
    const rows = seasonTable(season.results);
    const names = gridColours.map((g) => g.driverName);
    const teams = ['Arden', 'Pulse', 'Meridian'];
    const teamStandings = teams
      .map((name, i) => {
        const drivers = rows.filter((d) => Math.floor(d.id / 2) === i);
        return {
          name,
          points: drivers.reduce((sum, d) => sum + d.points, 0),
          countback: drivers
            .flatMap((d) => d.countback.split(''))
            .sort()
            .join(''),
        };
      })
      .sort((a, b) => b.points - a.points || a.countback.localeCompare(b.countback));
    const ranks = qualified ? season.grid : rows.map((d) => d.id);
    const heading = final ? 'Season complete' : circuits[round].name;
    const action = (id: string, label: string) =>
      '<button class="btn" data-series="' + id + '">' + label + '</button>';
    const tyres = compounds
      .map(
        (t, i) =>
          '<button style="--ink:' +
          t.colour +
          '" data-set="' +
          i +
          '" aria-pressed="' +
          (i === season.tyre) +
          '">' +
          t.name +
          '</button>',
      )
      .join('');
    panel.style.display = 'flex';
    panel.innerHTML = `<div class="panel wide">
 <div class="panel-header"><div><div class="panel-tag">Westline Championship  /  ${final ? 'Final standings' : 'Round ' + (round + 1) + ' of 3'}</div><div class="panel-title">${heading}</div></div>${action('back', 'Menu')}</div>
 <div class="calendar">${circuits.map((c, i) => '<div class="' + (round === i ? 'current' : '') + '">' + c.name + '<small>' + (i === 1 ? 'Rain' : i === 2 ? 'Sunset' : 'Dry') + (season.results[i] ? '  ·  P' + (1 + season.results[i].indexOf(4)) : '') + '</small></div>').join('')}</div>
 ${result ? '<strong>' + result + '</strong>' : ''}
 ${final ? '<strong>Drivers’ champion · ' + (rows[0].id === 4 ? 'You' : names[rows[0].id]) + ' &nbsp; / &nbsp; Teams · ' + teamStandings[0].name + '</strong>' : ''}
 <table><thead><tr><th>${qualified ? 'Grid' : 'Pos'}</th><th>Driver</th><th>Team</th><th>${qualified ? 'Qualifying' : 'Last race'}</th><th>Pts</th></tr></thead>
 <tbody>${ranks.map((id, i) => '<tr class="' + (id === 4 ? 'mine' : '') + '"><td>' + (i + 1) + '</td><td>' + names[id] + '</td><td>' + teams[Math.floor(id / 2)] + '</td><td>' + (qualified ? (season.times[id] ? formatTime(season.times[id]!) : 'No time') : round ? 'P' + (season.results[round - 1].indexOf(id) + 1) + '  (+' + pointsScale[season.results[round - 1].indexOf(id)] + ')' : '—') + '</td><td>' + rows.find((d) => d.id === id)!.points + '</td></tr>').join('')}</tbody></table>
 <div class="teams">${teamStandings.map((t) => t.name + '  ' + t.points).join('   /   ')}</div>
 ${
   final
     ? '<div>Points by finish · 25 / 18 / 15 / 12 / 10 / 8</div>'
     : `<div class="compound">Start tyres ${tyres}</div>
 <div class="brief">Aero R1 · Equal performance · 4 laps · ${round === 1 ? 'Wet tyres recommended.' : 'Soft has more grip. Hard lasts longer.'}<br>
 ${qualified ? 'P requests a stop. T changes the next set. Pit entry is automatic on lap 3 if you haven’t stopped.' : 'One timed lap sets the grid. Skip to start last. One pit stop required.'}</div>`
 }
 ${this.saveError ? '<div>Storage unavailable · Progress will only last this session.</div>' : ''}
 <div class="actions">${round || qualified ? action('reset', final ? 'New season' : 'Reset') : ''}${final ? action('back', 'Finish') : qualified ? action('race', 'Start race · P' + (1 + season.grid.indexOf(4))) : action('skip', 'Skip qualifying') + action('qualify', 'Qualify')}</div></div>`;
    panel.onclick = (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      if (b.dataset.set) {
        season.tyre = Number(b.dataset.set);
        this.saveSeason();
        for (const tyre of panel.querySelectorAll('[data-set]'))
          tyre.setAttribute('aria-pressed', String(tyre === b));
        return;
      }
      switch (b.dataset.series) {
        case 'back':
          this.enterTitleScreen();
          break;
        case 'qualify':
          this.startRound(true);
          break;
        case 'skip':
          this.setGrid(null);
          break;
        case 'race':
          this.startRound(false);
          break;
        case 'reset':
          b.textContent = 'Confirm reset';
          b.dataset.series = 'confirm';
          break;
        case 'confirm':
          this.season = freshSeason();
          this.saveSeason();
          this.showSeries();
          break;
      }
    };
  }

  private readonly garage = new Garage();
  private readonly bodies: ReturnType<typeof coachwork>[] = [];
  private readonly carArt = new CircuitArt();
  private orbit = 0;
  private editing = false;
  private readonly roadGrid = [
    cleanBuild({ model: 0, paint: 4, stripe: 2 }),
    cleanBuild({ model: 1, paint: 5, stripe: 1 }),
    cleanBuild({ model: 2, paint: 1, stripe: 1 }),
    cleanBuild({ model: 1, paint: 6, stripe: 2 }),
    this.garage.car,
    cleanBuild({ model: 0, paint: 2, stripe: 1 }),
  ];
  private readonly formulaGrid = this.roadGrid.map((entry) => ({ ...entry, model: 3 }));
  private field = this.roadGrid;
  private get version() {
    return 'westline-circuit-' + courses.indexOf(this.track) + '-v2' + (this.wet ? '-rain' : '');
  }
  private get recordKey() {
    return getAssistKey(this.settings.assists) + this.garage.key;
  }
  private switchCircuit(index: number) {
    this.menus?.setTrackName(circuits[index].name);
    if (this.track === courses[index]) return;
    this.rush.dispose();
    this.raceEffects.clearSkidmarks();
    const extras = this.uiRoot.querySelectorAll(
      '.hud>.strategy,.hud>.race-cue,.hud>.objective,.hud>.touch-controls,.hud>.racer-name,.hud>.engineer-radio',
    );
    this.hud.dispose();
    this.scene.remove(this.art.root, this.env.group, this.env.skyMesh, this.trackMeshes.group);
    this.art.dispose();
    this.trackMeshes.dispose();
    this.env.dispose();
    this.track = courses[index];
    this.aiLines = [];
    this.gridSlots = raceGrid(this.track);
    this.gates = buildGates(this.track);
    this.racingLine = guidedLine(this.track, specFor(this.garage.car));
    this.trackMeshes = buildTrackMeshes(this.track, this.gridSlots, this.racingLine, this.textures);
    this.env = buildEnvironment(this.track, this.textures);
    this.art = new CircuitArt();
    this.art.build(this.env, this.trackMeshes, this.track, this.textures);
    this.scene.add(this.art.root, this.env.group, this.env.skyMesh, this.trackMeshes.group);
    this.hud = new GridHud(this.uiRoot, this.track);
    const hud = this.uiRoot.querySelector('.hud')!;
    this.uiRoot.prepend(hud);
    hud.append(...extras);
    this.rush = this.createRush();
    this.cameraRig.resetHistory();
    this.renderer.shadowMap.needsUpdate = true;
  }
  private createRush() {
    return new CheckpointRush(
      this.uiRoot,
      this.track,
      this.art,
      () => this.enterTitleScreen(),
      () => this.startEvent('time_trial', true),
      () => this.version + this.garage.key,
    );
  }

  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;
  private readonly iconLink = document.createElement('link');
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly tunnelFillLight: THREE.PointLight;
  private readonly headlights = new THREE.SpotLight('#edf6ff', 0, 58, 0.37, 0.62, 1.18);
  private readonly fog: THREE.FogExp2;

  private track: TrackModel;
  private gates;
  private gridSlots;
  private racingLine;
  private aiLines: ReturnType<typeof buildRacingLine>[] = [];
  private readonly textures;
  private trackMeshes;
  private env;
  private readonly pmremGenerator: THREE.PMREMGenerator;
  private readonly nightReflection: THREE.WebGLRenderTarget;
  private readonly edgeLight = new THREE.PointLight('#ff205e', 0, 10, 1.7);
  private readonly coolLight = new THREE.PointLight('#27beff', 0, 10, 1.7);
  private envRT: THREE.WebGLRenderTarget | null = null;

  private readonly cameraRig: CameraRig;
  private readonly input: InputManager;
  private readonly audio: EngineAudio;
  private readonly persistence: PersistenceStore;
  private hud: RaceHud;
  private readonly menus: GameMenus;
  private readonly simLoop = new FixedStepLoop();

  private settings: GameSettings;
  private phase: GamePhase = 'title';
  private returnPhaseFromSettings: GamePhase = 'title';
  private mode: RaceMode = 'quick_race';

  private cars: VehicleState[] = [];
  private prevCars: VehicleState[] = [];
  private carVisuals: CarVisual[] = [];
  private drivers: DriverProgress[] = [];
  private aiDrivers: AiDriver[] = [];
  private playerIndex = 0;

  private ghostVisual: CarVisual;
  private ghostRecorder = new GhostRecorder();
  private activeGhost: GhostRecording | null = null;
  private cloudTarget: { ghost: GhostRecording; wet: boolean } | null = null;
  private personalBest: number | null = null;
  private newRecordEarned = false;

  // Event & intro timing
  private raceClock = 0;
  private totalTime = 0;
  private introTimer = 0;
  private readonly introDuration = 2.6;
  private countdownTimer = 0;
  private countdownHoldExtra = 0.65;
  private litLampCount = 0;
  private goFlashTimer = 0;

  // Frame loop / profiling
  private rafId: number | null = null;
  private lastRafMs = 0;
  private frameMsSmoothed = 16.6;
  private restartCount = 0;
  private debugCamOverride: {
    pos: [number, number, number];
    lookAt: [number, number, number];
    fov: number;
  } | null = null;
  private disposed = false;

  private readonly onResizeBound: () => void;
  private readonly onVisibilityBound: () => void;
  private readonly onGlobalKeyBound: (e: KeyboardEvent) => void;

  private readonly showcasePose = { x: 0, y: 8, z: 136, yaw: 0.345 };
  private art = new CircuitArt();
  private rush: CheckpointRush;
  private readonly lan: WiFiRace;
  private readonly leaderboard: LeaderboardModal;
  private night = false;
  private day = true;
  private readonly overcastProbe: THREE.WebGLRenderTarget;
  private readonly daylightProbe: THREE.WebGLRenderTarget;
  private special: 'knockout' | 'drift' | null = null;
  private out = new Set<string>();
  private round = 30;
  private lastOut = '';
  private chain = 0;
  private comboSeconds = 0;
  private comboGrace = 0;
  private driftScore = 0;
  private readonly challengeEnd = document.createElement('div');
  private readonly objective = document.createElement('div');
  private readonly raceCue = document.createElement('div');
  private cleanLap = true;
  private cleanLapEarned = false;

  constructor() {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.uiRoot = document.getElementById('ui-root') as HTMLElement;

    this.persistence = new PersistenceStore();
    this.settings = this.persistence.loadSettings();
    try {
      const light = localStorage.getItem('westline-light');
      this.night = light === 'night';
      this.day = !this.night && light !== 'sunset';
    } catch {}

    // Renderer setup (WebGL 2, ACES Filmic, capped DPR)
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Scene & late-afternoon Konkan coastal atmosphere
    this.scene = new THREE.Scene();
    this.fog = new THREE.FogExp2('#c9b79f', 0.00058);
    this.scene.fog = this.fog;

    // Track single source of truth
    this.track = courses[this.garage.track];
    this.gates = buildGates(this.track);
    this.gridSlots = raceGrid(this.track);
    this.racingLine = guidedLine(this.track, VEYRA_S6_CONFIG);

    // Assets & world meshes
    this.textures = createTextureBundle();
    // Fade to zero on all four edges of the contact patch. The wheels get
    // separate occlusion lobes, so the car stays grounded on banks and crests.
    const shadow = this.textures.contactShadow;
    const canvas = shadow.image as HTMLCanvasElement,
      brush = canvas.getContext('2d')!;
    brush.clearRect(0, 0, canvas.width, canvas.height);
    function soften(x: number, z: number, w: number, h: number, opacity: number) {
      brush.save();
      brush.translate(x, z);
      brush.scale(w, h);
      const shade = brush.createRadialGradient(0, 0, 0.16, 0, 0, 1);
      shade.addColorStop(0, 'rgba(3,6,9,' + opacity + ')');
      shade.addColorStop(0.59, 'rgba(4,7,10,' + opacity * 0.63 + ')');
      shade.addColorStop(1, 'rgba(4,7,10,0)');
      brush.fillStyle = shade;
      brush.fillRect(-1, -1, 2, 2);
      brush.restore();
    }
    soften(128, 256, 126, 255, 0.95);
    for (const x of [57, 199]) for (const z of [136, 376]) soften(x, z, 44, 71, 0.9);
    shadow.needsUpdate = true;
    this.trackMeshes = buildTrackMeshes(this.track, this.gridSlots, this.racingLine, this.textures);
    this.scene.add(this.trackMeshes.group);
    this.trackMeshes.brakingLineMesh.visible = this.settings.assists.racingLine;

    this.env = buildEnvironment(this.track, this.textures);
    this.scene.add(this.env.skyMesh);
    this.scene.add(this.env.group);
    this.art.build(this.env, this.trackMeshes, this.track, this.textures);
    this.scene.add(this.art.root, this.edgeLight, this.coolLight);
    // The reflection probe must include the 2,600 m sky dome.
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    envScene.add(this.env.skyMesh.clone());
    const groundRef = new THREE.Mesh(
      new THREE.PlaneGeometry(4000, 4000),
      new THREE.MeshBasicMaterial({ color: '#47453e' }),
    );
    groundRef.rotation.x = -Math.PI / 2;
    groundRef.position.y = -4;
    envScene.add(groundRef);
    // The clearcoat reflects the pit wall, canopy lighting and tree line near the horizon.
    const silhouettes = new THREE.BoxGeometry();
    const shade = new THREE.MeshBasicMaterial({ color: '#182124' }),
      lightBand = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.7, 2.84) });
    for (let i = 0; i < 68; i++) {
      const a = (i * Math.PI) / 34,
        h = 4 + Math.pow(Math.sin(i * 15.43), 2) * 6;
      const block = new THREE.Mesh(silhouettes, shade);
      block.position.set(26 * Math.sin(a), h * 0.5 - 3, 26 * Math.cos(a));
      block.rotation.y = a;
      block.scale.set(2.53, h, 1.5);
      envScene.add(block);
      if (i % 17 < 9) {
        const stripe = new THREE.Mesh(silhouettes, lightBand);
        stripe.position.set(19 * Math.sin(a), i < 33 ? 5.9 : 8.2, 19 * Math.cos(a));
        stripe.rotation.y = a;
        stripe.scale.set(1.77, 0.46, 0.56);
        envScene.add(stripe);
      }
    }
    this.envRT = this.pmremGenerator.fromScene(envScene, 0.008, 0.1, 3500);
    this.art.night.value = 1;
    this.nightReflection = this.pmremGenerator.fromScene(envScene, 0.012, 0.1, 3500);
    this.art.night.value = 0;
    this.art.day.value = 1;
    this.daylightProbe = this.pmremGenerator.fromScene(envScene, 0.009, 0.1, 3500);
    this.scene.environment = this.envRT.texture;
    this.art.precipitation.value = 1;
    this.overcastProbe = this.pmremGenerator.fromScene(envScene, 0.016, 0.1, 3500);
    this.art.precipitation.value = 0;
    silhouettes.dispose();
    shade.dispose();
    lightBand.dispose();
    groundRef.geometry.dispose();
    (groundRef.material as THREE.Material).dispose();

    this.hemiLight = new THREE.HemisphereLight('#d4e4f5', '#ceb39b', 1.5);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#ffdbab', 3.6);
    this.sunLight.position.copy(this.env.sunDirection).multiplyScalar(180);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 420;
    const sc = 36;
    this.sunLight.shadow.camera.left = -sc;
    this.sunLight.shadow.camera.right = sc;
    this.sunLight.shadow.camera.top = sc;
    this.sunLight.shadow.camera.bottom = -sc;
    this.sunLight.shadow.bias = -0.00012;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Subtle warm local interior light following player inside rock tunnel
    this.tunnelFillLight = new THREE.PointLight('#ffc97a', 0, 28, 1.5);
    this.scene.add(this.tunnelFillLight, this.headlights, this.headlights.target);

    // Reusable car models (8 grid slots + 1 translucent Time Trial ghost)
    for (let i = 0; i < roomCapacity; i++) {
      const liv = gridColours[i];
      const visual = createVeyraS6Model(liv, this.textures, false);
      this.carArt.detailCar(visual, i === 4);
      this.bodies.push(coachwork(visual));
      this.carVisuals.push(visual);
      this.scene.add(visual.root);
    }
    this.ghostVisual = createVeyraS6Model(PLAYER_LIVERY, this.textures, true);
    this.ghostVisual.root.visible = false;
    this.scene.add(this.ghostVisual.root);
    this.bodies.push(coachwork(this.ghostVisual, true));
    this.raceEffects.bindCars(this.carVisuals);
    this.scene.add(this.raceEffects.root);

    // Core subsystems
    Object.assign(CAMERA_CONFIG.close, { distance: 6.3, height: 2.24, lookAheadHeight: 0.37, posStiffness: 18 });
    Object.assign(CAMERA_CONFIG.far, { distance: 8.1, lookAheadHeight: 0.25, posStiffness: 16 });
    this.cameraRig = new CameraRig(window.innerWidth / Math.max(1, window.innerHeight));
    this.input = new InputManager();
    this.audio = new EngineAudio();
    this.hud = new GridHud(this.uiRoot, this.track);
    this.menus = new GameMenus(this.uiRoot, {
      onStartQuickRace: () => {
        this.audio.unlock();
        this.startEvent('quick_race');
      },
      onStartTimeTrial: () => {
        this.audio.unlock();
        this.startEvent('time_trial');
      },
      onOpenSettings: () => {
        this.audio.unlock();
        this.returnPhaseFromSettings = this.phase === 'paused' ? 'paused' : 'title';
        this.menus.showSettings(this.settings);
        const presets = this.uiRoot.querySelector<HTMLSelectElement>('#s-gfx')!;
        presets.options[1].text = 'Balanced · up to 2×';
        presets.options[2].text = 'Quality · up to 9.4 MP';
      },
      onCloseSettings: () => {
        if (this.returnPhaseFromSettings === 'paused') {
          this.menus.showPause();
        } else {
          this.menus.showTitle();
        }
      },
      onSettingsChanged: (next) => {
        const resized = this.settings.graphics !== next.graphics;
        this.uiRoot.classList.toggle('manual', next.assists.transmission === 'manual');
        this.settings = next;
        this.persistence.saveSettings(next);
        if (resized) this.applyGraphicsPreset(next.graphics);
        this.trackMeshes.brakingLineMesh.visible = this.phase !== 'title' && next.assists.racingLine;
        this.refreshGhostRecord();
      },
      onResume: () => this.resumeGame(),
      onRestart: () => {
        this.audio.unlock();
        this.startEvent(this.mode, this.rush.active, this.special);
      },
      onReturnToMenu: () => this.enterTitleScreen(),
      onOpenPhotoMode: () => this.openPhotoStudio(),
      onOpenReplay: () => this.openTvReplay(),
    });
    this.menus.setTrackName(circuits[this.garage.track].name);

    this.rush = this.createRush();
    this.raceCue.className = 'race-cue';
    const hudRoot = this.uiRoot.querySelector<HTMLElement>('.hud')!;
    hudRoot.append(this.raceCue);
    this.weatherDirector = new WeatherDirector(hudRoot);
    this.studio = new ReplayAndPhotoStudio(
      this.uiRoot,
      this.canvas,
      () => this.closeStudio(),
      () => {
        this.drawScene();
        return this.canvas.toDataURL('image/png');
      },
      (exp) => {
        this.renderer.toneMappingExposure = exp;
      },
    );
    this.lan = new WiFiRace(
      this.uiRoot,
      (p) => this.beginNetworkRace(p),
      (p) => this.receiveRace(p),
      () => this.enterTitleScreen(),
      () => this.audio.unlock(),
      () => this.night,
      () => this.day,
      () => this.rain,
      this.garage,
    );
    this.leaderboard = new LeaderboardModal(
      this.uiRoot,
      circuits.map((c, i) => ({
        name: c.name,
        version: 'westline-circuit-' + i + '-v2',
        accent: c.accent,
      })),
      (trackIndex, ghost, driverName, isWet) => {
        this.audio.unlock();
        this.cloudTarget = { ghost, wet: isWet };
        this.switchCircuit(trackIndex);
        this.startEvent('time_trial');

        this.weatherDirector.pushMessage({
          speaker: 'RACE ENGINEER',
          text: `Ghost loaded: ${driverName} (${formatTime(ghost.lapTime)}). Chase their line.`,
          accent: 'info',
        });
      },
    );
    this.installPaddock();
    this.applyGraphicsPreset(this.settings.graphics);
    this.onResizeBound = () => this.handleResize();
    this.onVisibilityBound = () => this.handleVisibility();
    this.onGlobalKeyBound = (e: KeyboardEvent) => {
      if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'KeyP' || e.code === 'KeyT'))
        this.orderPit(e.code === 'KeyP');
      if (e.code === 'Escape' && !e.repeat) {
        if (this.studio.mode !== 'inactive') {
          this.input.consumeEdge('Escape');
          this.studio.exit();
          return;
        }
        if (this.leaderboard.isOpen) {
          this.input.consumeEdge('Escape');
          this.leaderboard.close();
          return;
        }
        if (this.seriesPanel.style.display !== 'none') {
          this.input.consumeEdge('Escape');
          this.enterTitleScreen();
          return;
        }
        const close = this.uiRoot.querySelector<HTMLButtonElement>('[data-action="close"]');
        const cancel = this.uiRoot.querySelector<HTMLButtonElement>('[data-action="cancel"]');
        for (const target of [
          this.uiRoot.querySelector<HTMLButtonElement>('.workshop:not([hidden]) [data-action=done]'),
          close,
          cancel,
        ]) {
          if (target && target.getClientRects().length) {
            this.input.consumeEdge('Escape');
            target.click();
            return;
          }
        }
      }
      if ((this.phase === 'intro' || this.phase === 'countdown') && (e.code === 'Enter' || e.code === 'Space')) {
        if (this.phase === 'intro') {
          e.preventDefault();
          this.phase = 'countdown';
          this.cameraRig.resetHistory();
        }
      }
    };

    window.addEventListener('resize', this.onResizeBound);
    document.addEventListener('visibilitychange', this.onVisibilityBound);
    window.addEventListener('keydown', this.onGlobalKeyBound);

    this.enterTitleScreen();
    const invite = new URLSearchParams(location.search).get('room');
    if (invite && /^[a-f0-9]{5}$/i.test(invite)) {
      this.lan.open(invite.toUpperCase(), '', new URLSearchParams(location.search).get('lan') === '1');
      history.replaceState(null, '', location.pathname);
    }
    this.exposeDebugHook();
    this.handleResize();
    this.applyInspectParamIfPresent();

    this.lastRafMs = performance.now();
    this.loop(this.lastRafMs);
  }

  private installPaddock(): void {
    const style = document.createElement('style');
    style.className = 'gt-style';
    style.textContent = paddockStyle + extraStyle + layout + pitStyle + seasonStyle;
    this.uiRoot.appendChild(style);
    const iconLink = this.iconLink;
    iconLink.rel = 'icon';
    iconLink.href =
      'data:image/svg+xml,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#0a1424"/><path d="M2 25 9 7h6L8 25zm10 0 7-18h11l-7 18z" fill="#ff5324"/></svg>',
      );
    document.head.append(iconLink);
    const screen = this.uiRoot.querySelector<HTMLElement>('.menu-screen')!;
    const button = (name: string) => screen.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)!;
    const race = button('race'),
      trial = button('trial'),
      settings = button('settings');
    const rush = document.createElement('button');
    rush.dataset.action = 'rush';
    rush.onclick = () => {
      this.audio.unlock();
      this.startEvent('time_trial', true);
    };
    const icon = (path: string) =>
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
    const flag = icon(
      '<path d="M3 22 6 3h16l-2 12H4"/><path fill="currentColor" stroke="none" d="M6 3h4l-.7 4h-4zm8 0h4l-.7 4h-4zM9.3 7h4l-.7 4h-4zm8 0h4l-.7 4h-4zM4.6 11h4l-.6 4H4zm8 0h4l-.6 4h-4z"/>',
    );
    const timer = icon('<circle cx="12" cy="14" r="8.3"/><path d="M10 2h4m-2 0v3m6 3 2-2m-8 8 3-4"/>');
    const gate = icon('<path d="M2 20V5h20v15m-16 0V9h12v11m-8-7 3 3-3 3"/>');
    const arrow = icon('<path d="m9 6 6 6-6 6"/>');
    const key = icon(
      '<rect x="1" y="5" width="22" height="14" rx="2"/><path d="M5 9h.1M9 9h.1M13 9h.1M17 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8"/>',
    );
    const cog = icon(
      '<path d="M10 2h4l.7 2.6 2 .9 2.5-1.2 2 3.5-2 2.1v4.2l2 2.1-2 3.5-2.5-1.2-2 .9L14 22h-4l-.7-2.6-2-.9-2.5 1.2-2-3.5 2-2.1V9.9l-2-2.1 2-3.5 2.5 1.2 2-.9z"/><circle cx="12" cy="12" r="3.3"/>',
    );
    screen.innerHTML = `
      <header class="gt-top">
        <h1 aria-label="Westline GT">${wordmark}</h1>
        <nav><button data-action="controls">${key} <span>Controls</span></button></nav>
      </header>
      <section class="gt-events" aria-label="Race events"></section>
      <footer class="gt-footer">
        <button class="gt-track" data-action="tracks"></button>
        <button class="gt-car" data-action="garage"></button>
      </footer>`;
    settings.className = '';
    settings.innerHTML = `${cog} <span>Settings</span>`;
    settings.setAttribute('aria-label', 'Settings');
    button('controls').setAttribute('aria-label', 'Controls');
    const lbBtn = document.createElement('button');
    lbBtn.dataset.action = 'leaderboard';
    lbBtn.setAttribute('aria-label', 'Leaderboard');
    lbBtn.innerHTML = `${icon('<path d="M6 20V10m6 10V4m6 16v-7"/>')} <span>Leaderboard</span>`;
    lbBtn.onclick = () => this.leaderboard.open(courses.indexOf(this.track), this.wet);
    screen.querySelector('nav')!.append(lbBtn, settings);
    const eventButton = (el: HTMLButtonElement, symbol: string, name: string, detail: string) => {
      el.className = 'gt-event';
      el.innerHTML = `${symbol}<span><strong>${name}</strong><small>${detail}</small></span>${arrow}`;
      screen.querySelector('.gt-events')!.append(el);
    };
    eventButton(race, flag, 'Quick Race', '3 laps  •  6 drivers');
    eventButton(trial, timer, 'Time Trial', 'Beat your ghost');
    eventButton(rush, gate, 'Checkpoint Rush', '6 gates  •  Race the clock');

    const knockout = document.createElement('button');
    knockout.dataset.action = 'knockout';
    knockout.onclick = () => {
      this.audio.unlock();
      this.startEvent('quick_race', false, 'knockout');
    };
    eventButton(
      knockout,
      icon('<path d="M8 3h8v7a4 4 0 0 1-8 0V3ZM8 5H3v2q0 5 5 5m8-7h5v2q0 5-5 5M12 14v6m-5 1h10"/>'),
      'Knockout',
      'Last place out every 30 s',
    );
    const drift = document.createElement('button');
    drift.dataset.action = 'drift';
    drift.onclick = () => {
      this.audio.unlock();
      this.startEvent('time_trial', false, 'drift');
    };
    eventButton(
      drift,
      icon('<path d="M4 21C16 14 0 11 9 3m2 18C23 14 7 11 16 3m-1 6 4 2m-2 2 4 2"/>'),
      'Drift Attack',
      '90 s  •  Chain slides',
    );
    this.objective.className = 'objective';
    this.uiRoot.querySelector('.hud')!.append(this.objective);
    this.challengeEnd.className = 'overlay-backdrop';
    this.challengeEnd.style.display = 'none';
    this.uiRoot.append(this.challengeEnd);
    const wifi = document.createElement('button');
    wifi.dataset.action = 'wifi';
    wifi.onclick = () => this.lan.open();
    eventButton(
      wifi,
      icon('<path d="M2 8Q12 0 22 8M5 12Q12 6 19 12M8 16Q12 12 16 16"/><circle cx="12" cy="20" r="1"/>'),
      isSupabaseConfigured() ? 'Online Race' : 'Wi-Fi Race',
      isSupabaseConfigured() ? 'Global rooms  •  2 – 8 players' : '2 – 8 players',
    );
    // Keep the network event near the top on both landscape and portrait menus.
    race.after(wifi);
    const cup = document.createElement('button');
    cup.dataset.action = 'championship';
    cup.onclick = () => this.showSeries();
    eventButton(
      cup,
      icon('<path d="M7 3h10v6a5 5 0 0 1-10 0zM7 5H2q0 7 6 7m9-7h5q0 7-6 7M12 14v6M7 21h10"/>'),
      'Championship',
      '3 rounds  •  Qualifying + race',
    );
    race.before(cup);
    this.seriesPanel.setAttribute('role', 'dialog');
    this.seriesPanel.setAttribute('aria-label', 'Championship');
    this.seriesPanel.className = 'overlay-backdrop series';
    this.seriesPanel.style.display = 'none';
    this.uiRoot.append(this.seriesPanel);
    this.strategy.className = 'strategy';
    this.strategy.hidden = true;
    this.uiRoot.querySelector('.hud')!.append(this.strategy);
    this.strategy.innerHTML =
      '<div></div><meter aria-label="Tyre life" min="0" max="1"></meter><section><button title="Request or cancel pit stop" data-box></button><button title="Next set of tyres" data-tyre></button></section>';
    this.strategy.querySelector('section')!.onclick = (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (b) this.orderPit(b.hasAttribute('data-box'));
    };

    const lightPicker = document.createElement('div');
    lightPicker.className = 'light-picker';
    lightPicker.innerHTML =
      '<button data-light="day">Day</button><button data-light="sunset">Sunset</button><button data-light="night">Neon night</button>';
    const rain = document.createElement('button');
    rain.dataset.action = 'rain';
    try {
      const savedW = localStorage.getItem('westline-weather') as WeatherMode | null;
      if (savedW === 'dry' || savedW === 'wet' || savedW === 'dynamic') {
        this.weatherMode = savedW;
        this.rain = savedW === 'wet';
      } else {
        this.rain = localStorage.getItem('westline-rain') === 'on';
        this.weatherMode = this.rain ? 'wet' : 'dry';
      }
    } catch {}
    const syncWeatherBtn = () => {
      rain.textContent =
        this.weatherMode === 'dynamic' ? 'Weather: Dynamic' : this.weatherMode === 'wet' ? 'Weather: Rain' : 'Weather: Dry';
      rain.setAttribute('aria-pressed', String(this.weatherMode !== 'dry'));
    };
    syncWeatherBtn();
    rain.onclick = () => {
      this.weatherMode = this.weatherMode === 'dry' ? 'wet' : this.weatherMode === 'wet' ? 'dynamic' : 'dry';
      this.rain = this.weatherMode === 'wet';
      syncWeatherBtn();
      this.renderer.shadowMap.needsUpdate = true;
      try {
        localStorage.setItem('westline-weather', this.weatherMode);
        localStorage.setItem('westline-rain', this.rain ? 'on' : 'off');
      } catch {}
    };
    const conditions = document.createElement('div');
    conditions.className = 'conditions';
    conditions.append(lightPicker, rain);
    screen.querySelector('nav')!.prepend(conditions);
    const syncPicker = () => {
      for (const b of lightPicker.querySelectorAll('button')) {
        b.setAttribute(
          'aria-pressed',
          String(b.dataset.light === (this.night ? 'night' : this.day ? 'day' : 'sunset')),
        );
      }
    };
    syncPicker();
    lightPicker.onclick = (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      this.night = b.dataset.light === 'night';
      this.day = b.dataset.light === 'day';
      this.renderer.shadowMap.needsUpdate = true;
      syncPicker();
      try {
        localStorage.setItem('westline-light', b.dataset.light!);
      } catch {}
    };

    if (navigator.maxTouchPoints > 0 || matchMedia('(pointer:coarse)').matches) {
      this.uiRoot.classList.add('touch-mode');
      const pad = document.createElement('div');
      pad.className = 'touch-controls';
      const groups = [
        [
          ['KeyA', '◀'],
          ['KeyD', '▶'],
        ],
        [
          ['ShiftLeft', 'Boost'],
          ['Space', 'Slide'],
          ['KeyS', 'Brake'],
          ['KeyW', 'Gas'],
        ],
        [
          ['KeyR', 'Reset'],
          ['KeyC', 'View'],
          ['Escape', 'Ⅱ'],
        ],
        [
          ['KeyQ', '−'],
          ['KeyE', '+'],
        ],
      ];
      pad.innerHTML = groups
        .map(
          (row) =>
            '<div>' +
            row.map(([code, label]) => `<button data-touch="${code}">${label}</button>`).join('') +
            '</div>',
        )
        .join('');
      // Use the keyboard smoothing and hold-to-recover timers for multi-touch too.
      const pointers = new Map<number, string>();
      for (const key of pad.querySelectorAll('button')) {
        const code = key.dataset.touch!;
        key.onpointerdown = (e) => {
          e.preventDefault();
          if (pointers.has(e.pointerId)) return;
          if (e.isTrusted) key.setPointerCapture(e.pointerId);
          pointers.set(e.pointerId, code);
          key.classList.add('held');
          window.dispatchEvent(new KeyboardEvent('keydown', { code }));
        };
        const release = (e: PointerEvent) => {
          if (!pointers.delete(e.pointerId)) return;
          if ([...pointers.values()].includes(code)) return;
          key.classList.remove('held');
          window.dispatchEvent(new KeyboardEvent('keyup', { code }));
        };
        key.onpointerup = key.onpointercancel = key.onlostpointercapture = release;
        key.oncontextmenu = (e) => e.preventDefault();
      }
      this.uiRoot.querySelector('.hud')!.append(pad);
    }
    const controls = document.createElement('div');
    controls.className = 'overlay-backdrop gt-controls';
    controls.style.display = 'none';
    controls.innerHTML = `<div class="panel" role="dialog" aria-label="Controls">
      <div class="panel-header"><div class="panel-title">Controls</div><div class="panel-tag">Keyboard / Gamepad</div></div>
      <div class="panel-scroll">${[
        ['Throttle / brake', 'W / S or ↑ / ↓', 'RT / LT'],
        ['Steer', 'A / D or ← / →', 'Left stick'],
        ['Hybrid overtake boost', 'Hold Shift or F', 'Hold L3'],
        ['Handbrake', 'Space', 'South'],
        ['Manual shift up / down', 'E / Q', 'RB / LB'],
        ['Change view / onboard', 'C', 'North'],
        ['Look back', 'Hold V', 'Hold R3'],
        ['Recover', 'Hold R', 'Hold East'],
        ['Toggle ghost', 'G', 'West'],
        ['Request / cancel pit', 'P', 'Tap Pit'],
        ['Next tyre set', 'T', 'Tap tyre'],
        ['Photo Studio', 'O', 'Pause menu'],
        ['Pause', 'Esc', 'Menu'],
      ]
        .map((row) => `<div class="gt-key">${row.map((t) => `<span>${t}</span>`).join('')}</div>`)
        .join('')}</div>
      <button class="btn btn-primary">Done</button></div>`;
    this.uiRoot.append(controls);
    const close = controls.querySelector('button')!;
    button('controls').onclick = () => {
      screen.style.display = 'none';
      controls.style.display = 'flex';
      close.focus();
    };
    close.onclick = () => {
      controls.style.display = 'none';
      this.menus.showTitle();
      button('controls').focus();
    };
    controls.onkeydown = (e) => {
      if (e.key === 'Escape') close.click();
    };

    const garage = this.garage;
    const bay = document.createElement('section');
    bay.className = 'workshop';
    bay.hidden = true;
    screen.append(bay);
    const refresh = () => {
      const route = circuits[garage.track],
        model = models[garage.model];
      document.title = 'WESTLINE GT — ' + route.name;
      race.querySelector('small')!.textContent =
        garage.model === 3 ? 'Formula grid  •  3 laps' : 'GT grid  •  3 laps';
      knockout.querySelector('small')!.textContent =
        (garage.model === 3 ? 'Formula' : 'GT') + '  •  Last out every 30 s';
      button('tracks').innerHTML = `${routeIcon(garage.track)}<span><strong>${route.name}</strong>
      <small><i></i> ${route.location} <b>•</b> ${(this.track.totalLength / 1000).toFixed(2)} km</small></span><b class="pit-action">Tracks ${arrow}</b>`;
      button('garage').innerHTML =
        `<span><strong>${model.name} <em>#27</em></strong><small>${model.kind}</small></span>
      <b class="pit-action"><i style="background:${paints[garage.car.paint][1]}"></i>Garage ${arrow}</b>`;
    };
    refresh();
    let onDone: (() => void) | undefined;
    this.lan.chooseCar = (done) => {
      onDone = done;
      show('garage');
    };
    const closeWorkshop = () => {
      screen.classList.remove('editing');
      this.editing = false;
      this.orbit = 0;
      bay.hidden = true;
      refresh();
      button(bay.dataset.view!).focus({ preventScroll: true });
      onDone?.();
      onDone = undefined;
    };
    const show = (view: 'garage' | 'tracks') => {
      const workshop = view === 'garage',
        car = garage.car,
        m = models[car.model],
        cfg = specFor(car);
      const choices = (field: 'paint' | 'stripe' | 'wheels', list: string[][], label: string) =>
        `<div class="swatches"><b>${label}</b>${list
          .map(
            ([name, color], i) =>
              `<button title="${name}" aria-label="${label} ${name}" data-${field}="${i}" aria-pressed="${car[field] === i}" style="--chip:${color || 'linear-gradient(135deg,#222e41 46%,white 47% 53%,#222e41 54%)'}"></button>`,
          )
          .join('')}</div>`;
      const oldScroll = bay.hidden ? 0 : bay.querySelector('.pit-scroll')!.scrollTop;
      bay.hidden = false;
      screen.classList.add('editing');
      this.editing = true;
      bay.dataset.view = view;
      bay.innerHTML = `<div class="pit-panel"><div class="pit-head"><h2>${workshop ? 'Garage' : 'Tracks'}</h2><span>${workshop ? garage.wins + ' career win' + (garage.wins === 1 ? '' : 's') : 'Circuit select'}</span></div>
      <div class="pit-scroll">${
        workshop
          ? `
       <div class="pit-models">${models.map((v, i) => `<button data-model="${i}" aria-pressed="${car.model === i}">${v.name}<small>${v.kind}</small></button>`).join('')}</div>
       <p>${m.note}</p>
       <div class="pit-spec" title="Top speed simulated for 100 seconds on flat asphalt in automatic mode">${[
         [testSpeed(car) + ' km/h', 'Top speed'],
         [Math.round(Math.max(...cfg.torqueCurve.map((t) => t[1]))) + ' Nm', 'Peak torque'],
         [Math.round(cfg.mass) + ' kg', 'Mass'],
         [cfg.tireMuPeak.toFixed(2) + ' μ', 'Tyre grip'],
       ]
         .map(([value, name]) => `<span>${value}<small>${name}</small></span>`)
         .join('')}</div>
       ${choices('paint', paints, 'Paint')}${choices('stripe', stripeColors, 'Stripes')}${choices('wheels', rims, 'Wheels')}
       <h3>Performance</h3>
       <div class="pit-parts">${upgrades
         .map((p, i) => {
           const active = !!(car.parts & (1 << i)),
             locked = garage.wins < p.wins;
           const previewCfg = specFor({ ...car, parts: car.parts | (1 << i) });
           const deltaNote =
             i === 0
               ? `→ ${previewCfg.tireMuPeak.toFixed(2)} μ`
               : i === 1
                 ? `→ ${Math.round(previewCfg.mass)} kg`
                 : `→ ${Math.round(Math.max(...previewCfg.torqueCurve.map((t) => t[1])))} Nm`;
           return `<button data-part="${i}" aria-pressed="${active}" ${locked ? 'disabled' : ''}>${p.name}<small>${p.detail} (${deltaNote})</small><b>${locked ? p.wins + (i ? ' wins' : ' win') : active ? 'Fitted ✓' : 'Fit +'}</b></button>`;
         })
         .join('')}</div>
       <p>Finish first in Quick Race, Knockout or Wi-Fi Race to unlock parts for every car.</p>
      `
          : `<div class="pit-tracks">${circuits
              .map((route, i) => {
                const t = courses[i];
                return `<button data-track="${i}" aria-pressed="${garage.track === i}" style="--accent:${route.accent}">${routeIcon(i)}<span><strong>${route.name}</strong>
        <small>${(t.totalLength / 1000).toFixed(2)} km  ·  ${Math.round(t.maxElevation - t.minElevation)} m elevation range</small><p>${route.description}</p></span></button>`;
              })
              .join(
                '',
              )}</div><p>Championship follows its own calendar. The Wi-Fi host chooses the circuit and weather.</p>`
      }</div>
      <button class="pit-done" data-action="done">Done ${arrow}</button></div>
      ${workshop ? '<div class="pit-view"><button data-spin="-1" aria-label="Rotate left">‹</button>View<button data-spin="1" aria-label="Rotate right">›</button></div>' : ''}`;
      bay.querySelector('.pit-scroll')!.scrollTop = oldScroll;
    };
    button('garage').onclick = () => show('garage');
    button('tracks').onclick = () => show('tracks');
    bay.onclick = (e) => {
      const b = (e.target as Element).closest('button');
      if (!b || b.disabled) return;
      const d = b.dataset;
      if (d.action === 'done') return closeWorkshop();
      if (d.spin) {
        this.orbit += (Number(d.spin) * Math.PI) / 4;
        return;
      }
      if (d.track) {
        garage.track = Number(d.track);
        this.switchCircuit(garage.track);
        this.enterTitleScreen();
      }
      if (d.model) garage.model = Number(d.model);
      for (const key of ['paint', 'stripe', 'wheels'] as const) if (d[key]) garage.car[key] = Number(d[key]);
      if (d.part && garage.wins >= upgrades[Number(d.part)].wins) garage.car.parts ^= 1 << Number(d.part);
      garage.save();
      if (!d.track && !d.part) this.bodies[4](garage.car);
      this.renderer.shadowMap.needsUpdate = true;
      refresh();
      show(d.track ? 'tracks' : 'garage');
      const [name, val] = Object.entries(d)[0];
      bay.querySelector<HTMLButtonElement>(`[data-${name}="${val}"]`)?.focus({ preventScroll: true });
    };
  }

  private applyInspectParamIfPresent(): void {
    const view = new URLSearchParams(window.location.search).get('inspect');
    if (!view) return;
    if (view === 'turn1') {
      this.startEvent('quick_race');
      this.phase = 'racing';
      window.__WESTLINE_DEBUG__?.setCarAtS(165, 0, 145);
    } else if (view === 'hairpin') {
      this.startEvent('quick_race');
      this.phase = 'racing';
      window.__WESTLINE_DEBUG__?.setCarAtS(1055, 0, 62);
    } else if (view === 'tunnel') {
      this.startEvent('quick_race');
      this.phase = 'racing';
      window.__WESTLINE_DEBUG__?.setCarAtS(2045, 0, 130);
    } else if (view === 'viaduct') {
      this.startEvent('quick_race');
      this.phase = 'racing';
      window.__WESTLINE_DEBUG__?.setCarAtS(2560, 0, 132);
    } else if (view === 'grid') {
      this.startEvent('quick_race');
      this.phase = 'countdown';
      this.countdownTimer = 2.0;
    } else if (view === 'results') {
      this.startEvent('quick_race');
      this.phase = 'racing';
      this.raceClock = 286.4;
      window.__WESTLINE_DEBUG__?.triggerFinishResults();
    } else if (view === 'profile') {
      this.startEvent('quick_race');
      this.phase = 'racing';
      for (const c of this.cars) c.holdOnGrid = false;
      const badge = document.createElement('pre');
      badge.id = 'profile-report';
      badge.style.cssText =
        'position:fixed;top:16px;left:16px;z-index:9999;background:rgba(14,16,20,0.92);color:#eef;padding:14px 18px;font:12px/1.45 ui-monospace,monospace;border:1px solid #d13d25;max-width:520px;white-space:pre-wrap';
      badge.textContent = 'Running 2.5s warmed-up 6-car frame profile + 3-restart leak check...';
      document.body.appendChild(badge);
      setTimeout(async () => {
        const prof = await window.__WESTLINE_DEBUG__!.profileFrames(2500);
        const r1 = window.__WESTLINE_DEBUG__!.getResourceCounts();
        window.__WESTLINE_DEBUG__!.triggerRestart();
        const r2 = window.__WESTLINE_DEBUG__!.getResourceCounts();
        window.__WESTLINE_DEBUG__!.triggerRestart();
        const r3 = window.__WESTLINE_DEBUG__!.getResourceCounts();
        badge.textContent = JSON.stringify({ profile: prof, restartChecks: [r1, r2, r3] }, null, 2);
      }, 900);
    }
  }

  private applyGraphicsPreset(preset: GraphicsPreset): void {
    const size = { performance: 1024, balanced: 2048, quality: 4096 }[preset];
    const limit = Math.min(this.renderer.capabilities.maxTextureSize, size);
    this.sunLight.shadow.mapSize.set(limit, limit);
    this.fog.color.set('#e0c1ae');
    this.fog.density = preset === 'performance' ? 0.00165 : 0.00135;
    this.sunLight.shadow.map?.dispose();
    this.sunLight.shadow.map = null;
    this.renderer.shadowMap.needsUpdate = true;
    this.handleResize();
  }

  private handleResize(): void {
    const w = Math.max(320, window.innerWidth);
    const h = Math.max(200, window.innerHeight);
    // Cap by pixel count as well as DPR so quality can supersample low-DPI screens.
    const quality = this.settings.graphics;
    const budget = { performance: 1920 * 1080, balanced: 3200 * 1800, quality: 4096 * 2304 }[quality];
    const dpr = window.devicePixelRatio || 1;
    const scale =
      quality === 'performance'
        ? 1
        : quality === 'balanced'
          ? THREE.MathUtils.clamp(dpr, 1.2, 2)
          : Math.max(1.5, dpr);
    const touchLimit = navigator.maxTouchPoints > 0 && quality === 'balanced' ? 1.3 : scale;
    this.renderer.setDrawingBufferSize(w, h, Math.min(scale, touchLimit, Math.sqrt(budget / (w * h))));
    this.cameraRig.setAspect(w / h);
  }

  private handleVisibility(): void {
    this.simLoop.reset();
    this.input.clearAll();
    if (document.hidden && (this.phase === 'racing' || this.phase === 'countdown' || this.phase === 'intro')) {
      this.pauseGame();
    }
  }

  private refreshGhostRecord(): void {
    if (this.cup) {
      this.personalBest = null;
      this.activeGhost = null;
      return;
    }
    const key = this.recordKey;
    const rec = this.persistence.loadTimeTrialRecord(this.version, key);
    if (rec) {
      this.personalBest = rec.bestLapTime;
      this.activeGhost = this.cloudTarget?.ghost ?? rec.ghost;
    } else {
      this.personalBest = null;
      this.activeGhost = this.cloudTarget?.ghost ?? null;
    }
  }

  private openPhotoStudio(): void {
    if (this.cars.length === 0) return;
    this.studioReturnPhase = this.phase;
    this.input.setOwnsInput(false);
    this.audio.setMuted(true);
    this.hud.setVisible(false);
    this.menus.hideAll();
    const p = this.getPlayerCar();
    this.studio.enterPhotoMode(new THREE.Vector3(p.x, p.y, p.z), p.yaw, false);
  }

  private openTvReplay(): void {
    if (!this.studio.hasRecording) {
      this.openPhotoStudio();
      return;
    }
    this.studioReturnPhase = 'results';
    this.input.setOwnsInput(false);
    this.audio.setMuted(true);
    this.hud.setVisible(false);
    this.menus.hideAll();
    this.studio.enterReplay(
      this.mode === 'quick_race' ? this.playerIndex : 0,
      this.drivers.map((d) => `#${d.number} ${d.name}`),
    );
  }

  private closeStudio(): void {
    if (this.studioReturnPhase === 'results') {
      const standings = sortStandings(this.drivers);
      this.menus.showResults(this.mode, standings, this.getPlayerProgress(), this.newRecordEarned);
    } else if (this.studioReturnPhase === 'paused') {
      this.hud.setVisible(true);
      this.menus.showPause();
    } else {
      this.hud.setVisible(true);
      this.resumeGame();
    }
  }

  private enterTitleScreen(): void {
    if (this.studio && this.studio.mode !== 'inactive') {
      this.studio.mode = 'inactive';
    }
    this.cloudTarget = null;
    this.cup = null;
    this.seriesPanel.style.display = 'none';
    this.switchCircuit(this.garage.track);
    this.bodies[4](this.garage.car);
    for (const car of this.carVisuals) for (const rotor of car.wheelRotors) rotor.position.x = 0;
    const lettering = this.carVisuals[4].wheelRotors[0].getObjectByName('compound') as THREE.Mesh;
    (lettering.material as THREE.MeshStandardMaterial).color.set('#ede3c2');
    this.special = null;
    this.out.clear();
    this.challengeEnd.style.display = 'none';
    this.phase = 'title';
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.rush.reset(false);
    this.art.clearSmoke();
    this.input.setOwnsInput(false);
    this.input.clearAll();
    this.audio.setMuted(true);
    this.hud.setVisible(false);
    this.menus.showTitle();
    this.ghostVisual.root.visible = false;
    this.env.setGantryState(0, true);

    this.sunLight.intensity = 3.6;
    this.scene.environmentIntensity = 1;
    this.tunnelFillLight.intensity = 0;
    this.headlights.intensity = 0;
    this.renderer.toneMappingExposure = 1.09;
    this.hemiLight.intensity = 1.5;
    this.trackMeshes.brakingLineMesh.visible = false;
    for (let i = 0; i < this.carVisuals.length; i++) {
      this.carVisuals[i].root.visible = i === 4;
    }
    const heroPose = {
      x: this.showcasePose.x,
      y: this.showcasePose.y,
      z: this.showcasePose.z,
      yaw: this.showcasePose.yaw,
      visualPitch: 0,
      visualRoll: 0,
      roadPitch: 0,
      roadRoll: 0,
      steerAngle: -0.14, // subtle turned front wheel attitude
      wheelSpin: [0, 0, 0, 0] as [number, number, number, number],
      suspensionY: [0, 0, 0, 0] as [number, number, number, number],
    };
    // Slot five may have belonged to a distant rival in the last race.
    setWheelDetail(this.carVisuals[4], true, this.garage.model === 3);
    this.carVisuals[4].updateFromPose(heroPose, false, 0);
    this.frameShowcase();
  }

  private frameShowcase(): void {
    const { x, y, z } = this.showcasePose;
    const cam = this.cameraRig.camera;
    const portrait = cam.aspect <= 1.07;
    const editing = this.editing;
    const angle =
      this.orbit + 1.067 + (this.settings.camera.reducedMotion ? 0 : 0.042 * Math.sin(this.totalTime * 0.27));
    cam.position.set(x + 7.4 * Math.sin(angle), y + 1.23, z + 7.4 * Math.cos(angle));
    cam.lookAt(x, y + 0.69, z);
    const span = editing
      ? portrait
        ? Math.max(6.3, cam.aspect * 7.9)
        : Math.max(10.85, cam.aspect * 4.46)
      : portrait
        ? Math.max(5.85, cam.aspect * 7.3)
        : Math.max(7.85, cam.aspect * 3.82);
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(span / (14.8 * cam.aspect)));
    cam.setViewOffset(
      cam.aspect,
      1,
      editing ? (portrait ? 0 : -cam.aspect * 0.222) : portrait ? -cam.aspect * 0.045 : -cam.aspect * 0.18,
      editing && portrait ? 0.302 : portrait ? 0.185 : -0.035,
      cam.aspect,
      1,
    );
  }

  private startEvent(mode: RaceMode, rush = false, special: WestlineApp['special'] = null): void {
    this.special = special;
    this.challengeEnd.style.display = 'none';
    this.objective.hidden = !special;
    this.uiRoot.classList.toggle('manual', this.settings.assists.transmission === 'manual' && !this.lan.racing);
    this.out.clear();
    this.round = 30;
    this.lastOut = '';
    this.driftScore = this.chain = this.comboSeconds = this.comboGrace = 0;
    this.uiRoot.classList.toggle('drift', special === 'drift');
    this.uiRoot.classList.toggle('knockout', special === 'knockout');
    this.rush.reset(rush);
    this.art.clearSmoke();
    this.raceEffects.clearSkidmarks();
    const effWeather: WeatherMode = this.lan.racing
      ? this.lan.state!.rain
        ? 'wet'
        : 'dry'
      : this.cup
        ? this.roundTrack === 1
          ? 'wet'
          : 'dry'
        : this.cloudTarget
          ? this.cloudTarget.wet ? 'wet' : 'dry'
          : this.weatherMode;
    this.weatherDirector.resetSession(effWeather, this.restartCount);
    // Read the actual starting weather before choosing the record, tyres and racing line.
    this.phase = mode === 'time_trial' ? 'racing' : 'intro';
    this.raceCue.hidden = true;
    this.cleanLap = true;
    this.cleanLapEarned = false;
    this.renderer.shadowMap.autoUpdate = true;
    this.cameraRig.camera.clearViewOffset();
    this.trackMeshes.brakingLineMesh.visible = this.settings.assists.racingLine;
    this.mode = mode;
    this.restartCount++;
    this.simLoop.hardReset();
    this.input.clearAll();
    this.input.setOwnsInput(true);
    this.input.hasDriven = false;
    this.audio.setMuted(false);

    this.raceClock = 0;
    this.introTimer = 0;
    this.countdownTimer = 0;
    this.countdownHoldExtra = 0.45 + Math.random() * 0.45;
    this.litLampCount = 0;
    this.goFlashTimer = 0;
    this.newRecordEarned = false;
    this.ghostRecorder.reset();
    this.refreshGhostRecord();

    this.cars = [];
    this.prevCars = [];
    this.drivers = [];
    this.aiDrivers = [];
    const playerBuild = this.cup ? { ...this.garage.builds[3], parts: 0 } : this.garage.car;

    this.seriesPanel.style.display = 'none';
    this.field = playerBuild.model === 3 ? this.formulaGrid : this.roadGrid;
    this.field[4] = playerBuild;
    if (!this.lan.racing) this.field.forEach((v, i) => this.bodies[i](v));
    this.bodies[roomCapacity](playerBuild);
    this.racingLine = raceLine(this.track, playerBuild, this.wet);
    if (mode === 'quick_race' && !this.lan.racing)
      this.aiLines = models.map((_, model) => raceLine(this.track, cleanBuild({ model }), this.wet));

    if (mode === 'quick_race') {
      const packet = this.lan.racing ? this.lan.state : undefined;
      this.playerIndex = packet?.me ?? 4;
      for (let i = 0; i < (packet?.drivers.length ?? this.field.length); i++) {
        const entry = packet?.drivers[i],
          slot = this.gridSlots[this.cup === 'race' ? this.season.grid.indexOf(i) : i],
          liv = gridColours[i];
        const isPlayer = i === this.playerIndex;
        const build = entry?.build ?? this.field[i];
        if (entry) this.bodies[i](build);
        const id = entry ? 'lan' + i : isPlayer ? 'player' : 'ai-' + i;
        const car = createVehicleState(
          specFor(build),
          id,
          entry?.name ?? liv.driverName,
          isPlayer,
          slot.x,
          slot.y,
          slot.z,
          slot.yaw,
          slot.s,
        );
        car.holdOnGrid = true;
        this.cars.push(car);
        this.prevCars.push(cloneVehicleState(car));
        this.drivers.push(
          createDriverProgress(
            id,
            car.name,
            liv.number,
            isPlayer,
            'quick_race',
            packet?.laps ?? (this.cup ? 4 : 3),
            slot,
            this.track,
          ),
        );
        if (!entry) this.aiDrivers.push(new AiDriver(id, 1337 + this.restartCount * 31, i));
      }
      this.carVisuals.forEach((v, i) => (v.root.visible = i < this.cars.length));
      this.phase = 'intro';
    } else {
      // Rush starts on the grid. Time Trial keeps the flying-lap approach.
      this.playerIndex = 4;
      const tt =
        special === 'drift'
          ? { ...this.track.poseAt(190, 0), s: 190 }
          : rush
            ? this.gridSlots[0]
            : getTimeTrialSpawn(this.track);
      const car = createVehicleState(
        specFor(playerBuild),
        'player',
        PLAYER_LIVERY.driverName,
        true,
        tt.x,
        tt.y,
        tt.z,
        tt.yaw,
        tt.s,
      );
      car.holdOnGrid = rush || special === 'drift';
      this.cars = [car];
      this.prevCars = [cloneVehicleState(car)];
      this.drivers = [
        createDriverProgress(
          car.id,
          PLAYER_LIVERY.driverName,
          PLAYER_LIVERY.number,
          true,
          rush ? 'quick_race' : 'time_trial',
          rush ? 1 : 0,
          tt,
          this.track,
        ),
      ];
      this.aiDrivers = [];
      for (let i = 0; i < this.carVisuals.length; i++) {
        this.carVisuals[i].root.visible = i === this.playerIndex;
      }
      this.phase = car.holdOnGrid ? 'countdown' : 'racing';
    }

    this.stints = this.cars.map((c, i) => {
      const tyre =
        this.cup && c.isPlayer
          ? this.cup === 'qualify'
            ? this.wet
              ? 3
              : 0
            : this.season.tyre
          : this.wet
            ? 3
            : this.cup
              ? [0, 1, 2, 1, 1, 0][i]
              : 1;
      return newStint(c, this.wet, tyre);
    });
    this.strategy.hidden = true;
    this.ghostVisual.root.visible = false;
    this.env.setGantryState(0, false);
    this.cameraRig.resetHistory();
    this.menus.hideAll();
    this.hud.setVisible(true);
    this.showStrategy();
    this.studio.resetRecording(this.track, this.cars.length, this.mode === 'quick_race' ? this.playerIndex : 0);
  }

  private beginNetworkRace(packet: RaceSnapshot) {
    this.switchCircuit(packet.track);
    this.startEvent('quick_race');
    this.phase = 'countdown';
    this.uiRoot.classList.remove('manual');
  }

  private receiveRace(packet: RaceSnapshot) {
    const first = this.phase === 'countdown' && packet.clock >= 0;
    this.phase = packet.clock < 0 ? 'countdown' : 'racing';
    this.raceClock = Math.max(0, packet.clock);
    this.litLampCount = packet.clock < 0 ? Math.min(5, Math.floor((4.5 + packet.clock) / 0.8) + 1) : 0;
    this.goFlashTimer = packet.clock >= 0 ? Math.max(0, 1 - packet.clock) : 0;
    if (first) this.cameraRig.resetHistory();
    this.env.setGantryState(this.litLampCount, this.phase === 'racing');
    packet.drivers.forEach((p, i) => {
      const c = this.cars[i];
      this.prevCars[i] = cloneVehicleState(c);
      Object.assign(c, p.state);
      Object.assign(this.drivers[i], p.progress);
      Object.assign(this.stints[i], p.stint, i === packet.me && !p.stint?.pit ? this.lan.plan : undefined);
      if (p.retired && !this.drivers[i].finished) this.drivers[i].unwrappedProgress = -Infinity;
      if (Math.hypot(c.x - this.prevCars[i].x, c.z - this.prevCars[i].z) > 9)
        this.prevCars[i] = cloneVehicleState(c);
      this.carVisuals[i].root.visible = i === packet.me || (!p.retired && !p.progress?.finished);
    });
  }

  private pauseGame(): void {
    if (this.lan.racing) {
      if (!document.hidden) this.lan.pause();
      return;
    }
    if (this.phase !== 'racing' && this.phase !== 'countdown' && this.phase !== 'intro') return;
    this.phase = 'paused';
    this.input.setOwnsInput(false);
    this.input.clearAll();
    this.simLoop.reset();
    this.audio.setMuted(true);
    this.menus.showPause();
  }

  private resumeGame(): void {
    if (this.phase !== 'paused') return;
    this.phase = this.getPlayerCar().holdOnGrid ? 'countdown' : 'racing';
    this.input.setOwnsInput(true);
    this.simLoop.reset();
    this.audio.setMuted(false);
    this.menus.hideAll();
  }

  private cycleCameraMode(): void {
    const order: CameraMode[] = ['close', 'far', 'hood'];
    const idx = order.indexOf(this.settings.camera.mode);
    this.settings.camera.mode = order[(idx + 1) % order.length];
    this.persistence.saveSettings(this.settings);
    this.cameraRig.resetHistory();
  }

  private getPlayerCar(): VehicleState {
    return this.mode === 'quick_race' ? this.cars[this.playerIndex] : this.cars[0];
  }

  private getPlayerPrevCar(): VehicleState {
    return this.mode === 'quick_race' ? this.prevCars[this.playerIndex] : this.prevCars[0];
  }

  private getPlayerProgress(): DriverProgress {
    return this.mode === 'quick_race' ? this.drivers[this.playerIndex] : this.drivers[0];
  }

  private drawScene(): void {
    const camera = this.cameraRig.camera;
    this.env.skyMesh.position.copy(camera.position);
    const night = this.lan.racing ? this.lan.state!.night : this.cup ? false : this.night;
    const title = this.phase === 'title';
    const p = title ? this.showcasePose : this.getPlayerCar();
    const tun = title ? 0 : this.getPlayerCar().tunnelFactor;
    const day = this.lan.racing ? this.lan.state!.day : this.cup ? this.roundTrack !== 2 : this.day;
    const wet = this.wet;
    const rainVis =
      !title && this.weatherDirector.mode === 'dynamic' && !this.cup && !this.lan.racing
        ? this.weatherDirector.rainIntensity
        : wet
          ? 1
          : 0;
    this.art.precipitation.value = rainVis;
    const haze = night ? 0.00195 : day ? 0.00148 : 0.00166;
    this.fog.density = THREE.MathUtils.lerp(haze, night ? 0.0031 : 0.0046, rainVis);
    this.scene.environment =
      wet && !night
        ? this.overcastProbe.texture
        : night
          ? this.nightReflection.texture
          : day
            ? this.daylightProbe.texture
            : this.envRT!.texture;
    this.scene.environmentIntensity = (day ? 0.79 : 1) * (1 - tun * 0.62);
    if (day) {
      this.sunLight.position.set(p.x + 110, p.y + 96, p.z + 61);
      this.sunLight.target.position.set(p.x, p.y, p.z);
    }
    this.sunLight.shadow.normalBias = 0.012;
    this.sunLight.shadow.bias = -0.000045;
    this.art.setLighting(night, day, this.settings.graphics === 'performance');
    this.sunLight.color.set(night ? '#94b7ef' : day ? '#fff2d9' : '#ffdbab');
    this.sunLight.intensity = (night ? 1.75 : day ? 3.05 : 3.6) * (1 - tun * 0.93);
    this.hemiLight.color.set(night ? '#9ebce6' : day ? '#d4e4f5' : '#ead9cc');
    this.hemiLight.intensity = (night ? 0.91 : day ? 0.84 : 1.15) * (1 - tun * 0.55);
    this.hemiLight.groundColor.set(night ? '#574073' : day ? '#a19e8e' : '#ceb39b');
    this.fog.color.set(
      night ? ['#342556', '#293e67', '#13454b'][courses.indexOf(this.track)] : day ? '#b9cbd4' : '#d8b99b',
    );
    if (wet) {
      this.fog.color.set(night ? '#192431' : '#8898a3');
      this.sunLight.color.set(night ? '#adc2e7' : '#e1eeff');
      this.sunLight.intensity *= night ? 0.69 : 0.34;
      this.hemiLight.intensity = (night ? 0.73 : 1.26) * (1 - 0.64 * tun);
      this.hemiLight.groundColor.set('#545b62');
      this.scene.environmentIntensity = (night ? 0.78 : 1.12) * (1 - 0.66 * tun);
    }
    this.edgeLight.intensity = night ? 24 : 0;
    this.coolLight.intensity = night ? 19 : 0;
    const cs = Math.cos(p.yaw),
      sn = Math.sin(p.yaw);
    this.edgeLight.position.set(p.x - 3 * cs + sn * 2, p.y + 1.8, p.z + 3 * sn + cs * 2);
    this.coolLight.position.set(p.x + 3 * cs - sn, p.y + 2.5, p.z - 3 * sn - cs);
    const isOpenWheel = title ? this.garage.model === 3 : this.getPlayerCar().config.id === 'aero-r1';
    if ((night || wet || tun > 0) && !isOpenWheel) {
      this.headlights.intensity = THREE.MathUtils.lerp(night ? 162 : 78, 376, tun);
      this.headlights.position.set(p.x - 2.3 * sn, p.y + 0.69, p.z - 2.3 * cs);
      this.headlights.target.position.set(p.x - 21 * sn, p.y - 0.32, p.z - 21 * cs);
    } else {
      // Open-wheel Formula cars have no headlights; floodlit night circuits boost overhead track fill
      this.headlights.intensity = 0;
      if (night && isOpenWheel) {
        this.hemiLight.intensity += 0.34 * (1 - tun);
      }
    }
    const normal = title
      ? this.art.roadUp.set(0, 1, 0)
      : pavementNormal(this.track.sampleAt(this.getPlayerCar().trackS), this.art.roadUp);
    this.art.film.value = this.activeWetLevel;
    this.art.serviceView(this.carVisuals[this.playerIndex], title ? null : this.myStint?.pit);
    this.art.rainFrame(
      camera,
      this.totalTime,
      tun,
      this.settings.graphics === 'performance',
      this.settings.camera.reducedMotion,
    );
    this.art.reflect(
      this.carVisuals,
      this.renderer,
      this.scene,
      camera,
      this.env,
      this.trackMeshes.group,
      p,
      normal,
      (night || this.art.film.value > 0.035) && tun < 0.4 && this.settings.graphics !== 'performance',
    );
    this.renderer.render(this.scene, camera);
  }

  private loop(nowMs: number): void {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame((t) => this.loop(t));

    const rawDt = Math.min(0.05, Math.max(0.0001, (nowMs - this.lastRafMs) / 1000));
    this.lastRafMs = nowMs;
    this.frameMsSmoothed += (rawDt * 1000 - this.frameMsSmoothed) * 0.12;
    this.totalTime += rawDt;

    this.env.update(this.totalTime);
    this.art.animate(this.totalTime);

    // Interactive TV Broadcast Replay & Free-Orbit Photo Studio
    if (this.studio.mode !== 'inactive') {
      const st = this.studio.update(
        rawDt,
        this.cameraRig.camera,
        this.carVisuals,
        this.track,
        this.mode === 'quick_race',
        this.playerIndex,
      );
      this.sunLight.position.set(
        st.focusPos.x + this.env.sunDirection.x * 165,
        st.focusPos.y + this.env.sunDirection.y * 165,
        st.focusPos.z + this.env.sunDirection.z * 165,
      );
      this.sunLight.target.position.copy(st.focusPos);
      this.drawScene();
      return;
    }

    if (this.phase === 'title') {
      this.carArt.setTyres(this.carVisuals[4], this.rain);
      if (this.debugCamOverride) {
        this.cameraRig.applyCustomView(
          this.debugCamOverride.pos,
          this.debugCamOverride.lookAt,
          this.debugCamOverride.fov,
        );
      } else {
        this.frameShowcase();
      }
      this.sunLight.position.set(
        this.showcasePose.x + this.env.sunDirection.x * 160,
        this.showcasePose.y + this.env.sunDirection.y * 160,
        this.showcasePose.z + this.env.sunDirection.z * 160,
      );
      this.sunLight.target.position.set(this.showcasePose.x, this.showcasePose.y, this.showcasePose.z);
      this.drawScene();
      return;
    }

    const playerCar = this.getPlayerCar();
    const { vehicle: playerInput, actions } = this.input.poll(rawDt, playerCar.speed, this.settings.input);

    if (actions.togglePause) {
      if (this.phase === 'paused') this.resumeGame();
      else if (this.phase === 'racing' || this.phase === 'countdown' || this.phase === 'intro') this.pauseGame();
    }
    if (actions.cycleCamera && this.phase === 'racing') {
      this.cycleCameraMode();
    }
    if (!this.special && !this.rush.active && actions.toggleGhost && this.mode === 'time_trial') {
      this.settings.showGhost = !this.settings.showGhost;
      this.persistence.saveSettings(this.settings);
    }
    if (actions.toggleDevOverlay) {
      this.settings.showDevOverlay = !this.settings.showDevOverlay;
    }
    if (actions.togglePhotoMode && !this.lan.racing && (this.phase === 'racing' || this.phase === 'countdown')) {
      this.phase = 'paused';
      this.openPhotoStudio();
      return;
    }

    if (this.phase === 'paused' || this.phase === 'results') {
      this.audio.update(playerCar, [], this.settings.audio, false);
      this.drawScene();
      return;
    }

    // Intro cut & countdown logic
    if (!this.lan.racing && this.phase === 'intro') {
      this.introTimer += rawDt;
      if (this.introTimer >= this.introDuration) {
        this.phase = 'countdown';
      }
    } else if (!this.lan.racing && this.phase === 'countdown') {
      this.countdownTimer += rawDt;
      this.litLampCount = Math.min(5, Math.floor(this.countdownTimer / 0.65) + 1);
      this.env.setGantryState(this.litLampCount, false);
      const releaseTime = 5 * 0.65 + this.countdownHoldExtra;
      if (this.countdownTimer >= releaseTime) {
        // Release all cars & start race clock on the exact same simulation boundary!
        for (const c of this.cars) c.holdOnGrid = false;
        this.env.setGantryState(0, true);
        this.goFlashTimer = 1.05;
        this.phase = 'racing';
      }
    } else if (this.goFlashTimer > 0) {
      this.goFlashTimer = Math.max(0, this.goFlashTimer - rawDt);
    }

    // Handle player manual recovery (Hold R 0.7s)
    if (!this.lan.racing && !this.myStint?.pit && actions.recoverTriggered && this.phase === 'racing') {
      this.cleanLap = false;
      this.chain = this.comboGrace = this.comboSeconds = 0;
      recoverVehicle(this.getPlayerProgress(), playerCar, this.cars, this.track, this.gates);
      this.cameraRig.resetHistory();
    }

    // Fixed-step 1/120 s simulation with capped catch-up
    const alpha = this.lan.racing
      ? this.lan.drive(playerInput, actions.recoverTriggered)
      : this.simLoop.advance(rawDt, (dt) => {
          if (this.phase === 'results') return;
          for (let i = 0; i < this.cars.length; i++) {
            this.prevCars[i] = cloneVehicleState(this.cars[i]);
          }

          const prevClock = this.raceClock;
          if (this.phase === 'racing') {
            this.raceClock += dt;
          }

          this.moveField(playerInput, dt);
          if (this.phase === 'racing') {
            this.studio.recordStep(dt, this.raceClock, this.cars);
            const mySt = this.myStint;
            this.weatherDirector.step(
              dt,
              this.raceClock,
              playerCar,
              this.cars,
              this.getPlayerProgress(),
              mySt ? mySt.compound : 1,
              mySt ? mySt.wear : 0,
              Boolean(mySt?.request || mySt?.pit),
              this.distanceRace || Boolean(this.cup),
              () => this.audio.playRadioChirp(),
            );
            const refSectors =
              !this.rush.active && this.mode === 'time_trial' ? (this.activeGhost?.sectors ?? null) : null;
            for (let i = 0; i < this.cars.length; i++) {
              const dp = this.drivers[i];
              if (dp.finished || this.out.has(dp.id) || this.special === 'drift') continue;
              const previousGate = dp.lastGateIndex;
              // The rules fill the third split and replace this array on the same tick.
              const lapSectors = dp.currentSectors;
              const events = updateDriverProgress(
                dp,
                this.cars[i],
                this.track,
                this.gates,
                prevClock,
                this.raceClock,
                dt,
                refSectors,
              );

              if (dp.isPlayer) {
                if (this.rush.active) {
                  if (this.rush.tick(dp, previousGate, this.gates, this.raceClock)) {
                    this.phase = 'results';
                    this.input.setOwnsInput(false);
                    this.audio.setMuted(true);
                    this.hud.setVisible(false);
                  }
                  continue;
                }
                if (
                  this.mode === 'quick_race' &&
                  (playerCar.impactIntensity > 0.08 ||
                    playerCar.wallScrapeIntensity > 0.1 ||
                    playerCar.wheelsOffAsphalt === 4 ||
                    dp.missedGateIndex !== null)
                )
                  this.cleanLap = false;
                for (const ev of events) {
                  if (ev.type === 'lap_complete' && this.mode === 'quick_race' && this.cleanLap && ev.valid) {
                    this.cleanLapEarned = true;
                  }
                  if (ev.type === 'lap_start') {
                    this.cleanLap = true;
                    this.ghostRecorder.reset();
                  } else if (ev.type === 'lap_complete' && this.mode === 'time_trial' && ev.valid && ev.time) {
                    if (this.cup === 'qualify') {
                      this.setGrid(ev.time);
                      return;
                    }
                    if (this.personalBest === null || ev.time < this.personalBest) {
                      const rec = this.ghostRecorder.finalize(this.version, this.recordKey, ev.time, lapSectors);
                      if (!this.cloudTarget) this.activeGhost = rec;
                      this.personalBest = ev.time;
                      this.newRecordEarned = true;
                      this.persistence.saveTimeTrialRecord({
                        trackVersion: this.version,
                        assistKey: this.recordKey,
                        bestLapTime: ev.time,
                        bestSectors: [...lapSectors],
                        ghost: rec,
                        savedAt: new Date().toISOString(),
                      });
                      if (isSupabaseConfigured()) {
                        let driverName = 'Racer #27';
                        try {
                          driverName = localStorage.getItem('westline-name')?.trim() || driverName;
                        } catch {}
                        const trackVersion = this.version;
                        const assistKey = this.recordKey;
                        const carName = specFor(this.garage.car).name;
                        const lapTime = ev.time;
                        const sectors = [...lapSectors];
                        void submitLeaderboardEntry({
                          trackVersion,
                          assistKey,
                          driverName,
                          carName,
                          lapTime,
                          sectors,
                          ghost: rec,
                        }).then((ok) => {
                          if (ok) {
                            this.weatherDirector.pushMessage({
                              speaker: 'CLOUD TIMING',
                              text: `New PB ${formatTime(lapTime)} posted to global leaderboard.`,
                              accent: 'boost',
                            });
                          }
                        });
                      }
                    }
                  } else if (ev.type === 'race_finish' && this.mode === 'quick_race') {
                    const standings = sortStandings(this.drivers);
                    this.phase = 'results';
                    this.input.setOwnsInput(false);
                    if (this.cup === 'race') {
                      this.finishRound();
                      return;
                    }
                    this.menus.showResults('quick_race', standings, dp, false);
                    if (standings[0].isPlayer && !this.special && dp.finished) {
                      const reward = document.createElement('div');
                      reward.className = 'race-goals';
                      reward.textContent = this.garage.win();
                      this.uiRoot.querySelector('.results-table')!.before(reward);
                    }
                    const podium = standings.findIndex((d) => d.isPlayer) < 3;
                    const goals = document.createElement('div');
                    goals.className = 'race-goals';
                    goals.textContent = [
                      podium ? '✓ Podium' : '– Podium',
                      this.cleanLapEarned ? '✓ Clean lap' : '– Clean lap',
                      dp.recoverCount === 0 ? '✓ No resets' : '– No resets',
                    ].join('     ');
                    this.uiRoot.querySelector('.results-table')!.before(goals);
                  }
                }
                if (this.mode === 'time_trial' && dp.startedLap && !dp.lapInvalid) {
                  const lapElapsed = this.raceClock - dp.currentLapStartTime;
                  this.ghostRecorder.record(
                    lapElapsed,
                    this.cars[i].x,
                    this.cars[i].y,
                    this.cars[i].z,
                    this.cars[i].yaw,
                    this.cars[i].trackS,
                    this.cars[i].visualPitch,
                    this.cars[i].visualRoll,
                  );
                }
              }
            }
          }
          if (this.special && this.phase === 'racing') this.stepChallenge(playerCar, dt);
        });

    // Update car visual models from interpolated physics poses
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      const pose = interpolateVehiclePose(this.prevCars[i], c, alpha);
      const visIdx = this.mode === 'quick_race' ? i : this.playerIndex;
      const visual = this.carVisuals[visIdx];
      if (!this.lan.racing && !c.isPlayer && this.drivers[i].finished) visual.root.visible = false;
      visual.updateFromPose(pose, c.brakeLightsOn, c.tunnelFactor);
      if (this.wet && c.config.id === 'aero-r1' && !c.brakeLightsOn)
        visual.brakeLightsMat.emissiveIntensity = this.totalTime % 1.1 < 0.16 ? 3.6 : 0.32;
      // Smoothly articulate Formula DRS rear-wing upper flap!
      const drsFlap = visual.root.userData.drsFlap as THREE.Mesh | undefined;
      if (drsFlap) {
        const targetRot = c.drsOpen ? 0.04 : -0.223;
        drsFlap.rotation.x += (targetRot - drsFlap.rotation.x) * Math.min(1, rawDt * 14);
      }

      const stint = this.stints[i];
      const compound = (stint.pit?.service ?? 3) < 1.32 ? stint.next : stint.compound;
      this.carArt.setTyres(visual, compound === 3);
      const mark = visual.wheelRotors[0].getObjectByName('compound') as THREE.Mesh | undefined;
      if (mark) (mark.material as THREE.MeshStandardMaterial).color.set(compounds[compound].colour);

      // Keep the tyres and barrels visible at distance. Use full brake and
      // spoke detail only where it resolves in the chase camera.
      const range = this.settings.graphics === 'performance' ? 11 : 18;
      const detailed = c.isPlayer || (c.x - playerCar.x) ** 2 + (c.z - playerCar.z) ** 2 < range * range;
      setWheelDetail(visual, detailed, c.config.id === 'aero-r1');
    }

    // Update Time Trial ghost visualization
    const pProg = this.getPlayerProgress();
    const pCar = this.getPlayerCar();
    const lapElapsed = pProg.startedLap ? Math.max(0, this.raceClock - pProg.currentLapStartTime) : 0;
    let liveGhostDelta: number | null = null;
    if (!this.special && !this.rush.active && this.mode === 'time_trial' && this.activeGhost && pProg.startedLap) {
      liveGhostDelta = computeGhostDeltaAtS(this.activeGhost, lapElapsed, pCar.trackS);
      if (this.settings.showGhost) {
        const gp = interpolateGhost(this.activeGhost, lapElapsed, pCar.x, pCar.z);
        if (gp) {
          this.ghostVisual.root.visible = true;
          this.ghostVisual.updateFromPose(
            {
              x: gp.x,
              y: gp.y,
              z: gp.z,
              yaw: gp.yaw,
              visualPitch: gp.pitch,
              visualRoll: gp.roll,
              roadPitch: 0,
              roadRoll: 0,
              steerAngle: 0,
              wheelSpin: [0, 0, 0, 0],
              suspensionY: [0, 0, 0, 0],
            },
            false,
            0,
          );
          this.ghostVisual.setGhostAlpha(gp.alpha);
        } else {
          this.ghostVisual.root.visible = false;
        }
      } else {
        this.ghostVisual.root.visible = false;
      }
    } else {
      this.ghostVisual.root.visible = false;
    }

    if (this.phase === 'racing' && !this.settings.camera.reducedMotion) {
      this.art.updateSmoke(pCar, rawDt);
      for (const c of this.cars)
        if (c !== pCar && !this.out.has(c.id) && (this.wet || c.aiLockupTimer > 0))
          this.art.updateSmoke(c, 0, true);
    } else if (this.settings.camera.reducedMotion) this.art.clearSmoke();
    this.raceEffects.update(
      this.cars,
      this.carVisuals,
      pCar,
      this.track,
      this.activeWetLevel,
      this.totalTime,
      this.mode === 'quick_race',
      this.playerIndex,
    );
    // Camera update
    const playerPose = interpolateVehiclePose(this.getPlayerPrevCar(), pCar, alpha);
    if (this.debugCamOverride) {
      this.cameraRig.applyCustomView(
        this.debugCamOverride.pos,
        this.debugCamOverride.lookAt,
        this.debugCamOverride.fov,
      );
    } else if (this.phase === 'intro') {
      this.cameraRig.applyGridIntroView(playerPose, Math.min(1, this.introTimer / this.introDuration), this.track);
    } else {
      this.cameraRig.update(
        playerPose,
        pCar.speed,
        playerInput.steer,
        pCar.curbRumble,
        pCar.impactIntensity,
        pCar.tunnelFactor,
        pCar.trackS,
        this.track,
        this.settings.camera,
        actions.lookBack,
        rawDt,
      );
    }

    // Roll-hoop camera for the single seater. Move behind the front axle
    // to expose the steering angle and both front contact patches.
    if (
      pCar.config.id === 'aero-r1' &&
      this.settings.camera.mode === 'hood' &&
      !actions.lookBack &&
      !this.debugCamOverride &&
      this.phase !== 'intro'
    ) {
      const camera = this.cameraRig.camera;
      const { yaw, x, y, z, roadPitch, roadRoll } = playerPose;
      const fx = -Math.sin(yaw),
        fz = -Math.cos(yaw);
      const shakes = this.settings.camera.shake && !this.settings.camera.reducedMotion;
      const bump = shakes
        ? Math.sin(this.totalTime * 49) * (0.011 * pCar.curbRumble + 0.024 * pCar.impactIntensity)
        : 0;
      camera.position.set(x - fx * 0.28, y + 1.23 + bump, z - fz * 0.28);
      camera.lookAt(x + fx * 25, y - 0.88 + 25 * Math.sin(roadPitch), z + fz * 25);
      camera.rotateZ(-roadRoll * 0.65);
      camera.fov =
        68 +
        (this.settings.camera.dynamicFov && !this.settings.camera.reducedMotion
          ? Math.min(8, pCar.speed * 0.11)
          : 0);
      camera.updateProjectionMatrix();
    }

    // Keep the chase camera on the pit side of the catch fence.
    if (this.myStint.pit && !this.debugCamOverride && this.settings.camera.mode !== 'hood') {
      const camera = this.cameraRig.camera;
      const { x, y, z } = playerPose,
        pit = this.myStint.pit;
      const blend =
        THREE.MathUtils.smoothstep(pit.distance, -209, -155) *
        (1 - THREE.MathUtils.smoothstep(pit.distance, 85, 125));
      const close = this.settings.camera.mode === 'close';
      camera.position.lerp(new THREE.Vector3(x, y + (close ? 1.78 : 2.34), z + (close ? 5.8 : 7.6)), blend);
      const normal = camera.quaternion.clone();
      camera.lookAt(x, y + 0.48, z - 2.55);
      camera.quaternion.slerp(normal, 1 - blend);
    }
    // Preserve horizontal visibility on tall windows with a wider vertical field of view.
    const cam = this.cameraRig.camera;
    if (cam.aspect < 0.88 && !this.debugCamOverride) {
      cam.fov = Math.min(
        100,
        2 *
          THREE.MathUtils.radToDeg(
            Math.atan((Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * 0.88) / cam.aspect),
          ),
      );
      cam.updateProjectionMatrix();
    }

    // Follow player cleanly with directional shadow frustum & subtle tunnel exposure/reflection shift
    this.sunLight.position.set(
      pCar.x + this.env.sunDirection.x * 165,
      pCar.y + this.env.sunDirection.y * 165,
      pCar.z + this.env.sunDirection.z * 165,
    );
    this.sunLight.target.position.set(pCar.x, pCar.y, pCar.z);

    // Fade the key light and sky reflection as the car enters the tunnel.
    const tun = pCar.tunnelFactor;
    this.tunnelFillLight.position.set(pCar.x, pCar.y + 4.4, pCar.z);
    this.sunLight.intensity = 3.6 - 3.35 * tun;
    this.scene.environmentIntensity = 1 - 0.75 * tun;
    this.tunnelFillLight.intensity = tun * (36 + Math.cos((pCar.trackS * Math.PI) / 9) * 5);
    this.renderer.toneMappingExposure = 1.06 + tun * 0.22;
    this.hemiLight.intensity = 1.5 - tun * 0.9;

    // Audio update
    const field = this.cars.filter(
      (c, i) => !this.out.has(c.id) && (!this.lan.racing || !this.lan.state!.drivers[i].retired),
    );
    const opponents = this.mode === 'quick_race' ? field.filter((c) => !c.isPlayer) : [];
    this.audio.update(pCar, opponents, this.settings.audio, this.phase === 'racing' || this.phase === 'countdown');

    this.showStrategy();
    // HUD update
    const standings = sortStandings(this.drivers);
    const rank = standings.findIndex((d) => d.isPlayer) + 1;
    this.hud.update({
      mode: this.mode,
      playerCar: pCar,
      playerProgress: pProg,
      rank: Math.max(1, rank),
      totalCars: this.drivers.length - this.out.size,
      allCars: field,
      raceClock: this.raceClock,
      personalBest: this.personalBest,
      liveGhostDelta,
      minimalHud: this.settings.minimalHud,
      showDevOverlay: this.settings.showDevOverlay,
      hasDriven: actions.hasDriven,
      recoverHoldProgress: actions.recoverHoldProgress,
      countdownState: {
        active: this.phase === 'intro' || this.phase === 'countdown',
        litCount: this.litLampCount,
        goFlash: this.goFlashTimer > 0,
        skippable: this.phase === 'intro',
      },
      frameMs: this.frameMsSmoothed,
      drawCalls: this.renderer.info.render.calls,
      ghostHidden: !this.settings.showGhost,
    });

    if (this.special) {
      const drift = this.special === 'drift';
      const remaining = Math.ceil((drift ? 90 : this.round) - this.raceClock);
      this.objective.classList.toggle('danger', !drift && rank === field.length);
      this.objective.textContent = drift
        ? Math.floor(this.driftScore) + ' PTS  /  ' + remaining + ' s'
        : (rank === field.length ? 'Pass now!' : 'Next knockout') + '  /  ' + remaining + ' s';
    }
    if (this.rush.active) this.rush.updateHud(pProg, this.raceClock);
    this.showRaceCue(pCar, pProg, rank, standings);
    if (this.lan.racing) {
      this.lan.labels(this.cameraRig.camera, this.cars);
      if (pProg.finished) {
        this.raceCue.hidden = false;
        this.raceCue.textContent = 'Finished P' + rank + '  •  Waiting for the field';
      }
    }

    this.drawScene();
  }

  private stepChallenge(car: VehicleState, dt: number) {
    if (this.special === 'knockout') {
      if (this.raceClock + 1e-7 < this.round) return;
      this.round += 30;
      const field = sortStandings(this.drivers.filter((d) => !this.out.has(d.id)));
      const last = field[field.length - 1];
      this.lastOut = last.name;
      this.out.add(last.id);
      if (!last.isPlayer) this.carVisuals[this.drivers.indexOf(last)].root.visible = false;
      last.unwrappedProgress = -Infinity;
      if (last.isPlayer || field.length === 2) {
        this.finishChallenge(
          last.isPlayer ? 'Knocked out' : 'Last car standing',
          'P' +
            (last.isPlayer ? field.length : 1) +
            ' / 6   ·   ' +
            formatTime(this.raceClock) +
            (last.isPlayer ? '' : '  ·  ' + this.garage.win()),
        );
      }
      return;
    }
    // Drift points require sideways motion, forward travel and a valid road surface.
    const angle = (Math.abs(Math.atan2(car.vy, car.vx)) * 180) / Math.PI;
    const t = this.track.sampleAt(car.trackS).tangent;
    const forward = car.worldVx * t.x + car.worldVz * t.z;
    if (car.impactIntensity > 0.05 || car.wheelsOffAsphalt === 4 || angle > 70 || forward < 0) {
      this.chain = this.comboSeconds = this.comboGrace = 0;
    } else if (car.speed >= 10 && angle > 7 && forward > 5) {
      this.comboSeconds += dt;
      this.comboGrace = 1.15;
      this.chain += dt * (1 + Math.min(4, Math.floor(this.comboSeconds))) * car.speed * Math.min(angle, 45) * 0.65;
    } else this.comboGrace -= dt;
    if (this.comboGrace <= 0 || this.raceClock >= 90) {
      this.driftScore += this.chain;
      this.chain = this.comboSeconds = 0;
    }
    if (this.raceClock < 90) return;
    const score = Math.floor(this.driftScore);
    let best = score;
    const key = 'westline-drift' + this.version + this.garage.key;
    try {
      best = Math.max(score, Number(localStorage.getItem(key)) || 0);
      localStorage.setItem(key, String(best));
    } catch {}
    this.finishChallenge(score + ' points', 'Drift Attack   ·   Best ' + best + ' pts');
  }

  private finishChallenge(title: string, summary: string) {
    this.phase = 'results';
    this.input.setOwnsInput(false);
    this.audio.setMuted(true);
    this.hud.setVisible(false);
    const panel = this.challengeEnd;
    panel.style.display = 'flex';
    panel.innerHTML = `<div class="panel"><div class="panel-title"></div><p></p>
      <div class="btn-row"><button class="btn">Menu</button><button class="btn btn-primary">Retry</button></div></div>`;
    panel.querySelector('.panel-title')!.textContent = title;
    panel.querySelector('p')!.textContent = summary;
    panel.querySelector<HTMLButtonElement>('.btn')!.onclick = () => this.enterTitleScreen();
    panel.querySelector<HTMLButtonElement>('.btn-primary')!.onclick = () =>
      this.startEvent(this.mode, false, this.special);
  }

  private showRaceCue(
    car: VehicleState,
    progress: DriverProgress,
    rank: number,
    standings: DriverProgress[],
  ): void {
    const cue = this.raceCue;
    cue.hidden = true;
    if (
      this.settings.minimalHud ||
      this.phase !== 'racing' ||
      this.goFlashTimer > 0 ||
      progress.wrongWayActive ||
      progress.missedGateIndex !== null
    )
      return;

    let label = '';
    let brake = false;
    const restriction = barriers[courses.indexOf(this.track)].find(
      (w) => w.s > car.trackS && w.s - car.trackS < Math.min(160, Math.max(55, car.speed * 3.1)),
    );
    if (restriction && car.speed > 5) {
      label =
        (restriction.side < 0 ? 'Keep right  →' : '←  Keep left') +
        '   •   Tyre wall  ' +
        Math.ceil((restriction.s - car.trackS) / 5) * 5 +
        ' m';
      brake = restriction.side * car.trackD > 1.35;
    } else if (this.special === 'knockout' && this.lastOut && this.raceClock < this.round - 27) {
      label = this.lastOut + ' eliminated';
    } else if (this.special === 'drift') {
      label =
        this.chain > 0
          ? '+' +
            Math.floor(this.chain) +
            '   ×' +
            (1 + Math.min(4, Math.floor(this.comboSeconds))).toFixed(0) +
            '   /   Straighten to bank'
          : navigator.maxTouchPoints
            ? 'Steer + tap Slide above 36 km/h'
            : 'Steer + tap handbrake above 36 km/h';
    } else if (this.special === 'knockout' && this.raceClock < 6) {
      label = 'Survive five knockouts';
    } else if (this.mode === 'quick_race' && this.raceClock < 7) {
      label = this.lan.racing
        ? 'Wi-Fi   /   ' + this.lan.state!.code + '   •   ' + this.cars.length + ' drivers'
        : 'Goals   /   Podium   •   Clean lap   •   No resets';
    } else if (car.speed > 14) {
      // Look ahead along the same speed profile the AI uses, in metres.
      const here = Math.floor(car.trackS / this.track.ds);
      const line = this.racingLine;
      let target = line[here],
        distance = 0;
      for (let i = 1; i * this.track.ds < Math.min(190, car.speed * 4); i += 3) {
        const ahead = line[(here + i) % line.length];
        if (ahead.targetSpeed < target.targetSpeed) {
          target = ahead;
          distance = i * this.track.ds;
        }
      }
      if (distance > 12 && target.targetSpeed < car.speed - 3) {
        brake = car.speed > line[here].targetSpeed * 0.92;
        const direction = target.curvature > 0 ? 'Right ↱' : '↰ Left';
        label = (brake ? 'Brake   /   ' : '') + direction + '   ' + Math.round(target.targetSpeed * 3.6) + ' km/h';
      } else if (this.mode === 'quick_race' && rank > 1) {
        const ahead = standings[rank - 2];
        const gap = ahead.unwrappedProgress - progress.unwrappedProgress;
        if (!ahead.finished && gap > 0 && gap < 90)
          label = 'P' + (rank - 1) + '   ' + ahead.name + '   /   ' + Math.ceil(gap) + ' m';
      }
    }
    if (label) {
      cue.hidden = false;
      cue.classList.toggle('brake', brake);
      if (cue.textContent !== label) cue.textContent = label;
    }
  }

  private exposeDebugHook(): void {
    window.__WESTLINE_DEBUG__ = {
      getState: () => {
        const p = this.cars.length > 0 ? this.getPlayerCar() : null;
        return {
          phase: this.phase,
          rain: this.wet,
          championship: this.cup,
          tyre:
            this.phase === 'title'
              ? null
              : this.myStint && {
                  compound: compounds[this.myStint.compound].name,
                  wear: this.myStint.wear,
                  stops: this.myStint.stops,
                  queued: this.myStint.request,
                  pitting: !!this.myStint.pit,
                },
          mode: this.lan.racing ? 'wifi' : (this.special ?? (this.rush.active ? 'checkpoint_rush' : this.mode)),
          remaining: this.cars.length - this.out.size,
          score: Math.floor(this.driftScore),
          racers: this.lan.racing
            ? this.cars.map((c) => ({ name: c.name, s: c.trackS, me: c.isPlayer }))
            : undefined,
          checkpoints: this.rush.passed,
          restartCount: this.restartCount,
          raceClock: Number(this.raceClock.toFixed(3)),
          speedKmh: p ? Number((p.speed * 3.6).toFixed(1)) : 0,
          trackS: p ? Number(p.trackS.toFixed(1)) : 0,
          wins: this.garage.wins,
          car: this.phase === 'title' ? models[this.garage.model].name : p?.config.name,
          track: circuits[courses.indexOf(this.track)].name,
          trackLength: Number(this.track.totalLength.toFixed(1)),
          gear: p?.gear ?? 0,
          rpm: p ? Math.round(p.rpm) : 0,
          tunnelFactor: p ? Number(p.tunnelFactor.toFixed(2)) : 0,
          audioVoices: this.audio.activeVoiceCount,
          drawCalls: this.renderer.info.render.calls,
          triangles: this.renderer.info.render.triangles,
        };
      },
      setDebugCamera: (pos, lookAt, fov = 52) => {
        this.debugCamOverride = { pos, lookAt, fov };
      },
      clearDebugCamera: () => {
        this.debugCamOverride = null;
        this.cameraRig.resetHistory();
      },
      setCarAtS: (s, d = 0, speedKmh = 0) => {
        if (this.cars.length === 0) return;
        const p = this.getPlayerCar();
        const pose = this.track.poseAt(s, d);
        p.x = pose.x;
        p.y = pose.y;
        p.z = pose.z;
        p.yaw = pose.yaw;
        p.trackS = this.track.wrapS(s);
        p.trackD = d;
        const ms = speedKmh / 3.6;
        p.vx = ms;
        p.vy = 0;
        p.worldVx = -Math.sin(p.yaw) * ms;
        p.worldVz = -Math.cos(p.yaw) * ms;
        p.speed = ms;
        p.holdOnGrid = false;
        // Sync race progress gates cleanly so inspect jumps never trigger false corner-cut banners
        const dp = this.getPlayerProgress();
        const wrappedS = this.track.wrapS(s);
        let gIdx = 0;
        for (let i = 0; i < this.gates.length; i++) {
          if (this.gates[i].s <= wrappedS) gIdx = i;
        }
        dp.startedLap = true;
        dp.lap = 1;
        dp.lastGateIndex = gIdx;
        dp.nextGateIndex = (gIdx + 1) % this.gates.length;
        dp.missedGateIndex = null;
        dp.prevX = p.x;
        dp.prevZ = p.z;
        dp.prevS = wrappedS;
        dp.wrappedS = wrappedS;
        this.prevCars[this.mode === 'quick_race' ? this.playerIndex : 0] = cloneVehicleState(p);
        this.cameraRig.resetHistory();
      },
      profileFrames: async (durationMs = 2500) => {
        const samples: number[] = [];
        const start = performance.now();
        let last = start;
        await new Promise<void>((resolve) => {
          const tick = (t: number) => {
            samples.push(t - last);
            last = t;
            if (t - start >= durationMs) {
              resolve();
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        });
        samples.shift(); // discard first delta
        samples.sort((a, b) => a - b);
        const median = samples[Math.floor(samples.length * 0.5)] ?? 0;
        const p95 = samples[Math.floor(samples.length * 0.95)] ?? 0;
        const stutters = samples.filter((x) => x > 33.3).length;
        return {
          width: this.renderer.domElement.width,
          height: this.renderer.domElement.height,
          preset: this.settings.graphics,
          sampleCount: samples.length,
          durationMs,
          medianMs: Number(median.toFixed(2)),
          p95Ms: Number(p95.toFixed(2)),
          stuttersOver33ms: stutters,
          drawCalls: this.renderer.info.render.calls,
          geometries: this.renderer.info.memory.geometries,
          textures: this.renderer.info.memory.textures,
          programs: this.renderer.info.programs?.length ?? 0,
        };
      },
      triggerStartQuickRace: () => {
        this.audio.unlock();
        this.startEvent('quick_race');
      },
      triggerStartTimeTrial: () => {
        this.audio.unlock();
        this.startEvent('time_trial');
      },
      triggerRestart: () => this.startEvent(this.mode, this.rush.active, this.special),
      triggerFinishResults: () => {
        const dp = this.getPlayerProgress();
        dp.finished = true;
        dp.finishTime = Math.max(92.4, this.raceClock);
        dp.bestLapTime = dp.bestLapTime ?? 94.12;
        const standings = sortStandings(this.drivers);
        this.phase = 'results';
        this.input.setOwnsInput(false);
        this.menus.showResults(this.mode, standings, dp, this.newRecordEarned);
      },
      getResourceCounts: () => ({
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        programs: this.renderer.info.programs?.length ?? 0,
        audioVoices: this.audio.activeVoiceCount,
        restartCount: this.restartCount,
      }),
    };
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResizeBound);
    document.removeEventListener('visibilitychange', this.onVisibilityBound);
    window.removeEventListener('keydown', this.onGlobalKeyBound);
    this.lan.dispose();
    this.leaderboard.dispose();
    this.uiRoot.classList.remove('touch-mode', 'manual', 'drift', 'knockout');
    this.challengeEnd.remove();
    this.seriesPanel.remove();
    this.input.dispose();
    this.audio.dispose();
    this.hud.dispose();
    this.iconLink.remove();
    this.uiRoot.querySelector('.gt-style')?.remove();
    this.uiRoot.querySelector('.gt-controls')?.remove();
    this.menus.dispose();
    for (const v of this.carVisuals) v.dispose();
    this.ghostVisual.dispose();
    this.rush.dispose();
    this.raceEffects.dispose();
    this.weatherDirector.dispose();
    this.studio.dispose(this.canvas);
    this.art.dispose();
    this.carArt.dispose();
    this.trackMeshes.dispose();
    this.env.dispose();
    this.textures.dispose();
    this.nightReflection.dispose();
    this.overcastProbe.dispose();
    this.daylightProbe.dispose();
    this.envRT?.dispose();
    this.pmremGenerator.dispose();
    this.renderer.dispose();
  }
}

// Art shared by the showroom and the race. Allocate once, then reuse it across restarts.
function pitOpening(z: number) {
  return (z > 106 && z < 218) || (z < -25 && z > -133);
}
class CircuitArt {
  private resources = new Set<{ dispose(): void }>();
  readonly precipitation = { value: 0 };
  private readonly drops = this.keep(new THREE.BufferGeometry());
  private readonly streaks = new THREE.LineSegments(
    this.drops,
    this.keep(
      new THREE.LineBasicMaterial({ transparent: true, opacity: 0.19, color: 0xc3daed, depthWrite: false }),
    ),
  );
  private readonly rainSeeds = new Float32Array(3200 * 3);
  // Four kneeling wheel-gun operators share one set of merged meshes.
  private readonly serviceCrew = new THREE.Group();
  private buildCrew() {
    const pieces: THREE.BufferGeometry[][] = [[], [], [], []];
    const joint = (
      material: number,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      angle = 0,
    ) => {
      pieces[material].push(new THREE.SphereGeometry(1, 14, 10).scale(w, h, d).rotateX(angle).translate(x, y, z));
    };
    const limb = (material: number, a: number[], b: number[], r: number) => {
      const p = new THREE.Vector3(...a),
        q = new THREE.Vector3(...b),
        direction = q.clone().sub(p);
      const shape = new THREE.CylinderGeometry(r, r * 0.91, direction.length() + 0.035, 10);
      shape.applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()),
      );
      const mid = p.lerp(q, 0.5);
      pieces[material].push(shape.translate(mid.x, mid.y, mid.z));
    };
    // The mechanic faces forward, slightly behind the axle.
    joint(0, 0, 0.58, 0.63, 0.213, 0.324, 0.145, -0.52);
    joint(1, 0, 0.75, 0.52, 0.224, 0.098, 0.13);
    joint(2, 0, 0.923, 0.402, 0.143, 0.153, 0.165);
    joint(3, 0, 0.91, 0.3, 0.138, 0.065, 0.082, 0.19);
    joint(0, 0, 0.813, 0.338, 0.133, 0.054, 0.11);
    for (const side of [-1, 1]) {
      const x = side * 0.114;
      limb(0, [x, 0.39, 0.715], [x, 0.126, 0.44], 0.101);
      joint(3, x, 0.116, 0.439, 0.093, 0.103, 0.105);
      limb(0, [x, 0.12, 0.45], [x, 0.105, 0.881], 0.087);
      joint(3, x, 0.114, 0.94, 0.083, 0.118, 0.11);
      limb(0, [side * 0.175, 0.738, 0.526], [side * 0.238, 0.495, 0.43], 0.073);
      joint(0, side * 0.238, 0.495, 0.43, 0.075, 0.079, 0.084);
      limb(0, [side * 0.238, 0.49, 0.43], [side * 0.086, 0.407, 0.12], 0.066);
      joint(1, side * 0.087, 0.405, 0.141, 0.065, 0.059, 0.055);
      joint(3, side * 0.074, 0.397, 0.083, 0.079, 0.068, 0.077);
    }
    limb(2, [-0.23, 0.402, 0.01], [0.23, 0.402, 0.01], 0.055);
    limb(3, [0, 0.41, 0.02], [0, 0.333, 0.127], 0.04);
    for (const [i, parts] of pieces.entries()) {
      const geometry = this.keep(mergeGeometries(parts));
      parts.forEach((g) => g.dispose());
      const material = this.keep(
        new THREE.MeshStandardMaterial({
          color: ['#293443', '#fe511c', '#d0d5d8', '#111821'][i],
          roughness: [0.83, 0.46, 0.26, 0.23][i],
          metalness: i >= 2 ? 0.6 : 0.05,
        }),
      );
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.serviceCrew.add(mesh);
    }
    const unit = this.serviceCrew.clone();
    this.serviceCrew.clear();
    for (let i = 0; i < 4; i++) this.serviceCrew.add(unit.clone());
    this.serviceCrew.visible = false;
    this.root.add(this.serviceCrew);
  }
  serviceView(car: CarVisual | undefined, pit: PitRun | null) {
    this.serviceCrew.visible = !!car && !!pit && !pit.done && Math.abs(pit.distance - pit.box) < 0.01;
    if (!car) return;
    const time = this.serviceCrew.visible ? 2.8 - pit!.service : 0;
    const smooth = THREE.MathUtils.smoothstep;
    const reach = smooth(time, 0, 0.43) * (1 - smooth(time, 2.4, 2.8));
    const lift = smooth(time, 0.61, 1.2) * (1 - smooth(time, 1.58, 2.23));
    this.serviceCrew.position.copy(car.root.position);
    this.serviceCrew.rotation.copy(car.root.rotation);
    for (let i = 0; i < 4; i++) {
      const wheel = car.wheelMounts[i],
        side = i % 2 ? 1 : -1;
      const rotor = car.wheelRotors[i];
      rotor.position.x = side * 0.225 * lift;
      if (!this.serviceCrew.visible) continue;
      const mechanic = this.serviceCrew.children[i];
      mechanic.position.set(
        side * (Math.abs(wheel.position.x) + 0.532 + 0.14 * lift),
        -0.052,
        wheel.position.z + 0.22 * (1 - reach),
      );
      mechanic.rotation.x = -0.12 * (1 - reach) + 0.066 * lift;
    }
  }

  private initRain() {
    this.drops.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(this.rainSeeds.length * 2), 3).setUsage(THREE.DynamicDrawUsage),
    );
    for (let i = 0; i < this.rainSeeds.length; i++) this.rainSeeds[i] = this.random();
    this.streaks.visible = false;
    this.streaks.frustumCulled = false;
    this.streaks.renderOrder = 8;
    this.root.add(this.streaks);
  }
  rainFrame(camera: THREE.Camera, time: number, tunnel: number, lightweight: boolean, reduced: boolean) {
    const strength = this.precipitation.value * (1 - tunnel);
    this.streaks.visible = strength > 0.02;
    if (!this.streaks.visible) return;
    const p = camera.position;
    const count = reduced ? 380 : lightweight ? 1200 : 3200;
    const positions = this.drops.attributes.position as THREE.BufferAttribute;
    this.streaks.material.opacity = (reduced ? 0.09 : 0.31) * strength;
    for (let i = 0; i < count; i++) {
      const a = this.rainSeeds[i * 3],
        b = this.rainSeeds[i * 3 + 1],
        c = this.rainSeeds[i * 3 + 2];
      const phase = time * (reduced ? 0.34 : 1);
      const x = THREE.MathUtils.euclideanModulo(a * 38 + phase * 2.8 - p.x, 38) - 19 + p.x;
      const z = THREE.MathUtils.euclideanModulo(c * 38 - phase * 1.1 - p.z, 38) - 19 + p.z;
      const y = THREE.MathUtils.euclideanModulo(b * 18 - phase * (15 + a * 8) - p.y, 18) - 9 + p.y;
      const h = 0.09 + c * 0.24;
      positions.setXYZ(i * 2, x, y, z);
      positions.setXYZ(i * 2 + 1, x - 0.15 * h, y + h, z + 0.055 * h);
    }
    this.drops.setDrawRange(0, count * 2);
    positions.needsUpdate = true;
  }
  private pitLane(
    meshes: ReturnType<typeof buildTrackMeshes>,
    env: ReturnType<typeof buildEnvironment>,
    track: TrackModel,
  ) {
    // Cut only the triangles of the right rail and concrete wall in the two openings.
    for (const mesh of meshes.group.children) {
      if (!(mesh instanceof THREE.Mesh) || ![0.04, 0.65].includes(mesh.material.metalness)) continue;
      const geo = mesh.geometry as THREE.BufferGeometry,
        idx = geo.index,
        pos = geo.attributes.position;
      if (!idx) continue;
      const keep: number[] = [];
      for (let i = 0; i < idx.count; i += 3) {
        const a = idx.getX(i),
          x = pos.getX(a),
          z = pos.getZ(a);
        if (x > 6 && x < 13 && pitOpening(z)) continue;
        keep.push(a, idx.getX(i + 1), idx.getX(i + 2));
      }
      geo.setIndex(keep);
    }
    const transform = new THREE.Matrix4();
    for (const mesh of env.group.children) {
      if (!(mesh instanceof THREE.InstancedMesh) || mesh.geometry.parameters?.height !== 2.1) continue;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, transform);
        const pos = new THREE.Vector3().setFromMatrixPosition(transform);
        if (pos.x > 6 && pos.x < 13 && pitOpening(pos.z)) mesh.setMatrixAt(i, transform.makeScale(0, 0, 0));
      }
    }
    env.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry.parameters?.height === 7.4 && obj.position.x === 13.2)
        obj.position.x = 16.45;
    });
    const apron = this.texture(512, 1024, (ctx) => {
      ctx.fillStyle = '#77797a';
      ctx.fillRect(0, 0, 512, 1024);
      for (let i = 0; i < 74000; i++) {
        ctx.fillStyle = this.random() > 0.45 ? '#00000028' : '#ffffff1d';
        ctx.fillRect(this.random() * 512, this.random() * 1024, 1 + this.random(), 2);
      }
      for (const x of [155, 230, 332, 413]) {
        const g = ctx.createLinearGradient(x - 32, 0, x + 32, 0);
        g.addColorStop(0, '#1110');
        g.addColorStop(0.5, '#1114');
        g.addColorStop(1, '#1110');
        ctx.fillStyle = g;
        ctx.fillRect(x - 32, 0, 64, 1024);
      }
      ctx.fillStyle = '#15171799';
      ctx.fillRect(0, 0, 512, 3);
    });
    apron.wrapT = THREE.RepeatWrapping;
    apron.repeat.y = 15;
    const mat = this.keep(new THREE.MeshStandardMaterial({ map: apron, roughness: 0.82 }));
    const lane = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(12, 351)), mat);
    lane.rotation.x = -Math.PI / 2;
    lane.position.set(12.52, track.sampleAt(0).pos.y - 0.007, 40);
    lane.receiveShadow = true;
    this.root.add(lane);
    const paint = new Map<string, THREE.BufferGeometry[]>();
    const mark = (colour: string, x: number, z: number, w: number, d: number, y = 0.02, h = 0.012) => {
      if (!paint.has(colour)) paint.set(colour, []);
      paint.get(colour)!.push(new THREE.BoxGeometry(w, h, d).translate(x, 8 + y, z));
    };
    mark('#ece9dc', 14.12, 40, 0.13, 344);
    mark('#fff9ea', 9.63, 39, 0.11, 250);
    mark('#d2b047', 12.64, 47, 0.075, 112);
    for (let i = 0; i < roomCapacity; i++) {
      const z = 20 + i * 10;
      mark('#ffba39', 12.64, z - 2.65, 2.62, 0.19);
      for (const side of [-1, 1]) {
        mark('#ffffff', 12.64 + side * 1.27, z, 0.09, 5.25);
        for (const axle of [-1, 1]) mark('#fcb332', 12.64 + side * 1.08, z + axle * 1.68, 0.55, 0.12, 0.035);
      }
      mark('#252931', 15.15, z, 1.35, 2.4, 0.58, 1.16);
      for (let j = 0; j < 4; j++) mark('#87909a', 14.47, z, 0.04, 2, 0.31 + j * 0.21, 0.025);
      mark('#f94117', 15.15, z, 1.37, 2.45, 1.18, 0.065);
      mark('#22262a', 14.9, z - 1.55, 0.13, 0.13, 1.57, 3.14);
      mark('#171c23', 13.23, z - 1.55, 3.42, 0.12, 3.12, 0.14);
      const label = this.texture(256, 100, (ctx) => {
        ctx.fillStyle = '#0f1823';
        ctx.fillRect(0, 0, 256, 100);
        ctx.fillStyle = '#ff5322';
        ctx.fillRect(0, 0, 14, 100);
        ctx.font = 'italic 900 78px Arial';
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.fillText(gridColours[i].number, 128, 79);
      });
      this.board(this.root, label, 1.46, 0.57, 12.64, 11.11, z - 1.46, 0);
    }
    for (const [colour, shapes] of paint) {
      const mesh = new THREE.Mesh(
        this.keep(mergeGeometries(shapes)),
        this.keep(new THREE.MeshStandardMaterial({ color: colour, roughness: 0.7 })),
      );
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      this.root.add(mesh);
      shapes.forEach((g) => g.dispose());
    }
  }

  readonly root = new THREE.Group();

  private seed = 237;
  private random(): number {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
  private keep<T extends { dispose(): void }>(resource: T): T {
    this.resources.add(resource);
    return resource;
  }
  dispose(): void {
    for (const item of this.resources) item.dispose();
    this.resources.clear();
  }

  private texture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    draw(canvas.getContext('2d')!);
    const map = this.keep(new THREE.CanvasTexture(canvas));
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    return map;
  }

  private board(
    parent: THREE.Object3D,
    map: THREE.Texture,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    yaw = 0,
  ) {
    const mat = this.keep(new THREE.MeshBasicMaterial({ map, transparent: true, toneMapped: false }));
    const face = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(w, h)), mat);
    face.position.set(x, y, z);
    face.rotation.y = yaw;
    parent.add(face);
    return face;
  }

  build(
    env: ReturnType<typeof buildEnvironment>,
    meshes: ReturnType<typeof buildTrackMeshes>,
    track: TrackModel,
    textures: ReturnType<typeof createTextureBundle>,
  ) {
    const noise = this.keep(
      new THREE.DataTexture(
        Uint8Array.from({ length: 256 * 256 }, () => this.random() * 256),
        256,
        256,
        THREE.RedFormat,
      ),
    );
    noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
    noise.magFilter = noise.minFilter = THREE.LinearFilter;
    noise.needsUpdate = true;

    // Reuse the environment builder's distance markers and place each set
    // 150, 100 and 50 metres before the corresponding turn-in.
    const turns = turnIns[courses.indexOf(track)];
    if (turns.length) {
      const placed = new Map<string, number>();
      for (const board of env.group.children) {
        if (!(board instanceof THREE.Group)) continue;
        const label = Object.keys(textures.brakingBoardMaps).find((k) =>
          board.children.some(
            (face) => face instanceof THREE.Mesh && face.material.map === textures.brakingBoardMaps[k],
          ),
        );
        if (!label) continue;
        const index = placed.get(label) ?? 0;
        if (index >= turns.length) continue;
        placed.set(label, index + 1);
        const s = turns[index] - Number(label);
        const road = track.sampleAt(s);
        const outside =
          track.sampleAt(turns[index] + 80).curvature > 0 ? -road.barrierLeft - 0.9 : road.barrierRight + 0.9;
        const pose = track.poseAt(s, outside);
        board.position.set(pose.x, pose.y, pose.z);
        board.rotation.y = pose.yaw;
      }
    }
    const sky = env.skyMesh.material as THREE.ShaderMaterial;
    env.sunDirection.set(-0.88, 0.102, -0.49).normalize();
    sky.uniforms.uSunDir.value.copy(env.sunDirection);
    sky.uniforms.night = this.night;
    sky.uniforms.day = this.day;
    sky.uniforms.storm = this.precipitation;
    sky.uniforms.lightweight = this.lightweight;
    sky.uniforms.region = { value: courses.indexOf(track) };
    sky.uniforms.grain = { value: noise };
    sky.fragmentShader = `
      uniform float lightweight;
      uniform float day;uniform float region;uniform float night;uniform float storm;
      uniform sampler2D grain;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;
      float fbm(vec2 p) {
        float v = 0., a = .51;
        for(int i=0;i<6;i++) {
          // Use the mean of the smallest cloud layers on low-power devices.
          if(i==3 && lightweight>.5) return v + .056;
          v += texture2D(grain, p/256.).r*a;
          p = mat2(1.72,1.17,-1.17,1.72)*p + vec2(17.,36.);
          a *= .5;
        }
        return v;
      }
      void main(){
        vec3 d = normalize(vWorldDir);
        float h = max(0., d.y);
        float r = length(d-uSunDir);
        float heat = exp(-r*2.3);
        vec3 sky = mix(vec3(1.18,.43,.14),vec3(.052,.194,.43),smoothstep(-.03,.26,h));
        sky = mix(sky,vec3(.022,.088,.29), smoothstep(.13,.61,h));
        sky += heat * vec3(1.5,.22,.01);
        vec2 p = d.xz / (h + .048) * 2.25;
        float n = fbm(p + fbm(p*.7)*1.32);
        float edge = smoothstep(.43,.62,n);
        vec3 cloud = mix(vec3(1.15,.57,.31),vec3(.09,.14,.28),smoothstep(.44,.75,n));
        cloud += vec3(1.9,.52,.09)*heat*(1.-smoothstep(.5,.65,n));
        sky = mix(sky,cloud,edge * smoothstep(.012,.11,h)*.84);
        sky += vec3(1.,.29,.045)*(.039 / (.01 + r*r*3.));
        sky += vec3(7.,4.,1.8)*(1.-smoothstep(.031,.034,r));
        sky += vec3(1.,.57,.16)*(1.-smoothstep(.03,.105,r))*.39;
        if(day>.5 && storm<.85){
          vec3 sun=normalize(vec3(110.,96.,61.));
          float a=length(d-sun);
          sky=mix(vec3(.61,.84,1.02),vec3(.036,.19,.46),smoothstep(-.03,.34,h));
          float mist=fbm(d.xz/(h+.065)*1.29+vec2(.81,n));
          vec3 vapour=mix(vec3(.38,.49,.59),vec3(1.75,1.84,1.89),smoothstep(.38,.64,.65*mist+.35*n));
          sky=mix(sky,vapour,smoothstep(.453,.625,n)*smoothstep(.01,.18,h));
          sky+=vec3(1.,.91,.72)*(.042/(a*a+.001));
        }
        if(night>.5){
          float moon = length(d-normalize(vec3(-.815,.143,-.58)));
          vec3 dusk=mix(vec3(.32,.042,.125),vec3(.03,.046,.22),smoothstep(.0,.24,h));
          dusk=mix(dusk,vec3(.004,.008,.045),smoothstep(.08,.46,h));
          dusk+=vec3(.28,.015,.09)*heat*exp(-h*6.);
          dusk=mix(dusk,vec3(.095,.025,.13)*(1.-h),edge*.58);
          vec2 starUV=d.xz/(.32+h)*140.;
          float st=texture2D(grain,(floor(starUV)+.5)/256.).r;
          dusk+=vec3(.6,.7,1.)*step(.986,st)*(1.-smoothstep(.01,.21,length(fract(starUV)-.5)))*smoothstep(.125,.35,h);
          dusk+=vec3(.15,.36,.82)*(.008/(.008+moon*moon));
          dusk+=vec3(1.7,2.1,2.5)*(1.-smoothstep(.029,.030,moon));
          sky=dusk;
          if(region>1.5)sky=mix(sky,sky.gbr*vec3(.25,.96,1.21),.75);
          else if(region>.5)sky=mix(sky,sky.rbg*vec3(.82,.8,1.74),.56);
        }
        if(storm>.01){
 vec3 clearSky=sky;
 float billow=fbm(d.xz/(h+.1)*1.14+vec2(n,-2.*n));
 float cloudiness=smoothstep(.22,.74,.45*n+.55*billow);
 sky=mix(vec3(.95,1.04,1.14),vec3(.077,.103,.145),cloudiness);
 sky=mix(vec3(.49,.57,.64),sky,smoothstep(.0,.19,h));
 sky*=1.-.38*h;
 if(night>.5)sky*=vec3(.025,.049,.092);
 sky=mix(clearSky,sky,smoothstep(.0,.85,storm));
 }else if(day>.5)sky=mix(sky,vec3(dot(sky,vec3(.21,.72,.07))),.18);
 gl_FragColor=vec4(sky,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`;
    const ocean = env.oceanMesh.material as THREE.ShaderMaterial;
    ocean.uniforms.night = this.night;
    ocean.uniforms.day = this.day;
    ocean.uniforms.storm = this.precipitation;
    ocean.uniforms.grain = { value: noise };
    ocean.fragmentShader = `
      varying vec3 vWorldPos;
      uniform float uTime;uniform float day;
      uniform vec3 uSunDir;
      uniform float night;uniform float storm;
      uniform sampler2D grain;
      void main(){
        vec3 V=normalize(cameraPosition-vWorldPos);
        vec2 p = vWorldPos.xz*vec2(.65,.32)/256.;
        float ripple = texture2D(grain,p+uTime*.001).r + .55*texture2D(grain,p*3.1-uTime*.002).r;
        float align = max(0.,dot(normalize(-V.xz),normalize(uSunDir.xz)));
        vec3 col = mix(vec3(.015,.085,.16),vec3(.16,.37,.51),ripple*.46);
        col += pow(align,42.) * vec3(1.,.48,.19) * (.29 + 6.*smoothstep(.98,1.3,ripple));
        col = mix(col,vec3(.83,.57,.42),smoothstep(75.,1700.,length(cameraPosition-vWorldPos)));
        col=mix(col,vec3(.015,.038,.13)*ripple+vec3(.048,.16,.6)*pow(align,20.)*ripple,night);
        vec2 wave=vWorldPos.xz*vec2(.011,.057);
        float small=texture2D(grain,wave+vec2(uTime*.011,0.)).r;
        float swell=texture2D(grain,wave*.16-vec2(0.,uTime*.005)).r;
        float waterFog=smoothstep(38.,590.,length(cameraPosition-vWorldPos));
        if(day>.5)col=mix(vec3(.008,.095,.119),vec3(.083,.246,.29),ripple*.84);
        if(night>.5)col*=vec3(.43,.55,.58);
        col*=1.+(.28*(small-.5)+.4*(swell-.5))*(1.-waterFog);
        col+=vec3(1.,.91,.68)*pow(max(0.,small*swell),5.)*(.3+align*2.)*(1.-waterFog);
        col=mix(col,night>.5?vec3(.034,.044,.102):day>.5?vec3(.47,.77,1.):vec3(.64,.43,.35),waterFog*.76);
        col=mix(col,mix(vec3(.07,.12,.16)*ripple,vec3(.43,.51,.59),waterFog)*(night>.5?.075:1.),storm);
 gl_FragColor = vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`;
    // Break up the smooth island silhouettes with ridges of several scales.
    for (const obj of env.group.children) {
      if (!(obj instanceof THREE.Mesh && obj.geometry instanceof THREE.SphereGeometry && obj.scale.x > 200))
        continue;
      // Keep the eastern headland beyond the widest route. Kaveri's back
      // straight otherwise passes through the hollow side of the mountain.
      if (obj.position.x > 1000) obj.position.x = Math.max(obj.position.x, track.bounds.maxX + obj.scale.x + 95);
      const geo = this.keep(new THREE.SphereGeometry(1, 104, 32, 0, Math.PI * 2, 0, Math.PI * 0.54));
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i),
          z = pos.getZ(i);
        let v = 0.84;
        for (let k = 1; k <= 64; k *= 2)
          v += (Math.sin(k * (6 * x + 3 * z) + obj.position.z) * Math.cos(5 * k * z) * 0.37) / Math.pow(k, 0.82);
        pos.setY(i, pos.getY(i) * v);
      }
      geo.computeVertexNormals();
      obj.geometry = geo;
      obj.material.color.set('#36445e');
    }
    const armco = this.texture(1024, 128, (ctx) => {
      ctx.fillStyle = '#51575d';
      ctx.fillRect(0, 0, 1024, 128);
      for (let i = 0; i < 3; i++) {
        const y = i * 42;
        const shade = ctx.createLinearGradient(0, y, 0, y + 40);
        for (const [position, colour] of [
          [0, '#555e69'],
          [0.11, '#adbac3'],
          [0.28, '#eff4f5'],
          [0.42, '#c5d2dc'],
          [0.82, '#818994'],
          [1, '#475263'],
        ] as const)
          shade.addColorStop(position, colour);
        ctx.fillStyle = shade;
        ctx.fillRect(0, y, 1024, 40);
        for (let j = 0; j < 5; j++) {
          const x = j * 205 + 3;
          ctx.fillStyle = '#39434c';
          ctx.fillRect(x, y + 3, 2, 37);
          for (const offset of [9, 18]) {
            ctx.beginPath();
            ctx.arc(x + offset, y + 19, 2.3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    });
    armco.wrapS = THREE.RepeatWrapping;
    armco.anisotropy = 8;
    for (const child of meshes.group.children)
      if (
        child instanceof THREE.Mesh &&
        child.material instanceof THREE.MeshStandardMaterial &&
        child.material.metalness === 0.65
      ) {
        child.material.map = armco;
        child.material.metalness = 0.39;
        child.material.color.set('#d6dbe1');
      }
    const asphalt = meshes.group.children.find(
      (m) => m instanceof THREE.Mesh && m.material.map === textures.asphaltMap,
    ) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    const road = asphalt.material;
    road.color.setRGB(0.62, 0.6, 0.57);
    road.bumpScale = 0.0035;
    road.roughness = 0.98;
    const tread = this.texture(1024, 1024, (ctx) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 1024, 1024);
      for (const x of [255, 390, 622, 762]) {
        for (let n = 0; n < 78; n++) {
          ctx.strokeStyle = 'rgba(32,32,30,.042)';
          ctx.lineWidth = this.random() * 9;
          const y = this.random() * 1260 - 240,
            start = x + this.random() * 37;
          ctx.beginPath();
          ctx.moveTo(start, y);
          ctx.lineTo(start + this.random() * 6 - 3, y + this.random() * 490);
          ctx.stroke();
        }
      }
      for (let i = 0; i < 2400; i++) {
        ctx.fillStyle = 'rgba(22,20,18,.45)';
        const x = this.random() ** 2 * 155;
        ctx.fillRect(i % 2 ? x : 1024 - x, this.random() * 1024, 1 + this.random() * 2, 2 + this.random() * 3);
      }
    });
    tread.wrapT = THREE.RepeatWrapping;
    tread.anisotropy = 8;
    road.map!.anisotropy = 16;
    shadePavement(road, {
      grain: { value: noise },
      tread: { value: tread },
      tMirror: { value: this.mirror.texture },
      reflectMatrix: this.reflectionMatrix,
      film: this.film,
      mirrorEnabled: this.mirrorEnabled,
      night: this.night,
      lightweight: this.lightweight,
    });
    this.landscape(env, textures, track);
    this.scenery(track);
    this.waterfront(track);
    this.circuitSafety(track);
    this.pitLane(meshes, env, track);
    this.initRain();
    this.buildCrew();
  }

  readonly night = { value: 0 };
  readonly day = { value: 0 };

  readonly afterDark = new THREE.Group();
  private readonly mirror = this.keep(new THREE.WebGLRenderTarget(768, 432));
  private readonly reflectionCamera = new THREE.PerspectiveCamera();
  private readonly reflectionMatrix = { value: new THREE.Matrix4() };
  readonly film = { value: 0 };
  private readonly lightweight = { value: 0 };
  readonly roadUp = new THREE.Vector3();
  private readonly mirrorEnabled = { value: 0 };
  private readonly reflectedDirection = new THREE.Vector3();
  private readonly mirrorOmissions: THREE.Object3D[] = [];
  private readonly hidden: THREE.Object3D[] = [];

  reflect(
    vehicles: CarVisual[],
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    environment: ReturnType<typeof buildEnvironment>,
    road: THREE.Group,
    point: { x: number; y: number; z: number },
    normal: THREE.Vector3,
    enabled: boolean,
  ) {
    this.mirrorEnabled.value = Number(enabled);
    if (!enabled) return;
    // Reflect the camera about the local road tangent plane, including banking.
    const cam = this.reflectionCamera;
    cam.position
      .copy(camera.position)
      .addScaledVector(normal, -2 * this.reflectedDirection.subVectors(camera.position, point).dot(normal));
    cam.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(normal);
    cam.lookAt(camera.getWorldDirection(this.reflectedDirection).reflect(normal).add(cam.position));
    cam.projectionMatrix.copy(camera.projectionMatrix);
    cam.updateMatrixWorld();
    this.reflectionMatrix.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    // Rims, calipers and cockpit decals are subpixel in the road reflection.
    // Preserve the body, tyre silhouettes, lights, gantry and nearby scenery.
    const hidden = this.hidden;
    const hide = (part: THREE.Object3D) => {
      if (part.visible) {
        hidden.push(part);
        part.visible = false;
      }
    };
    const target = renderer.getRenderTarget();
    const { autoUpdate, needsUpdate } = renderer.shadowMap;
    try {
      hide(this.streaks);
      hide(road);
      hide(environment.group);
      for (const part of this.mirrorOmissions) hide(part);
      for (const car of vehicles) {
        if (!car.root.visible) continue;
        hide(car.contactShadow);
        for (const rotor of car.wheelRotors) {
          for (let i = 1; i < rotor.children.length; i++) hide(rotor.children[i]);
          for (const part of rotor.parent!.children) if (part !== rotor) hide(part);
        }
        for (const part of car.bodyTilt.children) {
          if (
            part instanceof THREE.Mesh &&
            !(part.material instanceof THREE.MeshPhysicalMaterial) &&
            part.material !== car.tailLightsMat &&
            part.material !== car.brakeLightsMat
          )
            hide(part);
        }
      }
      renderer.shadowMap.autoUpdate = renderer.shadowMap.needsUpdate = false;
      renderer.setRenderTarget(this.mirror);
      renderer.render(scene, cam);
    } finally {
      renderer.setRenderTarget(target);
      renderer.shadowMap.autoUpdate = autoUpdate;
      renderer.shadowMap.needsUpdate = needsUpdate;
      for (const part of hidden) part.visible = true;
      hidden.length = 0;
    }
  }

  private railColor(track: TrackModel, side: number) {
    if (track === courses[1]) return side < 0 ? '#6554ff' : '#18fff1';
    if (track === courses[2]) return side < 0 ? '#a0ff53' : '#ff9c1e';
    return side < 0 ? '#10cafa' : '#ff2667';
  }
  private waterfront(track: TrackModel) {
    this.root.add(this.afterDark);
    const neon = this.afterDark;
    this.mainland(track);
    const matrix = new THREE.Object3D();
    const lamps: THREE.Matrix4[] = [],
      colours: THREE.Color[] = [];
    function light(x: number, y: number, z: number, w: number, h: number, d: number, color: string, yaw = 0) {
      matrix.position.set(x, y, z);
      matrix.rotation.set(0, yaw, 0);
      matrix.scale.set(w, h, d);
      matrix.updateMatrix();
      lamps.push(matrix.matrix.clone());
      colours.push(new THREE.Color(color).multiplyScalar(2.2));
    }
    // Emissive rails and illuminated distance markers follow the actual course.
    const v: number[] = [],
      rgb: number[] = [],
      idx: number[] = [];
    for (let side of [-1, 1]) {
      for (let m = 0; m < track.totalLength; m += 3) {
        if (side === 1 && pitOpening(track.sampleAt(m).pos.z) && Math.abs(track.sampleAt(m).pos.x) < 5) continue;
        const sample = track.sampleAt(m);
        const color = this.railColor(track, side);
        const c = new THREE.Color(color).multiplyScalar(2);
        const base = v.length / 3;
        for (const s of [m, Math.min(m + 3, track.totalLength)]) {
          const t = track.sampleAt(s);
          const off = side * (side === 1 ? t.barrierRight - 0.12 : t.barrierLeft - 0.12);
          const x = t.pos.x + off * t.right.x,
            y = t.pos.y + t.right.y * off,
            z = t.pos.z + off * t.right.z;
          const height = t.inTunnel ? 0.7 : 1;
          for (const h of [height - 0.085, height]) {
            v.push(x, y + h, z);
            rgb.push(c.r, c.g, c.b);
          }
          if (s === m && m % 30 === 0 && !sample.inTunnel) {
            const a = Math.atan2(-t.tangent.x, -t.tangent.z);
            light(x, y + 2.15, z, 0.12, 2.35, 0.13, color, a);
            light(x, y + 3.34, z, 0.18, 0.07, 0.18, '#ffffff');
          }
        }
        idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
      }
    }
    const strip = this.keep(new THREE.BufferGeometry());
    strip.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    strip.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
    strip.setIndex(idx);
    neon.add(
      new THREE.Mesh(
        strip,
        this.keep(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })),
      ),
    );
    // Anchor the floodlights outside the rails. Share one steelwork batch
    // across the circuit and use one textured panel per bank of bulbs.
    const steelwork: THREE.Matrix4[] = [];
    const panels: THREE.Matrix4[] = [];
    const beam = (x: number, y: number, z: number, w: number, h: number, d: number, yaw: number) => {
      matrix.position.set(x, y, z);
      matrix.rotation.set(0, yaw, 0);
      matrix.scale.set(w, h, d);
      matrix.updateMatrix();
      steelwork.push(matrix.matrix.clone());
    };
    for (let m = 18; m < track.totalLength; m += 53) {
      const sample = track.sampleAt(m);
      if (sample.inTunnel || sample.onViaduct) continue;
      for (const side of [-1, 1]) {
        if (side === 1 && (m < 102 || m > track.totalLength - 245)) continue;
        const edge = side < 0 ? sample.barrierLeft : sample.barrierRight;
        const post = track.poseAt(m, side * (edge + 0.6));
        const head = track.poseAt(m, side * (edge - 0.74));
        const height = post.y + 10.2;
        beam(post.x, post.y + 3.9, post.z, 0.19, 12.8, 0.19, post.yaw);
        beam(head.x, height - 0.35, head.z, 3.1, 0.125, 0.15, post.yaw);
        beam(head.x, height, head.z, 2.28, 0.76, 0.27, post.yaw);
        matrix.position.set(head.x - 0.145 * sample.tangent.x, height, head.z - 0.145 * sample.tangent.z);
        matrix.rotation.set(0, post.yaw, 0);
        matrix.scale.set(1, 1, 1);
        matrix.updateMatrix();
        panels.push(matrix.matrix.clone());
      }
    }
    const reflectors = this.texture(256, 96, (ctx) => {
      ctx.fillStyle = '#22272c';
      ctx.fillRect(0, 0, 256, 96);
      for (let row = 0; row < 2; row++)
        for (let col = 0; col < 4; col++) {
          const x = col * 64 + 32,
            y = row * 48 + 24;
          const bowl = ctx.createRadialGradient(x, y, 1, x, y, 23);
          bowl.addColorStop(0, '#eafeff');
          bowl.addColorStop(0.64, '#97a5ab');
          bowl.addColorStop(1, '#3c464e');
          ctx.fillStyle = bowl;
          ctx.fillRect(x - 28, y - 20, 56, 40);
        }
    });
    const fixtures = this.keep(
      new THREE.InstancedMesh(
        this.keep(new THREE.PlaneGeometry(2.23, 0.72)),
        this.keep(new THREE.MeshBasicMaterial({ map: reflectors })),
        panels.length,
      ),
    );
    panels.forEach((m, i) => fixtures.setMatrixAt(i, m));
    this.floodlights = fixtures.material;
    this.root.add(fixtures);
    const steel = this.keep(
      new THREE.InstancedMesh(
        this.keep(new THREE.BoxGeometry()),
        this.keep(new THREE.MeshStandardMaterial({ color: '#515861', metalness: 0.56, roughness: 0.49 })),
        steelwork.length,
      ),
    );
    steelwork.forEach((matrix, i) => steel.setMatrixAt(i, matrix));
    this.root.add(steel);
    const tubes = this.keep(
      new THREE.InstancedMesh(
        this.keep(new THREE.BoxGeometry()),
        this.keep(new THREE.MeshBasicMaterial()),
        lamps.length,
      ),
    );
    lamps.forEach((m, i) => {
      tubes.setMatrixAt(i, m);
      tubes.setColorAt(i, colours[i]);
    });
    neon.add(tubes);
  }

  private landscape(
    env: ReturnType<typeof buildEnvironment>,
    textures: ReturnType<typeof createTextureBundle>,
    track: TrackModel,
  ) {
    // The terrain grid is much coarser than the road. Cut back all four corners
    // of every intersecting grid cell, including banked runoff and tunnel portals.
    // Replace the coarse tree proxies with the route-specific planted belts.
    for (const mesh of env.group.children)
      if (mesh instanceof THREE.InstancedMesh) {
        if (
          mesh.geometry instanceof THREE.IcosahedronGeometry ||
          mesh.geometry instanceof THREE.CylinderGeometry ||
          mesh.geometry.type === 'BufferGeometry'
        )
          mesh.visible = false;
      }
    const terrain = env.group.children.find(
      (m) => m instanceof THREE.Mesh && m.material.map === textures.grassMap,
    ) as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
    const ground = terrain.geometry.attributes.position;
    const surface = terrain.geometry.attributes.color;
    const { widthSegments, heightSegments, width, height } = terrain.geometry.parameters;
    const clearance = Math.hypot(width / widthSegments, height / heightSegments);
    const nearby = track.samples.filter((_, n) => n % 6 === 0);
    for (let i = 0; i < ground.count; i++) {
      const x = ground.getX(i),
        z = ground.getZ(i);
      let distance = Infinity,
        near = nearby[0];
      for (const p of nearby) {
        const dx = p.pos.x - x,
          dz = p.pos.z - z,
          ds = dx * dx + dz * dz;
        if (ds < distance) {
          distance = ds;
          near = p;
        }
      }
      if (distance > 50 * 50) continue;
      const edge = (x - near.pos.x) * near.right.x + (z - near.pos.z) * near.right.z;
      const width = edge < 0 ? near.barrierLeft : near.barrierRight;
      const gap = Math.sqrt(distance) - width;
      const level = near.pos.y + edge * near.right.y - 0.92;
      const blend = 1 - THREE.MathUtils.smoothstep(gap, clearance - 4, clearance + 6);
      const y = ground.getY(i);
      ground.setY(i, Math.min(y, THREE.MathUtils.lerp(y, level, blend)));
      const shade = 0.63 + this.random() * 0.22;
      surface.setXYZ(i, shade * 0.62, shade * 0.83, shade * 0.52);
    }
    // Round off isolated terrain spikes while preserving clearance along the road.
    const stride = widthSegments + 1,
      heights = new Float32Array(ground.count);
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < ground.count; i++) heights[i] = ground.getY(i);
      for (let i = stride + 1; i < ground.count - stride - 1; i++) {
        if (i % stride === 0 || i % stride === stride - 1) continue;
        const avg = (heights[i - 1] + heights[i + 1] + heights[i + stride] + heights[i - stride]) * 0.25;
        ground.setY(i, Math.min(heights[i], 0.32 * heights[i] + 0.68 * avg));
      }
    }
    terrain.material.color.set('#a4a296');
    terrain.material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        vec3 slope=texture2D(map,vMapUv*.121).rgb;
        float landMask=smoothstep(.08,.32,slope.g);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.088,.092,.061),.18);
        diffuseColor.rgb*=mix(vec3(.65,.74,.74),vec3(1.17,1.06,.99),landMask);
      `,
      );
    };

    terrain.geometry.computeVertexNormals();
    // Correct the UV density on the terrain without modifying the shared map.
    const tex = this.keep(textures.grassMap.clone());
    tex.repeat.set(56, 54);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 8;
    terrain.material.map = tex;
    const rockFace = this.texture(512, 512, (ctx) => {
      ctx.fillStyle = '#867f73';
      ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 26000; i++) {
        const x = this.random() * 512,
          y = this.random() * 512;
        ctx.fillStyle = this.random() > 0.47 ? '#120e0a32' : '#c3c7b829';
        const scale = i < 210 ? 44 : i < 2000 ? 12 : 2;
        ctx.fillRect(x, y, 1 + this.random() * scale * 2.7, 0.5 + this.random() * scale);
      }
    });
    rockFace.wrapS = rockFace.wrapT = THREE.RepeatWrapping;
    rockFace.repeat.set(4, 2);
    const bark = this.keep(
      new THREE.MeshStandardMaterial({
        map: rockFace,
        bumpMap: rockFace,
        bumpScale: 0.1,
        color: '#aaa598',
        roughness: 1,
      }),
    );
    const stone = this.keep(new THREE.IcosahedronGeometry(1, 1));
    const face = stone.attributes.position;
    for (let i = 0; i < face.count; i++) {
      const x = face.getX(i),
        y = face.getY(i),
        z = face.getZ(i);
      const r = 1 + 0.18 * Math.sin(x * 15 + z * 9) * Math.cos(y * 7.4);
      face.setXYZ(i, x * r, y * r, z * r);
    }
    stone.computeVertexNormals();
    const rocks: THREE.Matrix4[] = [],
      foliage: THREE.Matrix4[] = [];
    const obj = new THREE.Object3D();
    // Clustered rocky banks and low, irregular shrubs mask the terrain seam.
    for (let s = 326; s < track.totalLength - 260; s += 3.2) {
      if ((s > 1780 && s < 2150) || (s > 2480 && s < 2700)) continue;
      const t = track.sampleAt(s);
      for (const side of [-1, 1]) {
        if (Math.sin(s * 0.024 + side * 2.5) < -0.74) continue;
        const lat = side * ((side > 0 ? t.barrierRight : t.barrierLeft) + 5.9 + this.random() * 1.8);
        const p = track.poseAt(s, lat);
        const h = 1.51 + this.random() * 3.18;
        obj.position.set(p.x, p.y - 1.98, p.z);
        obj.rotation.set(this.random() * 0.3, p.yaw + this.random() * 0.4, this.random() * 0.25);
        obj.scale.set(4.7, h, 4.9);
        obj.updateMatrix();
        rocks.push(obj.matrix.clone());
        for (let j = 0; j < 4; j++) {
          obj.position.set(p.x + this.random() * 4 - 2, p.y - 2 + h * 0.65, p.z + this.random() * 4 - 2);
          const size = 1.3 + this.random() * 2.35;
          obj.rotation.set(0, this.random() * 6, 0);
          obj.scale.set(size, size * 0.82, size);
          obj.updateMatrix();
          foliage.push(obj.matrix.clone());
        }
      }
    }
    // Uneven hedgerows and distant crowns follow the terrain outside the safety fence.
    for (let i = 0; i < ground.count; i++) {
      const x = ground.getX(i),
        y = ground.getY(i),
        z = ground.getZ(i);
      if (y < 3 || x < 40 || this.random() > 0.54 || Math.cos(z * 0.046) + Math.sin(x * 0.078) < -0.76) continue;
      if (nearby.some((t) => (t.pos.x - x) ** 2 + (t.pos.z - z) ** 2 < 32 * 32)) continue;
      const h = 4 + this.random() * 7;
      obj.rotation.set(0, this.random() * 6, 0);
      obj.position.set(x, y + h * 0.18, z);
      obj.scale.set(h * 0.6, h * 0.87, h * 0.6);
      obj.updateMatrix();
      foliage.push(obj.matrix.clone());
    }
    for (let s = 310; s < track.totalLength - 250; s += 2.1) {
      const sample = track.sampleAt(s);
      if (sample.inTunnel || sample.onViaduct) continue;
      for (const side of [-1, 1]) {
        const dist = (side > 0 ? sample.barrierRight : sample.barrierLeft) + 2.85 + this.random() * 2.1;
        if (this.random() > 0.56) continue;
        const p = track.poseAt(s, side * dist),
          h = 0.63 + this.random() * 0.85;
        obj.rotation.set(0, this.random() * 6, 0);
        obj.scale.set(h, h * 0.83, h);
        obj.position.set(p.x, p.y - 0.4, p.z);
        obj.updateMatrix();
        foliage.push(obj.matrix.clone());
      }
    }
    // Alpha-cut foliage cards with branching silhouettes keep the horizon
    // detailed while reducing the cost of drawing thousands of leaf clusters.
    const foliageMap = this.texture(256, 256, (ctx) => {
      for (let branch = 0; branch < 116; branch++) {
        const x = this.random() * 232 + 12,
          y = 130 - this.random() * 94 + Math.abs(128 - x) * 0.39;
        ctx.strokeStyle = '#504536';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(128, 256);
        ctx.lineTo(x, y);
        ctx.stroke();
        for (let j = 0; j < 95; j++) {
          const t = this.random(),
            u = x * t + (1 - t) * 128 + (this.random() - 0.5) * 47;
          const v = y * t + 256 * (1 - t) + (this.random() - 0.6) * 41;
          ctx.fillStyle =
            'hsl(' +
            (76 + Math.round(this.random() * 38)) +
            ' 39% ' +
            (17 + this.random() * 21 + (1 - v / 256) * 13) +
            '%)';
          ctx.beginPath();
          ctx.ellipse(u, v, 1.8, 4.4, this.random() * Math.PI, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
    const green = this.keep(
      new THREE.MeshStandardMaterial({
        color: '#a9aa94',
        map: foliageMap,
        side: THREE.DoubleSide,
        alphaTest: 0.37,
        roughness: 1,
      }),
    );
    const cards = [0, 1, 2].map((i) =>
      new THREE.PlaneGeometry(2.5, 2.7).translate(0, 0.3, 0).rotateY((i * Math.PI) / 3),
    );
    const bushes = this.keep(mergeGeometries(cards));
    cards.forEach((g) => g.dispose());
    for (const [instances, shape, mat] of [
      [rocks, stone, bark],
      [foliage, bushes, green],
    ] as const) {
      const mesh = this.keep(new THREE.InstancedMesh(shape, mat, instances.length));
      instances.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(
          i,
          mat === green
            ? new THREE.Color().setScalar(0.7 + this.random() * 0.38)
            : new THREE.Color().setScalar(0.62 + this.random() * 0.63),
        );
      });
      mesh.receiveShadow = true;
      this.mirrorOmissions.push(mesh);
      this.root.add(mesh);
    }
  }
  private circuitSafety(track: TrackModel) {
    const walls = barriers[courses.indexOf(track)];
    const transform = new THREE.Object3D();

    // Lathed sidewalls around a hollow core, with a little compression under load.
    const profile = [
      [0.21, -0.116],
      [0.335, -0.116],
      [0.379, -0.087],
      [0.385, 0.083],
      [0.338, 0.113],
      [0.209, 0.113],
      [0.21, -0.116],
    ];
    const tyreGeometry = this.keep(
      new THREE.LatheGeometry(
        profile.map(([x, y]) => new THREE.Vector2(x, y)),
        14,
      ),
    );
    const tyreMaterial = this.keep(new THREE.MeshStandardMaterial({ roughness: 0.84, side: THREE.DoubleSide }));
    for (const { stacks: bundles } of walls) {
      const tyres = this.keep(new THREE.InstancedMesh(tyreGeometry, tyreMaterial, bundles.length * 4));
      bundles.forEach((p, i) => {
        for (let row = 0; row < 4; row++) {
          transform.position.set(p.x, p.y + 0.111 + 0.226 * row, p.z);
          transform.rotation.y = p.yaw;
          transform.updateMatrix();
          tyres.setMatrixAt(i * 4 + row, transform.matrix);
          tyres.setColorAt(
            i * 4 + row,
            new THREE.Color(((i % 34) >> 2) % 2 ? '#efece1' : '#e02d14').multiplyScalar(
              0.78 + this.random() * 0.22,
            ),
          );
        }
      });
      tyres.receiveShadow = tyres.castShadow = true;
      this.root.add(tyres);
    }
    const arrow = this.texture(512, 256, (ctx) => {
      ctx.fillStyle = '#11151a';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = '#ffe125';
      for (let i = 0; i < 3; i++) {
        const x = i * 158 + 12;
        ctx.beginPath();
        ctx.moveTo(x, 12);
        ctx.lineTo(x + 77, 12);
        ctx.lineTo(x + 162, 128);
        ctx.lineTo(x + 77, 244);
        ctx.lineTo(x, 244);
        ctx.lineTo(x + 84, 128);
        ctx.fill();
      }
    });
    for (const wall of walls) {
      const p = track.poseAt(wall.s - 6, wall.side * 4.29);
      const face = this.board(this.root, arrow, 1.9, 0.89, p.x, p.y + 1.26, p.z, p.yaw);
      face.scale.x = -wall.side;
      face.material.side = THREE.DoubleSide;
      face.material.transparent = false;
      face.material.toneMapped = true;
    }
    // Debris fencing and steel top rails. Use a mipmapped, repeating diamond mesh
    // to avoid shimmering thin wire in the distance.
    const meshMap = this.texture(256, 256, (ctx) => {
      ctx.clearRect(0, 0, 256, 256);
      ctx.strokeStyle = '#687279';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      for (let x = -256; x < 512; x += 16) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 256, 256);
        ctx.moveTo(x, 0);
        ctx.lineTo(x - 256, 256);
      }
      ctx.stroke();
      ctx.fillStyle = '#555f68';
      ctx.fillRect(0, 0, 256, 4);
      ctx.fillRect(0, 126, 256, 2);
    });
    meshMap.wrapS = meshMap.wrapT = THREE.RepeatWrapping;
    meshMap.anisotropy = 8;
    const pos: number[] = [],
      uv: number[] = [],
      idx: number[] = [],
      posts: THREE.Matrix4[] = [];
    for (const side of [-1, 1])
      for (let s = 0; s < track.totalLength - 4; s += 4) {
        if (side === 1 && pitOpening(s < 300 ? -s : track.totalLength - s)) continue;
        if ((s > 1820 && s < 2140) || (s > 2500 && s < 2670)) continue;
        if (side === -1 && (s < 260 || s > track.totalLength - 210)) continue;
        if (s > 320 && s < track.totalLength - 240 && Math.abs(track.sampleAt(s + 12).curvature) < 0.003) continue;
        const index = pos.length / 3;
        for (const m of [s, s + 4]) {
          const t = track.sampleAt(m);
          const d = side * ((side === 1 ? t.barrierRight : t.barrierLeft) + 0.28);
          const a = track.poseAt(m, d);
          for (const [h, inset] of [
            [0.87, 0],
            [3.42, 0],
            [3.94, 0.49],
          ]) {
            pos.push(a.x - side * t.right.x * inset, a.y + h, a.z - side * t.right.z * inset);
            uv.push(m / 2.55, (h - 0.87) / 3.07);
          }
          if (m === s) {
            transform.rotation.set(0, a.yaw, 0);
            transform.position.set(a.x, a.y + 2.14, a.z);
            transform.scale.set(0.095, 2.66, 0.095);
            transform.updateMatrix();
            posts.push(transform.matrix.clone());
            transform.position.set(a.x - side * 0.246 * t.right.x, a.y + 3.68, a.z - side * 0.246 * t.right.z);
            transform.rotation.set(0, a.yaw, side * 0.755, 'YXZ');
            transform.scale.set(0.08, 0.73, 0.08);
            transform.updateMatrix();
            posts.push(transform.matrix.clone());
          }
        }
        for (let j = index; j < index + 2; j++) idx.push(j, j + 1, j + 3, j + 1, j + 4, j + 3);
      }
    const fencing = this.keep(new THREE.BufferGeometry());
    fencing.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    fencing.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    fencing.setIndex(idx);
    const wires = new THREE.Mesh(
      fencing,
      this.keep(
        new THREE.MeshBasicMaterial({
          map: meshMap,
          side: THREE.DoubleSide,
          transparent: true,
          depthWrite: false,
          opacity: 0.78,
        }),
      ),
    );
    wires.material.forceSinglePass = true;
    const steel = this.keep(
      new THREE.InstancedMesh(
        this.keep(new THREE.BoxGeometry()),
        this.keep(new THREE.MeshStandardMaterial({ color: '#676e73', roughness: 0.58, metalness: 0.53 })),
        posts.length,
      ),
    );
    posts.forEach((mat, i) => steel.setMatrixAt(i, mat));
    this.mirrorOmissions.push(steel, wires);
    this.root.add(steel, wires);
    // Alternating runoff paint, pit exit hatch marks, and apex stripes.
    const paint: number[] = [],
      rgb: number[] = [];
    function stripe(s: number, end: number, a: number, b: number, hex: string, h = 0.014) {
      const col = new THREE.Color(hex);
      for (const [along, d] of [
        [s, a],
        [s, b],
        [end, a],
        [end, a],
        [s, b],
        [end, b],
      ]) {
        const p = track.poseAt(along, d);
        paint.push(p.x, p.y + h, p.z);
        rgb.push(col.r, col.g, col.b);
      }
    }
    for (let s = 0; s < track.totalLength; s += 2) {
      const end = Math.min(track.totalLength, s + 2),
        t = track.sampleAt(s);
      for (const side of [-1, 1]) {
        stripe(s, end, 5.74 * side, 5.9 * side, '#ece9de');
        if (!t.inTunnel && !t.onViaduct) {
          stripe(s, end, 7.16 * side, 7.84 * side, Math.floor(s / 6) % 5 === 0 ? '#bfcac0' : '#15766b', -0.014);
          if (Math.abs(t.curvature) > 0.004 && Math.sign(t.curvature) === side)
            stripe(s, end, 5.93 * side, 6.2 * side, s % 4 ? '#ef3920' : '#f3eadd', 0.056);
        }
      }
      if (s < 200 || s > track.totalLength - 120) {
        stripe(s, end, 6.15, 6.31, '#eeeadd', 0.06);
        if (s % 6 === 0) stripe(s, end, 6.5, 7.68, '#d0cbb7', 0.055);
      }
    }
    const runoff = this.keep(new THREE.BufferGeometry());
    runoff.setAttribute('position', new THREE.Float32BufferAttribute(paint, 3));
    runoff.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
    runoff.computeVertexNormals();
    const paintSurface = new THREE.Mesh(
      runoff,
      this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.76 })),
    );
    paintSurface.receiveShadow = true;
    this.root.add(paintSurface);
  }
  // Build a continuous northern bank contiguous with the existing terrain.
  // All building footprints fit the flat upper terrace (z -740 to -1070).
  private mainland(track: TrackModel) {
    if (track === courses[2]) return;
    const land = this.keep(
      new THREE.PlaneGeometry(1920, 690, 192, 69).rotateX(-Math.PI / 2).translate(300, 0, -865),
    );
    const pos = land.attributes.position,
      colors: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i),
        z = pos.getZ(i);
      const edge = -z - 568 + 15 * Math.sin(x * 0.024) + 9 * Math.sin(x * 0.061);
      const fade =
        THREE.MathUtils.smoothstep(edge, 0, 165) *
        (1 - THREE.MathUtils.smoothstep(Math.abs(x - 300), 795, 945)) *
        (1 - THREE.MathUtils.smoothstep(-z, 1070, 1200));
      const noise = 3 * Math.sin(x * 0.13 + z * 0.04) + Math.sin(z * 0.16) * 4 + this.random() * 2;
      const height = -8 + fade * 32 + noise * fade * (1 - fade) * 3;
      pos.setY(i, height);
      const col = new THREE.Color(height < 2 ? '#a38362' : height < 8 ? '#61544b' : '#2f4c40').multiplyScalar(
        0.6 + this.random() * 0.55,
      );
      colors.push(col.r, col.g, col.b);
    }
    land.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    land.computeVertexNormals();
    this.root.add(
      new THREE.Mesh(land, this.keep(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true }))),
    );
    // Reflect daylight on the glass. Only occupied windows emit after dark.
    const lit = this.texture(256, 512, (ctx) => {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 256, 512);
      for (let y = 0; y < 32; y++)
        for (let x = 0; x < 16; x++) {
          if (this.random() > 0.18) continue;
          ctx.fillStyle = this.random() > 0.27 ? '#ffd393' : '#accfea';
          ctx.fillRect(3 + x * 16, 3 + y * 16, 11, 9);
        }
    });
    const facade = this.texture(256, 512, (ctx) => {
      ctx.fillStyle = '#303c50';
      ctx.fillRect(0, 0, 256, 512);
      for (let row = 0; row < 32; row++) {
        ctx.fillStyle = row % 8 === 0 ? '#abb3b5' : '#76828c';
        ctx.fillRect(0, row * 16, 256, row % 8 === 0 ? 3 : 1);
        for (let col = 0; col < 16; col++) {
          const v = Math.floor(101 - 1.9 * row + this.random() * 23);
          ctx.fillStyle = 'rgb(' + v + ',' + (v + 21) + ',' + (v + 36) + ')';
          ctx.fillRect(2 + col * 16, row * 16 + 3, 13, 11);
          if (col % 5 === 0) {
            ctx.fillStyle = '#90979a';
            ctx.fillRect(col * 16, row * 16, 3, 16);
          }
        }
      }
    });
    const mat = this.keep(
      new THREE.MeshStandardMaterial({
        map: facade,
        emissiveMap: lit,
        emissive: '#ffefcd',
        roughness: 0.31,
        metalness: 0.48,
      }),
    );
    // Window lights penetrate haze farther than the unlit building facade.
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.afterDark = this.night;
      shader.fragmentShader =
        'uniform float afterDark;\n' +
        shader.fragmentShader.replace(
          '#include <fog_fragment>',
          `
          #include <fog_fragment>
          #ifdef USE_FOG
            gl_FragColor.rgb += afterDark * totalEmissiveRadiance * fogFactor * exp(-.0021*vFogDepth);
          #endif
        `,
        );
    };
    this.cityMaterial = mat;
    const walls = this.keep(new THREE.InstancedMesh(this.keep(new THREE.BoxGeometry()), mat, 96));
    const roof = this.keep(
      new THREE.InstancedMesh(
        this.keep(new THREE.BoxGeometry()),
        this.keep(new THREE.MeshStandardMaterial({ color: '#62717a' })),
        96,
      ),
    );
    const obj = new THREE.Object3D();
    for (let i = 0; i < 96; i++) {
      const x = -401 + (i % 32) * 44 + this.random() * 6,
        z = -780 - 99 * Math.floor(i / 32) - this.random() * 36;
      const w = 16 + this.random() * 20;
      const h = 17 + (Math.pow(this.random(), 2) * 80 + 20) * (1 + 0.46 * Math.sin(x * 0.019));
      obj.position.set(x, 23 + h / 2, z);
      obj.scale.set(w, h, w * 0.93);
      obj.updateMatrix();
      walls.setMatrixAt(i, obj.matrix);
      walls.setColorAt(i, new THREE.Color(['#cedddf', '#a2b8c7', '#efe7d9', '#9ba3ae'][i % 4]));
      obj.position.y += h / 2 + 1.45;
      obj.scale.set(w * 0.66, 3.4, w * 0.69);
      obj.updateMatrix();
      roof.setMatrixAt(i, obj.matrix);
    }
    this.root.add(walls, roof);
    if (track !== courses[0]) return;
    // Moored yachts stay inside the western bay, well clear of the circuit.
    const hull = this.keep(new THREE.MeshStandardMaterial({ color: '#e7ede9', roughness: 0.35 }));
    const cloth = this.keep(new THREE.MeshStandardMaterial({ color: '#fff5da', side: THREE.DoubleSide }));
    const canvas = this.keep(new THREE.BufferGeometry());
    canvas.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 1, 0, 0, 16, 0, 6, 1, 0.45, -0.5, 2, 0, -0.5, 13, 0, -5, 2, -0.6], 3),
    );
    canvas.computeVertexNormals();
    const sailBase = this.keep(new THREE.SphereGeometry(1, 16, 8)),
      pole = this.keep(new THREE.CylinderGeometry(0.075, 0.115, 17, 6));
    for (let i = 0; i < 9; i++) {
      const boat = new THREE.Group();
      const base = new THREE.Mesh(sailBase, hull);
      base.scale.set(7, 0.94, 1.85);
      const mast = new THREE.Mesh(pole, hull);
      mast.position.y = 8.5;
      boat.add(base, mast, new THREE.Mesh(canvas, cloth));
      boat.rotation.y = 1.4 + this.random() * 1.1;
      boat.position.set(-117 - this.random() * 102, -0.48, -320 + i * 79 + this.random() * 21);
      this.boats.push(boat);
      this.root.add(boat);
    }
  }
  private boats: THREE.Group[] = [];
  private cityMaterial?: THREE.MeshStandardMaterial;
  private floodlights?: THREE.MeshBasicMaterial;
  private mountainBelt?: THREE.InstancedMesh;
  setLighting(night: boolean, day: boolean, lightweight: boolean) {
    // The golden-angle placement covers the horizon even at half density.
    if (this.mountainBelt) this.mountainBelt.count = lightweight ? 40 : 80;
    this.lightweight.value = Number(lightweight);
    this.night.value = Number(night);
    this.day.value = Number(day);
    this.afterDark.visible = night;
    if (this.floodlights) this.floodlights.color.setScalar(night ? 6.8 : 0.78);
    if (this.cityMaterial) this.cityMaterial.emissiveIntensity = night ? 2.4 : day ? 0 : 0.28;
  }
  private scenery(track: TrackModel) {
    const banner = this.texture(2048, 128, (ctx) => {
      ctx.fillStyle = '#121927';
      ctx.fillRect(0, 0, 2048, 128);
      ctx.fillStyle = 'white';
      ctx.font = 'italic 1000 96px Arial';
      ctx.textAlign = 'center';
      ctx.fillText('WESTLINE   GT', 1024, 100);
      for (let i = 0; i < 16; i++) {
        ctx.fillStyle = i % 2 ? '#ff5625' : '#c33512';
        for (const x of [i * 38, 1440 + i * 38]) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x + 55, 0);
          ctx.lineTo(x + 5, 128);
          ctx.lineTo(x - 50, 128);
          ctx.fill();
        }
      }
    });
    this.board(this.root, banner, 21.2, 1.23, 0, 15.55, 0.812);
    const sign = this.texture(1024, 128, (ctx) => {
      ctx.fillStyle = '#162131';
      ctx.fillRect(0, 0, 1024, 128);
      ctx.fillStyle = '#ff4a16';
      ctx.fillRect(0, 0, 230, 128);
      ctx.fillStyle = '#fcfcff';
      ctx.font = 'italic 1000 91px Arial';
      ctx.fillText('GT', 44, 98);
      ctx.fillText('W E S T L I N E', 310, 98);
    });
    sign.wrapS = THREE.RepeatWrapping;
    // Continuous panels follow the physical barrier around bends.
    const vertices: number[] = [],
      uv: number[] = [],
      indices: number[] = [];
    for (const side of [-1, 1]) {
      for (let s = 0; s < track.totalLength; s += 2) {
        if (side === 1 && pitOpening(s < 300 ? -s : track.totalLength - s)) continue;
        if ((s > 1840 && s < 2130) || (side < 0 && s > 950 && s < 1265)) continue;
        if ((s > 2950 && s < 3045) || (s > 25 && Math.floor(s / 24) % 3 === 1)) continue;
        if (s > 230 && s < 2970 && Math.floor(s / 62) % 4 !== 0) continue;
        const start = vertices.length / 3;
        for (const m of [s, Math.min(track.totalLength, s + 2)]) {
          const t = track.sampleAt(m);
          const d = side * (side < 0 ? t.barrierLeft - 0.045 : t.barrierRight - 0.045);
          for (const h of [0.02, 0.91]) {
            vertices.push(t.pos.x + d * t.right.x, t.pos.y + d * t.right.y + h, t.pos.z + d * t.right.z);
            uv.push((-side * m) / 8, h);
          }
        }
        indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
      }
    }
    const wall = this.keep(new THREE.BufferGeometry());
    wall.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    wall.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    wall.setIndex(indices);
    this.root.add(
      new THREE.Mesh(
        wall,
        this.keep(new THREE.MeshBasicMaterial({ map: sign, side: THREE.DoubleSide, toneMapped: false })),
      ),
    );
    // Pit glazing and a tiered spectator stand, baked into two facade textures.
    const pit = this.texture(4096, 384, (ctx) => {
      ctx.fillStyle = '#151c2a';
      ctx.fillRect(0, 0, 4096, 384);
      const glazing = ctx.createLinearGradient(0, 10, 0, 116);
      glazing.addColorStop(0, '#163254');
      glazing.addColorStop(0.72, '#7488a1');
      glazing.addColorStop(1, '#b5bcc7');
      for (let i = 0; i < 80; i++) {
        ctx.fillStyle = glazing;
        ctx.fillRect(i * 51.2, 10, 47, 105);
      }
      for (let i = 0; i < 10; i++) {
        const x = i * 409.6;
        ctx.fillStyle = i % 2 ? '#e6471b' : '#354051';
        ctx.fillRect(x, 136, 390, 52);
        ctx.fillStyle = 'white';
        ctx.font = 'italic 900 34px Arial';
        ctx.fillText('PIT    /    ' + String(i + 1).padStart(2, '0'), x + 21, 174);
        ctx.fillStyle = '#090e17';
        ctx.fillRect(x, 192, 390, 190);
        ctx.fillStyle = '#ffdfad';
        ctx.fillRect(x + 24, 205, 342, 5);
        ctx.fillStyle = '#272e36';
        ctx.fillRect(x + 24, 246, 342, 138);
        ctx.fillStyle = '#b83314';
        ctx.fillRect(x + 24, 266, 342, 9);
        for (let k = 0; k < 18; k++) {
          ctx.fillStyle = '#060c1666';
          ctx.fillRect(x + 24, 250 + k * 7, 342, 1.5);
          ctx.fillStyle = '#9ea6b844';
          ctx.fillRect(x + 24, 251.5 + k * 7, 342, 1);
        }
        for (let k = 0; k < 7; k++) {
          ctx.fillStyle = '#131822';
          ctx.fillRect(x + 37 + 46 * k, 288, 33, 28);
          ctx.fillStyle = '#748392';
          ctx.fillRect(x + 39 + 46 * k, 291, 29, 11);
        }
      }
    });
    this.board(this.root, pit, 96, 7, 18.72, 11.52, 52, -Math.PI / 2);
    const crowd = this.texture(4096, 512, (ctx) => {
      // Shaded covered motorsport grandstand interior with VIP glazing, warm floodlight pools & organic spectator bokeh
      const bg = ctx.createLinearGradient(0, 0, 0, 456);
      bg.addColorStop(0, '#090e18');
      bg.addColorStop(0.28, '#141e2e');
      bg.addColorStop(1, '#1d2738');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 4096, 512);

      // Upper VIP hospitality suite glass windows & warm interior glow
      for (let i = 0; i < 32; i++) {
        const wx = i * 128 + 8;
        const suiteGrad = ctx.createLinearGradient(0, 14, 0, 96);
        suiteGrad.addColorStop(0, '#233a56');
        suiteGrad.addColorStop(0.65, i % 3 === 0 ? '#6f6556' : '#324d6b');
        suiteGrad.addColorStop(1, '#121b28');
        ctx.fillStyle = suiteGrad;
        ctx.fillRect(wx, 14, 114, 84);
        ctx.fillStyle = '#ffe5b4';
        ctx.fillRect(wx + 12, 22, 90, 3);
      }

      // Overhead stadium floodlight wash pools
      for (let lx = 220; lx < 4096; lx += 512) {
        const wash = ctx.createRadialGradient(lx, 90, 10, lx, 160, 260);
        wash.addColorStop(0, 'rgba(255,236,198,0.28)');
        wash.addColorStop(1, 'rgba(255,236,198,0)');
        ctx.fillStyle = wash;
        ctx.fillRect(lx - 260, 0, 520, 456);
      }

      // Organic depth-varied spectator clusters in soft shaded tiers (no harsh grid stripes!)
      const palette = ['#d8431c', '#e9e4d8', '#3c5a82', '#f2a124', '#29364a', '#48b8a8', '#707d91'];
      for (let tier = 0; tier < 11; tier++) {
        const baseY = 122 + tier * 29;
        const scale = 0.72 + (tier / 11) * 0.45;
        ctx.fillStyle = 'rgba(8,12,20,0.45)';
        ctx.fillRect(0, baseY + 18 * scale, 4096, 3);
        for (let x = 6; x < 4090; x += 13 * scale + this.random() * 7) {
          if (x % 680 < 38 || this.random() < 0.14) continue; // concrete stair aisles
          const jy = baseY + (this.random() - 0.5) * 8;
          const shade = 0.55 + (tier / 11) * 0.45;
          ctx.globalAlpha = 0.75 + this.random() * 0.25;
          ctx.fillStyle = palette[Math.floor(this.random() * palette.length)];
          ctx.beginPath();
          ctx.ellipse(x, jy + 10 * scale, 6.5 * scale, 8.5 * scale, 0, Math.PI, 0);
          ctx.fill();
          ctx.fillStyle = this.random() > 0.45 ? `rgba(218,172,138,${shade})` : `rgba(42,34,30,${shade})`;
          ctx.beginPath();
          ctx.arc(x, jy + 2 * scale, 3.6 * scale, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      // Crisp motorsport team & circuit balustrade banner
      ctx.fillStyle = '#0d1420';
      ctx.fillRect(0, 448, 4096, 64);
      ctx.fillStyle = '#f6511f';
      ctx.fillRect(0, 448, 4096, 7);
      const trackTitle = circuits[courses.indexOf(track)].name.toUpperCase();
      const banners = [trackTitle, 'ARDEN MOTORSPORT', trackTitle, 'PULSE RACING', trackTitle, 'MERIDIAN GT'];
      ctx.font = 'italic 900 34px Arial';
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#7eece0';
        ctx.fillText(banners[i % banners.length], 90 + 512 * i, 493);
      }
    });
    this.board(this.root, crowd, 68, 8.5, 15.95, 12.26, -52, -Math.PI / 2);

    const count = Math.floor((TUNNEL_END_S - TUNNEL_START_S) / 6);
    const markers = this.keep(
      new THREE.InstancedMesh(
        this.keep(new THREE.BoxGeometry(0.16, 0.12, 1.6)),
        this.keep(new THREE.MeshBasicMaterial({ color: '#ffaf48', toneMapped: false })),
        count * 2,
      ),
    );
    const marker = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      for (const side of [-1, 1]) {
        const t = track.poseAt(TUNNEL_START_S + 3 + i * 6, 7.32 * side);
        marker.position.set(t.x, t.y + 0.54, t.z);
        marker.rotation.y = t.yaw;
        marker.updateMatrix();
        markers.setMatrixAt(2 * i + (side > 0 ? 1 : 0), marker.matrix);
      }
    }
    this.root.add(markers);
    if (track === courses[2]) this.highlands(track);
    else if (track === courses[1]) this.windFarm();
    else this.palms(track);
    this.makeSmoke();
  }

  private turbines: THREE.Group[] = [];
  animate(time: number) {
    this.boats.forEach((boat, i) => {
      boat.rotation.z = 0.028 * Math.sin(time * 0.87 + i);
      boat.position.y = -0.48 + 0.09 * Math.sin(time * 1.45 + i);
    });
    this.turbines.forEach((rotor, i) => (rotor.rotation.z = i * 1.7 + time * (0.7 + (i % 4) * 0.05)));
  }
  private highlands(track: TrackModel) {
    const bark = this.keep(new THREE.MeshStandardMaterial({ color: '#463836' }));
    // Crossed, alpha-tested sprays keep a fine silhouette from both sides of a bend.
    // A forested bank meets the lake below the pit straight.
    const bankGeo = this.keep(new THREE.PlaneGeometry(59, 765, 18, 110).rotateX(-Math.PI / 2));
    const bank = bankGeo.attributes.position;
    for (let i = 0; i < bank.count; i++) {
      const x = bank.getX(i) - 41,
        z = bank.getZ(i);
      bank.setXYZ(i, x, 7.32 - 11 * THREE.MathUtils.smoothstep(-x, 25, 70) + 0.25 * Math.sin(z * 0.4), z);
    }
    bankGeo.computeVertexNormals();
    this.root.add(
      new THREE.Mesh(bankGeo, this.keep(new THREE.MeshStandardMaterial({ color: '#243427', roughness: 1 }))),
    );
    const needles = this.texture(384, 768, (ctx) => {
      ctx.lineCap = 'round';
      for (let j = 0; j < 230; j++) {
        const f = 1 - j / 230,
          y = 27 + f * 650,
          dir = j % 2 ? -1 : 1;
        const l = (16 + f * 150) * (0.42 + this.random() * 0.58);
        const light = 42 + this.random() * 34;
        const slope = 0.08 + this.random() * 0.41;
        ctx.strokeStyle = 'hsl(145 24% ' + light + '%)';
        ctx.lineWidth = 3 + f * 4;
        ctx.beginPath();
        ctx.moveTo(192, y);
        ctx.lineTo(192 + dir * l, y + l * slope);
        ctx.stroke();
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        for (let k = 0; k < 62; k++) {
          const u = this.random(),
            x = 192 + dir * l * u,
            dy = y + l * u * slope;
          const h = (1.15 - u) * l * 0.23 + 4;
          ctx.moveTo(x, dy);
          ctx.lineTo(x + dir * h * 0.6, dy + h * (this.random() * 2.4 - 1.25));
        }
        ctx.stroke();
      }
    });
    const leaves = this.keep(
      new THREE.MeshStandardMaterial({ roughness: 1, map: needles, alphaTest: 0.39, side: THREE.DoubleSide }),
    );

    const trunks = this.keep(
      new THREE.InstancedMesh(this.keep(new THREE.CylinderGeometry(0.11, 0.21, 1, 6)), bark, 1500),
    );
    const cards = [0, 1, 2].map((j) => new THREE.PlaneGeometry(1, 1).rotateY((j * Math.PI) / 3));
    const canopy = this.keep(new THREE.InstancedMesh(this.keep(mergeGeometries(cards)), leaves, 1500));
    cards.forEach((g) => g.dispose());
    const transform = new THREE.Object3D();
    let count = 0;
    for (let s = 0; s < track.totalLength; s += 6) {
      if ((s > 1780 && s < 2150) || (s > 2480 && s < 2700)) continue;
      for (const side of [-1, 1]) {
        if (
          (side === 1 && (s < 240 || s > track.totalLength - 220)) ||
          (s > track.totalLength - 165 && s < track.totalLength - 80)
        )
          continue;
        const sample = track.sampleAt(s);
        const offset = (side > 0 ? sample.barrierRight : sample.barrierLeft) + 3.5 + this.random() * 6;
        const p = track.poseAt(s, side * offset);
        const h = 8 + this.random() * 13;
        transform.position.set(p.x, p.y + h * 0.31 - 2, p.z);
        transform.scale.set(1, h * 0.83 + 4, 1);
        transform.updateMatrix();
        trunks.setMatrixAt(count, transform.matrix);
        transform.position.y = p.y + h * 0.54;
        transform.scale.set(h * 0.46, h * 0.92, h * 0.46);
        transform.rotation.y = this.random() * Math.PI;
        transform.updateMatrix();
        canopy.setMatrixAt(count, transform.matrix);
        canopy.setColorAt(
          count,
          new THREE.Color().setHSL(0.22 + this.random() * 0.11, 0.29, 0.25 + this.random() * 0.15),
        );
        count++;
      }
    }
    trunks.count = count;
    canopy.count = count;
    this.root.add(trunks, canopy);
    const ridge = this.keep(new THREE.ConeGeometry(1, 1, 44, 15));
    const vertex = ridge.attributes.position;
    for (let i = 0; i < vertex.count; i++) {
      const x = vertex.getX(i),
        y = vertex.getY(i),
        z = vertex.getZ(i);
      const radial = 1 + 0.22 * Math.sin(Math.atan2(z, x) * 5 + y * 3) + 0.11 * Math.cos(Math.atan2(z, x) * 9);
      const wobble =
        0.07 * Math.sin(x * 7 + z * 11) + 0.03 * Math.cos(z * 15 - y * 14);
      // Soften sharp cone apex into natural eroded Western Ghats ridge crest
      const roundedY = y > 0.32 ? 0.32 + Math.tanh((y - 0.32) * 2.4) * 0.14 : y;
      vertex.setXYZ(i, x * radial, roundedY + wobble * (0.5 - y), z * radial);
    }
    ridge.computeVertexNormals();
    const peakMat = this.keep(
      new THREE.MeshStandardMaterial({
        color: '#34495e',
        roughness: 0.96,
        metalness: 0.02,
      }),
    );
    peakMat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'varying float vPeakH;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
          #include <begin_vertex>
          vPeakH = clamp(position.y + 0.5, 0.0, 1.0);
        `,
        );
      shader.fragmentShader =
        'varying float vPeakH;\n' +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
          #include <map_fragment>
          vec3 valleyForest = vec3(0.08, 0.15, 0.13);
          vec3 midSlope = vec3(0.16, 0.24, 0.31);
          vec3 crestSlate = vec3(0.30, 0.39, 0.49);
          vec3 mistBand = vec3(0.42, 0.51, 0.60);
          vec3 gCol = mix(valleyForest, midSlope, smoothstep(0.12, 0.55, vPeakH));
          gCol = mix(gCol, crestSlate, smoothstep(0.52, 0.92, vPeakH));
          gCol = mix(mistBand, gCol, smoothstep(0.02, 0.24, vPeakH));
          diffuseColor.rgb = gCol;
        `,
        );
    };
    const peaks = this.keep(new THREE.InstancedMesh(ridge, peakMat, 80));
    for (let i = 0; i < 80; i++) {
      const theta = i * 2.4;
      transform.position.set(380 + Math.sin(theta) * 1360, -55, Math.cos(theta) * 1210);
      transform.scale.set(310 + this.random() * 220, 240 + this.random() * 420, 290 + this.random() * 140);
      transform.rotation.y = theta;
      transform.updateMatrix();
      peaks.setMatrixAt(i, transform.matrix);
    }
    peaks.computeBoundingSphere();
    this.mountainBelt = peaks;
    this.mirrorOmissions.push(peaks);
    this.root.add(peaks);
  }
  private windFarm() {
    const white = this.keep(
      new THREE.MeshStandardMaterial({ color: '#ebf8ff', emissive: '#152544', roughness: 0.45 }),
    );
    const tower = this.keep(new THREE.CylinderGeometry(0.96, 2, 66, 12));
    const blades: THREE.BufferGeometry[] = [];
    for (let j = 0; j < 3; j++)
      blades.push(
        new THREE.CylinderGeometry(0.16, 1.21, 29, 5)
          .scale(1, 1, 0.44)
          .translate(0, 14.5, 0)
          .rotateZ((j * 2 * Math.PI) / 3),
      );
    const rotor = this.keep(mergeGeometries(blades));
    blades.forEach((g) => g.dispose());
    const hub = this.keep(new THREE.SphereGeometry(1.74, 12, 8));
    const beacon = this.keep(new THREE.MeshBasicMaterial({ color: '#ff4422' }));
    for (let j = 0; j < 14; j++) {
      const station = new THREE.Group();
      station.position.set(
        j < 7 ? 148 + Math.sin(j * 2) * 40 : 124 + (j - 7) * 120,
        j < 7 ? -5 : 7,
        j < 7 ? 238 - j * 91 : -708 - Math.cos(j) * 12,
      );
      station.rotation.y = j < 7 ? 1.08 : 0.24;
      const post = new THREE.Mesh(tower, white);
      post.position.y = 33;
      const fan = new THREE.Group();
      fan.position.set(0, 66, 2);
      fan.add(new THREE.Mesh(rotor, white), new THREE.Mesh(hub, beacon));
      this.turbines.push(fan);
      station.add(post, fan);
      this.root.add(station);
    }
  }

  private palms(track: TrackModel) {
    // A single instanced palm model with arcing fronds and individual leaflets.
    const points: number[] = [];
    const crown = new THREE.Vector3(0.6, 10, 0);
    for (let i = 0; i < 15; i++) {
      const a = i * 2.4,
        len = 3.2 + this.random() * 1.75,
        lift = 0.85 + this.random() * 3.65;
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const at = (u: number) =>
        crown
          .clone()
          .addScaledVector(dir, u * len)
          .add(new THREE.Vector3(0, lift * u - 3.1 * u * u, 0));
      for (let j = 0; j < 18; j++) {
        const t = j / 18,
          p = at(t),
          q = at(t + 0.076);
        const width = (0.22 + 0.45 * Math.sin(t * Math.PI)) * (1 - t * 0.6);
        for (const side of [-1, 1]) {
          const tip = at(t + 0.12).add(
            new THREE.Vector3(-dir.z * side * width, -width * (0.6 + this.random()), dir.x * side * width),
          );
          points.push(...p.toArray(), ...q.toArray(), ...tip.toArray());
        }
      }
    }
    const leaves = this.keep(new THREE.BufferGeometry());
    leaves.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    leaves.computeVertexNormals();
    const bark = this.texture(64, 512, (ctx) => {
      ctx.fillStyle = '#a18d7a';
      ctx.fillRect(0, 0, 64, 512);
      for (let y = 0; y < 512; y += 4) {
        ctx.fillStyle = y % 12 === 0 ? '#392817a8' : '#e2d2b849';
        ctx.fillRect(0, y, 64, 1);
      }
    });
    const trunk = this.keep(new THREE.CylinderGeometry(0.108, 0.265, 21, 9));
    trunk.translate(0, -0.55, 0);
    trunk.rotateZ(-0.06);
    const spots: THREE.Matrix4[] = [];
    const place = (x: number, y: number, z: number, h: number) => {
      const m = new THREE.Matrix4().makeRotationY(this.random() * 6.28);
      spots.push(m.scale(new THREE.Vector3(h, h, h)).setPosition(x, y, z));
    };
    for (const z of [
      -319, -280, -263, -221, -178, -165, -128, -111, -68, -42, -29, 13, 26, 54, 76, 96, 111, 138, 155, 162, 192,
      240, 268,
    ]) {
      place(-14 - this.random() * 5, 7.6, z, 0.69 + this.random() * 0.57);
    }
    for (const z of [100, 104, 110, 116, 126, 145, 150, 163]) {
      place(-31 - this.random() * 7, 3.5, z, 0.84 + this.random() * 0.64);
    }
    for (let s = 320; s < 2940; s += 15 + this.random() * 13) {
      if ((s > 1800 && s < 2140) || (s > 2490 && s < 2670)) continue;
      const t = track.sampleAt(s);
      const d = this.random() > 0.5 ? t.barrierRight + 4 : -t.barrierLeft - 4;
      place(t.pos.x + t.right.x * d, t.pos.y - 1, t.pos.z + t.right.z * d, 0.65 + this.random() * 0.64);
    }
    for (const geom of [trunk, leaves]) {
      const mat = this.keep(
        new THREE.MeshLambertMaterial({
          color: geom === trunk ? '#af9786' : '#627339',
          map: geom === trunk ? bark : null,
          side: THREE.DoubleSide,
        }),
      );
      const trees = this.keep(new THREE.InstancedMesh(geom, mat, spots.length));
      spots.forEach((m, i) => {
        trees.setMatrixAt(i, m);
        trees.setColorAt(i, new THREE.Color().setScalar(0.66 + 0.34 * Math.sin(i * 7.88) ** 2));
      });
      trees.castShadow = true;
      this.root.add(trees);
    }
  }

  arch(track: TrackModel, s: number, index: number, bonus: number): THREE.Group {
    const pose = track.poseAt(s, 0);
    const group = new THREE.Group();
    group.position.set(pose.x, pose.y, pose.z);
    group.rotation.y = pose.yaw;
    const mint = this.keep(new THREE.MeshBasicMaterial({ color: '#40ffce', toneMapped: false }));
    const post = this.keep(new THREE.BoxGeometry(0.17, 5.95, 0.18));
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(post, mint);
      lamp.position.set(side * 6.45, 2.79, 0);
      group.add(lamp);
    }
    const strip = new THREE.Mesh(this.keep(new THREE.BoxGeometry(12.9, 0.07, 0.12)), mint);
    strip.position.y = 4.63;
    group.add(strip);
    const banner = this.texture(1536, 128, (ctx) => {
      ctx.fillStyle = '#061521';
      ctx.fillRect(0, 0, 1536, 128);
      ctx.font = 'italic 900 83px Arial';
      ctx.fillStyle = '#48ffcb';
      ctx.textAlign = 'center';
      ctx.fillText(bonus ? 'GATE   0' + index + '     /     +' + bonus + ' S' : 'F I N I S H', 768, 96);
      for (const x of [60, 120, 180, 1250, 1310, 1370]) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 33, 0);
        ctx.lineTo(x + 100, 128);
        ctx.lineTo(x + 67, 128);
        ctx.fill();
      }
    });
    this.board(group, banner, 12.92, 1.08, 0, 5.2, 0.02);
    this.root.add(group);
    return group;
  }

  private readonly smoke: { sprite: THREE.Sprite; life: number }[] = [];
  private puffTimer = 0;
  private makeSmoke(): void {
    const map = this.texture(96, 96, (ctx) => {
      const grad = ctx.createRadialGradient(48, 48, 2, 48, 48, 48);
      grad.addColorStop(0, '#ffffffdb');
      grad.addColorStop(1, '#ffffff00');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 96, 96);
    });
    for (let i = 0; i < 106; i++) {
      const sprite = new THREE.Sprite(
        this.keep(new THREE.SpriteMaterial({ map, depthWrite: false, transparent: true })),
      );
      sprite.visible = false;
      this.root.add(sprite);
      this.smoke.push({ sprite, life: 0 });
    }
  }

  clearSmoke(): void {
    for (const p of this.smoke) {
      p.life = 0;
      p.sprite.visible = false;
    }
  }

  updateSmoke(car: VehicleState, dt: number, rival = false): void {
    if (!rival) {
      for (const puff of this.smoke) {
        if (puff.life <= 0) continue;
        puff.life = Math.max(0, puff.life - dt);
        puff.sprite.visible = puff.life > 0;
        puff.sprite.position.y += dt * 0.94;
        puff.sprite.material.opacity = puff.life * 0.58;
        puff.sprite.scale.setScalar(0.48 + (0.46 - puff.life) * 3.5);
      }
      this.puffTimer -= dt;
    }
    const dust = car.primarySurface === 'gravel' || car.primarySurface === 'grass';
    const spray =
      (this.night.value > 0.5 || this.precipitation.value > 0.5) &&
      !car.inTunnel &&
      car.speed > 16 &&
      !dust &&
      car.totalSlipIntensity < 0.63;
    if (
      (rival ? this.puffTimer !== 0.033 : this.puffTimer > 0) ||
      car.speed < 6 ||
      (!dust && !spray && car.totalSlipIntensity < 0.63)
    )
      return;
    this.puffTimer = 0.033;
    const sn = Math.sin(car.yaw),
      cs = Math.cos(car.yaw);
    for (const side of [-0.86, 0.86]) {
      const p = this.smoke.find((v) => v.life === 0);
      if (!p) break;
      p.life = spray ? (rival ? 0.36 : 0.23) : 0.46;
      p.sprite.visible = true;
      p.sprite.scale.setScalar(0.48);
      p.sprite.material.opacity = 0.26;
      p.sprite.material.color.set(dust ? '#d99e66' : spray ? '#afbfc9' : '#dbe7eb');
      if (spray) p.sprite.material.opacity = 0.09;
      p.sprite.position.set(car.x + side * cs + 1.5 * sn, car.y + 0.19, car.z - side * sn + 1.5 * cs);
    }
  }

  private tyreSurface?: THREE.CanvasTexture;
  private sidewallMap?: THREE.CanvasTexture;
  private wetTread?: THREE.CanvasTexture;
  private readonly tyreMaterials = new WeakMap<CarVisual, THREE.MeshStandardMaterial>();
  setTyres(car: CarVisual, wet: boolean) {
    const mat = this.tyreMaterials.get(car);
    if (!mat || !this.tyreSurface || !this.wetTread) return;
    const map = wet ? this.wetTread : this.tyreSurface;
    if (mat.map === map) return;
    mat.map = mat.bumpMap = map;
    mat.roughness = wet ? 0.39 : 0.66;
    mat.bumpScale = wet ? 0.004 : 0.0011;
  }
  detailCar(car: CarVisual, player: boolean) {
    const body = car.bodyTilt;
    const trim = this.keep(new THREE.MeshStandardMaterial({ color: '#141920', metalness: 0.5, roughness: 0.33 }));
    const pieces: THREE.BufferGeometry[] = [];
    function box(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
      const part = bodyPanel(w, h, d);
      part.rotateX(rx);
      part.rotateY(ry);
      part.rotateZ(rz);
      pieces.push(part.translate(x, y, z));
    }
    // A rounded shoulder, sidewall bulge and shallow mould seams catch grazing light.
    const rubber = (this.tyreSurface ??= this.texture(1024, 256, (ctx) => {
      ctx.fillStyle = '#38393a';
      ctx.fillRect(0, 0, 1024, 256);
      for (let y = 0; y < 256; y++) {
        ctx.fillStyle = this.random() > 0.42 ? '#12121422' : '#b7afa51a';
        ctx.fillRect(0, y, 1024, 1);
      }
      for (let i = 0; i < 43000; i++) {
        ctx.fillStyle = this.random() > 0.58 ? '#dddddb1d' : '#0b0a0b55';
        ctx.fillRect(this.random() * 1024, this.random() * 256, 1 + 3 * this.random(), 1);
      }
      for (const y of [40, 58, 196, 214]) {
        ctx.fillStyle = '#141410b3';
        ctx.fillRect(0, y, 1024, 2);
        ctx.fillStyle = '#c9cbca42';
        ctx.fillRect(0, y + 2, 1024, 1);
      }
    }));
    // The same two tyre textures serve every wheel, including pit changes.
    this.wetTread ??= this.texture(1024, 256, (ctx) => {
      ctx.drawImage(rubber.image, 0, 0);
      ctx.lineJoin = 'round';
      for (const [width, colour] of [
        [6, '#616369'],
        [5, '#0c0e10'],
      ] as const) {
        ctx.lineWidth = width;
        ctx.strokeStyle = colour;
        ctx.beginPath();
        for (const side of [-1, 1]) {
          for (const offset of [11, 32]) {
            ctx.moveTo(0, 128 + side * offset);
            ctx.lineTo(1024, 128 + side * offset);
          }
          for (let x = -32; x < 1050; x += 32) {
            ctx.moveTo(x, 128 + side * 4);
            ctx.lineTo(x + 18, 128 + side * 32);
            ctx.lineTo(x + 23, 128 + side * 54);
          }
        }
        ctx.stroke();
      }
    });
    const sidewall = (this.sidewallMap ??= this.texture(512, 512, (ctx) => {
      ctx.translate(256, 256);
      ctx.strokeStyle = '#ffffffb0';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 245, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.font = 'italic 900 27px Arial';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'white';
      for (const text of ['W E S T L I N E', 'R A D I A L']) {
        ctx.save();
        ctx.rotate(-0.046 * (text.length - 1));
        for (const c of text) {
          ctx.fillText(c, 0, -210);
          ctx.rotate(0.092);
        }
        ctx.restore();
        ctx.rotate(Math.PI);
      }
      for (const x of [-217, 217]) {
        ctx.fillRect(x - 5, -21, 10, 42);
        ctx.fillRect(x - 5, 29, 10, 6);
      }
    }));
    const lettering = this.keep(
      new THREE.MeshStandardMaterial({
        map: sidewall,
        transparent: true,
        depthWrite: false,
        roughness: 0.63,
        color: '#ede3c2',
      }),
    );

    // Expose the rims, calipers and spokes previously embedded in the tire caps.
    car.wheelRotors.forEach((rotor, i) => {
      const side = i % 2 ? 1 : -1;
      car.wheelMounts[i].position.x += side * 0.024;
      const [tire, barrel, lip, disc, hub, spokes] = rotor.children;
      const half = i < 2 ? 0.1275 : 0.1425;
      const profile = [
        [0.234, -0.94],
        [0.27, -1],
        [0.298, -0.985],
        [0.322, -0.946],
        [0.334, -0.86],
        [0.339, -0.71],
        [0.34, -0.44],
        [0.34, 0],
        [0.34, 0.44],
        [0.339, 0.71],
        [0.334, 0.86],
        [0.322, 0.946],
        [0.298, 0.985],
        [0.27, 1],
        [0.234, 0.94],
      ];
      const tyre = tire as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      tyre.geometry = this.keep(
        new THREE.LatheGeometry(
          profile.map(([r, y]) => new THREE.Vector2(r, half * y)),
          44,
        ),
      );
      this.tyreMaterials.set(car, tyre.material);
      tyre.material.color.set('#b2b5b9');
      tyre.material.map = rubber;
      tyre.material.bumpMap = rubber;
      tyre.material.bumpScale = 0.0011;
      tyre.material.roughness = 0.65;
      tyre.material.metalness = 0.065;
      const stamp = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(0.654, 0.654)), lettering);
      stamp.position.x = side * (half + 0.001);
      stamp.rotation.y = (side * Math.PI) / 2;
      stamp.name = 'compound';
      rotor.add(stamp);

      barrel.scale.y = 0.92;
      lip.position.x += side * 0.008;
      disc.position.x = side * (i < 2 ? 0.126 : 0.14);
      hub.position.x += side * 0.044;
      spokes.position.x += side * 0.036;
      const rim = (spokes as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>).material;
      rim.color.set('#8d949f');
      rim.metalness = 0.77;
      const lock = new THREE.Mesh(this.keep(new THREE.CylinderGeometry(0.041, 0.041, 0.022, 6)), trim);
      lock.rotation.z = Math.PI / 2;
      lock.position.x = side * (i < 2 ? 0.165 : 0.175);
      rotor.add(lock);
      const caliper = rotor.parent!.children[0] as THREE.Mesh;
      caliper.position.x = side * (half - 0.028);
      caliper.geometry = this.keep(bodyPanel(0.035, 0.138, 0.066));
      disc.position.x = side * (half - 0.046);
      barrel.scale.y = 0.52;
    });
    car.paintMat.roughness = 0.235;
    car.paintMat.clearcoatRoughness = 0.065;
    car.paintMat.metalness = 0.43;
    car.contactShadow.scale.set(1.25, 1.14, 1);
    (car.contactShadow.material as THREE.Material).opacity = 0.94;
    for (const child of body.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      const mat = child.material;
      if (mat instanceof THREE.MeshPhysicalMaterial && mat.transparent) {
        mat.transparent = false;
        mat.metalness = 0.55;
        mat.roughness = 0.12;
        mat.color.set('#172738');
        mat.clearcoatRoughness = 0.074;
        mat.onBeforeCompile = (shader) => {
          shader.vertexShader =
            'varying vec3 windowPos;\n' +
            shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nwindowPos=position;');
          shader.fragmentShader =
            'varying vec3 windowPos;\n' +
            shader.fragmentShader.replace(
              '#include <opaque_fragment>',
              `
              float strip = smoothstep(.845,1.13,windowPos.y);
              float seal = smoothstep(.757,.79,abs(windowPos.x));
              outgoingLight *= (.32+.68*strip)*(1.-.8*seal);
              #include <opaque_fragment>
            `,
            );
        };
      }
      if (child.position.y > 1.29) child.visible = false;
      if (child.position.y === 0.72 || child.position.y === 0.768) {
        child.position.z = 2.269;
        child.scale.y = 0.62;
        child.scale.x = mat === car.tailLightsMat ? 1.19 : 1.8;
      }
      if (child.geometry instanceof THREE.PlaneGeometry) {
        if (child.position.z > 2) {
          child.scale.set(0.87, 0.77, 1);
          child.position.y = 0.554;
        } else child.position.x *= 1.023;
      }
    }
    const baseCount = body.children.length;
    // Vent slats, shoulder ducts, windscreen rails and a sloping rear valance.
    const slats = this.texture(512, 128, (ctx) => {
      ctx.fillStyle = '#080a13';
      ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = '#3a414a';
      ctx.lineWidth = 2;
      for (let j = 0; j < 12; j++)
        for (let i = 0; i < 40; i++) {
          const x = 14 * i + (j % 2) * 7,
            y = 12 * j;
          ctx.beginPath();
          for (let k = 0; k <= 6; k++)
            ctx.lineTo(x + 7 * Math.sin((k * Math.PI) / 3), y + 7 * Math.cos((k * Math.PI) / 3));
          ctx.stroke();
        }
    });
    for (const side of [-1, 1]) {
      this.board(body, slats, 0.47, 0.122, side * 0.497, 0.552, 2.26);
      box(0.51, 0.145, 0.048, side * 0.497, 0.552, 2.23);
      box(0.085, 0.09, 0.41, side * 0.89, 0.235, 1.85, -0.07);
      box(0.039, 0.047, 0.88, side * 0.601, 1.133, 1.116, 0.265);
      for (let j = 0; j < 3; j++) box(0.11, 0.018, 0.18, side * 0.805, 0.87 + j * 0.012, 1.68 - j * 0.19, -0.1);
    }
    for (let k = 0; k < 6; k++) box(1.12 - 0.018 * k, 0.025, 0.094, 0, 1.219 - k * 0.032, 0.958 + k * 0.114, 0.24);
    const lightGeo = new THREE.BoxGeometry(0.027, 0.04, 0.018);
    const leds = this.keep(new THREE.InstancedMesh(this.keep(lightGeo), car.tailLightsMat, 24));
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Matrix4().makeRotationZ(-0.32);
      m.setPosition((i < 12 ? -1 : 1) * (0.323 + 0.035 * (i % 12)), 0.768, 2.296);
      leds.setMatrixAt(i, m);
    }
    body.add(leds);

    // Rear aerofoil, end plates, vented fascia, side skirts and glass pillars.
    box(2.02, 0.045, 0.28, 0, 1.208, 2.045, -0.095);
    box(1.57, 0.15, 0.039, 0, 0.745, 2.247);
    box(1.54, 0.036, 0.07, 0, 0.23, 2.18);
    for (const side of [-1, 1]) {
      box(0.038, 0.31, 0.115, 0.43 * side, 1.071, 2.02, -0.25);
      box(0.022, 0.15, 0.39, 1.003 * side, 1.2, 2.06, -0.07);
      box(0.067, 0.07, 1.88, 0.926 * side, 0.2, 0.025);
      box(0.031, 0.36, 0.063, 0.69 * side, 1.076, 0.47, 0, 0, 0.42 * side);
      box(0.042, 0.034, 0.85, 0.765 * side, 0.921, 0.242);
      box(0.027, 0.05, 0.075, 0.982 * side, 0.902, -0.252);
      for (let k = 0; k < 4; k++) box(0.32, 0.012, 0.041, 0.518 * side, 0.507 + k * 0.033, 2.235);
      for (let k = 0; k < 3; k++) box(0.023, 0.2, 0.27, side * (0.147 + k * 0.165), 0.314, 2.217, -0.18);
      const pipe = new THREE.CylinderGeometry(0.04, 0.04, 0.015, 20).rotateX(Math.PI / 2);
      pieces.push(pipe.translate(side * 0.44, 0.34, 2.315));
    }
    const kit = new THREE.Mesh(this.keep(mergeGeometries(pieces)), trim);
    pieces.forEach((g) => g.dispose());
    kit.castShadow = true;
    body.add(kit);
    for (const piece of body.children.slice(baseCount)) piece.name = 's6';
    // Project the side graphics in model space so they follow the curved fenders.
    car.paintMat.onBeforeCompile = (shader) => {
      shader.vertexShader =
        'varying vec3 shell;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        shell = position;
      `,
        );
      shader.fragmentShader =
        'varying vec3 shell;\n' +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
        #include <map_fragment>
        float y = shell.y, z = shell.z;
        // Door shuts, hood cut lines, and lower sill occlusion in local space.
        float side = abs(shell.x);
        float shut = min(abs(z+.68-.13*y),abs(z-.81+.11*y));
        float panel = mix(abs(side-.62+.067*z),shut,step(-.71,z));
        float mask = (z<-.71 && y>.64 || side>.866 && y>.27 && y<.89) ? 1. : 0.;
        float joint = 1.-smoothstep(.001,.008+fwidth(panel)*.5,panel);
        diffuseColor.rgb *= (.52+.48*smoothstep(.19,.74,y))*(1.-.7*joint*mask);
        if(z>2.14) diffuseColor.rgb*=.62+.38*smoothstep(.39,.9,y);
        if(abs(shell.x)>.81 && y<.89 && z<2.11){
          float sweep = y-.305-max(z+.35,0.)*.103;
          float slash = z-y*.75;
          diffuseColor.rgb *= mix(.34,1.,smoothstep(.21,.67,y));
          if(sweep<.025 || (slash>.14 && slash<.56 && y<.785)){
            diffuseColor.rgb=vec3(.009,.013,.022);
          }
          if(abs(sweep-.046)<.015 || (slash>.34 && slash<.47 && y<.785))
            diffuseColor.rgb=vec3(.92,.038,.006);
        }
      `,
        );
    };
    if (!player) return;
    const decal = this.texture(768, 128, (ctx) => {
      ctx.fillStyle = '#fcfcff';
      ctx.font = 'italic 1000 98px Arial';
      ctx.textAlign = 'center';
      ctx.fillText('WESTLINE', 384, 100);
    });
    for (const side of [-1, 1]) {
      const sillDecal = this.board(body, decal, 0.64, 0.083, side * 0.929, 0.274, -0.29, (side * Math.PI) / 2);
      sillDecal.name = 's6';
    }

    const type = this.texture(1024, 96, (ctx) => {
      ctx.fillStyle = '#fafafa';
      ctx.font = 'italic 900 76px Arial';
      ctx.textAlign = 'center';
      ctx.fillText('V E Y R A    /    S 6', 512, 77);
    });
    this.board(body, type, 0.27, 0.036, 0, 0.745, 2.269).name = 's6';
    const glow = this.texture(128, 128, (ctx) => {
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, '#ff5123');
      g.addColorStop(0.3, '#ff1d0090');
      g.addColorStop(1, '#ff220000');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
    });
    for (const side of [-1, 1]) {
      const light = this.board(body, glow, 1.06, 0.34, side * 0.5, 0.727, 2.315);
      light.name = 's6';
      light.material.blending = THREE.AdditiveBlending;
      light.material.depthWrite = false;
      light.material.opacity = 0.92;
    }
  }
}

// Outlined lettering keeps the title independent of installed fonts.
const wordmark = `<svg viewBox="0 0 535 52" fill="currentColor" aria-hidden="true">
  <g transform="translate(16 2) skewX(-17)">
    <path d="M0 0h14l2 30L29 0h13l2 30L57 0h15L49 48H32l-2-24-11 24H3Z"/>
    <path id="gt-e" d="M75 0h44v11H90v7h26v11H90v8h29v11H75Z"/>
    <path d="M134 0h38v11h-33v7h23l9 8v14l-8 8h-40V37h33v-8h-24l-8-7V9Z"/>
    <path id="gt-t" d="M176 0h47v12h-16v36h-15V12h-16Z"/>
    <path d="M228 0h15v36h27v12h-42ZM276 0h15v48h-15ZM298 0h15l19 26V0h14v48h-15l-19-26v26h-14Z"/>
    <use href="#gt-e" x="278"/>
    <g fill="#ff5429"><path d="M423 0h41v12h-36v24h21v-7h-12V19h27v29h-43l-8-8V10Z"/><use href="#gt-t" x="293"/></g>
  </g>
</svg>`;

const paddockStyle = `
:root{--vermilion:#ee411a;--vermilion-bright:#ff6032;--ink:#fff;--ink-dim:#c8d0da;--ink-muted:#b2bccb;--graphite:rgba(9,15,26,.84)}
.menu-screen{
  padding:6.3vh 5.1vw 5.5vh;
  background:linear-gradient(90deg,rgba(4,11,23,.9),rgba(5,12,24,.53) 23%,transparent 53%),
  linear-gradient(0deg,#050911e8 0%,#070b1355 19%,transparent 42%,transparent 68%,#12172a52);
}
.menu-screen button{pointer-events:auto;color:white;border:0;background:none;cursor:pointer;font:inherit}
.gt-top,.gt-footer,.gt-car,.gt-track,.gt-top nav,.gt-top button{display:flex;align-items:center}
.gt-top,.gt-footer{justify-content:space-between}
.gt-top h1{width:min(42vw,61vh,630px);line-height:0}
.gt-top nav{gap:8px}
.gt-top button{background:#0b1120a6;padding:12px 18px;gap:10px;font-size:12px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;backdrop-filter:blur(10px)}
.gt-top button:hover{background:#111b2a}
.gt-top nav svg{width:19px;height:19px}
.gt-events{display:grid;gap:clamp(7px,1.3vh,16px);width:min(28vw,46vh,475px);margin-left:.55vw}
.menu-screen .gt-event{
  transform:skew(-10deg);display:flex;align-items:center;gap:1.28vw;text-align:left;
  padding:0 1.52vw;background:linear-gradient(102deg,#131c2bf5,#111823bc);
  box-shadow:inset 0 0 0 1px #f0f6ff22;transition:transform .16s,background .15s;
  height:clamp(58px,10.2vh,100px);backdrop-filter:blur(12px)
}
.gt-event>*{transform:skew(10deg)}
.gt-event svg:first-child{width:clamp(21px,2.05vw,35px);flex-shrink:0}
.gt-event svg:last-child{width:20px;margin-left:auto}
.gt-event strong,.gt-footer strong,.hud-big,.speed-readout,.gear-badge,.hud-time,.panel-title{
  font-family:"Arial Black","Helvetica Neue",Arial,sans-serif;font-weight:950;font-style:italic;
  text-transform:uppercase;letter-spacing:-.025em;line-height:1.08}
.gt-event strong{white-space:nowrap;font-size:clamp(14px,min(1.36vw,2.5vh),23px)}
.gt-event small,.gt-footer small{display:block;color:#c0ccda;font-weight:550;letter-spacing:.035em;font-size:clamp(11px,.97vw,16px);margin-top:.55vh;white-space:pre}
.menu-screen .gt-event:first-child{background:linear-gradient(110deg,#ff5b24,#ee3611);box-shadow:inset 0 0 0 1px #ffffff42,0 7px 26px #ff3b141c}
.gt-event:first-child small{color:white}
.menu-screen .gt-event:hover,.gt-event:focus-visible{transform:translateX(8px) skew(-10deg);background-color:#233752;box-shadow:inset 0 0 0 2px white}
.gt-key{display:grid;grid-template-columns:1.35fr 1fr .8fr;border-bottom:1px solid var(--line);padding:12px 0;font-size:14px}
.gt-key span+span{color:var(--ink-dim);text-align:right}
.gt-track,.gt-car{gap:1.4vw}
.gt-track svg{width:clamp(50px,5.2vw,92px);filter:drop-shadow(0 2px 5px #0008)}
.gt-track path{stroke:white;stroke-width:4.5}
.gt-track circle{fill:#ff5429;r:6px}
.gt-footer strong{font-size:clamp(18px,1.67vw,32px)}
.gt-footer small{display:flex;align-items:center;gap:.56vw}
.gt-track i{display:block;width:1.45em;height:.95em;background:linear-gradient(#ff8c2f 33%,white 33% 66%,#13a148 66%);position:relative}
.gt-track i:after{content:'';position:absolute;width:.27em;height:.27em;background:#19397b;border-radius:50%;left:41%;top:35%}
.gt-footer b{color:#8491a1}
.gt-car{text-align:right}
.gt-car small{justify-content:flex-end;text-transform:uppercase;letter-spacing:.15em;font-size:11px}
.gt-car em{color:#ff582b}
.hud{background:linear-gradient(#07132033,transparent 16%,transparent 70%,#060b1699)}
.hud-top-left{gap:2px}
.hud-card,.hud-card.neutral,.hud-minimap,.hud-cluster{border:0}
.hud-top-left .hud-card:first-child{border-left:4px solid #ff5026}
.hud-big,.hud-time{font-size:clamp(23px,2.25vw,40px)}
.hud-label,.speed-unit{color:#dee6ef}
.hud-cluster,.hud-minimap{background:none;backdrop-filter:none;filter:drop-shadow(0 2px 5px #020510aa)}
.hud-cluster{gap:10px;padding:4px 9px}
.hud-minimap{width:clamp(142px,15vw,260px);height:clamp(115px,12vw,205px);padding:0;left:1vw}
.hud-minimap path{stroke:#fff9;stroke-width:3.6}
.hud-minimap polygon{fill:#ff5623}
.hud-minimap circle{stroke:#131824;stroke-width:.6}
.speed-readout{font-size:clamp(48px,5vw,96px);line-height:.95}
.gear-badge{color:white;background:#ff4d1a;transform:skew(-10deg);border:0;min-width:1.3em;margin:0 0 14px 6px}
.gear-badge.shift-cue{background:white}
.rev-bar-wrap{height:10px;width:clamp(108px,10vw,180px);mask:repeating-linear-gradient(105deg,#000 0 6px,transparent 6px 8px);background:#ffffff59}
.hud>.control-hint{bottom:2vh;white-space:nowrap;background:#0b1120cb;color:white}
.countdown-hint{top:15%}
.hud-center-banner{top:23%}
.panel{overflow:auto;background:linear-gradient(135deg,#192435,#0b111c)}
@media(max-width:1050px){.gt-events{width:max(244px,29vw)}.gt-event svg:last-child{width:15px}.gt-top button{padding:9px 11px}.hud>.control-hint{max-width:42vw;white-space:normal;text-align:center}}
@media(max-aspect-ratio:107/100){
  .menu-screen{padding:4vh 5vw;justify-content:start;background:linear-gradient(#07101ed1,transparent 29%,transparent 40%,#050b16f7 72%)}
  .gt-top h1{width:60vw}.gt-top button span,.gt-car>div:first-child{display:none}
  .gt-events{position:absolute;bottom:15vh;left:6.5vw;width:86vw;gap:1vh}
  .menu-screen .gt-event{height:8vh;gap:4vw;padding:0 5vw}
  .gt-footer{position:absolute;left:4vw;right:4vw;bottom:4vh}
  .gt-footer strong{font-size:15px}.gt-track svg{width:38px}.gt-footer small{font-size:10px}
  .hud-top-left{left:10px;top:12px}.hud-top-right{right:10px;top:12px}
  .hud-big,.hud-time{font-size:18px}.hud-card{padding:8px}
  .hud-minimap{width:95px;bottom:5px}.hud-cluster{right:6px;bottom:8px}
  .hud>.control-hint{bottom:16%;max-width:90vw;width:90vw}
}
@media(max-height:520px){
  .menu-screen{padding:4vh 4vw}.gt-top button span{display:none}
  .menu-screen .gt-event{height:13vh;min-height:36px}.gt-event small{display:none}
  .gt-track svg{width:10vh}.hud-minimap{width:105px;height:84px}
  .countdown-hint{top:24%}.hud-cluster{transform:scale(.72);transform-origin:right bottom}
}
.rush-hud,.rush .hud-top-left,.rush .hud-top-right{display:none}
.rush .rush-hud{display:flex;justify-content:space-between;padding:1vh 0}
.rush-hud div,.race-cue,.race-goals,.rush-target{background:#09111feb;color:white;padding:12px 18px;letter-spacing:.04em;font-weight:800;text-transform:uppercase;font-size:clamp(12px,1.18vw,22px);font-variant-numeric:tabular-nums;white-space:pre}
.rush-hud div{font-size:clamp(13px,1.6vw,28px);border-left:4px solid #48ffcb;font-style:italic}
.race-cue{position:absolute;left:50%;transform:translateX(-50%) skew(-8deg);top:4vh;border-bottom:3px solid #ff5527}
.race-cue.brake,.rush-hud .urgent{background:#db3211}
.race-goals,.rush-target{text-align:center;font-size:13px;white-space:pre-wrap}
@media(min-aspect-ratio:107/100) and (max-width:800px){
  .gt-events{width:32vw}.gt-event svg:last-child{display:none}.gt-event strong{font-size:1.9vw}
  .gt-event small{font-size:1.5vw}.gt-top button span{display:none}
}
@media(min-aspect-ratio:107/100) and (max-width:620px){
  .gt-car>div:first-child,.gt-track svg{display:none}.gt-event small{display:none}
}
@media(max-width:950px){.race-cue{top:18%;font-size:11px;padding:8px;max-width:96vw;white-space:normal}.rush-hud div{padding:8px}.rush .hud{padding:12px}}
`;

// The solo sprint uses a one-lap race for validation and the solo car/camera layout.
// Only a new forward crossing accepted by updateDriverProgress can earn time.
const rushGates = [
  { s: 285, bonus: 23 },
  { s: 855, bonus: 23 },
  { s: 1330, bonus: 20 },
  { s: 1805, bonus: 23 },
  { s: 2375, bonus: 28 },
  { s: 0, bonus: 0 },
];

class CheckpointRush {
  active = false;
  passed = 0;
  private deadline = 18;
  private bonusUntil = 0;
  get recordKey() {
    return 'westline-rush-v1-' + this.version();
  }
  private readonly hud = document.createElement('div');
  private readonly overlay = document.createElement('div');
  private readonly clock: HTMLElement;
  private readonly next: HTMLElement;
  private readonly arches: THREE.Group[];

  constructor(
    private ui: HTMLElement,
    private track: TrackModel,
    art: CircuitArt,
    menu: () => void,
    retry: () => void,
    private version: () => string,
  ) {
    this.arches = rushGates.map(({ s, bonus }, i) => art.arch(track, s, i + 1, bonus));
    this.hud.className = 'rush-hud';
    this.hud.innerHTML = '<div></div><div></div>';
    this.clock = this.hud.lastElementChild as HTMLElement;
    this.next = this.hud.firstElementChild as HTMLElement;
    this.ui.querySelector('.hud')!.append(this.hud);
    this.overlay.className = 'overlay-backdrop';
    this.overlay.innerHTML = `<div class="panel">
      <div class="panel-header"><div class="panel-title"></div><div class="panel-tag">Checkpoint Rush</div></div>
      <div class="rush-score tabular"></div>
      <div class="rush-target">Gold ≤ 1:43   ·   Silver ≤ 1:57   ·   Bronze ≤ 2:15</div>
      <div class="btn-row"><button class="btn">Menu</button><button class="btn btn-primary">Retry</button></div>
    </div>`;
    const buttons = this.overlay.querySelectorAll('button');
    buttons[0].onclick = menu;
    buttons[1].onclick = retry;
    ui.append(this.overlay);
  }

  reset(active: boolean): void {
    this.active = active;
    this.passed = 0;
    this.deadline = 18;
    this.bonusUntil = 0;
    this.overlay.style.display = 'none';
    this.ui.classList.toggle('rush', active);
    this.arches.forEach((a, i) => (a.visible = active && i === 0));
  }

  tick(dp: DriverProgress, previous: number, gates: ReturnType<typeof buildGates>, clock: number): boolean {
    const goal = rushGates[this.passed];
    const elapsed = dp.finishTime ?? clock;
    if (elapsed > this.deadline + 1e-8) return this.finish(null);
    if (previous === dp.lastGateIndex || !dp.startedLap || gates[dp.lastGateIndex].s !== goal.s) return false;
    if (!goal.bonus && !dp.finished) return false;
    this.arches[this.passed].visible = false;
    this.passed++;
    this.deadline += goal.bonus;
    this.bonusUntil = clock + 1.6;
    if (this.passed === rushGates.length) return this.finish(elapsed);
    this.arches[this.passed].visible = true;
    return false;
  }

  updateHud(dp: DriverProgress, clock: number): void {
    const goal = rushGates[this.passed];
    if (!goal) return;
    const remaining = Math.max(0, this.deadline - clock);
    const distance = Math.ceil(this.track.wrapS(goal.s - dp.wrappedS));
    const earned = clock < this.bonusUntil ? '  +' + rushGates[this.passed - 1].bonus + ' s' : '';
    this.next.textContent =
      (dp.missedGateIndex !== null
        ? 'Hold R to recover'
        : (goal.bonus ? 'Gate ' + (this.passed + 1) + ' / 6' : 'Finish') + '   •   ' + distance + ' m') + earned;
    this.clock.textContent = remaining.toFixed(1) + ' s';
    this.clock.classList.toggle('urgent', remaining < 5);
  }

  private finish(time: number | null): true {
    let best: number | null = null;
    let record = false;
    try {
      const old = Number(localStorage.getItem(this.recordKey));
      if (Number.isFinite(old) && old > 0) best = old;
      if (time !== null && (best === null || time < best)) {
        localStorage.setItem(this.recordKey, String(time));
        record = true;
        best = time;
      }
    } catch {
      /* Private sessions can still run the challenge. */
    }
    this.overlay.style.display = 'flex';
    const medal = time === null ? 'Time up' : time <= 103 ? 'Gold' : time <= 117 ? 'Silver' : 'Bronze';
    this.overlay.querySelector('.panel-title')!.textContent = medal;
    this.overlay.querySelector('.rush-score')!.textContent =
      this.passed +
      ' / 6 gates   ·   ' +
      (time === null ? 'Clock expired' : formatTime(time)) +
      (record ? '   ·   New best' : best !== null ? '   ·   Best ' + formatTime(best) : '');
    return true;
  }

  dispose(): void {
    this.overlay.remove();
    this.hud.remove();
    this.ui.classList.remove('rush');
  }
}

// The host owns physics and timing. Each browser sends controls and renders snapshots.
class WiFiRace {
  private readonly panel = document.createElement('div');
  // Works seamlessly out-of-the-box via Vite dev/preview middleware + WebSocket (/race-ws & /race)!
  private readonly endpoint = '/race';
  private readonly wsUrl =
    (typeof location !== 'undefined' && location.protocol === 'https:' ? 'wss://' : 'ws://') +
    (typeof location !== 'undefined' ? location.host : '127.0.0.1:4173') +
    '/race-ws';
  private ws: WebSocket | null = null;
  private wsPendingResolve: ((pkt: RaceSnapshot & { error?: string }) => void) | null = null;
  private timer = 0;
  private generation = 0;
  private lastOK = 0;
  private pending: RaceAction = 'sync';
  private recover = false;
  private keys = idleInput();
  plan?: RaceCommand['plan'];
  sendPlan(t: Stint) {
    this.plan = { request: t.request, next: t.next, serial: ++this.planSerial };
  }
  private signature = '';
  private confirm = false;
  private reward = '';
  state?: RaceSnapshot;
  private received = 0;
  private interval = 33;
  private tags: HTMLElement[] = [];
  // Supabase Realtime state (used when isSupabaseConfigured() is true)
  private rtRoom: SupabaseRealtimeRoom | null = null;
  private rtPeerId = '';
  private rtPeers: RealtimeRoomPeer[] = [];
  private rtCode = '';
  private rtOwner = false;
  private rtPhase: RaceSnapshot['phase'] = 'lobby';
  private rtClock = 0;
  private rtCutoff = 0;
  private rtLastTick = 0;
  private rtCarry = 0;
  private rtLastBroadcast = 0;
  private rtTickTimer = 0;
  private rtCtrlTimer = 0;
  private rtMeta: { track: number; laps: number; night: boolean; day: boolean; rain: boolean } = {
    track: 0,
    laps: 1,
    night: false,
    day: false,
    rain: false,
  };
  private rtHostDrivers: {
    id: string;
    name: string;
    build: Build;
    retired: boolean;
    car: VehicleState;
    dp: DriverProgress;
    stint: Stint;
    input: Controls;
    last: number;
    resetAt: number;
    ack: number;
  }[] = [];
  private rtGates: ReturnType<typeof buildGates> = [];
  private rtTrack: TrackModel | null = null;
  get racing() {
    return this.state?.phase === 'running';
  }
  constructor(
    root: HTMLElement,
    private begin: (packet: RaceSnapshot) => void,
    private update: (packet: RaceSnapshot) => void,
    private back: () => void,
    private unlock: () => void,
    private night: () => boolean,
    private day: () => boolean,
    private rain: () => boolean,
    private garage: Garage,
  ) {
    this.panel.className = 'overlay-backdrop wifi';
    this.panel.onkeydown = (e) => {
      if (e.key === 'Escape' && !this.racing) this.leave();
    };
    this.panel.style.display = 'none';
    root.append(this.panel);
    for (let i = 0; i < roomCapacity; i++) {
      const tag = document.createElement('span');
      tag.className = 'racer-name';
      tag.hidden = true;
      root.querySelector('.hud')!.append(tag);
      this.tags.push(tag);
    }
    window.addEventListener('pagehide', this.onHide);
  }
  private onHide = () => {
    if (this.state || this.rtRoom || this.ws) this.leave();
  };
  private sendLeave(state: RaceSnapshot) {
    void fetch(this.endpoint, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'leave', code: state.code, key: state.key }),
    }).catch(() => {});
  }
  leave() {
    const packet = this.state;
    this.generation++;
    clearTimeout(this.timer);
    clearInterval(this.rtTickTimer);
    clearInterval(this.rtCtrlTimer);
    this.rtTickTimer = 0;
    this.rtCtrlTimer = 0;
    if (this.rtRoom) {
      this.rtRoom.leave();
      this.rtRoom = null;
    } else if (packet) {
      this.sendLeave(packet);
    }
    clearInterval(this.rtWatch);
    clearTimeout(this.rtElection);
    this.rtElection = 0;
    this.rtWatch = 0;
    this.rtConnected = [];
    this.rtBackup = null;
    this.rtLeader = '';
    this.rtHeat = 0;
    this.rtPeers = [];
    this.rtHostDrivers = [];
    this.rtPhase = 'lobby';
    this.rtCode = '';
    this.rtOwner = false;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this.wsPendingResolve = null;
    this.state = undefined;
    this.tags.forEach((t) => (t.hidden = true));
    this.panel.style.display = 'none';
    this.signature = '';
    this.confirm = false;
    this.recover = false;
    this.pending = 'sync';
    this.plan = undefined;
    this.keys = idleInput();
    this.back();
  }
  dispose() {
    this.leave();
    window.removeEventListener('pagehide', this.onHide);
    this.panel.remove();
  }
  private el<T extends HTMLElement = HTMLButtonElement>(selector: string) {
    return this.panel.querySelector<T>(selector)!;
  }
  chooseCar!: (done: () => void) => void;
  private local = false;
  open(code = '', message = '', local = false) {
    const canChoose =
      isSupabaseConfigured() &&
      (import.meta.env.DEV ||
        ['localhost', '127.0.0.1'].includes(location.hostname) ||
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname));
    this.local = local && canChoose;
    const cloud = isSupabaseConfigured() && !this.local;
    this.panel.style.display = 'flex';
    this.panel.innerHTML = `<form class="panel">
      <div class="panel-header"><div class="panel-title">${cloud ? 'Online race' : 'Wi-Fi race'}</div><div class="panel-tag">${cloud ? 'Global · 2 – 8 players' : '2 – 8 players'}</div></div>
      ${canChoose ? '<button class="btn" type="button" data-network>' + (cloud ? 'Use Wi-Fi only' : 'Use online rooms') + '</button>' : ''}
      <button class="btn" type="button" data-choose>Garage · ${models[this.garage.model].name} ›</button>
      <label>Driver name<input id="driver" required maxlength="16" autocomplete="off" placeholder="Your name"></label>
      <div class="room-option"><label>Race distance<select id="distance"><option value="1">1 lap</option><option value="2">2 laps</option><option value="3">3 laps</option></select></label>
      <button class="btn btn-primary" type="submit" value="create">Create room</button></div>
      <div class="room-option"><label>Room code<input id="code" maxlength="5" placeholder="ABCDE" autocomplete="off"></label>
      <button class="btn" type="submit" value="join">Join room</button></div>
      <div class="network-note" role="status"></div><button class="btn" type="button" data-back>Back</button>
    </form>`;
    const name = this.el<HTMLInputElement>('#driver'),
      field = this.el<HTMLInputElement>('#code');
    try {
      name.value = localStorage.getItem('westline-name') || '';
    } catch {}
    if (canChoose)
      this.el('[data-network]').onclick = () => {
        const driver = name.value;
        this.open('', '', cloud);
        this.el<HTMLInputElement>('#driver').value = driver;
      };
    this.el('[data-choose]').onclick = () => {
      this.panel.style.display = 'none';
      this.chooseCar(() => {
        this.el('[data-choose]').textContent = 'Garage · ' + models[this.garage.model].name + ' ›';
        this.panel.style.display = 'flex';
      });
    };
    field.value = code;
    if (code)
      this.el<HTMLFormElement>('form').insertBefore(
        this.el('[value=join]').parentElement!,
        this.el('[value=create]').parentElement,
      );
    this.el('.network-note').textContent =
      message ||
      (code ? '' : 'Host track · ' + circuits[this.garage.track].name + '. ') +
        (cloud
          ? 'Create a room and share the invite link with friends anywhere. Automatic transmission for everyone.'
          : 'Connect to the same Wi-Fi. One player creates a room and shares the invite link. Automatic transmission for everyone.');
    this.el('[data-back]').onclick = () => this.leave();
    this.el('form').onsubmit = (e) => {
      e.preventDefault();
      const op = (e.submitter as HTMLButtonElement)?.value === 'join' ? 'join' : 'create';
      if (op === 'join' && !/^[a-f0-9]{5}$/i.test(field.value.trim())) {
        this.el('.network-note').textContent = 'Enter the five-character code shown by the host.';
        return;
      }
      this.unlock();
      try {
        localStorage.setItem('westline-name', name.value);
      } catch {}
      this.panel.querySelectorAll('button[type=submit]').forEach((b) => b.setAttribute('disabled', ''));
      this.el('.network-note').textContent = 'Connecting…';
      const cmd: RaceCommand = {
        op,
        name: name.value,
        code: field.value.toUpperCase().trim(),
        laps: Number(this.el<HTMLSelectElement>('#distance').value),
        night: this.night(),
        day: this.day(),
        rain: this.rain(),
        track: this.garage.track,
        build: this.garage.car,
      };
      if (cloud) {
        void this.joinRealtime(++this.generation, cmd);
      } else {
        void this.exchange(++this.generation, cmd);
      }
    };
  }
  // Presence describes connections, not seats. Only the current host admits drivers.
  // Keep the accepted grid frozen until a rematch so a retirement never renumbers a car.
  private rtConnected: RealtimeRoomPeer[] = [];
  private rtLeader = '';
  private rtHeat = 0;
  private rtWatch = 0;
  private rtElection = 0;
  private rtLastSeen = 0;
  private rtBackup: { clock: number; cutoff: number; drivers: RaceSnapshot['drivers'] } | null = null;
  private planSerial = 0;

  private rejectRoom(message: string) {
    const code = this.rtCode;
    this.leave();
    this.open(code, message);
  }
  private presence(peers: RealtimeRoomPeer[]) {
    this.rtConnected = peers;
    if (!peers.some((p) => p.id === this.rtPeerId)) return;
    if (this.rtOwner) {
      this.refreshRoster();
      return;
    }
    if (!this.rtLeader) return;
    if (peers.some((p) => p.id === this.rtLeader)) {
      clearTimeout(this.rtElection);
      this.rtElection = 0;
    } else if (!this.rtElection) {
      this.rtElection = window.setTimeout(() => {
        this.rtElection = 0;
        if (!this.rtRoom || this.rtOwner) return;
        const next = successor(this.rtPeers, this.rtConnected);
        if (!next) return;
        this.rtLeader = next;
        if (this.rtBackup) this.rtClock = this.rtBackup.clock;
        if (next === this.rtPeerId) this.promote();
      }, 900);
    }
  }
  private refreshRoster() {
    if (!this.rtOwner) return;
    if (this.rtPhase === 'lobby') {
      this.rtPeers = admitDrivers(this.rtPeerId, this.rtPeers, this.rtConnected);
      if (!this.rtPeers.length) return;
      this.state = this.buildLobbySnapshot();
      this.render(this.state);
    } else if (this.rtPhase === 'running') {
      const live = new Set(this.rtConnected.map((p) => p.id));
      for (const d of this.rtHostDrivers) if (!live.has(d.id)) d.retired = true;
    }
    this.announce();
  }
  private announce() {
    if (!this.rtRoom || !this.rtOwner || !this.rtPeers.length) return;
    // The periodic full state is also a recovery point for a missed start or lost host.
    // Between these packets send just the fields needed to draw a frame.
    const drivers =
      this.rtPhase === 'lobby'
        ? undefined
        : this.rtHostDrivers.map((d) => ({
            name: d.name,
            build: d.build,
            retired: d.retired,
            stint: d.stint,
            ack: d.ack,
            state: { ...d.car, config: undefined },
            progress: d.dp,
            resetAt: d.resetAt,
          }));
    this.rtRoom.send('roster', {
      host: this.rtLeader,
      heat: this.rtHeat,
      phase: this.rtPhase,
      meta: this.rtMeta,
      clock: this.rtClock,
      members: this.rtPeers,
      seen: this.rtConnected.map((p) => p.id),
      cutoff: this.rtCutoff,
      drivers,
    });
  }
  private promote() {
    this.rtOwner = true;
    clearInterval(this.rtCtrlTimer);
    this.rtCtrlTimer = 0;
    this.signature = '';
    if (this.rtPhase !== 'lobby') {
      const saved = this.rtBackup;
      if (!saved || !this.state)
        return this.rejectRoom('Host disconnected before race data arrived. Please rejoin.');
      const track = courses[this.rtMeta.track];
      this.rtTrack = track;
      this.rtGates = buildGates(track);
      this.rtClock = saved.clock;
      this.rtCutoff = saved.cutoff;
      this.rtHostDrivers = saved.drivers.map((d, i) => {
        const peer = this.rtPeers[i],
          build = cleanBuild(peer.build);
        const car = createVehicleState(specFor(build), 'lan' + i, peer.name, true, 0, 0, 0, 0, 0);
        Object.assign(car, d.state, { config: car.config });
        return {
          id: peer.id,
          build,
          name: peer.name,
          retired: d.retired,
          car,
          dp: d.progress as DriverProgress,
          stint: d.stint!,
          input: idleInput(),
          last: performance.now(),
          resetAt: d.resetAt ?? 0,
          ack: d.ack ?? 0,
        };
      });
      this.state.owner = true;
      if (this.rtPhase === 'running') {
        this.rtLastTick = performance.now();
        this.rtCarry = 0;
        this.rtLastBroadcast = 0;
        this.rtTickTimer = window.setInterval(() => this.tickRealtimeHost(), 16);
      } else this.render(this.state);
    }
    this.refreshRoster();
  }
  private acceptRoster(data: Record<string, unknown>) {
    if (
      this.rtOwner ||
      typeof data.host !== 'string' ||
      !Number.isInteger(data.heat) ||
      Number(data.heat) < this.rtHeat
    )
      return;
    if (this.rtLeader && data.host !== this.rtLeader) return;
    if (!this.rtConnected.some((p) => p.id === data.host)) return;
    const members = data.members as RealtimeRoomPeer[];
    if (
      !Array.isArray(members) ||
      !members.length ||
      members.length > roomCapacity ||
      members.some((p) => !p || typeof p.id !== 'string' || typeof p.name !== 'string') ||
      new Set(members.map((p) => p.id)).size !== members.length ||
      !members.some((p) => p.id === data.host)
    )
      return;
    const me = members.findIndex((p) => p.id === this.rtPeerId);
    if (me < 0) {
      if (Array.isArray(data.seen) && data.seen.includes(this.rtPeerId))
        this.rejectRoom(
          data.phase === 'lobby'
            ? 'Room full. Eight drivers maximum.'
            : 'Race in progress. Please wait for the rematch.',
        );
      return;
    }
    const meta = data.meta as typeof this.rtMeta;
    if (!meta || !courses[meta.track] || ![1, 2, 3].includes(meta.laps) || !Number.isFinite(data.clock)) return;
    const phase = data.phase;
    if (phase !== 'lobby' && phase !== 'running' && phase !== 'results') return;
    const drivers = data.drivers as RaceSnapshot['drivers'];
    if (
      phase !== 'lobby' &&
      (!Array.isArray(drivers) ||
        drivers.length !== members.length ||
        drivers.some((d) => !d?.state || !d.progress || !d.stint || !Number.isFinite(d.state.trackS)))
    )
      return;
    const changed = this.rtHeat !== data.heat || this.rtPhase !== phase;
    if (!changed && this.rtPhase !== 'lobby' && this.rtPeers.some((p, i) => p.id !== members[i]?.id)) return;
    this.rtLeader = data.host;
    this.rtLastSeen = performance.now();
    this.rtMeta = meta;
    this.rtPeers = members;
    this.rtHeat = Number(data.heat);
    if (phase === 'lobby') {
      if (this.rtPhase === 'running') this.back();
      this.rtPhase = 'lobby';
      this.rtClock = 0;
      this.rtBackup = null;
      clearInterval(this.rtCtrlTimer);
      this.state = this.buildLobbySnapshot();
      this.render(this.state);
      return;
    }
    this.rtBackup = { clock: Number(data.clock), cutoff: Number(data.cutoff), drivers };
    if (!changed) return;
    this.rtPhase = phase;
    this.rtClock = Number(data.clock);
    const packet: RaceSnapshot = {
      code: this.rtCode,
      url: location.origin + '/?room=' + this.rtCode,
      me,
      owner: false,
      key: this.rtPeerId,
      phase,
      clock: this.rtClock,
      ...meta,
      drivers: this.displayDrivers(drivers),
    };
    this.state = packet;
    if (phase === 'results') {
      this.finishRealtimeRace(packet);
      return;
    }
    this.panel.style.display = 'none';
    this.plan = undefined;
    this.recover = false;
    this.keys = idleInput();
    this.confirm = false;
    this.signature = '';
    this.reward = '';
    this.begin(packet);
    this.update(packet);
    this.received = performance.now();
    clearInterval(this.rtCtrlTimer);
    this.rtCtrlTimer = window.setInterval(() => {
      if (!this.rtRoom || this.rtPhase !== 'running' || this.rtOwner) return;
      this.rtRoom.send('ctrl', {
        host: this.rtLeader,
        heat: this.rtHeat,
        id: this.rtPeerId,
        controls: this.confirm || document.hidden ? { ...idleInput(), brake: 1 } : this.keys,
        plan: this.plan,
        recover: !this.confirm && this.recover,
      });
      this.recover = false;
    }, 50);
  }
  // Preserve client-local identity. The simulation host treats every network car as human.
  private displayDrivers(drivers: RaceSnapshot['drivers']) {
    return drivers.map((d) => {
      const state = { ...d.state },
        progress = { ...d.progress };
      delete state.isPlayer;
      delete state.config;
      delete progress.isPlayer;
      return { ...d, state, progress, stint: d.stint ? { ...d.stint } : undefined };
    });
  }

  private async joinRealtime(generation: number, cmd: RaceCommand) {
    const cleanName =
      String(cmd.name || '')
        .trim()
        .replace(/[^\p{L}\p{N} _.-]/gu, '')
        .slice(0, 16) || 'Racer';
    const isCreate = cmd.op === 'create';
    const code = isCreate ? peerIdentifier().slice(0, 5).toUpperCase() : String(cmd.code || '').toUpperCase();
    const peerId = peerIdentifier();
    this.rtPeerId = peerId;
    this.rtCode = code;
    this.rtOwner = isCreate;
    this.rtLeader = isCreate ? peerId : '';
    this.rtClock = 0;
    this.rtHeat = 0;
    this.rtBackup = null;
    this.rtLastSeen = performance.now();
    this.rtPhase = 'lobby';
    this.rtMeta = {
      track: validIndex(cmd.track, circuits.length),
      laps: cmd.laps === 2 || cmd.laps === 3 ? cmd.laps : 1,
      night: !!cmd.night,
      day: !cmd.night && !!cmd.day,
      rain: !!cmd.rain,
    };
    const myMeta: RealtimeRoomPeer = {
      id: peerId,
      name: cleanName,
      owner: isCreate,
      track: this.rtMeta.track,
      laps: this.rtMeta.laps,
      day: this.rtMeta.day,
      night: this.rtMeta.night,
      rain: this.rtMeta.rain,
      build: cleanBuild(cmd.build),
      joinedAt: Date.now(),
    };
    const room = new SupabaseRealtimeRoom(
      code,
      peerId,
      (peers) => {
        if (generation !== this.generation) return;
        this.presence(peers);
      },
      (ev, payload) => {
        if (generation !== this.generation) return;
        this.onRealtimeMessage(ev, payload);
      },
      () => {
        if (generation === this.generation) this.rejectRoom('Connection lost. Rejoin the room.');
      },
    );
    this.rtRoom = room;
    const ok = await room.join(myMeta).catch(() => false);
    if (generation !== this.generation) {
      room.leave();
      return;
    }
    if (!ok) {
      this.leave();
      this.open(cmd.code, 'Could not connect to Supabase Realtime. Please try again.');
      return;
    }
    this.rtLastSeen = performance.now();
    if (this.rtOwner && !this.rtPeers.length)
      this.presence([myMeta, ...this.rtConnected.filter((p) => p.id !== peerId)]);
    this.rtWatch = window.setInterval(() => {
      if (this.rtOwner) {
        this.announce();
        return;
      }
      if (performance.now() - this.rtLastSeen > 9000)
        this.rejectRoom(
          this.rtLeader ? 'Connection lost. Rejoin the room.' : 'Room not found. Check the five-character code.',
        );
    }, 750);
  }
  private buildLobbySnapshot(): RaceSnapshot {
    const me = this.rtPeers.findIndex((p) => p.id === this.rtPeerId);
    return {
      code: this.rtCode,
      url: location.origin + '/?room=' + this.rtCode,
      me,
      owner: this.rtOwner,
      key: this.rtPeerId,
      phase: this.rtPhase,
      clock: this.rtClock,
      track: this.rtMeta.track,
      laps: this.rtMeta.laps,
      night: this.rtMeta.night,
      day: this.rtMeta.day,
      rain: this.rtMeta.rain,
      drivers: this.rtPeers.map((p) => ({
        build: cleanBuild(p.build),
        name: p.name,
        retired: false,
      })),
    };
  }
  private compactDrivers(): RaceSnapshot['drivers'] {
    return this.rtHostDrivers.map(({ build, name, retired, car, dp, stint, ack }) => {
      const {
        x,
        y,
        z,
        yaw,
        visualPitch,
        visualRoll,
        roadPitch,
        roadRoll,
        steerAngle,
        wheelSpin,
        suspensionY,
        speed,
        gear,
        rpm,
        throttle,
        brake,
        brakeLightsOn,
        tunnelFactor,
        curbRumble,
        impactIntensity,
        trackS,
        trackD,
        primarySurface,
        totalSlipIntensity,
        absActive,
        tcActive,
        escActive,
        holdOnGrid,
      } = car;
      const {
        lap,
        startedLap,
        unwrappedProgress,
        finished,
        finishTime,
        bestLapTime,
        missedGateIndex,
        wrongWayActive,
      } = dp;
      return {
        build,
        name,
        retired,
        stint,
        ack,
        state: {
          slipstreamFactor: car.slipstreamFactor,
          drsOpen: car.drsOpen,
          ersCharge: car.ersCharge,
          ersDeploying: car.ersDeploying,
          brakeDiscTemp: car.brakeDiscTemp,
          vx: car.vx,
          vy: car.vy,
          worldVx: car.worldVx,
          worldVz: car.worldVz,
          x,
          y,
          z,
          yaw,
          visualPitch,
          visualRoll,
          roadPitch,
          roadRoll,
          steerAngle,
          wheelSpin,
          suspensionY,
          speed,
          gear,
          rpm,
          throttle,
          brake,
          brakeLightsOn,
          tunnelFactor,
          curbRumble,
          impactIntensity,
          trackS,
          trackD,
          primarySurface,
          totalSlipIntensity,
          absActive,
          tcActive,
          escActive,
          holdOnGrid,
        },
        progress: {
          lap,
          startedLap,
          unwrappedProgress,
          finished,
          finishTime,
          bestLapTime,
          missedGateIndex,
          wrongWayActive,
        },
      };
    });
  }
  private startRealtimeHost() {
    if (
      !this.rtRoom ||
      !this.rtOwner ||
      this.rtPeers.length < 2 ||
      this.rtPeers.length > roomCapacity ||
      this.rtPhase !== 'lobby' ||
      this.rtPeers[0].id !== this.rtPeerId
    )
      return;
    this.rtHeat++;
    this.plan = undefined;
    this.recover = false;
    this.keys = idleInput();
    const track = courses[this.rtMeta.track];
    const grid = raceGrid(track);
    this.rtTrack = track;
    this.rtGates = buildGates(track);
    this.rtClock = -4.5;
    this.rtCutoff = this.rtMeta.laps * 300;
    this.rtPhase = 'running';
    this.rtLastTick = performance.now();
    this.rtCarry = 0;
    this.rtLastBroadcast = 0;
    this.rtHostDrivers = this.rtPeers.map((p, i) => {
      const pos = grid[i];
      const build = cleanBuild(p.build);
      const car = createVehicleState(specFor(build), 'lan' + i, p.name, true, pos.x, pos.y, pos.z, pos.yaw, pos.s);
      car.holdOnGrid = true;
      return {
        id: p.id,
        name: p.name,
        build,
        retired: false,
        car,
        stint: newStint(car, this.rtMeta.rain),
        dp: createDriverProgress(
          car.id,
          p.name,
          gridColours[i].number,
          true,
          'quick_race',
          this.rtMeta.laps,
          pos,
          track,
        ),
        input: idleInput(),
        last: performance.now(),
        resetAt: 0,
        ack: 0,
      };
    });
    const drivers = this.compactDrivers();
    this.announce();
    const me = this.rtHostDrivers.findIndex((d) => d.id === this.rtPeerId);
    if (me < 0) return this.rejectRoom('Your seat is unavailable. Please rejoin.');
    const snap: RaceSnapshot = {
      code: this.rtCode,
      url: location.origin + '/?room=' + this.rtCode,
      me,
      owner: true,
      key: this.rtPeerId,
      phase: 'running',
      clock: this.rtClock,
      ...this.rtMeta,
      drivers,
    };
    this.state = snap;
    this.panel.style.display = 'none';
    this.confirm = false;
    this.signature = '';
    this.reward = '';
    this.begin(snap);
    this.received = performance.now();
    clearInterval(this.rtTickTimer);
    this.rtTickTimer = window.setInterval(() => this.tickRealtimeHost(), 16);
  }
  private tickRealtimeHost() {
    if (!this.rtRoom || !this.rtOwner || this.rtPhase !== 'running' || !this.rtTrack) return;
    const now = performance.now();
    const dt = 1 / 120;
    this.rtCarry += Math.min(0.1, (now - this.rtLastTick) / 1000);
    this.rtLastTick = now;
    const hostDrv = this.rtHostDrivers.find((d) => d.id === this.rtPeerId);
    if (hostDrv) {
      hostDrv.input = this.confirm || document.hidden ? { ...idleInput(), brake: 1 } : this.keys;
      hostDrv.last = now;
      if (this.plan && !hostDrv.stint.pit) {
        hostDrv.stint.next = validIndex(this.plan.next, 4, hostDrv.stint.next);
        hostDrv.stint.request = this.plan.request === true;
        this.plan = undefined;
      }
      if (this.recover && !hostDrv.stint.pit && this.rtClock > hostDrv.resetAt && !hostDrv.dp.finished) {
        recoverVehicle(
          hostDrv.dp,
          hostDrv.car,
          this.rtHostDrivers.filter((d) => !d.retired).map((d) => d.car),
          this.rtTrack,
          this.rtGates,
        );
        hostDrv.resetAt = this.rtClock + 2;
        this.recover = false;
      }
    }
    const steps = Math.floor(this.rtCarry / dt);
    this.rtCarry -= steps * dt;
    for (let s = 0; s < steps; s++) {
      this.rtClock += dt;
      if (
        stepGrid(
          this.rtHostDrivers,
          this.rtTrack,
          this.rtGates,
          barriers[this.rtMeta.track],
          dt,
          this.rtClock,
          this.rtMeta.rain,
          now,
        )
      )
        this.rtCutoff = Math.min(this.rtCutoff, this.rtClock + 45);
      const activeCount = this.rtHostDrivers.filter((d) => !d.retired).length;
      if (
        this.rtClock >= this.rtCutoff ||
        this.rtHostDrivers.every((d) => d.retired || d.dp.finished) ||
        (activeCount <= 1 && this.rtHostDrivers.length > 1)
      ) {
        this.rtPhase = 'results';
        break;
      }
    }
    const drivers = this.compactDrivers();
    const me = this.rtHostDrivers.findIndex((d) => d.id === this.rtPeerId);
    if (me < 0) return this.rejectRoom('Your seat is unavailable. Please rejoin.');
    const snap: RaceSnapshot = {
      code: this.rtCode,
      url: location.origin + '/?room=' + this.rtCode,
      me,
      owner: true,
      key: this.rtPeerId,
      phase: this.rtPhase,
      clock: this.rtClock,
      ...this.rtMeta,
      drivers,
    };
    this.state = snap;
    if (this.rtPhase === 'results') {
      clearInterval(this.rtTickTimer);
      this.rtTickTimer = 0;
      this.announce();
      this.finishRealtimeRace(snap);
      return;
    }
    this.interval = Math.min(100, Math.max(16, now - this.received));
    this.received = now;
    this.update(snap);
    if (now - this.rtLastBroadcast >= 50) {
      this.rtLastBroadcast = now;
      this.rtRoom.send('snap', { host: this.rtLeader, heat: this.rtHeat, clock: this.rtClock, drivers });
    }
  }
  private finishRealtimeRace(packet: RaceSnapshot) {
    clearInterval(this.rtCtrlTimer);
    this.rtCtrlTimer = 0;
    const winner = packet.drivers
      .filter((p) => p.progress?.finishTime != null)
      .sort((a, b) => a.progress!.finishTime! - b.progress!.finishTime!)[0];
    if (winner === packet.drivers[packet.me]) this.reward = this.garage.win();
    this.back();
    this.confirm = false;
    this.signature = '';
    this.tags.forEach((t) => (t.hidden = true));
    this.render(packet);
  }
  private onRealtimeMessage(ev: string, payload: Record<string, unknown>) {
    if (ev === 'roster') {
      this.acceptRoster(payload);
      return;
    }
    if (payload.host !== this.rtLeader || payload.heat !== this.rtHeat) return;
    if (ev === 'ctrl' && this.rtOwner && this.rtPhase === 'running' && this.rtTrack) {
      const id = String(payload.id || '');
      const d = this.rtHostDrivers.find((x) => x.id === id);
      if (!d || d.retired || id === this.rtPeerId) return;
      d.last = performance.now();
      const v = payload.controls as Partial<Controls> | undefined;
      if (v) {
        const axis = (x: unknown, min = 0) =>
          typeof x === 'number' && Number.isFinite(x) ? Math.max(min, Math.min(x, 1)) : 0;
        d.input = {
          boost: v.boost === true,
          throttle: axis(v.throttle),
          brake: axis(v.brake),
          steer: axis(v.steer, -1),
          handbrake: axis(v.handbrake),
          shiftUp: false,
          shiftDown: false,
        };
      }
      const plan = payload.plan as RaceCommand['plan'];
      if (plan && Number.isSafeInteger(plan.serial) && plan.serial > d.ack) {
        d.ack = plan.serial;
        if (d.stint.pit) return;
        d.stint.next = validIndex(plan.next, 4, d.stint.next);
        d.stint.request = plan.request === true;
      }
      if (!d.stint.pit && payload.recover === true && this.rtClock > d.resetAt && !d.dp.finished) {
        recoverVehicle(
          d.dp,
          d.car,
          this.rtHostDrivers.filter((x) => !x.retired).map((x) => x.car),
          this.rtTrack,
          this.rtGates,
        );
        d.resetAt = this.rtClock + 2;
      }
      return;
    }
    if (ev === 'snap' && !this.rtOwner && this.rtPhase === 'running' && this.state) {
      const drivers = payload.drivers as RaceSnapshot['drivers'];
      if (
        !Array.isArray(drivers) ||
        drivers.length !== this.rtPeers.length ||
        !Number.isFinite(payload.clock) ||
        Number(payload.clock) < this.rtClock ||
        drivers.some((d) => !d?.state || !d.progress || !d.stint)
      )
        return;
      const now = performance.now();
      this.rtLastSeen = now;
      this.rtClock = Number(payload.clock);
      this.state.clock = this.rtClock;
      this.state.drivers = drivers;
      if (this.plan && drivers[this.state.me]?.ack === this.plan.serial) this.plan = undefined;
      this.interval = Math.min(120, Math.max(16, now - this.received));
      this.received = now;
      this.update(this.state);
    }
  }
  private async exchange(generation: number, cmd?: RaceCommand) {
    const old = this.state;
    if (!cmd && !old) return;
    const sent = performance.now();
    const request = cmd || {
      op: this.pending,
      controls: this.keys,
      plan: this.plan,
      recover: this.recover,
      code: old!.code,
      key: old!.key,
    };
    this.pending = 'sync';
    this.recover = false;
    const controller = new AbortController();
    const cancel = window.setTimeout(() => controller.abort(), 2400);
    let packet: RaceSnapshot & { error?: string };
    try {
      packet = await this.sendPacket(request, controller.signal);
    } catch {
      if (generation !== this.generation) return;
      if (old && performance.now() - this.lastOK < 6000) {
        this.timer = window.setTimeout(() => this.exchange(generation), 170);
        return;
      }
      this.leave();
      this.open(
        request.code,
        old
          ? 'Connection lost. Check Wi-Fi and rejoin.'
          : 'Room server unreachable. Start the game with "npm run dev" or "npm run preview".',
        this.local,
      );
      return;
    } finally {
      clearTimeout(cancel);
    }
    if (generation !== this.generation) {
      if (!old && packet.key) this.sendLeave(packet);
      return;
    }
    if (packet.error) {
      this.leave();
      this.open(request.code, packet.error, this.local);
      return;
    }
    this.lastOK = performance.now();
    this.state = packet;
    if (packet.phase !== 'running' || old?.phase !== 'running' || this.plan === request.plan)
      this.plan = undefined;
    if (packet.phase === 'running') {
      if (old?.phase !== 'running') {
        this.keys = idleInput();
        this.panel.style.display = 'none';
        this.confirm = false;
        this.signature = '';
        this.reward = '';
        this.begin(packet);
      }
      this.interval = Math.min(100, Math.max(16, this.lastOK - this.received));
      this.received = this.lastOK;
      this.update(packet);
    } else {
      if (old?.phase === 'running') {
        const winner = packet.drivers
          .filter((p) => p.progress?.finishTime != null)
          .sort((a, b) => a.progress!.finishTime! - b.progress!.finishTime!)[0];
        if (packet.phase === 'results' && winner === packet.drivers[packet.me]) this.reward = this.garage.win();
        this.back();
        this.confirm = false;
        this.tags.forEach((t) => (t.hidden = true));
      }
      this.render(packet);
    }
    const delay = packet.phase === 'running' ? Math.max(1, 32 - (performance.now() - sent)) : 350;
    this.timer = window.setTimeout(() => this.exchange(generation), delay);
  }
  private sendPacket(request: RaceCommand, signal: AbortSignal): Promise<RaceSnapshot & { error?: string }> {
    // Prefer persistent low-latency WebSocket (/race-ws); seamlessly fall back to HTTP POST (/race)
    if (typeof WebSocket !== 'undefined') {
      if (!this.ws || this.ws.readyState > WebSocket.OPEN) {
        try {
          this.ws = new WebSocket(this.wsUrl);
          const socket = this.ws;
          this.ws.onmessage = (ev) => {
            if (this.ws !== socket) return;
            const cb = this.wsPendingResolve;
            this.wsPendingResolve = null;
            if (cb) {
              try {
                cb(JSON.parse(String(ev.data)));
              } catch {}
            }
          };
          this.ws.onerror = () => {
            if (this.ws === socket) this.ws = null;
          };
        } catch {
          this.ws = null;
        }
      }
      if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.wsPendingResolve) {
        return new Promise((resolve, reject) => {
          const onAbort = () => {
            if (this.wsPendingResolve === receive) {
              this.wsPendingResolve = null;
              this.ws?.close();
              this.ws = null;
            }
            reject(new Error('timeout'));
          };
          signal.addEventListener('abort', onAbort, { once: true });
          const receive = (pkt: RaceSnapshot & { error?: string }) => {
            signal.removeEventListener('abort', onAbort);
            resolve(pkt);
          };
          this.wsPendingResolve = receive;
          this.ws!.send(JSON.stringify(request));
        });
      }
    }
    return fetch(this.endpoint, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    }).then((res) => {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  }
  private render(packet: RaceSnapshot) {
    const results = packet.phase === 'results';
    const signature = JSON.stringify([
      packet.code,
      packet.me,
      packet.track,
      packet.laps,
      packet.rain,
      results,
      packet.owner,
      packet.drivers.map((p) => [p.name, p.retired]),
    ]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.panel.style.display = 'flex';
    this.panel.innerHTML = `<div class="panel">
      <div class="panel-header"><div class="panel-title">${results ? 'Race results' : 'Room ' + packet.code}</div>
      <div class="panel-tag">${circuits[packet.track].name} · ${packet.laps} lap${packet.laps > 1 ? 's' : ''} · ${packet.night ? 'Night' : packet.day ? 'Day' : 'Sunset'} · ${packet.rain ? 'Rain' : 'Dry'}</div></div>
      ${results ? '' : `<label>${this.rtRoom ? 'Share this link with friends anywhere' : 'Share with friends on this Wi-Fi'}<span class="link-row"><input class="invite" readonly><button type="button" data-copy>Copy</button></span></label>`}
      <div class="drivers" data-count="${packet.drivers.length}"></div><div class="network-note"></div>
      <div class="btn-row"><button class="btn" data-back>Leave</button>
      ${packet.owner ? '<button class="btn btn-primary" data-go>' + (results ? 'Rematch lobby' : 'Start race') + '</button>' : ''}</div>
    </div>`;
    if (!results) {
      const link = this.el<HTMLInputElement>('.invite');
      link.value = packet.url;
      const copy = this.el('[data-copy]');
      link.onclick = () => link.select();
      copy.onclick = async () => {
        link.select();
        let ok = false;
        try {
          if (navigator.clipboard) {
            await navigator.clipboard.writeText(packet.url);
            ok = true;
          } else ok = document.execCommand('copy');
        } catch {}
        copy.textContent = ok ? 'Copied' : 'Select link';
        if (!ok) link.select();
      };
    }
    const order = packet.drivers.map((p, i) => ({ ...p, i }));
    const walkover =
      results && order.filter((p) => !p.retired).length === 1 && !order.some((p) => p.progress?.finished);
    if (results)
      order.sort((a, b) =>
        walkover
          ? Number(a.retired) - Number(b.retired)
          : (a.progress?.finishTime ?? Infinity) - (b.progress?.finishTime ?? Infinity),
      );
    for (const [index, p] of order.entries()) {
      const row = document.createElement('div');
      row.className = 'driver-row';
      const timing =
        walkover && !p.retired
          ? 'Win by default'
          : results
            ? p.progress?.finishTime != null
              ? formatTime(p.progress.finishTime)
              : 'DNF'
            : models[p.build.model].name;
      row.textContent =
        (results ? 'P' + (index + 1) : '#' + gridColours[p.i].number) +
        '    ' +
        p.name +
        (p.i === packet.me ? '  (you)' : '');
      const time = document.createElement('b');
      time.textContent = timing;
      row.append(time);
      this.el('.drivers').append(row);
    }
    this.el('.network-note').textContent =
      results && this.reward
        ? this.reward
        : !this.rtRoom && packet.url.includes('127.0.0.1')
          ? 'No Wi-Fi address. Connect the host to Wi-Fi and restart it.'
          : walkover
            ? 'All other drivers left. Return to the lobby to invite them back.'
            : packet.owner
              ? results
                ? 'Return to the lobby to race again.'
                : packet.drivers.length < 2
                  ? 'Waiting for another driver…'
                  : 'Everyone is ready. The lights will count down together.'
              : 'Waiting for the host…';
    this.el('[data-back]').onclick = () => this.leave();
    if (packet.owner) {
      const go = this.el('[data-go]');
      go.disabled = !results && packet.drivers.length < 2;
      go.onclick = () => {
        if (this.rtRoom) {
          if (results) {
            this.rtPhase = 'lobby';
            this.rtClock = 0;
            this.signature = '';
            this.rtHeat++;
            this.rtBackup = null;
            this.plan = undefined;
            this.keys = idleInput();
            this.rtHostDrivers = [];
            this.refreshRoster();
          } else {
            go.disabled = true;
            this.startRealtimeHost();
          }
          return;
        }
        this.pending = results ? 'reset' : 'start';
        go.disabled = true;
      };
    }
  }
  pause() {
    this.confirm = !this.confirm;
    if (!this.confirm) {
      this.panel.style.display = 'none';
      return;
    }
    this.panel.style.display = 'flex';
    this.panel.innerHTML =
      '<div class="panel"><div class="panel-title">Leave race?</div><p>The race continues while this menu is open. Your brakes are on.</p><div class="btn-row"><button class="btn">Keep driving</button><button class="btn btn-primary">Leave race</button></div></div>';
    this.el('.btn').onclick = () => this.pause();
    this.el('.btn-primary').onclick = () => this.leave();
  }
  drive(controls: Controls, recover: boolean) {
    this.keys = this.confirm || document.hidden ? { ...idleInput(), brake: 1 } : controls;
    if (!this.confirm && recover) this.recover = true;
    return Math.min(1, (performance.now() - this.received) / this.interval);
  }
  labels(camera: THREE.Camera, cars: VehicleState[]) {
    const state = this.state!;
    camera.updateMatrixWorld();
    const placed: { x: number; y: number; half: number }[] = [];
    const order = cars
      .map((c, i) => ({ i, d: (c.x - camera.position.x) ** 2 + (c.z - camera.position.z) ** 2 }))
      .sort((a, b) => a.d - b.d);
    order.forEach(({ i }) => {
      const p = state.drivers[i];
      const t = this.tags[i],
        c = cars[i];
      const v = new THREE.Vector3(c.x, c.y + 1.82, c.z);
      t.hidden = i === state.me || p.retired || !!p.progress?.finished || v.distanceTo(camera.position) > 90;
      if (t.hidden) return;
      v.project(camera);
      t.hidden = Math.abs(v.z) > 1 || Math.abs(v.x) > 0.96 || Math.abs(v.y) > 0.85;
      if (t.hidden) return;
      const half = Math.min(79, 15 + p.name.length * 4.6);
      const x = THREE.MathUtils.clamp((0.5 + 0.5 * v.x) * innerWidth, half, innerWidth - half);
      let y = (0.5 - 0.5 * v.y) * innerHeight;
      while (placed.some((a) => Math.abs(x - a.x) < half + a.half && Math.abs(y - a.y) < 26)) y -= 27;
      if (y < innerHeight * 0.19) {
        t.hidden = true;
        return;
      }
      placed.push({ x, y, half });
      t.style.left = x + 'px';
      t.style.top = y + 'px';
      t.textContent = p.name;
    });
  }
}

const layout = `/* Event navigation, score overlays and touch driving */
.gt-top h1{width:min(37vw,58vh,540px)}
.menu-screen{padding:5vh 4.5vw 4vh;background:linear-gradient(90deg,#030817ea,#060b1c6b 27%,transparent 56%),linear-gradient(0deg,#020716e0,transparent 30%,transparent 70%,#02071972)}
.gt-events{width:clamp(265px,26vw,425px);gap:clamp(4px,1vh,11px)}
.menu-screen .gt-event{height:clamp(38px,9.3vh,98px);padding:0 1.4vw;gap:1.3vw;background:linear-gradient(115deg,#0b1328f5,#10192dc9);border-left:3px solid #ffffff36}
.menu-screen .gt-event:first-child{border-left-color:#ffbc82}
.menu-screen .gt-event[data-action=wifi]{background:linear-gradient(115deg,#103c53f2,#0f243be8);border-left-color:#55ffea}
.gt-event[data-action=wifi] svg,.gt-event[data-action=wifi] small{color:#71ffed}
.menu-screen .gt-event:hover{background-color:#437497}
.gt-top nav{align-items:stretch}
.light-picker{display:flex;gap:0;background:#080d1cbe;padding:3px}
.menu-screen .light-picker button{padding:0 12px;background:transparent;color:#c2d2e1;backdrop-filter:none;font-size:11px}
.menu-screen .light-picker button[aria-pressed=true]{background:#ffffff21;color:white;box-shadow:inset 0 -2px #ff5429}
.menu-screen .light-picker button:hover{background:#fff3}
.gt-event strong{font-size:clamp(14px,1.3vw,21px)}
.gt-event small{font-size:clamp(11px,.91vw,15px)}
.gt-event svg:last-child{width:16px}
.menu-screen button:focus-visible{outline:2px solid white;outline-offset:3px}
.drift .hud-top-left,.knockout .hud-top-left .neutral,.drift .hud-top-right,.knockout .hud-top-right{display:none}
.objective{position:absolute;right:22px;top:20px;padding:13px 18px;background:#041120e8;border-left:4px solid #49e8ff;font-size:clamp(13px,1.55vw,23px);font-weight:900;font-style:italic;text-transform:uppercase;font-variant-numeric:tabular-nums}
.objective.danger{background:#b81810;border-color:#ff9732}
.touch-mode .hud>.control-hint,.touch-mode .countdown-hint .control-hint{display:none!important}
.touch-controls>div{position:absolute;display:flex;gap:8px;bottom:4%;left:3%;pointer-events:auto;touch-action:none}
.touch-controls>div:nth-child(2){left:auto;right:3%}
.touch-controls>div:nth-child(3){bottom:auto;top:22%;right:3%;left:auto}
.touch-controls>div:last-child{bottom:auto;top:22%}
.touch-controls button{height:clamp(48px,11vh,76px);min-width:clamp(49px,7vw,85px);border:1px solid #ffffff66;background:#0b1226ae;color:white;font-weight:850;font-size:clamp(12px,1.4vw,16px);border-radius:10px;padding:0 6px;text-transform:uppercase;touch-action:none;user-select:none;-webkit-touch-callout:none}
.touch-controls>div:first-child button{font-size:23px}
.touch-controls>div:nth-child(n+3) button{height:36px;font-size:12px;min-width:38px}
.touch-controls button[data-touch=KeyW]{background:#128474cc}
.touch-controls button[data-touch=KeyS]{background:#c73c24cc}
.touch-controls button.held{background:#fff;color:#081527}
.touch-mode .hud-cluster,.touch-mode .hud-minimap{bottom:calc(5% + clamp(48px,11vh,76px));transform:scale(.76)}
.touch-mode .hud-cluster{transform-origin:right bottom;right:3%}
.touch-mode .hud-minimap{transform-origin:left bottom;left:2%}
@media(max-width:1100px){.gt-top button span{display:none}.gt-top h1{width:40vw}.menu-screen .gt-event{gap:12px}.gt-events{width:max(238px,28vw)}}
@media(max-width:870px) and (min-aspect-ratio:107/100){
.gt-events{width:29vw}.menu-screen .gt-event{padding:0 10px;gap:8px}.gt-event strong{font-size:1.65vw}.gt-event small{font-size:1.3vw}.gt-event svg:last-child{display:none}.gt-event svg:first-child{width:2.5vw}.gt-top nav{gap:4px}.menu-screen .light-picker button{font-size:10px;padding:0 7px}
}
@media(max-aspect-ratio:107/100){
.menu-screen{padding:3vh 5vw;background:linear-gradient(#04081caa,transparent 20%,transparent 39%,#03091bfa 68%)}
.gt-top h1{width:57vw}.gt-top nav{gap:6px}
.light-picker{position:absolute;top:10vh;left:5vw;height:32px}
.gt-events{grid-template-columns:repeat(2,minmax(0,1fr));width:90vw;left:4.5vw;bottom:13.5vh;gap:1vh 2vw}
.menu-screen .gt-event{height:9.8vh;padding:0 2vw;gap:1.6vw;transform:skew(-4deg)}
.gt-event>*{transform:skew(4deg)}.gt-event svg:last-child{display:none}
.gt-event strong{white-space:normal;font-size:clamp(12px,2.75vw,18px)}
.gt-event small{font-size:clamp(10px,2vw,14px);white-space:normal;letter-spacing:0;line-height:1.2}
.gt-event svg:first-child{width:clamp(17px,4vw,29px)}
.gt-footer{bottom:3vh}.gt-top button{padding:9px}
}
@media(max-height:570px){
.menu-screen{padding:3vh 4vw}.gt-track svg{height:8vh;width:8vh}.gt-top h1{width:min(37vw,68vh)}
.gt-events{gap:1.2vh}.menu-screen .gt-event{height:9.8vh;min-height:26px}.gt-event small{display:none}
.gt-footer strong{font-size:15px}.gt-footer small{font-size:10px}.gt-top nav button{padding:6px 8px}
.touch-mode .hud-top-left,.touch-mode .hud-top-right{top:8px}.touch-mode .hud-card{padding:5px 9px}.touch-mode .hud-big,.touch-mode .hud-time{font-size:18px}
.touch-controls>div:nth-child(n+3){top:21%}
.touch-mode .race-cue{top:3%;font-size:10px;padding:6px 8px;max-width:37vw;text-align:center}
.touch-mode .hud-minimap{height:80px;width:95px}.touch-mode .hud-cluster{transform:scale(.64)}
.touch-mode .objective{font-size:12px;top:8px;padding:7px}
}
@media(max-width:540px){.wifi .panel{padding:17px;gap:13px}.wifi .panel-title{font-size:21px}.wifi .panel-tag{font-size:10px}.wifi .invite{font-size:12px}.hud>.race-cue{top:12%}.touch-controls>div{gap:5px}.touch-controls button{min-width:43px;font-size:11px}.objective{right:10px;top:12px;padding:8px}.touch-controls>div:nth-child(n+3){top:20%}}
.touch-mode:not(.manual) .touch-controls>div:last-child{display:none}
.link-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px}
.link-row button{background:#10424a;color:#80fff3;border:1px solid #21afa0;padding:5px 12px;font-weight:700;cursor:pointer}
@media(max-height:500px){
.wifi .panel{gap:10px;padding:12px 20px}
.wifi .panel-title{font-size:19px}.wifi .panel-header{padding-bottom:6px}
.wifi input,.wifi select{padding:7px}.wifi .btn{min-height:33px;padding:7px}
.wifi .network-note{font-size:12px}
}
`;

const extraStyle = `
.wifi{z-index:20}
.wifi .drivers{flex-shrink:0}
.wifi .drivers .driver-row{font-size:clamp(12px,1.9vh,15px);padding:clamp(6px,1.2vh,12px) 0}
.wifi .drivers .driver-row b{white-space:nowrap}
.wifi .panel:has(.drivers){gap:12px;max-height:96dvh}
.wifi .panel:has(.drivers) .btn-row{flex:none}
.wifi .drivers:before{content:attr(data-count) ' / 8 DRIVERS';display:block;font-size:11px;letter-spacing:.15em;color:#79e6db;margin-bottom:6px}
.wifi .panel{width:min(520px,95vw);gap:14px;overflow-y:auto}.wifi form.panel>*{flex-shrink:0}
.wifi label,.network-note{display:grid;gap:7px;color:#c5d3e2;font-size:14px;line-height:1.5}
.wifi input,.wifi select{width:100%;min-width:0;border:1px solid #405066;background:#070c16;padding:12px;color:white;font-size:16px;border-radius:3px;user-select:text}
.wifi .invite{font:600 14px monospace;color:#5fffe4}
.wifi #code{text-transform:uppercase;letter-spacing:.14em}
.wifi .btn{justify-content:center;text-align:center;font-size:13px;width:100%;padding:14px 7px;min-height:46px}
.wifi .btn:disabled{opacity:.45;cursor:default}
.room-option{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;align-items:end}
.driver-row{display:flex;justify-content:space-between;border-bottom:1px solid #ffffff23;padding:11px 0;white-space:pre;font-weight:bold}
.driver-row b{color:#5fffe4}
.racer-name{white-space:nowrap;max-width:152px;overflow:hidden;text-overflow:ellipsis;position:absolute;transform:translate(-50%,-100%);background:#090f21dc;padding:4px 10px;font-weight:800;font-size:12px;border-bottom:2px solid coral}
`;

// Same-file LAN host. From the project root run "npx vite-node src/main.ts".
// Only the in-memory production build and the race endpoint are served on the LAN.
const racePort = 5174;
type Controls = ReturnType<InputManager['poll']>['vehicle'];
const idleInput = (): Controls => ({
  throttle: 0,
  steer: 0,
  brake: 0,
  handbrake: 0,
  shiftUp: false,
  shiftDown: false,
});
type RaceAction = 'create' | 'join' | 'start' | 'sync' | 'leave' | 'reset';
interface RaceCommand {
  track?: number;
  build?: Build;
  op: RaceAction;
  name?: string;
  code?: string;
  key?: string;
  laps?: number;
  controls?: Controls;
  recover?: boolean;
  night?: boolean;
  day?: boolean;
  rain?: boolean;
  plan?: { next: number; request: boolean; serial: number };
}
interface RaceSnapshot {
  track: number;
  code: string;
  url: string;
  me: number;
  owner: boolean;
  key: string;
  phase: 'lobby' | 'running' | 'results';
  clock: number;
  laps: number;
  night: boolean;
  day: boolean;
  rain: boolean;
  drivers: {
    build: Build;
    name: string;
    retired: boolean;
    state?: Partial<VehicleState>;
    ack?: number;
    resetAt?: number;
    progress?: Partial<DriverProgress>;
    stint?: Stint;
  }[];
}
interface LanRacer {
  build: Build;
  key: string;
  name: string;
  last: number;
  input: Controls;
  retired: boolean;
  car?: VehicleState;
  dp?: DriverProgress;
  stint?: Stint;
  resetAt: number;
}
interface LanRoom {
  track: number;
  code: string;
  clock: number;
  laps: number;
  phase: RaceSnapshot['phase'];
  players: LanRacer[];
  owner: LanRacer;
  night: boolean;
  day: boolean;
  rain: boolean;
  cutoff: number;
}
interface LocalRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  setEncoding(name: string): void;
  on(event: string, callback: (chunk: string) => void): void;
}
interface LocalReply {
  statusCode: number;
  setHeader(key: string, value: string): void;
  end(content?: string | Uint8Array): void;
}
async function hostRaces() {
  const load = (id: string) => import(/* @vite-ignore */ id);
  const [http, os, vite] = await Promise.all(['node:http', 'node:os', 'vite'].map(load));
  const networks: Record<string, { family: string; address: string }[]> = os.networkInterfaces();
  const addresses = Object.entries(networks)
    .filter(([device]) => /^(en\d+|eth\d+|wl\w+|Wi-Fi|Ethernet|enp\w+)/i.test(device))
    .flatMap(([, addresses]) => addresses)
    .filter((i) => i.family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address))
    .map((i) => i.address);
  const urls = ['127.0.0.1', ...new Set(addresses)].map((addr) => 'http://' + addr + ':' + racePort);
  const artifacts = new Map<string, string | Uint8Array>();
  const build = await vite.build({ logLevel: 'error', build: { write: false } });
  for (const item of build.output)
    artifacts.set('/' + item.fileName, item.type === 'asset' ? item.source : item.code);
  const rooms = new Map<string, LanRoom>();
  const worlds = courses.map((track) => ({ track, gates: buildGates(track), grid: raceGrid(track) }));
  const dt = 1 / 120;
  function start(room: LanRoom) {
    const { track, grid } = worlds[room.track];
    room.clock = -4.5;
    room.phase = 'running';
    room.cutoff = room.laps * 300;
    room.players.forEach((p, i) => {
      const pos = grid[i];
      p.car = createVehicleState(specFor(p.build), 'lan' + i, p.name, true, pos.x, pos.y, pos.z, pos.yaw, pos.s);
      p.car.holdOnGrid = true;
      p.stint = newStint(p.car, room.rain);
      p.dp = createDriverProgress(
        p.car.id,
        p.name,
        gridColours[i].number,
        true,
        'quick_race',
        room.laps,
        pos,
        track,
      );
      p.input = idleInput();
      p.resetAt = 0;
    });
  }
  function tick(room: LanRoom, now: number) {
    const { track, gates } = worlds[room.track];
    room.clock += dt;
    if (stepGrid(room.players, track, gates, barriers[room.track], dt, room.clock, room.rain, now))
      room.cutoff = Math.min(room.cutoff, room.clock + 45);
    if (room.clock >= room.cutoff || room.players.every((p) => p.retired || p.dp!.finished)) {
      room.phase = 'results';
    }
  }
  function remove(room: LanRoom, p: LanRacer) {
    if (room.phase === 'lobby') room.players = room.players.filter((other) => other !== p);
    else p.retired = true;
    const next = room.players.find((other) => !other.retired);
    if (!next) rooms.delete(room.code);
    else {
      if (room.owner === p) room.owner = next;
      if (room.phase === 'running' && room.players.filter((d) => !d.retired).length === 1) room.phase = 'results';
    }
  }
  let last = performance.now(),
    carry = 0;
  setInterval(() => {
    const now = performance.now();
    carry += Math.min(0.25, (now - last) / 1000);
    last = now;
    const steps = Math.floor(carry / dt);
    carry -= steps * dt;
    for (const room of rooms.values()) {
      for (const p of room.players) if (!p.retired && now - p.last > 12000) remove(room, p);
      for (let i = 0; i < steps && room.phase === 'running'; i++) tick(room, now);
    }
  }, 8);
  function respond(cmd: RaceCommand, base: string): RaceSnapshot | { error: string } | { left: true } {
    let room = rooms.get(cmd.code || '');
    let player = room?.players.find((p) => !p.retired && p.key === cmd.key);
    const now = performance.now();
    if (cmd.op === 'create' || cmd.op === 'join') {
      const name = String(cmd.name || '')
        .trim()
        .replace(/[^\p{L}\p{N} _.-]/gu, '')
        .slice(0, 16);
      if (!name) return { error: 'Enter a driver name using letters or numbers.' };
      player = {
        build: cleanBuild(cmd.build),
        key: crypto.randomUUID(),
        name,
        retired: false,
        input: idleInput(),
        last: now,
        resetAt: 0,
      };
      if (cmd.op === 'create') {
        if (rooms.size >= 12) return { error: 'All rooms are in use.' };
        let code = '';
        do {
          code = crypto.randomUUID().slice(0, 5).toUpperCase();
        } while (rooms.has(code));
        room = {
          code,
          players: [],
          owner: player,
          clock: 0,
          phase: 'lobby',
          laps: cmd.laps === 2 || cmd.laps === 3 ? cmd.laps : 1,
          night: !!cmd.night,
          day: !cmd.night && !!cmd.day,
          rain: !!cmd.rain,
          track: validIndex(cmd.track, circuits.length),
          cutoff: 0,
        };
        rooms.set(code, room);
      }
      if (!room) return { error: 'Room not found. Check the five-character code.' };
      if (room.phase !== 'lobby') return { error: 'Race in progress. Wait for the next lobby.' };
      if (room.players.length >= roomCapacity) return { error: 'Room full. Eight drivers maximum.' };
      if (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase()))
        return { error: 'That driver name is taken.' };
      room.players.push(player);
    }
    if (!room || !player) return { error: 'Connection expired. Rejoin the room.' };
    player.last = now;
    if (cmd.op === 'leave') {
      remove(room, player);
      return { left: true };
    }
    if (cmd.op === 'start' && room.owner === player && room.phase === 'lobby' && room.players.length >= 2)
      start(room);
    if (cmd.op === 'reset' && room.owner === player && room.phase === 'results') {
      room.players = room.players.filter((p) => !p.retired);
      for (const p of room.players) {
        delete p.dp;
        delete p.car;
        delete p.stint;
      }
      room.phase = 'lobby';
      room.clock = 0;
    }
    if (room.phase === 'running' && cmd.controls) {
      const v = cmd.controls;
      const axis = (x: number, min = 0) => (Number.isFinite(x) ? Math.max(min, Math.min(x, 1)) : 0);
      player.input = {
        boost: v.boost === true,
        throttle: axis(v.throttle),
        brake: axis(v.brake),
        steer: axis(v.steer, -1),
        handbrake: axis(v.handbrake),
        shiftUp: false,
        shiftDown: false,
      };
      if (cmd.plan && player.stint && !player.stint.pit) {
        player.stint.next = validIndex(cmd.plan.next, 4, player.stint.next);
        player.stint.request = cmd.plan.request === true;
      }
      if (!player.stint?.pit && cmd.recover && room.clock > player.resetAt && !player.dp!.finished) {
        const { track, gates } = worlds[room.track];
        recoverVehicle(
          player.dp!,
          player.car!,
          room.players.filter((p) => !p.retired).map((p) => p.car!),
          track,
          gates,
        );
        player.resetAt = room.clock + 2;
      }
    }
    return {
      code: room.code,
      me: room.players.indexOf(player),
      key: player.key,
      owner: room.owner === player,
      phase: room.phase,
      clock: room.clock,
      laps: room.laps,
      night: room.night,
      day: room.day,
      rain: room.rain,
      track: room.track,
      url: base + '/?lan=1&room=' + room.code,
      drivers: room.players.map(({ build, name, retired, car, dp, stint }) => {
        if (!car || !dp) return { build, name, retired };
        const {
          x,
          y,
          z,
          yaw,
          visualPitch,
          visualRoll,
          roadPitch,
          roadRoll,
          steerAngle,
          wheelSpin,
          suspensionY,
          speed,
          gear,
          rpm,
          throttle,
          brake,
          brakeLightsOn,
          tunnelFactor,
          curbRumble,
          impactIntensity,
          trackS,
          trackD,
          primarySurface,
          totalSlipIntensity,
          absActive,
          tcActive,
          escActive,
          holdOnGrid,
        } = car;
        const {
          lap,
          startedLap,
          unwrappedProgress,
          finished,
          finishTime,
          bestLapTime,
          missedGateIndex,
          wrongWayActive,
        } = dp;
        return {
          build,
          name,
          retired,
          stint,
          state: {
            x,
            y,
            z,
            yaw,
            visualPitch,
            visualRoll,
            roadPitch,
            roadRoll,
            steerAngle,
            wheelSpin,
            suspensionY,
            speed,
            gear,
            rpm,
            throttle,
            brake,
            brakeLightsOn,
            tunnelFactor,
            curbRumble,
            impactIntensity,
            trackS,
            trackD,
            primarySurface,
            totalSlipIntensity,
            absActive,
            tcActive,
            escActive,
            holdOnGrid,
          },
          progress: {
            lap,
            startedLap,
            unwrappedProgress,
            finished,
            finishTime,
            bestLapTime,
            missedGateIndex,
            wrongWayActive,
          },
        };
      }),
    };
  }
  for (const base of urls) {
    const host = new URL(base).hostname;
    const server = http.createServer((req: LocalRequest, res: LocalReply) => {
      const origin = req.headers.origin;
      const dev = host === '127.0.0.1' && /^http:\/\/(127\.0\.0\.1|localhost):5173$/.test(origin);
      const fail = (code: number) => {
        res.statusCode = code;
        res.end();
      };
      if (req.headers.host !== new URL(base).host || (origin && origin !== base && !dev)) return fail(403);
      if (dev) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const path = req.url.split('?')[0];
      if (req.method === 'GET') {
        const file = artifacts.get(path === '/' ? '/index.html' : path);
        if (!file) return fail(404);
        res.setHeader(
          'Content-Type',
          path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html',
        );
        return res.end(file);
      }
      if (path !== '/race') return fail(404);
      if (req.method === 'OPTIONS') return res.end();
      if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return fail(400);
      req.setEncoding('utf8');
      let data = '';
      req.on('data', (chunk) => {
        if (data.length <= 2048) data += chunk;
      });
      req.on('end', () => {
        if (data.length > 2048) return fail(413);
        try {
          const packet = respond(JSON.parse(data), host === '127.0.0.1' ? urls[1] || base : base);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(packet, (_, v) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : v)));
        } catch {
          return fail(400);
        }
      });
    });
    server.on('error', (err: Error) => console.error('Cannot host on', base, err.message));
    server.listen(racePort, host, () => console.log('Westline GT  ' + base));
  }
  if (urls.length === 1) console.warn('No private LAN address. Connect to Wi-Fi and restart the host.');
}

if (typeof window === 'undefined') {
  await hostRaces();
} else {
  window.addEventListener('DOMContentLoaded', () => new WestlineApp());
}
