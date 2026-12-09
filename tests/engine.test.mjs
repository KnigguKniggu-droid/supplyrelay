import test from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS, seedState, solve, validateState } from '../dist/engine.mjs';

const keys = Object.keys(ITEMS);
const sum = arr => arr.reduce((a,b) => a+b, 0);
const clone = state => structuredClone(state);

function assertInvariants(state, result) {
  const requests = new Map(state.requests.map(r => [r.id, r]));
  const vehicles = new Map(state.vehicles.map(v => [v.id, v]));
  const ids = new Set();
  const lockedIds = new Set(state.committed.map(line => line.id));
  const stock = Object.fromEntries(keys.map(item => [item, 0]));
  const cargo = new Map(state.vehicles.map(v => [v.id, 0]));
  const demand = new Map(state.requests.map(r => [r.id, Object.fromEntries(keys.map(k => [k, 0]))]));
  const gaps = new Map(state.requests.map(r => [r.id, Object.fromEntries(keys.map(k => [k, 0]))]));
  for (const line of result.lines) {
    assert.ok(!ids.has(line.id), 'Line IDs must remain unique');
    ids.add(line.id);
    const r = requests.get(line.requestId), v = vehicles.get(line.vehicleId);
    assert.ok(r && v, 'Every line has a real request and vehicle');
    assert.ok(Number.isSafeInteger(line.qty) && line.qty > 0, 'Allocation is a positive integer');
    assert.ok(ITEMS[line.item], 'Every line has a known item');
    assert.equal(line.cu, line.qty * ITEMS[line.item].cu);
    assert.ok(v.active || lockedIds.has(line.id), 'No new shipments on inactive vehicle');
    assert.ok(v.zone === 'Any' || v.zone === r.zone, 'Vehicle zone is compatible');
    assert.ok(r.start < v.end && v.start < r.end, 'Windows overlap strictly');
    assert.ok(['planned', 'dispatched', 'delivered'].includes(line.status));
    stock[line.item] += line.qty;
    cargo.set(v.id, cargo.get(v.id) + line.cu);
    demand.get(r.id)[line.item] += line.qty;
  }
  for (const gap of result.unmet) {
    assert.ok(requests.has(gap.requestId));
    assert.ok(ITEMS[gap.item]);
    assert.ok(Number.isSafeInteger(gap.qty) && gap.qty > 0);
    gaps.get(gap.requestId)[gap.item] += gap.qty;
  }
  for (const item of keys) {
    assert.ok(stock[item] <= state.inventory[item]);
    assert.equal(stock[item] + result.remainingInventory[item], state.inventory[item]);
  }
  for (const vehicle of state.vehicles) {
    assert.ok(cargo.get(vehicle.id) <= vehicle.capacity);
    assert.equal(cargo.get(vehicle.id) + result.remainingCapacity[vehicle.id], vehicle.capacity);
  }
  for (const request of state.requests) {
    for (const item of keys) {
      assert.equal(demand.get(request.id)[item] + gaps.get(request.id)[item], request.demand[item] ?? 0);
    }
  }
  assert.equal(result.metrics.requested, sum(state.requests.map(r => sum(Object.values(r.demand)))));
  assert.equal(result.metrics.criticalRequested, sum(state.requests.filter(r => r.urgency === 3).map(r => sum(Object.values(r.demand)))));
  assert.equal(result.metrics.allocated, sum(result.lines.map(l => l.qty)));
  assert.equal(result.metrics.criticalAllocated, sum(result.lines.filter(l => requests.get(l.requestId).urgency === 3).map(l => l.qty)));
  assert.equal(result.metrics.usedCU, sum(result.lines.map(l => l.cu)));
  assert.equal(result.metrics.allocated + sum(result.unmet.map(l => l.qty)), result.metrics.requested);
  assert.ok(result.metrics.usedCU <= result.metrics.totalCU);
  for (const commitment of state.committed) {
    const line = result.lines.find(l => l.id === commitment.id);
    assert.ok(line, 'Commitment remains in result');
    for (const field of ['requestId', 'vehicleId', 'item', 'qty', 'status']) {
      assert.equal(line[field], commitment[field]);
    }
  }
}

