import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateRoute, seedState, solve, validateState } from '../dist/engine.mjs';
import { STORAGE_KEY, applyEdit, commitPlanned, loadSheets, loadState, moveTargets, planCsv, strandedLines, waitingRecipients } from '../dist/workspace-core.mjs';

const van = (over = {}) => ({ id: 'v1', name: 'Van', zone: 'North', capacity: 40, start: '22:00', end: '04:00', active: true, ...over });
const ask = (over = {}) => ({ id: 'r1', name: 'Night', zone: 'North', urgency: 3, start: '23:00', end: '02:00', submitted: '08:00', demand: { hygiene: 5 }, ...over });
const scenario = (over = {}) => ({
  inventory: { hygiene: 50, school: 0, pantry: 0, blanket: 0 },
  requests: [ask()], vehicles: [van()], committed: [], ...over,
});

test('a saved v31 workspace loads untouched and gives the published numbers', () => {
  assert.equal(STORAGE_KEY, 'supplyrelay-workspace-v1');
  const raw = JSON.stringify(seedState());
  const { state, recovered } = loadState(raw);
  assert.equal(recovered, false);
  assert.deepEqual(state, seedState());
  assert.equal(solve(state, 'priority').metrics.allocated, 139);
  assert.equal(solve(state, 'fifo').metrics.allocated, 160);
});

test('new settings survive a save and load', () => {
  const state = seedState();
  state.improve = true;
  state.vehicles[0].leg = 20;
  state.requests[0].unload = 5;
  const loaded = loadState(JSON.stringify(state));
  assert.equal(loaded.recovered, false);
  assert.deepEqual(loaded.state, state);
});

test('totals too large to add exactly are refused, large exact ones are not', () => {
  const big = 9007199254740991;
  assert.throws(() => solve(scenario({ inventory: { hygiene: big, school: big, pantry: 0, blanket: 0 } })), /counted exactly/);
  assert.throws(() => solve(scenario({ requests: [ask({ demand: { hygiene: big, school: 1 } })] })), /counted exactly/);
  assert.throws(() => solve(scenario({ vehicles: [van({ capacity: big }), van({ id: 'v2', capacity: 1 })] })), /counted exactly/);
  const ok = solve(scenario({ inventory: { hygiene: 1e12, school: 0, pantry: 0, blanket: 0 }, requests: [ask({ demand: { hygiene: 1e12 } })], vehicles: [van({ capacity: 1e12 })] }));
  assert.equal(ok.metrics.allocated, 1e12);
});

test('every vehicle offline leaves a clear reason, with or without the improvement pass', () => {
  for (const improve of [false, true]) {
    const state = scenario({ vehicles: [van({ active: false })] });
    state.improve = improve;
    const plan = solve(state);
    assert.equal(plan.lines.length, 0);
    assert.equal(plan.metrics.totalCU, 0);
    assert.deepEqual(waitingRecipients(state, plan)[0].reasons, ['every vehicle is offline']);
  }
});

test('zero stock and an empty fleet do not break the new results', () => {
  const state = scenario({ inventory: { hygiene: 0, school: 0, pantry: 0, blanket: 0 }, vehicles: [] });
  state.improve = true;
  const plan = solve(state);
  assert.equal(plan.byItem.hygiene.requested, 5);
  assert.equal(plan.byItem.hygiene.allocated, 0);
  assert.deepEqual(plan.routes, {});
  assert.deepEqual(plan.improvement, { moved: 0, added: 0 });
});

test('an overnight load can be moved after an outage and stays locked', () => {
  const state = scenario({ vehicles: [van(), van({ id: 'v2', name: 'Second van' })] });
  commitPlanned(state, 'priority', 'r1');
  const line = state.committed[0];
  state.vehicles.find((vehicle) => vehicle.id === line.vehicleId).active = false;
  state.improve = true;
  assert.equal(strandedLines(state).length, 1);
  const other = line.vehicleId === 'v1' ? 'v2' : 'v1';
  assert.deepEqual(moveTargets(state, line.id).map((target) => target.vehicle.id), [other]);
  const plan = solve(state);
  const kept = plan.lines.find((entry) => entry.id === line.id);
  assert.equal(kept.vehicleId, line.vehicleId);
  assert.equal(kept.status, 'dispatched');
});

test('load sheets follow the night shift, not the clock text', () => {
  const state = scenario({
    requests: [ask(), ask({ id: 'r2', name: 'Dawn Kitchen', start: '01:00', end: '03:00' })],
  });
  state.committed = solve(state).lines.map((line) => ({ ...line, status: 'dispatched' }));
  assert.deepEqual(loadSheets(state)[0].stops.map((stop) => stop.request.name), ['Night', 'Dawn Kitchen']);
});

test('minutes that are not numbers are refused, not ignored', () => {
  const state = seedState();
  const north = state.vehicles[0];
  const base = { name: north.name, zone: north.zone, capacity: '40', active: 'yes', start: north.start, end: north.end };
  for (const leg of ['abc', '-5', '2.5', '601', '1e9']) {
    assert.throws(() => applyEdit(state, { kind: 'vehicle', id: north.id }, { ...base, leg }), /minutes/i, `leg ${leg}`);
  }
  const request = { name: 'A', zone: 'North', urgency: '1', submitted: '08:00', start: '09:00', end: '10:00', 'item-hygiene': '1' };
  for (const unload of ['abc', '-1', '1.5']) {
    assert.throws(() => applyEdit(state, { kind: 'request', id: '', newId: 'R-X' }, { ...request, unload }), /minutes|unloading/i, `unload ${unload}`);
  }
  assert.deepEqual(state, seedState());
});

