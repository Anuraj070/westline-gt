export const CAMERA_CONFIG = {
  close: {
    distance: 5.55,
    height: 2.08,
    lookAheadDist: 10.5,
    lookAheadHeight: 0.85,
    baseFov: 52,
    maxFov: 60,
    posStiffness: 11.5,
    yawStiffness: 12.0,
    maxYawLag: 0.16,
  },
  far: {
    distance: 7.45,
    height: 2.68,
    lookAheadDist: 13.0,
    lookAheadHeight: 0.9,
    baseFov: 54,
    maxFov: 62,
    posStiffness: 9.5,
    yawStiffness: 10.0,
    maxYawLag: 0.22,
  },
  hood: {
    forwardOffset: 0.38,
    height: 1.15,
    lookAheadDist: 38.0,
    lookAheadHeight: 0.95,
    baseFov: 56,
    maxFov: 64,
  },
  fovSpeedRefMs: 62.0, // ~223 km/h reaches max FOV
  tunnelMaxCameraHeightOffset: 4.55,
};
