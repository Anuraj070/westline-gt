import * as THREE from 'three';
import type { LiveryDef } from '../config/vehicleConfig.ts';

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

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

export interface TextureBundle {
  asphaltMap: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  curbMap: THREE.CanvasTexture;
  gravelMap: THREE.CanvasTexture;
  grassMap: THREE.CanvasTexture;
  lateriteMap: THREE.CanvasTexture;
  tunnelRockMap: THREE.CanvasTexture;
  chevronMap: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  tireTreadMap: THREE.CanvasTexture;
  brakingBoardMaps: Record<string, THREE.CanvasTexture>;
  numberPanelMaps: Map<string, THREE.CanvasTexture>;
  dispose: () => void;
}

function configureTex(tex: THREE.CanvasTexture, repeatX = 1, repeatY = 1, srgb = true): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createTextureBundle(): TextureBundle {
  const allTextures: THREE.CanvasTexture[] = [];
  const track = <T extends THREE.CanvasTexture>(t: T): T => {
    allTextures.push(t);
    return t;
  };

  // 1. Fine sunlit asphalt aggregate grain, patches, rubber wear bands & crisp edge lines
  const [ac, actx] = makeCanvas(512, 512);
  const [arc, arctx] = makeCanvas(512, 512);
  const [abc, abctx] = makeCanvas(512, 512);

  actx.fillStyle = '#5c6066';
  actx.fillRect(0, 0, 512, 512);
  arctx.fillStyle = '#bcbcbc';
  arctx.fillRect(0, 0, 512, 512);
  abctx.fillStyle = '#808080';
  abctx.fillRect(0, 0, 512, 512);

  // Subtle asphalt patching & center tire wear bands
  const rAsph = mulberry32(42);
  for (let i = 0; i < 18; i++) {
    const px = rAsph() * 512;
    const py = rAsph() * 512;
    const pw = 45 + rAsph() * 145;
    const ph = 45 + rAsph() * 185;
    const v = 84 + Math.floor(rAsph() * 24);
    actx.fillStyle = `rgba(${v},${v + 1},${v + 2},0.22)`;
    actx.fillRect(px, py, pw, ph);
  }

  // Subtle dual wheel track darkening
  const wearGrad = actx.createLinearGradient(0, 0, 512, 0);
  wearGrad.addColorStop(0.0, 'rgba(62,64,68,0.18)');
  wearGrad.addColorStop(0.18, 'rgba(42,44,48,0.0)');
  wearGrad.addColorStop(0.32, 'rgba(38,40,44,0.22)');
  wearGrad.addColorStop(0.5, 'rgba(66,70,74,0.06)');
  wearGrad.addColorStop(0.68, 'rgba(38,40,44,0.22)');
  wearGrad.addColorStop(0.82, 'rgba(42,44,48,0.0)');
  wearGrad.addColorStop(1.0, 'rgba(62,64,68,0.18)');
  actx.fillStyle = wearGrad;
  actx.fillRect(0, 0, 512, 512);

  // Packed aggregate, bitumen and pores. Keep albedo, relief and roughness
  // correlated rather than scattering bright white stones over the whole road.
  const colour = actx.getImageData(0, 0, 512, 512);
  const height = abctx.createImageData(512, 512);
  const finish = arctx.createImageData(512, 512);
  for (let i = 0; i < colour.data.length; i += 4) {
    const grit = rAsph() + rAsph() - 1;
    const pore = rAsph() < 0.054 ? -22 : 0;
    const tone = colour.data[i] + grit * 23 + pore;
    colour.data[i] = tone;
    colour.data[i + 1] = tone + 1;
    colour.data[i + 2] = tone + 1;
    height.data.fill(128 + grit * 36 + pore, i, i + 3);
    finish.data.fill(201 + grit * 28 - pore, i, i + 3);
    height.data[i + 3] = finish.data[i + 3] = 255;
  }
  actx.putImageData(colour, 0, 0);
  abctx.putImageData(height, 0, 0);
  arctx.putImageData(finish, 0, 0);

  // Worn white edge paint lines + subtle dashed center tick reference
  actx.fillStyle = 'rgba(238,233,222,0.88)';
  actx.fillRect(14, 0, 10, 512);
  actx.fillRect(488, 0, 10, 512);
  // Subtle wear scuffs breaking the white lines slightly
  for (let i = 0; i < 220; i++) {
    const sy = rAsph() * 512;
    actx.fillStyle = 'rgba(84,88,92,0.34)';
    actx.fillRect(13 + rAsph() * 11, sy, 3 + rAsph() * 5, 3 + rAsph() * 9);
    actx.fillRect(487 + rAsph() * 11, sy, 3 + rAsph() * 5, 3 + rAsph() * 9);
  }

  const asphaltMap = track(configureTex(new THREE.CanvasTexture(ac), 1, 1, true));
  const asphaltRoughness = track(configureTex(new THREE.CanvasTexture(arc), 1, 1, false));
  const asphaltBump = track(configureTex(new THREE.CanvasTexture(abc), 1, 1, false));

  // 2. Red / Warm Ivory Motorsport Curbs with subtle tire scrub
  const [cc, cctx] = makeCanvas(128, 256);
  cctx.fillStyle = '#ede8dc';
  cctx.fillRect(0, 0, 128, 256);
  cctx.fillStyle = '#b9311e';
  cctx.fillRect(0, 0, 128, 128);
  // Subtle bevel shadow & concrete wear
  const rCurb = mulberry32(9);
  for (let i = 0; i < 1800; i++) {
    const x = rCurb() * 128;
    const y = rCurb() * 256;
    const alpha = 0.06 + rCurb() * 0.1;
    cctx.fillStyle = rCurb() > 0.45 ? `rgba(30,28,26,${alpha})` : `rgba(240,234,220,${alpha})`;
    cctx.fillRect(x, y, 2, 2);
  }
  // Worn rumble-strip joints and tyre transfer baked into the curb texture.
  for (let y = 0; y < 256; y += 32) {
    cctx.fillStyle = 'rgba(26,25,21,.4)';
    cctx.fillRect(0, y, 128, 2);
    cctx.fillStyle = 'rgba(255,244,214,.38)';
    cctx.fillRect(0, y + 2, 128, 1);
  }
  for (let j = 0; j < 185; j++) {
    cctx.fillStyle = 'rgba(21,18,16,.14)';
    cctx.fillRect(128 * rCurb(), 256 * rCurb(), 0.5 + 2 * rCurb(), 2 + 30 * rCurb());
  }
  const curbMap = track(configureTex(new THREE.CanvasTexture(cc), 1, 1, true));

  // 3. Gravel runoff
  const [gc, gctx] = makeCanvas(512, 512);
  gctx.fillStyle = '#9c8f7b';
  gctx.fillRect(0, 0, 512, 512);
  const rGrav = mulberry32(101);
  for (let i = 0; i < 68000; i++) {
    const x = rGrav() * 512;
    const y = rGrav() * 512;
    const sz = rGrav() < 0.8 ? 1 : 2;
    const v = 105 + Math.floor(rGrav() * 75);
    gctx.fillStyle = `rgb(${v},${v - 10},${v - 26})`;
    gctx.fillRect(x, y, sz, sz);
  }
  for (let i = 0; i < 42; i++) {
    gctx.fillStyle = i % 2 ? '#251c0d11' : '#f8edd90f';
    gctx.fillRect(512 * rGrav(), 0, 4 + 16 * rGrav(), 512);
  }
  const gravelMap = track(configureTex(new THREE.CanvasTexture(gc), 1, 1, true));

  // 4. Konkan coastal grass (warm late-afternoon olive-emerald)
  const [grc, grctx] = makeCanvas(256, 256);
  grctx.fillStyle = '#4e6237';
  grctx.fillRect(0, 0, 256, 256);
  const rGr = mulberry32(202);
  for (let i = 0; i < 14000; i++) {
    const x = rGr() * 256;
    const y = rGr() * 256;
    const h = 3 + rGr() * 5;
    const g = 78 + Math.floor(rGr() * 52);
    grctx.fillStyle = `rgb(${Math.floor(g * 0.76)},${g},${Math.floor(g * 0.48)})`;
    grctx.fillRect(x, y, 2, h);
  }
  const grassMap = track(configureTex(new THREE.CanvasTexture(grc), 24, 24, true));

  // 5. Konkan Red Laterite rock
  const [lc, lctx] = makeCanvas(256, 256);
  lctx.fillStyle = '#8b4a33';
  lctx.fillRect(0, 0, 256, 256);
  const rLat = mulberry32(303);
  for (let y = 0; y < 256; y += 8) {
    const band = Math.floor(rLat() * 28) - 14;
    lctx.fillStyle = `rgba(${130 + band},${68 + band * 0.6},${46 + band * 0.5},0.55)`;
    lctx.fillRect(0, y, 256, 5 + rLat() * 7);
  }
  for (let i = 0; i < 5500; i++) {
    const x = rLat() * 256;
    const y = rLat() * 256;
    const v = rLat() > 0.5 ? 25 : -25;
    lctx.fillStyle = `rgba(${140 + v},${75 + v * 0.5},${52 + v * 0.4},0.35)`;
    lctx.fillRect(x, y, 3, 2);
  }
  const lateriteMap = track(configureTex(new THREE.CanvasTexture(lc), 8, 2, true));

  // 6. Dark Basalt Rock Tunnel liner
  const [tc, tctx] = makeCanvas(256, 256);
  tctx.fillStyle = '#2d2c2e';
  tctx.fillRect(0, 0, 256, 256);
  const rTun = mulberry32(404);
  for (let y = 0; y < 256; y += 16) {
    tctx.fillStyle = `rgba(18,17,19,${0.25 + rTun() * 0.25})`;
    tctx.fillRect(0, y, 256, 2);
  }
  for (let i = 0; i < 8000; i++) {
    const x = rTun() * 256;
    const y = rTun() * 256;
    const v = 30 + Math.floor(rTun() * 34);
    tctx.fillStyle = `rgb(${v},${v - 1},${v + 2})`;
    tctx.fillRect(x, y, 3, 2);
  }
  const tunnelRockMap = track(configureTex(new THREE.CanvasTexture(tc), 1, 1, true));

  // 7. Hairpin Chevron Wall
  const [chc, chctx] = makeCanvas(256, 128);
  chctx.fillStyle = '#1b1d20';
  chctx.fillRect(0, 0, 256, 128);
  chctx.fillStyle = '#ede8dc';
  for (let x = -64; x < 320; x += 96) {
    chctx.beginPath();
    chctx.moveTo(x, 0);
    chctx.lineTo(x + 42, 0);
    chctx.lineTo(x + 86, 64);
    chctx.lineTo(x + 42, 128);
    chctx.lineTo(x, 128);
    chctx.lineTo(x + 44, 64);
    chctx.closePath();
    chctx.fill();
  }
  // Vermilion thin top/bottom stripe
  chctx.fillStyle = '#c93822';
  chctx.fillRect(0, 0, 256, 10);
  chctx.fillRect(0, 118, 256, 10);
  const chevronMap = track(configureTex(new THREE.CanvasTexture(chc), 1, 1, true));

  // 8. Soft grounded contact shadow
  const [sc, sctx] = makeCanvas(256, 512);
  sctx.clearRect(0, 0, 256, 512);
  const sGrad = sctx.createRadialGradient(128, 256, 30, 128, 256, 195);
  sGrad.addColorStop(0.0, 'rgba(10,12,14,0.88)');
  sGrad.addColorStop(0.55, 'rgba(10,12,14,0.58)');
  sGrad.addColorStop(0.82, 'rgba(10,12,14,0.22)');
  sGrad.addColorStop(1.0, 'rgba(10,12,14,0.0)');
  sctx.save();
  sctx.scale(1.0, 1.45);
  sctx.translate(0, -82);
  sctx.fillStyle = sGrad;
  sctx.beginPath();
  sctx.arc(128, 256, 195, 0, Math.PI * 2);
  sctx.fill();
  sctx.restore();
  const contactShadow = track(new THREE.CanvasTexture(sc));
  contactShadow.colorSpace = THREE.SRGBColorSpace;
  contactShadow.needsUpdate = true;

  // 9. Tire tread bump texture
  const [trc, trctx] = makeCanvas(128, 256);
  trctx.fillStyle = '#202224';
  trctx.fillRect(0, 0, 128, 256);
  trctx.fillStyle = '#0e0f10';
  for (const gx of [26, 48, 76, 98]) {
    trctx.fillRect(gx, 0, 5, 256);
  }
  for (let y = 0; y < 256; y += 22) {
    trctx.beginPath();
    trctx.moveTo(0, y);
    trctx.lineTo(26, y + 8);
    trctx.lineTo(26, y + 12);
    trctx.lineTo(0, y + 4);
    trctx.fill();
    trctx.beginPath();
    trctx.moveTo(128, y);
    trctx.lineTo(102, y + 8);
    trctx.lineTo(102, y + 12);
    trctx.lineTo(128, y + 4);
    trctx.fill();
  }
  const tireTreadMap = track(configureTex(new THREE.CanvasTexture(trc), 1, 1, false));

  // 10. Crisp Braking Boards (150, 100, 50)
  const brakingBoardMaps: Record<string, THREE.CanvasTexture> = {};
  for (const label of ['150', '100', '50']) {
    const [bc, bctx] = makeCanvas(256, 192);
    bctx.fillStyle = '#f2ede3';
    bctx.fillRect(0, 0, 256, 192);
    bctx.strokeStyle = '#1d2024';
    bctx.lineWidth = 12;
    bctx.strokeRect(6, 6, 244, 180);
    bctx.fillStyle = '#c93822';
    bctx.fillRect(12, 12, 232, 24);
    bctx.fillStyle = '#17191c';
    bctx.font = 'bold 104px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    bctx.fillText(label, 128, 118);
    const tex = track(new THREE.CanvasTexture(bc));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    brakingBoardMaps[label] = tex;
  }

  return {
    asphaltMap,
    asphaltRoughness,
    asphaltBump,
    curbMap,
    gravelMap,
    grassMap,
    lateriteMap,
    tunnelRockMap,
    chevronMap,
    contactShadow,
    tireTreadMap,
    brakingBoardMaps,
    numberPanelMaps: new Map(),
    dispose: () => {
      for (const t of allTextures) t.dispose();
    },
  };
}

