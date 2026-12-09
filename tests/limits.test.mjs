import test from 'node:test';
import assert from 'node:assert/strict';
import { clockText, crossesMidnight, estimateRoute, seedState, solve, validateState } from '../dist/engine.mjs';
import { applyEdit, loadSheets, planCsv, waitingRecipients } from '../dist/workspace-core.mjs';

const van = (over = {}) => ({ id: 'v-1', name: 'Van', zone: 'North', capacity: 40, start: '09:00', end: '12:00', active: true, ...over });
const ask = (over = {}) => ({
  id: 'r-1', name: 'Pantry', zone: 'North', urgency: 2, start: '09:00', end: '12:00', submitted: '08:00',
  demand: { hygiene: 5 }, ...over,
});
const scenario = (over = {}) => ({
  inventory: { hygiene: 100, school: 100, pantry: 100, blanket: 100 },
  requests: [ask()],
  vehicles: [van()],
  committed: [],
  ...over,
});

test('totals by item type add up to the unit totals and never mix items', () => {
  for (const mode of ['priority', 'fifo']) {
    const plan = solve(seedState(), mode);
    const keys = Object.keys(plan.byItem);
    assert.deepEqual(keys.sort(), ['blanket', 'hygiene', 'pantry', 'school']);
    const sum = (field) => keys.reduce((total, key) => total + plan.byItem[key][field], 0);
    assert.equal(sum('requested'), plan.metrics.requested);
    assert.equal(sum('allocated'), plan.metrics.allocated);
    assert.equal(sum('criticalRequested'), plan.metrics.criticalRequested);
    assert.equal(sum('criticalAllocated'), plan.metrics.criticalAllocated);
    for (const key of keys) {
      const lines = plan.lines.filter((line) => line.item === key).reduce((total, line) => total + line.qty, 0);
      assert.equal(plan.byItem[key].allocated, lines);
    }
  }
});

test('the sample scenario keeps its published numbers with every new option off', () => {
  const urgent = solve(seedState(), 'priority').metrics;
  const fifo = solve(seedState(), 'fifo').metrics;
  assert.deepEqual([urgent.criticalAllocated, urgent.criticalRequested, urgent.allocated], [126, 128, 139]);
  assert.deepEqual([fifo.criticalAllocated, fifo.allocated], [36, 160]);
  const improved = seedState();
  improved.improve = true;
  assert.equal(solve(improved, 'priority').metrics.allocated, 139);
  assert.equal(solve(improved, 'fifo').metrics.allocated, 160);
});

test('a window that ends before it starts runs past midnight', () => {
  assert.equal(crossesMidnight({ start: '22:00', end: '02:00' }), true);
  assert.equal(crossesMidnight({ start: '09:00', end: '12:00' }), false);
  assert.throws(() => validateState(scenario({ requests: [ask({ start: '09:00', end: '09:00' })] })), /valid start and end/);
  const night = scenario({
    requests: [ask({ start: '23:00', end: '01:00' })],
    vehicles: [van({ start: '22:00', end: '04:00' })],
  });
  assert.equal(solve(night).lines.length, 1);
});

test('overnight windows overlap on the next day and do not overlap when they only share the clock', () => {
  // The shift 22:00-04:00 covers 00:30-02:00 of the next day.
  const early = scenario({ requests: [ask({ start: '00:30', end: '02:00' })], vehicles: [van({ start: '22:00', end: '04:00' })] });
  assert.equal(solve(early).lines.length, 1);
  // A morning window the shift has already finished by does not overlap.
  const morning = scenario({ requests: [ask({ start: '05:00', end: '08:00' })], vehicles: [van({ start: '22:00', end: '04:00' })] });
  const plan = solve(morning);
  assert.equal(plan.lines.length, 0);
  assert.match(plan.unmet[0].reason, /No active zone\/time-compatible vehicle/);
  // A daytime shift cannot serve a window that opens only at night.
  const day = scenario({ requests: [ask({ start: '22:00', end: '02:00' })], vehicles: [van({ start: '09:00', end: '12:00' })] });
  assert.equal(solve(day).lines.length, 0);
});

