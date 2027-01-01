import { describe, expect, it } from 'vitest';
import { AiDriver } from '../src/ai/driver.ts';
import { buildRacingLine } from '../src/ai/racingLine.ts';
import { DEFAULT_ASSISTS, type AiDifficulty } from '../src/config/assistConfig.ts';
import { AI_LIVERIES, VEYRA_S6_CONFIG } from '../src/config/vehicleConfig.ts';
import { resolveBarrierCollision, resolveCarCollisions } from '../src/physics/collisions.ts';
import { FIXED_DT } from '../src/physics/simulation.ts';
import { createVehicleState, stepVehicle } from '../src/physics/vehicle.ts';
import { createDriverProgress, sortStandings, updateDriverProgress } from '../src/race/rules.ts';
import { buildGates, buildGridSlots } from '../src/track/gates.ts';
import { TrackModel } from '../src/track/trackModel.ts';

describe('Seeded 3-Lap AI Races', () => {
  const track = new TrackModel();
  const gates = buildGates(track);
  const grid = buildGridSlots(track);
  const line = buildRacingLine(track, VEYRA_S6_CONFIG);

  const runSeededRace = (seed: number, difficulty: AiDifficulty) => {
    const cars = grid.map((slot, i) => {
      const liv = i === 4 ? { driverName: 'AI-27', number: '27' } : AI_LIVERIES[i < 4 ? i : i - 1];
      return createVehicleState(VEYRA_S6_CONFIG, `car-${i}`, liv.driverName, false, slot.x, slot.y, slot.z, slot.yaw, slot.s);
    });
    const drivers = grid.map((slot, i) => {
      const liv = i === 4 ? { driverName: 'AI-27', number: '27' } : AI_LIVERIES[i < 4 ? i : i - 1];
      return createDriverProgress(`car-${i}`, liv.driverName, liv.number, false, 'quick_race', 3, slot, track);
    });
    const aiBrains = cars.map((c, i) => new AiDriver(c.id, seed, i));

    let clock = 0;
    const maxClock = 430; // plenty for 3 laps (~75-115s per lap depending on difficulty)
    let stuckEvents = 0;
    const lowSpeedTime = cars.map(() => 0);

    while (clock < maxClock) {
      const prevClock = clock;
      clock += FIXED_DT;

      for (let i = 0; i < cars.length; i++) {
        const input = aiBrains[i].computeInput(cars[i], cars, track, line, difficulty, FIXED_DT);
        stepVehicle(cars[i], input, track, DEFAULT_ASSISTS, FIXED_DT);
        resolveBarrierCollision(cars[i], track);
      }
      resolveCarCollisions(cars);

      for (let i = 0; i < cars.length; i++) {
        updateDriverProgress(drivers[i], cars[i], track, gates, prevClock, clock, FIXED_DT);
        if (clock > 4 && !drivers[i].finished && cars[i].speed < 1.5) {
          lowSpeedTime[i] += FIXED_DT;
          if (lowSpeedTime[i] > 5.0) stuckEvents++;
        } else {
          lowSpeedTime[i] = 0;
        }
      }

      if (drivers.every((d) => d.finished)) break;
    }

    const standings = sortStandings(drivers);
    return { standings, clock, stuckEvents };
  };

  it('completes 3 seeded 3-lap races (easy, sport, expert) with all 6 cars finishing and zero stuck rivals', () => {
    const configs: Array<{ seed: number; diff: AiDifficulty }> = [
      { seed: 101, diff: 'easy' },
      { seed: 202, diff: 'sport' },
      { seed: 303, diff: 'expert' },
    ];

    for (const cfg of configs) {
      const res = runSeededRace(cfg.seed, cfg.diff);
      const finishedCount = res.standings.filter((d) => d.finished).length;
      const bestLap = Math.min(...res.standings.map((d) => d.bestLapTime ?? Infinity));
      console.log(
        `[AI RACE seed=${cfg.seed} ${cfg.diff}] finished=${finishedCount}/6, total=${res.clock.toFixed(1)}s, bestLap=${bestLap.toFixed(2)}s, stuck=${res.stuckEvents}`,
      );
      expect(finishedCount).toBe(6);
      expect(res.stuckEvents).toBe(0);
    }
  });
});
