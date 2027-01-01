import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import os from 'node:os';
import type { Duplex } from 'node:stream';
import type { Plugin } from 'vite';
import { DEFAULT_ASSISTS } from '../config/assistConfig.ts';
import { AI_LIVERIES, PLAYER_LIVERY, VEYRA_S6_CONFIG, type VehicleConfig } from '../config/vehicleConfig.ts';
import { resolveBarrierCollision, resolveCarCollisions } from '../physics/collisions.ts';
import { createVehicleState, stepVehicle, type VehicleInput, type VehicleState } from '../physics/vehicle.ts';
import { updateSlipstreamField } from '../render/raceEffects.ts';
import { createDriverProgress, updateDriverProgress, type DriverProgress } from '../race/rules.ts';
import { buildGates, buildGridSlots } from '../track/gates.ts';
import { TrackModel } from '../track/trackModel.ts';

type RoutePoints = ReadonlyArray<readonly [number, number, number]>;

const CIRCUIT_POINTS: ReadonlyArray<RoutePoints | undefined> = [
  undefined, // Sona Headland default
  [
    [0, 8, 0], [0, 8, -180], [0, 8, -310], [20, 8, -398], [85, 9, -466], [174, 10, -488],
    [386, 12, -488], [802, 17, -488], [907, 18, -460], [977, 18, -376], [996, 17, -278],
    [944, 16, -183], [803, 14, -98], [747, 13, -12], [704, 12, 90], [652, 12, 190],
    [540, 12, 273], [412, 12, 328], [238, 10, 386], [124, 9, 406], [54, 8, 386],
    [12, 8, 337], [0, 8, 274], [0, 8, 150],
  ],
  [
    [0, 8, 0], [0, 8, -180], [0, 8, -297], [19, 9, -357], [69, 11, -392], [132, 14, -382],
    [165, 17, -330], [171, 21, -229], [201, 25, -172], [260, 28, -156], [308, 31, -188],
    [338, 36, -293], [386, 41, -402], [447, 44, -437], [519, 45, -428], [569, 44, -380],
    [574, 42, -308], [517, 38, -213], [506, 35, -146], [538, 31, -83], [647, 25, -2],
    [688, 21, 75], [669, 18, 155], [590, 15, 217], [448, 13, 235], [379, 12, 273],
    [348, 11, 345], [304, 10, 402], [221, 9, 419], [104, 8, 414], [43, 8, 389],
    [10, 8, 342], [0, 8, 285], [0, 8, 150],
  ],
];

const MODEL_SPECS: ReadonlyArray<{ name: string; torque: number; spec: Partial<VehicleConfig> }> = [
  { name: 'Veyra S6', torque: 1, spec: {} },
  {
    name: 'Kite RS',
    torque: 0.78,
    spec: {
      id: 'kite-rs', mass: 1120, wheelbase: 2.403, cgFrontDist: 1.179, cgRearDist: 1.224,
      length: 4.03, width: 1.84, height: 1.53, trackWidth: 1.57, yawInertia: 1570, cgHeight: 0.5,
      finalDrive: 4.58, dragArea: 0.82, maxSteerAngle: 0.62, tireMuPeak: 1.27, maxLateralG: 1.3,
      tireFrontStiffness: 12.3, tireRearStiffness: 12.9, brakeMaxTorque: 4750,
    },
  },
  {
    name: 'Astra V10',
    torque: 1.32,
    spec: {
      id: 'astra-v10', mass: 1525, wheelbase: 2.83, cgFrontDist: 1.39, cgRearDist: 1.44,
      length: 4.75, width: 2.02, height: 1.16, trackWidth: 1.72, yawInertia: 2730, cgHeight: 0.39,
      finalDrive: 3.57, dragArea: 0.6, downforceArea: 0.52, maxSteerAngle: 0.51, tireMuPeak: 1.15,
      maxLateralG: 1.19, tireFrontStiffness: 10.7, tireRearStiffness: 11.7, brakeMaxTorque: 5450,
    },
  },
  {
    name: 'Aero R1',
    torque: 1.27,
    spec: {
      id: 'aero-r1', mass: 862, wheelbase: 3.39, cgFrontDist: 1.68, cgRearDist: 1.71,
      length: 5.03, width: 2, height: 1.04, trackWidth: 1.64, yawInertia: 1450, cgHeight: 0.29,
      finalDrive: 3.42, dragArea: 0.82, downforceArea: 2.18, maxSteerAngle: 0.47, tireMuPeak: 1.37,
      maxLateralG: 1.75, tireFrontStiffness: 13.7, tireRearStiffness: 14.2, brakeMaxTorque: 4820,
      shiftCutSeconds: 0.055,
    },
  },
];

