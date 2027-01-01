import { createServer } from 'node:http';
import { once } from 'node:events';
import { attachRaceBackend } from '../src/network/raceServerPlugin.ts';
import { describe, expect, it } from 'vitest';
import { AiDriver } from '../src/ai/driver.ts';
import { buildRacingLine } from '../src/ai/racingLine.ts';
import { VEYRA_S6_CONFIG } from '../src/config/vehicleConfig.ts';
import { admitDrivers, successor } from '../src/network/roomRoster.ts';
import { FIXED_DT } from '../src/physics/simulation.ts';
import { createVehicleState, type VehicleInput } from '../src/physics/vehicle.ts';
import { makeBarriers, newStint, raceGrid, stepGrid } from '../src/race/raceSimulation.ts';
import { createDriverProgress } from '../src/race/rules.ts';
import { buildGates } from '../src/track/gates.ts';
import { TrackModel } from '../src/track/trackModel.ts';

describe('Eight-player rooms', () => {
  const peers = Array.from({ length: 9 }, (_, i) => ({
    id: String(i),
    name: 'Pilot ' + i,
    owner: i === 0,
    track: 0,
    laps: 2,
    day: true,
    night: false,
    rain: false,
    build: { model: 0, paint: 0, stripe: 0, wheels: 0, parts: 0 },
    joinedAt: 100 - i,
  }));
  it('keeps every seat when a ninth device joins with an earlier clock', () => {
    const grid = admitDrivers('0', [], peers.slice(0, 8));
    expect(grid).toEqual(peers.slice(0, 8));
    expect(admitDrivers('0', grid, [...peers].reverse())).toEqual(grid);
    const remaining = peers.filter((p) => p.id !== '3');
    expect(admitDrivers('0', grid, remaining)).toEqual(remaining);
  });
  it('elects the same remaining driver even if presence arrives in a different order', () => {
    const grid = peers.slice(0, 8);
    const live = peers.slice(2);
    expect(successor(grid, live)).toBe('2');
    expect(successor(grid, live.reverse())).toBe('2');
    expect(successor(grid, [peers[8]])).toBeUndefined();
  });
  const track = new TrackModel();
  const gates = buildGates(track);
  const walls = makeBarriers(track, 0);
  function makeGrid() {
    return raceGrid(track).map((pos, i) => {
      const id = 'lan' + i;
      const car = createVehicleState({ ...VEYRA_S6_CONFIG }, id, id, true, pos.x, pos.y, pos.z, pos.yaw, pos.s);
      const dp = createDriverProgress(id, id, String(i), true, 'quick_race', 2, pos, track);
      const input: VehicleInput = {
        throttle: 1,
        brake: 0,
        steer: 0,
        handbrake: 0,
        shiftUp: false,
        shiftDown: false,
        boost: true,
      };
      return { car, dp, input, stint: newStint(car, false), last: 0, retired: false };
    });
  }
  it('brakes a driver who stops sending controls and skips retired cars', () => {
    const grid = makeGrid();
    grid[1].retired = true;
    grid[2].last = 2000;
    stepGrid(grid, track, gates, walls, FIXED_DT, 1, false, 2000);
    expect(grid[0].input).toMatchObject({ throttle: 0, boost: false, brake: 0.45 });
    expect(grid[1].car.speed).toEqual(0);
    expect(grid[2].input.throttle).toBe(1);
  });
  it('runs eight cars through pit service, the timing line and the finish', () => {
    const grid = makeGrid();
    expect(grid).toHaveLength(8);
    const cars = grid.map((p) => p.car);
    const pilots = cars.map((car, i) => new AiDriver(car.id, 202, i));
    const line = buildRacingLine(track, VEYRA_S6_CONFIG);
    for (const d of grid) d.stint.request = true;
    let firstFinish = Infinity;
    for (let clock = -1; clock < Math.min(360, firstFinish + 45); clock += FIXED_DT) {
      for (const [i, d] of grid.entries()) {
        d.last = clock * 1000;
        if (!d.stint.pit && !d.dp.finished)
          d.input = pilots[i].computeInput(d.car, cars, track, line, 'sport', FIXED_DT);
      }
      if (stepGrid(grid, track, gates, walls, FIXED_DT, clock, false, clock * 1000))
        firstFinish = Math.min(firstFinish, clock);
      if (grid.every((d) => d.dp.finished)) break;
    }
    for (const d of grid) {
      expect(d.stint, d.car.id).toMatchObject({ pit: null, stops: 1, request: false, compound: 0 });
      expect(d.dp.finished, d.car.id).toBe(true);
      expect(d.dp.lapTimes).toHaveLength(2);
    }
  }, 15000);
});

it('enforces the room limit, owner controls, fixed grid and rematch on the Wi-Fi server', async () => {
  const server = createServer();
  const handle = attachRaceBackend(server);
  server.on('request', (req, res) => handle(req, res, () => res.end()));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing test server address');
    const post = async (cmd: Record<string, unknown>) => {
      const res = await fetch('http://127.0.0.1:' + address.port + '/race', {
        method: 'POST',
        body: JSON.stringify(cmd),
      });
      expect(res.ok).toBe(true);
      return res.json();
    };
    const host = await post({ op: 'create', name: 'Driver 0', track: 2, laps: 3, rain: true });
    const code = host.code;
    const send = (key: string, op = 'sync') => post({ key, code, op });
    const join = (i: number) => post({ op: 'join', code, name: 'Driver ' + i });
    expect(new URL(host.url).searchParams.get('lan')).toBe('1');
    expect((await send(host.key, 'start')).phase).toBe('lobby');
    const others = await Promise.all(Array.from({ length: 8 }, (_, i) => join(i + 1)));
    const accepted = others.filter((d) => !d.error).sort((a, b) => a.me - b.me);
    expect(accepted.map((p) => p.me)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(others.find((d) => d.error).error).toMatch(/full/i);
    expect((await send(accepted[0].key, 'start')).phase).toBe('lobby');
    const start = await send(host.key, 'start');
    expect(start).toMatchObject({ phase: 'running', track: 2, laps: 3, rain: true });
    expect(start.drivers).toHaveLength(8);
    const last = accepted[6].key;
    await post({ op: 'sync', code, key: last, plan: { request: true, next: 2 } });
    await send(host.key, 'leave');
    expect((await join(10)).error).toMatch(/in progress/i);
    const next = await send(accepted[0].key);
    expect(next).toMatchObject({ owner: true, me: 1, phase: 'running' });
    expect(next.drivers[0].retired).toBe(true);
    expect(next.drivers[7].stint).toMatchObject({ request: true, next: 2, compound: 3 });
    await Promise.all(accepted.slice(1).map((p) => send(p.key, 'leave')));
    expect((await send(next.key)).phase).toBe('results');
    const rematch = await send(next.key, 'reset');
    expect(rematch).toMatchObject({ phase: 'lobby', clock: 0, me: 0, owner: true });
    expect(rematch.drivers).toHaveLength(1);
    expect(rematch.drivers[0].stint).toBeUndefined();
  } finally {
    server.close();
    await once(server, 'close');
  }
});
