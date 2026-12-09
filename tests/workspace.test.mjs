import test from 'node:test';
import assert from 'node:assert/strict';
import { seedState, solve, validateState } from '../dist/engine.mjs';
import {
  applyEdit,
  cancelDispatch,
  commitPlanned,
  filledRequests,
  loadSheets,
  loadState,
  moveDispatch,
  moveTargets,
  markDelivered,
  planCsv,
  removeRecord,
  restoreRecord,
  strandedLines,
  toggleOutage,
  toggleVehicle,
  undoDelivery,
  waitingRecipients,
} from '../dist/workspace-core.mjs';

const total = (lines) => lines.reduce((sum, line) => sum + line.qty, 0);
const vehicle = (state, id) => state.vehicles.find((entry) => entry.id === id);
const vehicleValues = (v, changes = {}) => ({ ...v, active: v.active ? 'yes' : 'no', ...changes });

test('saved work is restored, including commitments', () => {
  const state = seedState();
  commitPlanned(state, 'priority', 'r-005');
  const loaded = loadState(JSON.stringify(state));
  assert.equal(loaded.recovered, false);
  assert.deepEqual(loaded.state.committed, state.committed);
});

test('nothing saved gives the sample scenario without a warning', () => {
  for (const raw of [null, '', 'null']) {
    assert.deepEqual(loadState(raw), { state: seedState(), recovered: false });
  }
});

test('unreadable saved data gives the sample scenario and says so', () => {
  const broken = seedState();
  broken.inventory.hygiene = -1;
  for (const raw of ['{not json', '{}', JSON.stringify(broken)]) {
    assert.deepEqual(loadState(raw), { state: seedState(), recovered: true });
  }
});

test('committing one request locks only that request', () => {
  const state = seedState();
  const lines = commitPlanned(state, 'priority', 'r-005');
  assert.equal(total(lines), 34);
  assert.ok(state.committed.every((line) => line.requestId === 'r-005' && line.status === 'dispatched'));
  assert.equal(commitPlanned(state, 'priority', 'r-005').length, 0);
});

test('committing everything leaves nothing to plan under either policy', () => {
  const state = seedState();
  assert.equal(total(commitPlanned(state, 'priority')), 139);
  for (const mode of ['priority', 'fifo']) {
    assert.ok(solve(state, mode).lines.every((line) => line.status !== 'planned'));
  }
});

test('delivery confirmation changes one line and ignores unknown ids', () => {
  const state = seedState();
  commitPlanned(state, 'priority', 'r-005');
  assert.equal(markDelivered(state, state.committed[0].id), true);
  assert.deepEqual(
    state.committed.map((line) => line.status),
    ['delivered', 'dispatched', 'dispatched', 'dispatched']
  );
  assert.equal(markDelivered(state, 'nope'), false);
});

test('outage button takes the largest van offline, then restores it', () => {
  const state = seedState();
  assert.equal(toggleOutage(state), 'South Van taken offline. Plan recalculated.');
  assert.equal(vehicle(state, 'v-south').active, false);
  assert.equal(toggleOutage(state), 'South Van restored. Plan recalculated.');
  assert.deepEqual(state, seedState());
});

test('outage button restores every offline vehicle at once', () => {
  const state = seedState();
  toggleVehicle(state, 'v-south');
  toggleVehicle(state, state.vehicles.find((v) => v.active).id);
  assert.equal(toggleOutage(state), '2 vehicles restored. Plan recalculated.');
  assert.ok(state.vehicles.every((v) => v.active));
  assert.equal(toggleVehicle(state, 'missing'), null);
});

test('stranded lines are the dispatched ones on offline vehicles', () => {
  const state = seedState();
  commitPlanned(state, 'priority', 'r-007');
  assert.equal(strandedLines(state).length, 0);
  toggleVehicle(state, 'v-south');
  assert.equal(total(strandedLines(state)), 31);
  strandedLines(state).forEach((line) => markDelivered(state, line.id));
  assert.equal(strandedLines(state).length, 0);
});

test('CSV lists assigned and unmet lines and quotes risky text', () => {
  const state = seedState();
  state.requests.find((r) => r.id === 'r-005').name = '=SUM(A1) "north"';
  const plan = solve(state);
  const rows = planCsv(state, plan).split('\n');
  assert.equal(
    rows[0],
    '"recipient","vehicle","item","quantity","cargo_units","status","reason","urgency","zone","window"'
  );
  assert.ok(rows.slice(1).every((row) => /"(critical|high|standard)","(North|South|East|West)","\d\d:\d\d-\d\d:\d\d"$/.test(row)));
  assert.equal(rows.length, 1 + plan.lines.length + plan.unmet.length);
  assert.ok(rows.some((row) => row.startsWith(`"'=SUM(A1) ""north""",`)));
  assert.equal(rows.filter((row) => row.includes('"unmet"')).length, plan.unmet.length);
});