test('seeded comparison produces reproducible, honest trade-off', () => {
  const state = seedState();
  const fifo = solve(state, 'fifo');
  const priority = solve(state, 'priority');
  assert.deepEqual(fifo.metrics, {
    requested: 279, allocated: 160, criticalRequested: 128,
    criticalAllocated: 36, usedCU: 244, totalCU: 246,
  });
  assert.deepEqual(priority.metrics, {
    requested: 279, allocated: 139, criticalRequested: 128,
    criticalAllocated: 126, usedCU: 246, totalCU: 246,
  });
  assert.ok(priority.metrics.criticalAllocated > fifo.metrics.criticalAllocated);
  assert.ok(priority.metrics.allocated < fifo.metrics.allocated);
  assertInvariants(state, fifo);
  assertInvariants(state, priority);
});

test('solver is deterministic and does not mutate inputs', () => {
  const state = seedState();
  const original = clone(state);
  for (const mode of ['fifo', 'priority']) {
    assert.deepEqual(solve(state, mode), solve(state, mode));
    assert.deepEqual(state, original);
  }
});

test('removing one vehicle triggers a real constrained replan', () => {
  const state = seedState();
  const before = solve(state);
  state.vehicles.find(v => v.id === 'v-east').active = false;
  const after = solve(state);
  assert.ok(after.metrics.criticalAllocated < before.metrics.criticalAllocated);
  assert.ok(after.lines.every(l => l.vehicleId !== 'v-east'));
  assert.equal(after.metrics.totalCU, before.metrics.totalCU - 54);
  assertInvariants(state, after);
});

test('empty inventory generates unmet demands without invalid plan', () => {
  const state = seedState();
  state.inventory = Object.fromEntries(keys.map(k => [k, 0]));
  const result = solve(state);
  assert.equal(result.lines.length, 0);
  assert.equal(result.metrics.allocated, 0);
  assert.ok(result.unmet.every(gap => gap.reason.includes('Insufficient stock')));
  assertInvariants(state, result);
});

test('no active vehicles returns all demand as unmet', () => {
  const state = seedState();
  state.vehicles.forEach(v => { v.active = false; });
  const result = solve(state);
  assert.equal(result.lines.length, 0);
  assert.equal(result.metrics.totalCU, 0);
  assert.ok(result.unmet.every(gap => gap.reason.includes('No active zone/time-compatible vehicle')));
  assertInvariants(state, result);
});

test('no touching-but-nonoverlapping time windows', () => {
  const state = {
    inventory: { hygiene: 100, school: 0, pantry: 0, blanket: 0 },
    requests: [{ id: 'r1', name: 'Request', zone: 'North', urgency: 3, start: '09:00', end: '10:00', submitted: '08:00', demand: { hygiene: 10 } }],
    vehicles: [{ id: 'v1', name: 'Van', zone: 'North', capacity: 100, start: '10:00', end: '11:00', active: true }],
    committed: [],
  };
  const result = solve(state);
  assert.equal(result.metrics.allocated, 0);
  assertInvariants(state, result);
});

test('flex vehicle is only used after compatible local vehicle', () => {
  const state = {
    inventory: { hygiene: 100, school: 0, pantry: 0, blanket: 0 },
    requests: [{ id: 'r1', name: 'Request', zone: 'North', urgency: 3, start: '09:00', end: '11:00', submitted: '08:00', demand: { hygiene: 10 } }],
    vehicles: [
      { id: 'v0', name: 'Flexible van', zone: 'Any', capacity: 100, start: '08:00', end: '10:00', active: true },
      { id: 'v1', name: 'Local van', zone: 'North', capacity: 6, start: '10:00', end: '11:00', active: true },
    ],
    committed: [],
  };
  const result = solve(state);
  assert.deepEqual(result.lines.map(l => [l.vehicleId, l.qty]), [['v1',6], ['v0',4]]);
  assertInvariants(state, result);
});

test('locked dispatch/delivery survives shock and policy switch', () => {
  const state = seedState();
  const result = solve(state);
  const lock = result.lines.find(l => l.vehicleId === 'v-east');
  state.committed.push({ ...lock, status: 'dispatched' });
  state.vehicles.find(v => v.id === 'v-east').active = false;
  const later = solve(state, 'fifo');
  assert.deepEqual(later.lines[0], state.committed[0]);
  assert.equal(later.lines.filter(l => l.vehicleId === 'v-east').length, 1);
  assertInvariants(state, later);
  state.committed[0].status = 'delivered';
  const delivered = solve(state);
  assert.equal(delivered.lines[0].status, 'delivered');
  assertInvariants(state, delivered);
});

