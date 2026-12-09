import test from 'node:test';
import assert from 'node:assert/strict';
import { seedState, solve } from '../dist/engine.mjs';
import {
  applyEdit,
  commitPlanned,
  loadState,
  markDelivered,
  planCsv,
  strandedLines,
  toggleOutage,
  toggleVehicle,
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
  assert.equal(rows[0], '"recipient","vehicle","item","quantity","cargo_units","status","reason"');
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
  assert.throws(() => applyEdit(state, form, vehicleValues(north, { start: '12:00', end: '09:00' })), /after the start/);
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
