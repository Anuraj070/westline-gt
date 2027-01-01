import * as THREE from 'three';
import type { VehicleState } from '../physics/vehicle.ts';
import type { CarVisual } from './carModel.ts';
import type { TrackModel } from '../track/trackModel.ts';

const MAX_SKID_QUADS = 1400;

interface SkidAnchor {
  lx: number;
  ly: number;
  lz: number;
  rx: number;
  ry: number;
  rz: number;
  active: boolean;
}

/**
 * Manages visceral real-time race effects in 3 ultra-cheap draw calls:
 * 1. Persistent asphalt tyre skidmark ring-buffer mesh (1 draw call)
 * 2. Per-car glowing cherry-red carbon brake rotors + active Formula DRS rear-wing flap
 * 3. Exhaust downshift backfire flame flashes + slipstream aero-wake wisps
 */
export class RaceEffects {
  public readonly root = new THREE.Group();
  private readonly disposables: Array<{ dispose: () => void }> = [];

  // Skidmark ring buffer
  private readonly skidGeo: THREE.BufferGeometry;
  private readonly skidPos: Float32Array;
  private readonly skidCol: Float32Array;
  private readonly skidMesh: THREE.Mesh;
  private skidCursor = 0;
  private readonly anchors = new Map<string, [SkidAnchor, SkidAnchor]>();

  // Per-car cloned brake disc materials (for glowing thermal heat) & DRS wing flap refs
  private readonly discMats: THREE.MeshStandardMaterial[] = [];
  private readonly flameGroups: THREE.Group[] = [];

  // Slipstream aero-wake vapor streaks
  private readonly wakeGeo: THREE.BufferGeometry;
  private readonly wakePos: Float32Array;
  private readonly wakeLine: THREE.LineSegments;