test('partial commitment can create a new unique planned line for remainder', () => {
  const state = seedState();
  const first = solve(state).lines[0];
  assert.ok(first.qty > 1);
  const qty = first.qty - 1;
  state.committed.push({ ...first, qty, cu: qty * ITEMS[first.item].cu, status: 'dispatched' });
  const result = solve(state);
  assert.ok(result.lines.some(l => l.id !== first.id && l.requestId === first.requestId && l.vehicleId === first.vehicleId && l.item === first.item));
  assertInvariants(state, result);
});

test('invalid inventory, duplicate IDs, times, and mode are rejected', () => {
  assert.throws(() => solve(seedState(), 'bad'), /mode/);
  const s = seedState();
  s.inventory.hygiene = -1;
  assert.throws(() => validateState(s), /Inventory/);
  s.inventory.hygiene = 60;
  s.requests.push(clone(s.requests[0]));
  assert.throws(() => solve(s), /unique/);
  s.requests.pop();
  s.requests[0].start = '27:00';
  assert.throws(() => solve(s), /valid start/);
});

test('invalid commitment changes are rejected rather than silently erasing work', () => {
  const state = seedState();
  const lock = { ...solve(state).lines[0], status: 'dispatched' };
  state.committed.push(lock);
  assert.equal(validateState(state), true);
  state.inventory[lock.item] = lock.qty - 1;
  assert.throws(() => solve(state), /Locked commitments exceed inventory/);
});

test('empty scenario has a stable representation', () => {
  const state = { inventory: { hygiene: 0, school: 0, pantry: 0, blanket: 0 }, requests: [], vehicles: [], committed: [] };
  const result = solve(state);
  assert.deepEqual(result.metrics, { requested: 0, allocated: 0, criticalRequested: 0, criticalAllocated: 0, usedCU: 0, totalCU: 0 });
  assert.deepEqual(result.lines, []);
  assert.deepEqual(result.unmet, []);
  assertInvariants(state, result);
});

test('deterministic randomized scenarios preserve all constraints in both modes', () => {
  let seed = 0x1234abcd;
  const next = n => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed % n;
  };
  const zones = ['North', 'South', 'East', 'West'];
  for (let i = 0; i < 200; i++) {
    let state = seedState();
    state.inventory = Object.fromEntries(keys.map(k => [k, next(64)]));
    state.requests.forEach(r => {
      r.zone = zones[next(4)];
      r.urgency = next(3) + 1;
      r.demand = Object.fromEntries(keys.map(k => [k, next(21)]));
    });
    state.vehicles.forEach(v => {
      v.active = next(4) !== 0;
      v.capacity = next(90);
      v.zone = [...zones, 'Any'][next(5)];
    });
    for (const mode of ['fifo', 'priority']) {
      const result = solve(state, mode);
      assertInvariants(state, result);
      assert.deepEqual(result, solve(state, mode));
    }
    // Dispatch a random eligible line, then replan under a potentially different policy.
    const plan = solve(state);
    if (plan.lines.length) {
      state.committed = [{ ...plan.lines[next(plan.lines.length)], status: 'dispatched' }];
      state.vehicles.find(v => v.id === state.committed[0].vehicleId).active = false;
      assertInvariants(state, solve(state, 'fifo'));
      assertInvariants(state, solve(state, 'priority'));
    }
  }
});

// The two walkthrough scenarios shown in the demo. If the sample data or allocator
// changes these numbers, the written demo script has to change with it.
const dispatchRequest = (state, requestId) => {
  state.committed = solve(state).lines
    .filter((line) => line.requestId === requestId)
    .map((line) => ({ ...line, status: 'dispatched' }));
};
const total = (lines) => lines.reduce((sum, line) => sum + line.qty, 0);

test('demo scenario: dispatch North Family Support, then lose South Van', () => {
  const state = seedState();
  dispatchRequest(state, 'r-005');
  const locked = structuredClone(state.committed);
  assert.equal(total(locked), 34);
  state.vehicles.find((v) => v.id === 'v-south').active = false;
  const plan = solve(state);
  assert.equal(plan.metrics.criticalAllocated, 110);
  assert.equal(plan.metrics.allocated, 113);
  assert.deepEqual(state.committed, locked);
});

test('demo scenario: units already dispatched on an offline van stay locked', () => {
  const state = seedState();
  dispatchRequest(state, 'r-007');
  const locked = structuredClone(state.committed);
  assert.equal(total(locked), 32);
  state.vehicles.find((v) => v.id === 'v-south').active = false;
  solve(state);
  assert.equal(total(state.committed.filter((l) => l.vehicleId === 'v-south')), 31);
  assert.deepEqual(state.committed, locked);
});