test('a new request is added and the input state is left alone', () => {
  const state = seedState();
  const values = { name: ' Test Group ', zone: 'North', urgency: '2', submitted: '09:00', start: '10:00', end: '12:00' };
  const next = applyEdit(state, { kind: 'request', id: '', newId: 'R-TEST' }, { ...values, 'item-hygiene': '3' });
  assert.equal(next.requests.at(-1).name, 'Test Group');
  assert.equal(next.requests.at(-1).id, 'R-TEST');
  assert.equal(next.requests.at(-1).demand.hygiene, 3);
  assert.deepEqual(state, seedState());
});

test('rejected edits explain why', () => {
  const state = seedState();
  const north = state.vehicles[0];
  const form = { kind: 'vehicle', id: north.id };
  assert.throws(() => applyEdit(state, form, vehicleValues(north, { start: '12:00', end: '12:00' })), /differ from the start/);
  assert.throws(() => applyEdit(state, form, vehicleValues(north, { name: '  ' })), /vehicle name/);
  const request = { kind: 'request', id: '', newId: 'R-TEST' };
  assert.throws(
    () => applyEdit(state, request, { name: 'A', zone: 'North', urgency: '1', start: '10:00', end: '12:00' }),
    /at least one requested item/
  );
  assert.deepEqual(state, seedState());
});

test('stock cannot be cut below what is already committed', () => {
  const state = seedState();
  commitPlanned(state, 'priority', 'r-005');
  const values = Object.fromEntries(Object.keys(state.inventory).map((key) => ['item-' + key, '0']));
  assert.throws(() => applyEdit(state, { kind: 'inventory' }, values), /exceed inventory/);
});

test('waiting list names every unmet recipient, most urgent first', () => {
  const state = seedState();
  const plan = solve(state);
  const waiting = waitingRecipients(state, plan);
  assert.equal(waiting.length, 7);
  assert.equal(waiting[0].name, 'West Emergency Support');
  assert.deepEqual(waiting[0].reasons, ['out of stock', 'no vehicle space']);
  assert.equal(
    waiting.reduce((sum, w) => sum + w.units, 0),
    plan.metrics.requested - plan.metrics.allocated
  );
  assert.deepEqual(
    waiting.map((w) => w.urgency),
    [...waiting.map((w) => w.urgency)].sort((a, b) => b - a)
  );
});

test('a delivery confirmation can be undone', () => {
  const state = seedState();
  commitPlanned(state, 'priority', 'r-005');
  const id = state.committed[0].id;
  assert.equal(undoDelivery(state, id), false);
  markDelivered(state, id);
  assert.equal(undoDelivery(state, id), true);
  assert.equal(state.committed[0].status, 'dispatched');
});

test('cancelling a dispatch frees only that line, and never a delivered one', () => {
  const state = seedState();
  commitPlanned(state, 'priority', 'r-005');
  const [first, second] = state.committed;
  markDelivered(state, second.id);
  assert.equal(cancelDispatch(state, second.id), null);
  assert.equal(cancelDispatch(state, first.id).qty, first.qty);
  assert.equal(state.committed.length, 3);
  assert.doesNotThrow(() => solve(state));
});

test('stranded cargo can be released so an active vehicle can take it', () => {
  const state = seedState();
  commitPlanned(state, 'priority', 'r-007');
  toggleVehicle(state, 'v-south');
  for (const line of strandedLines(state)) cancelDispatch(state, line.id);
  assert.equal(strandedLines(state).length, 0);
  assert.ok(solve(state).lines.every((line) => line.status !== 'planned' || line.vehicleId !== 'v-south'));
});

test('a vehicle can be added and removed, and so can a request', () => {
  const values = { name: 'Church Van', zone: 'Any', capacity: '40', active: 'yes', start: '09:00', end: '13:00' };
  const state = applyEdit(seedState(), { kind: 'vehicle', id: '', newId: 'V-TEST' }, values);
  assert.equal(state.vehicles.length, 6);
  assert.ok(solve(state).metrics.totalCU > 246);
  assert.equal(removeRecord(state, 'vehicle', 'V-TEST').record.id, 'V-TEST');
  assert.equal(removeRecord(state, 'request', 'r-005').index, 4);
  assert.equal(state.requests.length, 9);
  assert.equal(removeRecord(state, 'request', 'missing'), null);
  assert.doesNotThrow(() => solve(state));
});

test('records with commitments cannot be removed', () => {
  const state = seedState();
  commitPlanned(state, 'priority', 'r-005');
  assert.throws(() => removeRecord(state, 'request', 'r-005'), /cannot be removed/);
  assert.throws(() => removeRecord(state, 'vehicle', 'v-north'), /cannot be removed/);
});

test('an incompatible edit is explained with names, not internal ids', () => {
  const state = seedState();
  commitPlanned(state, 'priority', 'r-005');
  const north = vehicle(state, 'v-north');
  assert.throws(
    () => applyEdit(state, { kind: 'vehicle', id: 'v-north' }, vehicleValues(north, { start: '13:00', end: '15:00' })),
    (error) => /North Van already carries dispatched cargo for North Family Support/.test(error.message)
  );
});