test('overnight windows can be saved from the edit forms and shown in the CSV', () => {
  const state = seedState();
  const north = state.vehicles[0];
  const next = applyEdit(state, { kind: 'vehicle', id: north.id }, {
    name: north.name, zone: north.zone, capacity: String(north.capacity), active: 'yes', start: '22:00', end: '04:00',
  });
  assert.equal(next.vehicles[0].end, '04:00');
  assert.equal(state.vehicles[0].end, '12:00');
  assert.match(planCsv(next, solve(next)), /\n/);
});

test('clock text marks the next day', () => {
  assert.equal(clockText(9 * 60), '09:00');
  assert.equal(clockText(24 * 60 + 30), '00:30 (+1)');
});

test('minutes between stops order the stops by closing time and flag a stop that cannot be reached', () => {
  const early = ask({ id: 'a', name: 'Early', start: '09:00', end: '10:00' });
  const late = ask({ id: 'b', name: 'Late', start: '09:00', end: '12:00', unload: 20 });
  const route = estimateRoute(van({ leg: 30 }), [late, early]);
  assert.deepEqual(route.stops.map((stop) => stop.request.id), ['a', 'b']);
  assert.deepEqual(route.stops.map((stop) => [stop.arrive, stop.start, stop.finish]), [[570, 570, 570], [600, 600, 620]]);
  assert.equal(route.lateCount, 0);
  const tight = estimateRoute(van({ leg: 45 }), [early, ask({ id: 'c', name: 'Close', start: '09:00', end: '10:30' })]);
  assert.equal(tight.stops[1].late, true);
  assert.equal(tight.lateCount, 1);
});

test('with no minutes entered the route check changes nothing', () => {
  const plain = solve(seedState(), 'priority');
  const zero = seedState();
  zero.vehicles.forEach((vehicle) => (vehicle.leg = 0));
  zero.requests.forEach((request) => (request.unload = 0));
  const same = solve(zero, 'priority');
  assert.deepEqual(same.lines, plain.lines);
  assert.deepEqual(same.unmet, plain.unmet);
});

test('a stop that cannot be reached in time is left unplanned with a travel reason', () => {
  const state = scenario({
    requests: [
      ask({ id: 'a', name: 'First', urgency: 3, start: '09:00', end: '10:00' }),
      ask({ id: 'b', name: 'Second', urgency: 2, start: '09:00', end: '10:30', submitted: '08:05' }),
    ],
    vehicles: [van({ leg: 50 })],
  });
  const plan = solve(state);
  assert.deepEqual(plan.lines.map((line) => line.requestId), ['a']);
  assert.equal(plan.unmet.length, 1);
  assert.match(plan.unmet[0].reason, /No time left on compatible vehicles/);
  assert.equal(waitingRecipients(state, plan)[0].reasons[0], 'no time left after earlier stops and travel');
  // The same fleet with no travel minutes serves both.
  state.vehicles[0].leg = 0;
  assert.equal(solve(state).lines.length, 2);
  assert.equal(plan.routes['v-1'].lateCount, 0);
});

test('unloading time uses up the window', () => {
  const state = scenario({
    requests: [ask({ id: 'a', start: '09:00', end: '09:30', unload: 40 })],
  });
  assert.equal(solve(state).lines.length, 0);
  state.requests[0].unload = 20;
  assert.equal(solve(state).lines.length, 1);
});

test('minutes must be whole numbers in range', () => {
  assert.throws(() => validateState(scenario({ vehicles: [van({ leg: -1 })] })), /minutes between stops/);
  assert.throws(() => validateState(scenario({ vehicles: [van({ leg: 2.5 })] })), /minutes between stops/);
  assert.throws(() => validateState(scenario({ requests: [ask({ unload: 601 })] })), /unloading minutes/);
  assert.ok(validateState(scenario({ vehicles: [van({ leg: 15 })], requests: [ask({ unload: 10 })] })));
});

test('entered minutes are stored only when used', () => {
  const state = seedState();
  const north = state.vehicles[0];
  const base = { name: north.name, zone: north.zone, capacity: String(north.capacity), active: 'yes', start: north.start, end: north.end };
  const withLeg = applyEdit(state, { kind: 'vehicle', id: north.id }, { ...base, leg: '15' });
  assert.equal(withLeg.vehicles[0].leg, 15);
  const cleared = applyEdit(withLeg, { kind: 'vehicle', id: north.id }, { ...base, leg: '' });
  assert.equal('leg' in cleared.vehicles[0], false);
  assert.deepEqual(applyEdit(state, { kind: 'vehicle', id: north.id }, base), state);
});