test('CSV cells from hostile names stay inert and one row per line', () => {
  const names = ['=HYPERLINK("http://x")', '+1', '-1+2', '@SUM(A1)', '\t=1', '  =2', 'a "quoted", name', 'two\nlines'];
  const state = scenario({
    requests: names.map((name, index) => ask({ id: 'r' + index, name, demand: { hygiene: 1 } })),
    vehicles: [van({ capacity: 100 })],
  });
  const csv = planCsv(state, solve(state));
  const cells = [...csv.matchAll(/^"((?:[^"]|"")*)"/gm)].map((match) => match[1].replaceAll('""', '"'));
  for (const cell of cells.slice(1)) assert.doesNotMatch(cell, /^\s*[=+\-@]/, cell);
  assert.ok(cells.some((cell) => cell === "'=HYPERLINK(\"http://x\")"));
  assert.ok(csv.includes('"two\nlines"'));
});

// A seeded generator keeps this check repeatable.
function scenarioFromSeed(seed) {
  const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const int = (a, b) => a + Math.floor(next() * (b - a + 1));
  const clock = (m) => String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const window = () => { const start = int(0, 47) * 30; return [clock(start), clock(start + int(1, 12) * 30)]; };
  const zones = ['North', 'South', 'East', 'West'];
  const items = ['hygiene', 'school', 'pantry', 'blanket'];
  const requests = Array.from({ length: int(1, 8) }, (_, i) => {
    const [start, end] = window();
    const demand = {};
    for (const key of items) if (next() < 0.6) demand[key] = int(0, 25);
    return { id: 'r' + i, name: 'R' + i, zone: zones[int(0, 3)], urgency: int(1, 3), start, end, submitted: clock(int(0, 47) * 30), demand, ...(next() < 0.4 ? { unload: int(0, 30) } : {}) };
  });
  const vehicles = Array.from({ length: int(1, 5) }, (_, i) => {
    const [start, end] = window();
    return { id: 'v' + i, name: 'V' + i, zone: next() < 0.3 ? 'Any' : zones[int(0, 3)], capacity: int(0, 60), start, end, active: next() < 0.85, ...(next() < 0.5 ? { leg: int(0, 60) } : {}) };
  });
  return { inventory: Object.fromEntries(items.map((key) => [key, int(0, 80)])), requests, vehicles, committed: [], pick: next };
}

test('over 600 random scenarios the improvement pass keeps every promise', () => {
  const cu = { hygiene: 1, school: 1, pantry: 2, blanket: 3 };
  for (let seed = 1; seed <= 300; seed++) {
    for (const mode of ['priority', 'fifo']) {
      const { pick, ...base } = scenarioFromSeed(seed);
      const first = solve(base, mode);
      const state = structuredClone(base);
      state.committed = first.lines.filter(() => pick() < 0.35).map((line) => ({ id: 'c-' + line.id, requestId: line.requestId, vehicleId: line.vehicleId, item: line.item, qty: line.qty, status: 'dispatched' }));
      if (pick() < 0.4) state.vehicles[0].active = false;
      const frozen = JSON.stringify(state);
      const plain = solve(state, mode);
      const improvedState = { ...structuredClone(state), improve: true };
      const better = solve(improvedState, mode);
      const label = `seed ${seed} ${mode}`;
      assert.equal(JSON.stringify(state), frozen, label + ' input changed');
      assert.deepEqual(solve(improvedState, mode), better, label + ' not repeatable');
      assert.ok(better.metrics.allocated >= plain.metrics.allocated, label);
      assert.ok(better.metrics.criticalAllocated >= plain.metrics.criticalAllocated, label);
      for (const request of state.requests) {
        const got = (plan) => plan.lines.filter((line) => line.requestId === request.id).reduce((sum, line) => sum + line.qty, 0);
        assert.ok(got(better) >= got(plain), `${label} ${request.id} got less`);
      }
      for (const plan of [plain, better]) {
        for (const left of Object.values(plan.remainingCapacity)) assert.ok(left >= 0, label + ' capacity');
        for (const left of Object.values(plan.remainingInventory)) assert.ok(left >= 0, label + ' stock');
        for (const line of plan.lines) assert.equal(line.cu, line.qty * cu[line.item], label);
        assert.equal(new Set(plan.lines.map((line) => line.id)).size, plan.lines.length, label + ' ids');
        for (const lock of state.committed) {
          const kept = plan.lines.find((line) => line.id === lock.id);
          assert.ok(kept && kept.vehicleId === lock.vehicleId && kept.qty === lock.qty, label + ' lock moved');
        }
        for (const key of Object.keys(cu)) {
          const asked = state.requests.reduce((sum, request) => sum + (request.demand[key] || 0), 0);
          const unmet = plan.unmet.filter((line) => line.item === key).reduce((sum, line) => sum + line.qty, 0);
          assert.equal(plan.byItem[key].allocated + unmet, asked, label + ' conservation');
        }
        for (const vehicle of state.vehicles.filter((entry) => entry.active)) {
          const locked = new Set(state.committed.filter((line) => line.vehicleId === vehicle.id).map((line) => line.requestId));
          const stops = [...new Set(plan.lines.filter((line) => line.vehicleId === vehicle.id).map((line) => line.requestId))].map((id) => state.requests.find((request) => request.id === id));
          if (!(vehicle.leg > 0) && !stops.some((stop) => stop.unload > 0)) continue;
          for (const stop of estimateRoute(vehicle, stops).stops) assert.ok(!stop.late || locked.has(stop.request.id), `${label} ${vehicle.id} ${stop.request.id} late`);
        }
      }
    }
  }
});