test('filled requests are counted separately from units', () => {
  const state = seedState();
  const plan = solve(state);
  const filled = filledRequests(state, plan);
  assert.equal(filled.all.total, 10);
  assert.equal(filled.all.filled, 10 - waitingRecipients(state, plan).length);
  assert.ok(filled.critical.filled < filled.critical.total);
});

test('undoing a removal puts the record back exactly where it was', () => {
  const state = loadState(null).state;
  const original = structuredClone(state);
  for (const [kind, id] of [
    ['request', 'r-005'],
    ['vehicle', 'v-south'],
  ]) {
    const removal = removeRecord(state, kind, id);
    assert.notDeepEqual(state, original);
    assert.equal(restoreRecord(state, removal), true);
    assert.deepEqual(state, original);
    assert.equal(restoreRecord(state, removal), false);
    assert.deepEqual(state, original);
  }
});

test('a stranded load moves only when the coordinator picks a vehicle that can take all of it', () => {
  const state = loadState(null).state;
  commitPlanned(state, 'priority', 'r-007');
  const find = (item, vehicleId) => state.committed.find((l) => l.item === item && l.vehicleId === vehicleId);
  const hygiene = find('hygiene', 'v-south');
  assert.deepEqual(moveTargets(state, hygiene.id), [], 'nothing moves while its vehicle is active');

  toggleVehicle(state, 'v-south');
  assert.deepEqual(
    moveTargets(state, hygiene.id).map((t) => [t.vehicle.id, t.free]),
    [['v-flex', 33]],
  );
  const before = structuredClone(state);
  solve(state, 'priority');
  assert.deepEqual(state, before, 'replanning never moves a commitment');
  assert.equal(moveDispatch(state, hygiene.id, 'v-north'), null, 'wrong zone is refused');
  assert.equal(moveDispatch(state, hygiene.id, 'v-south'), null, 'offline vehicle is refused');
  assert.deepEqual(state, before);

  const moved = moveDispatch(state, hygiene.id, 'v-flex');
  assert.equal(moved.vehicleId, 'v-flex');
  assert.equal(moved.status, 'dispatched');
  assert.equal(moved.qty, 12);
  assert.match(moved.reason, /from South Van/);
  assert.deepEqual(
    state.committed.filter((l) => l.id !== hygiene.id),
    before.committed.filter((l) => l.id !== hygiene.id),
  );
  assert.equal(validateState(state), true);

  // The 32-unit pantry load no longer fits in the 21 units the flexible vehicle has left.
  assert.deepEqual(moveTargets(state, find('pantry', 'v-south').id), []);
});

test('a delivered line cannot be moved', () => {
  const state = loadState(null).state;
  commitPlanned(state, 'priority', 'r-007');
  const line = state.committed.find((l) => l.vehicleId === 'v-south');
  markDelivered(state, line.id);
  toggleVehicle(state, 'v-south');
  assert.deepEqual(moveTargets(state, line.id), []);
  assert.equal(moveDispatch(state, line.id, 'v-flex'), null);
});

test('load sheets list only what is dispatched and not yet delivered, by receiving window', () => {
  const state = loadState(null).state;
  assert.deepEqual(loadSheets(state), []);
  commitPlanned(state, 'priority', 'r-007');
  commitPlanned(state, 'priority', 'r-002');
  const sheets = loadSheets(state);
  const south = sheets.find((sheet) => sheet.vehicle.id === 'v-south');
  assert.deepEqual(
    south.stops.map((stop) => stop.request.id),
    ['r-002', 'r-007'].filter((id) => state.committed.some((l) => l.requestId === id && l.vehicleId === 'v-south')),
  );
  const open = state.committed.filter((l) => l.status === 'dispatched');
  assert.equal(
    sheets.reduce((total, sheet) => total + sheet.units, 0),
    open.reduce((total, l) => total + l.qty, 0),
  );
  assert.equal(
    sheets.reduce((total, sheet) => total + sheet.cargo, 0),
    open.reduce((total, l) => total + l.cu, 0),
  );
  const before = structuredClone(state);
  loadSheets(state);
  assert.deepEqual(state, before);
  for (const line of state.committed) markDelivered(state, line.id);
  assert.deepEqual(loadSheets(state), []);
});

test('waiting list says every vehicle is offline when none is in service', () => {
  const state = seedState();
  state.vehicles.forEach((vehicle) => (vehicle.active = false));
  const waiting = waitingRecipients(state, solve(state));
  assert.equal(waiting.length, 10);
  assert.ok(waiting.every((entry) => entry.reasons.includes('every vehicle is offline')));
  // One vehicle back in service restores the zone and hours explanation for those it cannot serve.
  state.vehicles.find((vehicle) => vehicle.id === 'v-north').active = true;
  const some = waitingRecipients(state, solve(state));
  assert.ok(!some.some((entry) => entry.reasons.includes('every vehicle is offline')));
});