interface Build {
  model: number;
  paint: number;
  stripe: number;
  wheels: number;
  parts: number;
}

interface Stint {
  base: number;
  compound: number;
  next: number;
  wear: number;
  stops: number;
  request: boolean;
  pit: { distance: number; from: number; box: number; service: number; done: boolean } | null;
}

interface LanRacer {
  build: Build;
  key: string;
  name: string;
  last: number;
  input: VehicleInput;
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
  phase: 'lobby' | 'running' | 'results';
  players: LanRacer[];
  owner: LanRacer;
  night: boolean;
  day: boolean;
  rain: boolean;
  cutoff: number;
}

const GRID_NUMBERS = [
  ...AI_LIVERIES.slice(0, 4).map((l) => l.number),
  PLAYER_LIVERY.number,
  AI_LIVERIES[4].number,
  '36',
  '65',
];

const COMPOUNDS = [
  { grip: 1.055, life: 7200 },
  { grip: 1.0, life: 11900 },
  { grip: 0.966, life: 16300 },
  { grip: 0.91, life: 11100 },
];

function validIdx(x: unknown, len: number, fb = 0): number {
  return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < len ? x : fb;
}

function cleanBuild(raw?: Partial<Build>): Build {
  const model = validIdx(raw?.model, 4, 0);
  return {
    model,
    paint: validIdx(raw?.paint, 8, [0, 2, 3, 1][model]),
    stripe: validIdx(raw?.stripe, 4, model === 3 ? 2 : model),
    wheels: validIdx(raw?.wheels, 3, model === 3 ? 2 : model),
    parts: validIdx(raw?.parts, 8, 0),
  };
}

