export type SurfaceType = 'asphalt' | 'curb' | 'gravel' | 'grass';

export interface SurfaceProperties {
  grip: number;
  rollingResistance: number;
  rumble: number;
  dragExtra: number;
}

export const SURFACE_PROPERTIES: Record<SurfaceType, SurfaceProperties> = {
  asphalt: { grip: 1.0, rollingResistance: 0.015, rumble: 0.0, dragExtra: 0.0 },
  curb: { grip: 0.90, rollingResistance: 0.022, rumble: 0.55, dragExtra: 0.0 },
  gravel: { grip: 0.56, rollingResistance: 0.095, rumble: 0.85, dragExtra: 0.45 },
  grass: { grip: 0.64, rollingResistance: 0.068, rumble: 0.42, dragExtra: 0.22 },
};

export interface VehicleConfig {
  id: string;
  name: string;
  mass: number;
  wheelbase: number;
  cgFrontDist: number;
  cgRearDist: number;
  cgHeight: number;
  trackWidth: number;
  yawInertia: number;
  wheelRadius: number;
  length: number;
  width: number;
  height: number;
  torqueCurve: ReadonlyArray<readonly [number, number]>;
  gearRatios: readonly number[];
  reverseRatio: number;
  finalDrive: number;
  redlineRpm: number;
  idleRpm: number;
  drivelineEfficiency: number;
  shiftCutSeconds: number;
  engineBrakeCoeff: number;
  dragArea: number;
  downforceArea: number;
  brakeMaxTorque: number;
  brakeBiasFront: number;
  handbrakeTorque: number;
  maxSteerAngle: number;
  tireMuPeak: number;
  tireFrontStiffness: number;
  tireRearStiffness: number;
  tirePeakSlipDeg: number;
  maxLateralG: number;
}

export const VEYRA_S6_CONFIG: VehicleConfig = {
  id: 'veyra-s6',
  name: 'Veyra S6',
  mass: 1380,
  wheelbase: 2.67,
  cgFrontDist: 1.31,
  cgRearDist: 1.36,
  cgHeight: 0.45,
  trackWidth: 1.64,
  yawInertia: 2250,
  wheelRadius: 0.34,
  length: 4.48,
  width: 1.92,
  height: 1.29,
  // RPM / Nm curve from master specification
  torqueCurve: [
    [900, 195],
    [2000, 320],
    [3500, 435],
    [5000, 470],
    [6500, 440],
    [7500, 365],
    [7600, 340],
  ],
  gearRatios: [3.18, 2.15, 1.58, 1.23, 1.00, 0.82],
  reverseRatio: -2.95,
  finalDrive: 3.90,
  redlineRpm: 7600,
  idleRpm: 900,
  drivelineEfficiency: 0.89,
  shiftCutSeconds: 0.11,
  engineBrakeCoeff: 0.011,
  dragArea: 0.68,
  downforceArea: 0.32,
  brakeMaxTorque: 5200,
  brakeBiasFront: 0.65,
  handbrakeTorque: 3600,
  maxSteerAngle: 0.56, // ~32 deg
  tireMuPeak: 1.18,
  tireFrontStiffness: 11.2,
  tireRearStiffness: 12.2,
  tirePeakSlipDeg: 8.5,
  maxLateralG: 1.22,
};

export interface LiveryDef {
  number: string;
  driverName: string;
  bodyHex: string;
  stripeHex: string;
  accentHex: string;
  wheelHex: string;
  caliperHex: string;
  panelBgHex: string;
  panelTextHex: string;
}

export const PLAYER_LIVERY: LiveryDef = {
  number: '27',
  driverName: 'You',
  bodyHex: '#ede9df', // Pearl Ivory
  stripeHex: '#c93822', // Vermilion
  accentHex: '#1f2328',
  wheelHex: '#2f343c', // Graphite
  caliperHex: '#c93822',
  panelBgHex: '#f4f1ea',
  panelTextHex: '#17191c',
};

export const AI_LIVERIES: readonly LiveryDef[] = [
  {
    number: '14',
    driverName: 'R. Deshmukh',
    bodyHex: '#1f364d', // Coastal Navy
    stripeHex: '#e2dfd5',
    accentHex: '#1b1f24',
    wheelHex: '#8d9299',
    caliperHex: '#d49a2a',
    panelBgHex: '#f2efe8',
    panelTextHex: '#17191c',
  },
  {
    number: '08',
    driverName: 'K. Takeda',
    bodyHex: '#2b3e33', // Deep Racing Sage
    stripeHex: '#d4b276',
    accentHex: '#1c1f1d',
    wheelHex: '#35393e',
    caliperHex: '#b83a28',
    panelBgHex: '#f2efe8',
    panelTextHex: '#17191c',
  },
  {
    number: '42',
    driverName: 'M. Lindholm',
    bodyHex: '#7e868d', // Slate Silver
    stripeHex: '#272c33',
    accentHex: '#c93822',
    wheelHex: '#262a2f',
    caliperHex: '#c93822',
    panelBgHex: '#f2efe8',
    panelTextHex: '#17191c',
  },
  {
    number: '73',
    driverName: 'A. Nair',
    bodyHex: '#6c2620', // Oxblood Garnet
    stripeHex: '#e5dfd1',
    accentHex: '#1a1a1c',
    wheelHex: '#938c7e',
    caliperHex: '#e0c07a',
    panelBgHex: '#f2efe8',
    panelTextHex: '#17191c',
  },
  {
    number: '91',
    driverName: 'S. Moreau',
    bodyHex: '#c69a4b', // Muted Ochre Gold
    stripeHex: '#232629',
    accentHex: '#1c1e21',
    wheelHex: '#292d33',
    caliperHex: '#1d1f22',
    panelBgHex: '#f2efe8',
    panelTextHex: '#17191c',
  },
];

export const AIR_DENSITY = 1.225;
export const GRAVITY = 9.81;
