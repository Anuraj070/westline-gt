export const TRACK_VERSION = 'sona-headland-v1';
export const TRACK_NAME = 'Sona Headland';
export const TRACK_LOCATION = 'Konkan Coast, India';

/**
 * Closed centerline control points: [east (+X), up (+Y), south (+Z)] in meters.
 * First point is the timing line (s = 0). Initial travel is toward -Z.
 * Do NOT duplicate the first control point at the end.
 */
export const SONA_HEADLAND_CONTROL_POINTS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 8, 0], [0, 8, -180], [0, 8, -310], [9, 8, -366], [38, 8.5, -407],
  [88, 10, -427], [154, 13, -419], [236, 18, -350], [310, 23, -322], [388, 28, -344],
  [488, 31, -426], [551, 32, -446], [595, 32, -431], [620, 32, -393], [614, 31, -352],
  [577, 30, -322], [494, 26, -285], [451, 22, -220], [460, 18, -140], [525, 15, -77],
  [660, 13, -25], [730, 12, 47], [746, 12, 136], [720, 12, 231], [664, 12, 292],
  [572, 12, 322], [442, 12, 322], [388, 11, 340], [339, 10, 398], [286, 9, 414],
  [114, 8, 414], [51, 8, 393], [12, 8, 347], [0, 8, 286], [0, 8, 150],
];

export const ROAD_WIDTH = 12.0;
export const ROAD_HALF_WIDTH = ROAD_WIDTH / 2;
export const CURB_WIDTH = 1.15;

export const SECTOR_1_S = 950;
export const SECTOR_2_S = 2120;

export const TUNNEL_START_S = 1845;
export const TUNNEL_END_S = 2120;

export const VIADUCT_START_S = 2515;
export const VIADUCT_END_S = 2655;

export interface SInterval {
  start: number;
  end: number;
}

export const CURB_LEFT_INTERVALS: readonly SInterval[] = [
  { start: 355, end: 520 },
  { start: 640, end: 810 },
  { start: 985, end: 1255 },
  { start: 1320, end: 1500 },
  { start: 2265, end: 2375 },
  { start: 2450, end: 2540 },
  { start: 2740, end: 2915 },
];

export const CURB_RIGHT_INTERVALS: readonly SInterval[] = [
  { start: 330, end: 470 },
  { start: 540, end: 660 },
  { start: 800, end: 945 },
  { start: 1030, end: 1210 },
  { start: 1525, end: 1755 },
  { start: 2340, end: 2470 },
  { start: 2665, end: 2880 },
];

export interface BrakingBoardDef {
  s: number;
  label: string;
  side: 'left' | 'right';
}

/**
 * Braking marker boards placed along major braking zones.
 * Exact turn-in positions align with curvature peaks on the Sona Headland spline.
 */
export const BRAKING_BOARDS: readonly BrakingBoardDef[] = [
  // Turn 1 (long right after main straight)
  { s: 175, label: '150', side: 'left' },
  { s: 225, label: '100', side: 'left' },
  { s: 275, label: '50', side: 'left' },
  // Hairpin (tight right at high point)
  { s: 865, label: '150', side: 'left' },
  { s: 915, label: '100', side: 'left' },
  { s: 965, label: '50', side: 'left' },
  // Chicane after tunnel exit (heading west toward ocean)
  { s: 2145, label: '150', side: 'right' },
  { s: 2195, label: '100', side: 'right' },
  { s: 2245, label: '50', side: 'right' },
];

export interface BrakingZoneDef {
  start: number;
  peak: number;
  end: number;
}

export const BRAKING_ZONES: readonly BrakingZoneDef[] = [
  { start: 220, peak: 340, end: 440 },
  { start: 900, peak: 1030, end: 1120 },
  { start: 1620, peak: 1700, end: 1760 },
  { start: 2150, peak: 2275, end: 2370 },
  { start: 2600, peak: 2720, end: 2810 },
];

/**
 * Corner cutoff zones where extra anti-cut gates are placed.
 */
export const ANTI_CUT_GATE_S: readonly number[] = [
  385, 455, 620, 740, 860, 1055, 1110, 1170, 1410, 1620, 2320, 2415, 2495, 2750, 2835,
];