  constructor() {
    // 1. Skidmark quad ring buffer
    const vCount = MAX_SKID_QUADS * 4;
    this.skidPos = new Float32Array(vCount * 3);
    this.skidCol = new Float32Array(vCount * 4);
    const indices = new Uint16Array(MAX_SKID_QUADS * 6);
    for (let i = 0; i < MAX_SKID_QUADS; i++) {
      const v = i * 4;
      const b = i * 6;
      indices[b] = v;
      indices[b + 1] = v + 1;
      indices[b + 2] = v + 2;
      indices[b + 3] = v + 1;
      indices[b + 4] = v + 3;
      indices[b + 5] = v + 2;
    }
    this.skidGeo = this.keep(new THREE.BufferGeometry());
    this.skidGeo.setAttribute('position', new THREE.BufferAttribute(this.skidPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.skidGeo.setAttribute('color', new THREE.BufferAttribute(this.skidCol, 4).setUsage(THREE.DynamicDrawUsage));
    this.skidGeo.setIndex(new THREE.BufferAttribute(indices, 1));

    const skidMat = this.keep(
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      }),
    );
    this.skidMesh = new THREE.Mesh(this.skidGeo, skidMat);
    this.skidMesh.frustumCulled = false;
    this.root.add(this.skidMesh);

    // 2. Slipstream aero-wake vapor lines (24 streaks = 48 vertices)
    this.wakePos = new Float32Array(24 * 2 * 3);
    this.wakeGeo = this.keep(new THREE.BufferGeometry());
    this.wakeGeo.setAttribute('position', new THREE.BufferAttribute(this.wakePos, 3).setUsage(THREE.DynamicDrawUsage));
    const wakeMat = this.keep(
      new THREE.LineBasicMaterial({
        color: '#d8f1ff',
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    );
    this.wakeLine = new THREE.LineSegments(this.wakeGeo, wakeMat);
    this.wakeLine.visible = false;
    this.wakeLine.frustumCulled = false;
    this.root.add(this.wakeLine);
  }

  private keep<T extends { dispose: () => void }>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  /**
   * Attaches per-car glowing brake-disc materials and twin/center exhaust flame meshes.
   */
  public bindCars(visuals: CarVisual[]): void {
    const outerCone = this.keep(new THREE.ConeGeometry(0.068, 0.42, 10));
    outerCone.rotateX(Math.PI / 2);
    outerCone.translate(0, 0, 0.21);
    const innerCone = this.keep(new THREE.ConeGeometry(0.038, 0.24, 8));
    innerCone.rotateX(Math.PI / 2);
    innerCone.translate(0, 0, 0.12);

    const outerMat = this.keep(
      new THREE.MeshBasicMaterial({
        color: '#ff6a14',
        transparent: true,
        opacity: 0.86,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const innerMat = this.keep(
      new THREE.MeshBasicMaterial({
        color: '#9ee8ff',
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    for (const vis of visuals) {
      // Dedicated glowing rotor material per car
      const discMat = this.keep(
        new THREE.MeshStandardMaterial({
          color: '#9aa0a6',
          roughness: 0.36,
          metalness: 0.86,
          emissive: new THREE.Color('#ff3305'),
          emissiveIntensity: 0,
        }),
      );
      for (const rotor of vis.wheelRotors) {
        const disc = rotor.children[3];
        if (disc instanceof THREE.Mesh) {
          disc.material = discMat;
        }
      }
      this.discMats.push(discMat);

      // Exhaust backfire flame group (2 plumes repositioned for road car vs single-seater)
      const fg = new THREE.Group();
      fg.visible = false;
      for (let p = 0; p < 2; p++) {
        const plume = new THREE.Group();
        plume.add(new THREE.Mesh(outerCone, outerMat), new THREE.Mesh(innerCone, innerMat));
        fg.add(plume);
      }
      vis.bodyTilt.add(fg);
      this.flameGroups.push(fg);
    }
  }

  public clearSkidmarks(): void {
    this.skidPos.fill(0);
    this.skidCol.fill(0);
    (this.skidGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.skidGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    this.skidCursor = 0;
    this.anchors.clear();
    this.wakeLine.visible = false;
  }

  public update(
    cars: VehicleState[],
    visuals: CarVisual[],
    playerCar: VehicleState,
    track: TrackModel,
    trackWetness: number,
    time: number,
    isQuickRace: boolean,
    playerSlotIndex: number,
  ): void {
    let skidDirty = false;
    let leadSlipCar: VehicleState | null = null;
    let bestTowGap = Infinity;

    for (let i = 0; i < cars.length; i++) {
      const car = cars[i];
      const visIdx = isQuickRace ? i : playerSlotIndex;
      const vis = visuals[visIdx];
      const discMat = this.discMats[visIdx];
      const fg = this.flameGroups[visIdx];

      if (!vis || !vis.root.visible) continue;

      // 1. Glowing cherry-red brake discs
      if (discMat) {
        const heat = Math.max(0, Math.min(1, car.brakeDiscTemp));
        discMat.emissiveIntensity = heat > 0.18 ? Math.pow((heat - 0.18) / 0.82, 1.75) * 3.8 : 0;
      }

      // 2. Exhaust backfire flame pops
      if (fg) {
        if (car.backfireTimer > 0.005) {
          fg.visible = true;
          const isFormula = car.config.id === 'aero-r1';
          const flicker = 0.72 + 0.45 * Math.abs(Math.sin(time * 95 + i * 7));
          const leftPlume = fg.children[0];
          const rightPlume = fg.children[1];
          if (isFormula) {
            leftPlume.position.set(0, 0.497, 2.09);
            leftPlume.scale.set(1.15, 1.15, flicker * 1.35);
            rightPlume.visible = false;
          } else {
            rightPlume.visible = true;
            leftPlume.position.set(-0.44, 0.34, 2.29);
            rightPlume.position.set(0.44, 0.34, 2.29);
            leftPlume.scale.set(1, 1, flicker);
            rightPlume.scale.set(1, 1, flicker * 0.92);
          }
        } else {
          fg.visible = false;
        }
      }

      // 3. Persistent dry/damp tarmac tyre skidmarks
      const slip = Math.max(car.totalSlipIntensity, car.aiLockupTimer > 0 ? 0.95 : 0);
      const canSkid =
        trackWetness < 0.55 &&
        car.speed > 4.5 &&
        car.wheelsOffAsphalt <= 2 &&
        car.primarySurface === 'asphalt' &&
        slip > 0.62;

      let pair = this.anchors.get(car.id);
      if (!pair) {
        pair = [
          { lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, active: false },
          { lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0, active: false },
        ];
        this.anchors.set(car.id, pair);
      }

      if (canSkid) {
        const fx = -Math.sin(car.yaw);
        const fz = -Math.cos(car.yaw);
        const rx = Math.cos(car.yaw);
        const rz = -Math.sin(car.yaw);
        const axleZ = car.aiLockupTimer > 0 ? car.config.cgFrontDist : -car.config.cgRearDist;
        const halfTrack = car.config.trackWidth * 0.48;
        const halfW = 0.135;
        const opacity = Math.min(0.48, (slip - 0.58) * 0.62 * (1 - trackWetness));

        for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
          const sign = sideIdx === 0 ? -1 : 1;
          const anchor = pair[sideIdx];
          const wx = car.x + fx * axleZ + rx * (sign * halfTrack);
          const wz = car.z + fz * axleZ + rz * (sign * halfTrack);
          const wy = car.y + 0.022;

          const lx = wx - rx * halfW;
          const lz = wz - rz * halfW;
          const rxPt = wx + rx * halfW;
          const rzPt = wz + rz * halfW;

          if (anchor.active) {
            const dist = Math.hypot(lx - anchor.lx, lz - anchor.lz);
            if (dist >= 0.42 && dist <= 4.5) {
              this.appendSkidQuad(anchor.lx, anchor.ly, anchor.lz, anchor.rx, anchor.ry, anchor.rz, lx, wy, lz, rxPt, wy, rzPt, opacity);
              anchor.lx = lx;
              anchor.ly = wy;
              anchor.lz = lz;
              anchor.rx = rxPt;
              anchor.ry = wy;
              anchor.rz = rzPt;
              skidDirty = true;
            } else if (dist > 4.5) {
              anchor.lx = lx;
              anchor.ly = wy;
              anchor.lz = lz;
              anchor.rx = rxPt;
              anchor.ry = wy;
              anchor.rz = rzPt;
            }
          } else {
            anchor.lx = lx;
            anchor.ly = wy;
            anchor.lz = lz;
            anchor.rx = rxPt;
            anchor.ry = wy;
            anchor.rz = rzPt;
            anchor.active = true;
          }
        }
      } else {
        pair[0].active = false;
        pair[1].active = false;
      }

      // Check if this car is providing the slipstream tow to the player
      if (!car.isPlayer && playerCar.slipstreamFactor > 0.22) {
        const ds = track.deltaS(playerCar.trackS, car.trackS);
        if (ds > 2.5 && ds < 38 && ds < bestTowGap) {
          bestTowGap = ds;
          leadSlipCar = car;
        }
      }
    }

    if (skidDirty) {
      (this.skidGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.skidGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    }

    // 4. Slipstream aero-wake wisps streaming from lead car's rear wing toward player
    if (leadSlipCar && playerCar.slipstreamFactor > 0.22) {
      this.wakeLine.visible = true;
      const mat = this.wakeLine.material as THREE.LineBasicMaterial;
      mat.opacity = Math.min(0.34, playerCar.slipstreamFactor * 0.36);

      const fx = -Math.sin(leadSlipCar.yaw);
      const fz = -Math.cos(leadSlipCar.yaw);
      const rx = Math.cos(leadSlipCar.yaw);
      const rz = -Math.sin(leadSlipCar.yaw);

      for (let k = 0; k < 24; k++) {
        const side = k % 2 === 0 ? -0.68 : 0.68;
        const phase = ((time * 3.6 + k * 0.19) % 1.0);
        const trail = 2.2 + phase * Math.min(18, bestTowGap * 0.78);
        const swirl = Math.sin(phase * 8 + k) * 0.18;
        const lift = 0.86 + phase * 0.38 + Math.cos(phase * 7 + k) * 0.08;
        const len = 1.6 + leadSlipCar.speed * 0.035;

        const sx = leadSlipCar.x - fx * trail + rx * (side + swirl);
        const sy = leadSlipCar.y + lift;
        const sz = leadSlipCar.z - fz * trail + rz * (side + swirl);

        const base = k * 6;
        this.wakePos[base] = sx;
        this.wakePos[base + 1] = sy;
        this.wakePos[base + 2] = sz;
        this.wakePos[base + 3] = sx - fx * len;
        this.wakePos[base + 4] = sy + 0.04;
        this.wakePos[base + 5] = sz - fz * len;
      }
      (this.wakeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    } else {
      this.wakeLine.visible = false;
    }
  }

  private appendSkidQuad(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    alpha: number,
  ): void {
    const q = this.skidCursor % MAX_SKID_QUADS;
    this.skidCursor++;
    const p = q * 12;
    this.skidPos[p] = ax;     this.skidPos[p + 1] = ay;     this.skidPos[p + 2] = az;
    this.skidPos[p + 3] = bx; this.skidPos[p + 4] = by;     this.skidPos[p + 5] = bz;
    this.skidPos[p + 6] = cx; this.skidPos[p + 7] = cy;     this.skidPos[p + 8] = cz;
    this.skidPos[p + 9] = dx; this.skidPos[p + 10] = dy;    this.skidPos[p + 11] = dz;

    const c = q * 16;
    for (let v = 0; v < 4; v++) {
      this.skidCol[c + v * 4] = 0.06;
      this.skidCol[c + v * 4 + 1] = 0.065;
      this.skidCol[c + v * 4 + 2] = 0.075;
      this.skidCol[c + v * 4 + 3] = alpha;
    }
  }

  public dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}

/**
 * Computes aerodynamic slipstream tow factor (0..1) for every active car
 * trailing closely behind another car on high-speed straights/sweepers.
 */
export function updateSlipstreamField(cars: VehicleState[], track: TrackModel, dt: number): void {
  for (let i = 0; i < cars.length; i++) {
    const me = cars[i];
    if (me.speed < 28 || me.holdOnGrid) {
      me.slipstreamFactor = Math.max(0, me.slipstreamFactor - dt * 3.0);
      continue;
    }
    let bestTow = 0;
    for (let j = 0; j < cars.length; j++) {
      if (i === j) continue;
      const ahead = cars[j];
      if (ahead.speed < 25) continue;
      const ds = track.deltaS(me.trackS, ahead.trackS);
      if (ds > 3.2 && ds < 38.0) {
        const dd = Math.abs(ahead.trackD - me.trackD);
        if (dd < 2.25) {
          const distWeight = 1 - Math.max(0, ds - 6) / 32;
          const alignWeight = 1 - dd / 2.25;
          const speedWeight = Math.min(1, (me.speed - 26) / 22);
          const tow = distWeight * alignWeight * speedWeight;
          if (tow > bestTow) bestTow = tow;
        }
      }
    }
    const rate = bestTow > me.slipstreamFactor ? 3.2 : 2.2;
    me.slipstreamFactor += (bestTow - me.slipstreamFactor) * Math.min(1, rate * dt);
  }
}