function specFor(b: Build): VehicleConfig {
  const m = MODEL_SPECS[b.model];
  const base = { ...VEYRA_S6_CONFIG, ...m.spec };
  const grip = b.parts & 1 ? 1.05 : 1;
  const weight = b.parts & 2 ? 0.94 : 1;
  const torque = m.torque * (b.parts & 4 ? 1.12 : 1);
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

function idleInput(): VehicleInput {
  return { throttle: 0, steer: 0, brake: 0, handbrake: 0, shiftUp: false, shiftDown: false, boost: false };
}

function getLanIp(): string | null {
  const nets = os.networkInterfaces();
  for (const [dev, addrs] of Object.entries(nets)) {
    if (!/^(en\d+|eth\d+|wl\w+|Wi-Fi|Ethernet|enp\w+)/i.test(dev) || !addrs) continue;
    for (const a of addrs) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return null;
}

// Minimal RFC-6455 WebSocket frame helpers (zero npm dependencies!)
function encodeWsText(str: string): Buffer {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buf: Buffer): { messages: string[]; rest: Buffer; closed: boolean } {
  const messages: string[] = [];
  let offset = 0;
  let closed = false;
  while (offset + 2 <= buf.length) {
    const opcode = buf[offset] & 0x0f;
    const masked = (buf[offset + 1] & 0x80) !== 0;
    let len = buf[offset + 1] & 0x7f;
    let hdr = 2;
    if (len === 126) {
      if (offset + 4 > buf.length) break;
      len = buf.readUInt16BE(offset + 2);
      hdr = 4;
    } else if (len === 127) {
      if (offset + 10 > buf.length) break;
      len = Number(buf.readBigUInt64BE(offset + 2));
      hdr = 10;
    }
    const maskLen = masked ? 4 : 0;
    if (offset + hdr + maskLen + len > buf.length) break;
    if (opcode === 0x08) {
      closed = true;
      offset += hdr + maskLen + len;
      break;
    }
    const payload = Buffer.from(buf.subarray(offset + hdr + maskLen, offset + hdr + maskLen + len));
    if (masked) {
      const mask = buf.subarray(offset + hdr, offset + hdr + 4);
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    }
    if (opcode === 0x01) messages.push(payload.toString('utf8'));
    offset += hdr + maskLen + len;
  }
  return { messages, rest: buf.subarray(offset), closed };
}

function attachRaceBackend(httpServer: unknown): void {
  const srv = httpServer as Server | null;
  if (!srv) return;

  const worlds = CIRCUIT_POINTS.map((pts) => {
    const track = new TrackModel(pts);
    const gates = buildGates(track);
    const grid = buildGridSlots(track);
    while (grid.length < 8) {
      const i = grid.length;
      const s = track.totalLength - 12 - 8 * i;
      const d = i % 2 ? 2.75 : -2.75;
      grid.push({ ...track.poseAt(s, d), s, d, position: i + 1 });
    }
    return { track, gates, grid };
  });

  const rooms = new Map<string, LanRoom>();
  const dt = 1 / 120;

  function startRoom(room: LanRoom) {
    const { track, grid } = worlds[room.track];
    room.clock = -4.5;
    room.phase = 'running';
    room.cutoff = room.laps * 300;
    room.players.forEach((p, i) => {
      const pos = grid[i];
      p.car = createVehicleState(specFor(p.build), 'lan' + i, p.name, true, pos.x, pos.y, pos.z, pos.yaw, pos.s);
      p.car.holdOnGrid = true;
      p.stint = {
        base: p.car.config.tireMuPeak,
        compound: room.rain ? 3 : 1,
        next: room.rain ? 3 : 0,
        wear: 0,
        stops: 0,
        request: false,
        pit: null,
      };
      p.dp = createDriverProgress(p.car.id, p.name, GRID_NUMBERS[i], true, 'quick_race', room.laps, pos, track);
      p.input = idleInput();
      p.resetAt = 0;
    });
  }

  function tickRoom(room: LanRoom, now: number) {
    const { track, gates } = worlds[room.track];
    room.clock += dt;
    const driving = room.players.filter((p) => !p.retired && !p.dp!.finished);
    updateSlipstreamField(
      driving.map((p) => p.car!),
      track,
      dt,
    );
    for (const p of driving) {
      const car = p.car!;
      car.holdOnGrid = room.clock < 0;
      if (now - p.last > 650) p.input = { ...idleInput(), brake: 0.45 };
      const st = p.stint!;
      const comp = COMPOUNDS[st.compound];
      const wet = st.compound === 3;
      const adhesion = room.rain ? (wet ? 0.83 : 0.61) : comp.grip;
      const loss = 0.07 * st.wear;
      car.config.tireMuPeak = st.base * adhesion * (1 - loss);
      if (room.clock >= 0) {
        st.wear = Math.min(1, st.wear + (dt * car.speed) / comp.life);
      }
      stepVehicle(car, p.input, track, DEFAULT_ASSISTS, dt);
      resolveBarrierCollision(car, track);
    }
    resolveCarCollisions(driving.map((p) => p.car!));
    if (room.clock >= 0) {
      for (const p of driving) {
        updateDriverProgress(p.dp!, p.car!, track, gates, room.clock - dt, room.clock, dt);
        if (p.dp!.finished) room.cutoff = Math.min(room.cutoff, room.clock + 45);
      }
    }
    if (room.clock >= room.cutoff || room.players.every((p) => p.retired || p.dp!.finished)) {
      room.phase = 'results';
    }
  }

  function removePlayer(room: LanRoom, p: LanRacer) {
    if (room.phase === 'lobby') room.players = room.players.filter((o) => o !== p);
    else p.retired = true;
    const next = room.players.find((o) => !o.retired);
    if (!next) rooms.delete(room.code);
    else {
      if (room.owner === p) room.owner = next;
      if (room.phase === 'running' && room.players.filter((d) => !d.retired).length === 1) room.phase = 'results';
    }
  }

  let last = performance.now();
  let carry = 0;
  setInterval(() => {
    const now = performance.now();
    carry += Math.min(0.25, (now - last) / 1000);
    last = now;
    const steps = Math.floor(carry / dt);
    carry -= steps * dt;
    for (const room of rooms.values()) {
      for (const p of room.players) if (!p.retired && now - p.last > 15000) removePlayer(room, p);
      for (let i = 0; i < steps && room.phase === 'running'; i++) tickRoom(room, now);
    }
  }, 8);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function handleCommand(cmd: Record<string, any>, baseOrigin: string): Record<string, unknown> {
    let room = rooms.get(String(cmd.code || ''));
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
        key: randomUUID(),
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
          code = randomUUID().slice(0, 5).toUpperCase();
        } while (rooms.has(code));
        room = {
          code,
          players: [],
          owner: player,
          clock: 0,
          phase: 'lobby',
          laps: cmd.laps === 2 || cmd.laps === 3 ? cmd.laps : 1,
          night: Boolean(cmd.night),
          day: !cmd.night && Boolean(cmd.day),
          rain: Boolean(cmd.rain),
          track: validIdx(cmd.track, CIRCUIT_POINTS.length, 0),
          cutoff: 0,
        };
        rooms.set(code, room);
      }
      if (!room) return { error: 'Room not found. Check the five-character code.' };
      if (room.phase !== 'lobby') return { error: 'Race in progress. Wait for the next lobby.' };
      if (room.players.length >= 8) return { error: 'Room is full (8 / 8 drivers).' };
      room.players.push(player);
    }

    if (!room || !player) return { error: 'Session expired. Rejoin the room.' };
    player.last = now;

    if (cmd.op === 'leave') {
      removePlayer(room, player);
      return { left: true };
    }
    if (cmd.op === 'start' && room.owner === player && room.phase === 'lobby' && room.players.length >= 1) {
      startRoom(room);
    }
    if (cmd.op === 'reset' && room.owner === player && room.phase === 'results') {
      room.players = room.players.filter((p) => !p.retired);
      room.phase = 'lobby';
    }
    if (cmd.controls && room.phase === 'running') {
      player.input = {
        throttle: Math.max(0, Math.min(1, Number(cmd.controls.throttle) || 0)),
        brake: Math.max(0, Math.min(1, Number(cmd.controls.brake) || 0)),
        steer: Math.max(-1, Math.min(1, Number(cmd.controls.steer) || 0)),
        handbrake: Math.max(0, Math.min(1, Number(cmd.controls.handbrake) || 0)),
        shiftUp: false,
        shiftDown: false,
        boost: Boolean(cmd.controls.boost),
      };
    }
    if (cmd.plan && player.stint && !player.stint.pit) {
      player.stint.request = Boolean(cmd.plan.request);
      player.stint.next = validIdx(cmd.plan.next, 4, player.stint.next);
    }

    const lanIp = getLanIp();
    const shareBase = lanIp ? baseOrigin.replace(/127\.0\.0\.1|localhost/, lanIp) : baseOrigin;

    return {
      track: room.track,
      code: room.code,
      url: `${shareBase}/?room=${room.code}`,
      me: room.players.indexOf(player),
      owner: room.owner === player,
      key: player.key,
      phase: room.phase,
      clock: room.clock,
      laps: room.laps,
      night: room.night,
      day: room.day,
      rain: room.rain,
      drivers: room.players.map((p) => ({
        build: p.build,
        name: p.name,
        retired: p.retired,
        state: p.car
          ? {
              x: p.car.x,
              y: p.car.y,
              z: p.car.z,
              yaw: p.car.yaw,
              vx: p.car.vx,
              vy: p.car.vy,
              worldVx: p.car.worldVx,
              worldVz: p.car.worldVz,
              speed: p.car.speed,
              gear: p.car.gear,
              rpm: p.car.rpm,
              steerAngle: p.car.steerAngle,
              visualPitch: p.car.visualPitch,
              visualRoll: p.car.visualRoll,
              brakeLightsOn: p.car.brakeLightsOn,
              trackS: p.car.trackS,
              trackD: p.car.trackD,
              tunnelFactor: p.car.tunnelFactor,
              slipstreamFactor: p.car.slipstreamFactor,
              drsOpen: p.car.drsOpen,
              ersCharge: p.car.ersCharge,
              ersDeploying: p.car.ersDeploying,
              brakeDiscTemp: p.car.brakeDiscTemp,
            }
          : undefined,
        progress: p.dp
          ? {
              lap: p.dp.lap,
              startedLap: p.dp.startedLap,
              unwrappedProgress: p.dp.unwrappedProgress,
              finished: p.dp.finished,
              finishTime: p.dp.finishTime,
              bestLapTime: p.dp.bestLapTime,
              wrongWayActive: p.dp.wrongWayActive,
            }
          : undefined,
        stint: p.stint,
      })),
    };
  }

  // Upgrade handler for /race-ws (Zero-dependency RFC-6455 WebSocket!)
  srv.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    if (!req.url?.startsWith('/race-ws')) return;
    const key = req.headers['sec-websocket-key'];
    if (!key || typeof key !== 'string') {
      socket.destroy();
      return;
    }
    const accept = createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );

    const hostHdr = req.headers.host || '127.0.0.1:5173';
    const baseOrigin = `http://${hostHdr}`;
    let buffer: Buffer = Buffer.alloc(0);

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const decoded = decodeWsFrames(buffer);
      buffer = Buffer.from(decoded.rest);
      for (const msg of decoded.messages) {
        try {
          const cmd = JSON.parse(msg);
          const reply = handleCommand(cmd, baseOrigin);
          socket.write(encodeWsText(JSON.stringify(reply)));
        } catch {
          socket.write(encodeWsText(JSON.stringify({ error: 'Malformed packet' })));
        }
      }
      if (decoded.closed) socket.end();
    });
    socket.on('error', () => socket.destroy());
  });

  // Expose HTTP middleware handler on the server instance for /race POST fallback
  (srv as Server & { __westlineHandler?: (req: IncomingMessage, res: ServerResponse, next: () => void) => void }).__westlineHandler = (
    req,
    res,
    next,
  ) => {
    if (!req.url?.startsWith('/race') || req.url.startsWith('/race-ws')) {
      next();
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      next();
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => {
      if (body.length < 32768) body += c;
    });
    req.on('end', () => {
      try {
        const cmd = JSON.parse(body || '{}');
        const hostHdr = req.headers.host || '127.0.0.1:5173';
        const reply = handleCommand(cmd, `http://${hostHdr}`);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(reply));
      } catch {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: 'Invalid request' }));
      }
    });
  };
}

export function westlineRaceServerPlugin(): Plugin {
  return {
    name: 'westline-gt-lan-race-server',
    configureServer(server) {
      attachRaceBackend(server.httpServer);
      server.middlewares.use((req, res, next) => {
        const h = (server.httpServer as Server & { __westlineHandler?: typeof next })?.__westlineHandler as
          | ((req: IncomingMessage, res: ServerResponse, next: () => void) => void)
          | undefined;
        if (h) h(req, res, next);
        else next();
      });
    },
    configurePreviewServer(server) {
      attachRaceBackend(server.httpServer);
      server.middlewares.use((req, res, next) => {
        const h = (server.httpServer as Server & { __westlineHandler?: typeof next })?.__westlineHandler as
          | ((req: IncomingMessage, res: ServerResponse, next: () => void) => void)
          | undefined;
        if (h) h(req, res, next);
        else next();
      });
    },
  };
}