export function createNumberPanelTexture(livery: LiveryDef): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 192);
  ctx.fillStyle = livery.panelBgHex;
  ctx.fillRect(0, 0, 256, 192);
  // Crisp motorsport header band
  ctx.fillStyle = '#1c1f24';
  ctx.fillRect(0, 0, 256, 36);
  ctx.fillStyle = livery.stripeHex;
  ctx.fillRect(0, 36, 256, 8);
  ctx.fillStyle = '#f2ede3';
  ctx.font = '700 18px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('WESTLINE GT', 128, 19);
  // Bold racing number
  ctx.fillStyle = livery.panelTextHex;
  ctx.font = '800 118px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
  ctx.fillText(livery.number, 128, 122);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createCheckeredLineTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 128);
  const cols = 16;
  const rows = 4;
  const cw = 512 / cols;
  const ch = 128 / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      ctx.fillStyle = (r + col) % 2 === 0 ? '#ebe7dd' : '#181a1d';
      ctx.fillRect(col * cw, r * ch, cw, ch);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createCarLiveryPaintTexture(livery: LiveryDef): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(1024, 1024);
  ctx.fillStyle = livery.bodyHex;
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle metallic micro-grain warmth
  const rng = mulberry32(livery.number.charCodeAt(0) * 37);
  for (let i = 0; i < 6000; i++) {
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.018)';
    ctx.fillRect(rng() * 1024, rng() * 1024, 2, 2);
  }

  // Offset signature single vermilion/contrast stripe running along the left side (x < 0 -> u < 0.5)
  // For the top-projected body UV: u = (x + 1.0) / 2.0, v = (z + 2.3) / 4.6
  ctx.fillStyle = livery.stripeHex;
  ctx.fillRect(365, 0, 68, 1024);
  // Subtle crisp pinstripe beside it
  ctx.fillRect(444, 0, 11, 1024);

  // Subtle hood vent crease shading
  const vg = ctx.createLinearGradient(0, 0, 1024, 0);
  vg.addColorStop(0.0, 'rgba(0,0,0,0.09)');
  vg.addColorStop(0.25, 'rgba(255,255,255,0.04)');
  vg.addColorStop(0.5, 'rgba(255,255,255,0.07)');
  vg.addColorStop(0.75, 'rgba(255,255,255,0.04)');
  vg.addColorStop(1.0, 'rgba(0,0,0,0.09)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, 1024, 1024);

  // Small crisp hood number roundel on front right of stripe
  ctx.fillStyle = livery.panelBgHex;
  ctx.fillRect(540, 220, 128, 86);
  ctx.fillStyle = '#1b1d20';
  ctx.fillRect(540, 220, 128, 16);
  ctx.fillStyle = livery.panelTextHex;
  ctx.font = '800 54px -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(livery.number, 604, 274);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