test('load sheets carry an estimate only when minutes were entered', () => {
  const state = scenario({
    requests: [ask({ id: 'a', name: 'Early', start: '09:00', end: '10:00', unload: 10 }), ask({ id: 'b', name: 'Late', start: '09:00', end: '12:00' })],
    vehicles: [van({ leg: 20 })],
    committed: [
      { id: 'c1', requestId: 'b', vehicleId: 'v-1', item: 'hygiene', qty: 2, status: 'dispatched' },
      { id: 'c2', requestId: 'a', vehicleId: 'v-1', item: 'hygiene', qty: 2, status: 'dispatched' },
    ],
  });
  const [sheet] = loadSheets(state);
  assert.equal(sheet.timed, true);
  assert.deepEqual(sheet.stops.map((stop) => stop.request.id), ['a', 'b']);
  assert.equal(sheet.stops[0].estimate.arrive, 9 * 60 + 20);
  state.vehicles[0].leg = 0;
  state.requests[0].unload = 0;
  const [plain] = loadSheets(state);
  assert.equal(plain.timed, false);
  assert.equal(plain.stops[0].estimate, undefined);
});

// Two vans share a window; the first is preferred (earlier end) and fills up before a request that only it can serve.
const squeeze = () => ({
  inventory: { hygiene: 30, school: 0, pantry: 0, blanket: 0 },
  requests: [
    ask({ id: 'a', name: 'Anytime', urgency: 2, start: '09:00', end: '13:00', submitted: '08:00', demand: { hygiene: 10 } }),
    ask({ id: 'b', name: 'Early only', urgency: 2, start: '09:00', end: '10:00', submitted: '08:10', demand: { hygiene: 10 } }),
  ],
  vehicles: [
    van({ id: 'v-1', name: 'Early van', capacity: 10, start: '09:00', end: '12:00' }),
    van({ id: 'v-2', name: 'Late van', capacity: 10, start: '10:30', end: '13:00' }),
  ],
  committed: [],
});

test('the improvement pass places demand the plain plan left out, and is off unless asked', () => {
  const plain = solve(squeeze(), 'fifo');
  assert.equal(plain.metrics.allocated, 10);
  assert.equal(plain.improvement, null);
  const state = squeeze();
  state.improve = true;
  const better = solve(state, 'fifo');
  assert.equal(better.metrics.allocated, 20);
  assert.equal(better.unmet.length, 0);
  assert.deepEqual(better.improvement, { moved: 1, added: 10 });
  // Only the planned request moved; every vehicle stays within capacity and stock.
  for (const [id, left] of Object.entries(better.remainingCapacity)) assert.ok(left >= 0, id);
  assert.ok(better.remainingInventory.hygiene >= 0);
  assert.ok(better.lines.some((line) => /improvement pass/.test(line.reason)));
});

test('the improvement pass never moves a locked dispatch and never lowers coverage', () => {
  const state = squeeze();
  state.improve = true;
  state.committed = [{ id: 'lock-a', requestId: 'a', vehicleId: 'v-1', item: 'hygiene', qty: 10, status: 'dispatched' }];
  const plan = solve(state, 'fifo');
  const lock = plan.lines.find((line) => line.id === 'lock-a');
  assert.equal(lock.vehicleId, 'v-1');
  assert.equal(lock.qty, 10);
  assert.equal(plan.unmet.length, 1);
  assert.equal(plan.unmet[0].requestId, 'b');
  for (const mode of ['priority', 'fifo']) {
    const base = solve({ ...seedState() }, mode).metrics;
    const seed = seedState();
    seed.improve = true;
    const improved = solve(seed, mode).metrics;
    assert.ok(improved.allocated >= base.allocated);
    assert.ok(improved.criticalAllocated >= base.criticalAllocated);
  }
});

test('the improvement pass respects travel minutes', () => {
  const state = squeeze();
  state.improve = true;
  state.vehicles[1].leg = 200;
  const plan = solve(state, 'fifo');
  assert.equal(plan.metrics.allocated, 10);
  assert.equal(plan.lines.length, 1);
});
