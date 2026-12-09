import test from 'node:test';
import assert from 'node:assert/strict';
import { seedState, solve, validateState } from '../dist/engine.mjs';
import { applyEdit, loadState, planCsv } from '../dist/workspace-core.mjs';

const van = (over = {}) => ({ id: 'v-1', name: 'Van', zone: 'North', capacity: 20, start: '09:00', end: '12:00', active: true, ...over });
const ask = (over = {}) => ({
  id: 'r-1', name: 'Pantry', zone: 'North', urgency: 2, start: '09:00', end: '12:00', submitted: '08:00',
  demand: { hygiene: 5 }, ...over,
});
const scenario = (over = {}) => ({
  inventory: { hygiene: 10, school: 10, pantry: 10, blanket: 10 },
  requests: [ask()],
  vehicles: [van()],
  committed: [],
  ...over,
});
const units = (lines) => lines.reduce((sum, line) => sum + line.qty, 0);

test('one request and one van gives one full assignment under both policies', () => {
  for (const mode of ['priority', 'fifo']) {
    const plan = solve(scenario(), mode);
    assert.equal(plan.lines.length, 1);
    assert.equal(units(plan.lines), 5);
    assert.deepEqual(plan.unmet, []);
  }
});

test('zero stock leaves every requested unit unmet with a reason', () => {
  const state = scenario({ inventory: { hygiene: 0, school: 0, pantry: 0, blanket: 0 } });
  for (const mode of ['priority', 'fifo']) {
    const plan = solve(state, mode);
    assert.deepEqual(plan.lines, []);
    assert.equal(units(plan.unmet), 5);
    assert.ok(plan.unmet.every((gap) => typeof gap.reason === 'string' && gap.reason.length > 0));
  }
});

test('a request with no demand and a scenario with nothing in it are both fine', () => {
  assert.deepEqual(solve(scenario({ requests: [ask({ demand: {} })] })).lines, []);
  assert.deepEqual(solve(scenario({ requests: [], vehicles: [] })).lines, []);
});

test('every vehicle offline leaves every unit unmet', () => {
  const plan = solve(scenario({ vehicles: [van({ active: false }), van({ id: 'v-2', active: false })] }));
  assert.deepEqual(plan.lines, []);
  assert.equal(units(plan.unmet), 5);
});

test('a van with zero capacity carries nothing', () => {
  const plan = solve(scenario({ vehicles: [van({ capacity: 0 })] }));
  assert.deepEqual(plan.lines, []);
  assert.equal(units(plan.unmet), 5);
});

test('very large stock, demand and capacity stay exact', () => {
  const big = 1e12;
  const state = scenario({
    inventory: { hygiene: big, school: 0, pantry: 0, blanket: 0 },
    requests: [ask({ demand: { hygiene: big } }), ask({ id: 'r-2', name: 'Second', demand: { hygiene: big } })],
    vehicles: [van({ capacity: big * 3 })],
  });
  const plan = solve(state);
  assert.equal(units(plan.lines), big);
  assert.equal(units(plan.unmet), big);
  assert.equal(plan.metrics.allocated + units(plan.unmet), plan.metrics.requested);
});

test('numbers beyond the safe integer range are rejected, not rounded', () => {
  assert.throws(() => validateState(scenario({ inventory: { hygiene: 2 ** 53, school: 0, pantry: 0, blanket: 0 } })));
  assert.throws(() => validateState(scenario({ vehicles: [van({ capacity: 1.5 })] })));
  assert.throws(() => validateState(scenario({ vehicles: [van({ capacity: Infinity })] })));
  assert.throws(() => validateState(scenario({ requests: [ask({ demand: { hygiene: NaN } })] })));
});

test('ties are broken the same way whatever order the lists arrive in', () => {
  const twin = (id) => ask({ id, name: 'Twin ' + id, demand: { hygiene: 8 } });
  const requests = ['r-a', 'r-b', 'r-c'].map(twin);
  const state = scenario({ inventory: { hygiene: 10, school: 0, pantry: 0, blanket: 0 }, requests });
  const shape = (plan) =>
    plan.lines.map((l) => `${l.requestId}:${l.item}:${l.qty}`).sort().join('|');
  for (const mode of ['priority', 'fifo']) {
    const forward = shape(solve(state, mode));
    const backward = shape(solve({ ...state, requests: [...requests].reverse() }, mode));
    assert.equal(forward, backward);
  }
});

// A small RFC 4180 reader, so the CSV is checked the way Excel or a parser reads it.
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

test('CSV reads back with ten columns on every row, whatever the names contain', () => {
  const names = ['Plain', 'Comma, Inc.', 'Quote "Hall"', 'Line\nbreak', '=1+1', '+SUM(A1)', '-2 Club', '@cmd', '\tTabbed', 'Café Ñandú 社区', "O'Neil"];
  const state = scenario({
    inventory: { hygiene: 5, school: 0, pantry: 0, blanket: 0 },
    requests: names.map((name, i) => ask({ id: `r-${i}`, name, demand: { hygiene: 2 } })),
  });
  const rows = parseCsv(planCsv(state, solve(state)));
  assert.ok(rows.every((row) => row.length === 10), 'every row has ten cells');
  const recipients = rows.slice(1).map((row) => row[0]);
  for (const name of names) {
    const shown = recipients.find((cell) => cell === name || cell === "'" + name);
    assert.ok(shown !== undefined, `recipient ${JSON.stringify(name)} survives`);
    if (/^[\s]*[=+\-@]|^[\t\r\n]/.test(name)) assert.ok(shown.startsWith("'"), 'formula text is defused');
  }
  assert.ok(rows.slice(1).every((row) => /^\d+$/.test(row[3]) && /^\d+$/.test(row[4])), 'numbers stay numeric');
});

test('an empty plan still gives a header row', () => {
  const state = scenario({ requests: [], vehicles: [] });
  assert.equal(parseCsv(planCsv(state, solve(state))).length, 1);
});

test('damaged saved data of many shapes falls back to the sample without throwing', () => {
  const seed = seedState();
  const cases = [
    'true', '42', '"text"', '[]', '{"inventory":null}',
    JSON.stringify({ ...seed, requests: 'none' }),
    JSON.stringify({ ...seed, vehicles: [{}] }),
    JSON.stringify({ ...seed, committed: [{ id: 'x' }] }),
    JSON.stringify({ ...seed, requests: [{ ...seed.requests[0], demand: { hygiene: -3 } }] }),
    JSON.stringify({ ...seed, requests: [{ ...seed.requests[0], start: '25:00' }] }),
    JSON.stringify({ ...seed, requests: [seed.requests[0], seed.requests[0]] }),
    '{"inventory":{"hygiene":1e999,"school":0,"pantry":0,"blanket":0},"requests":[],"vehicles":[]}',
    '\u0000\u0001',
  ];
  for (const raw of cases) {
    const loaded = loadState(raw);
    assert.equal(loaded.recovered, true, raw.slice(0, 40));
    assert.deepEqual(loaded.state, seed);
  }
});

test('invalid edits are refused with a message and leave the scenario untouched', () => {
  const state = seedState();
  const before = structuredClone(state);
  const request = state.requests[0];
  const values = {
    name: request.name, zone: request.zone, urgency: String(request.urgency), submitted: request.submitted,
    start: request.start, end: request.end,
    'item-hygiene': '1', 'item-school': '1', 'item-pantry': '1', 'item-blanket': '1',
  };
  const bad = [
    { name: '   ' }, { urgency: '9' }, { start: '12:00', end: '09:00' }, { start: '' }, { zone: 'Moon' },
    { 'item-hygiene': '-1' }, { 'item-hygiene': '1.5' }, { 'item-hygiene': 'abc' }, { 'item-hygiene': '1e30' },
  ];
  for (const change of bad) {
    const result = (() => { try { return applyEdit(state, { kind: 'request', id: request.id }, { ...values, ...change }); } catch (e) { return { error: e.message }; } })();
    assert.ok(result && (result.error || result.ok === false), `edit ${JSON.stringify(change)} is refused`);
    assert.deepEqual(state, before);
  }
});

test('invalid stock and vehicle edits are refused and leave the scenario untouched', () => {
  const state = seedState();
  const before = structuredClone(state);
  const stock = { 'item-hygiene': '60', 'item-school': '40', 'item-pantry': '50', 'item-blanket': '30' };
  const v = state.vehicles[0];
  const fleet = { name: v.name, zone: v.zone, capacity: String(v.capacity), start: v.start, end: v.end, active: 'yes' };
  const attempts = [
    ['inventory', stock, { 'item-pantry': '-1' }],
    ['inventory', stock, { 'item-pantry': '2.5' }],
    ['inventory', stock, { 'item-pantry': 'lots' }],
    ['inventory', stock, { 'item-pantry': '' }],
    ['vehicle', fleet, { capacity: '' }],
    ['vehicle', fleet, { capacity: '-5' }],
    ['vehicle', fleet, { capacity: '2.5' }],
    ['vehicle', fleet, { capacity: 'big' }],
    ['vehicle', fleet, { name: '  ' }],
    ['vehicle', fleet, { start: '13:00', end: '09:00' }],
    ['vehicle', fleet, { zone: 'Moon' }],
  ];
  for (const [kind, base, change] of attempts) {
    let refused = false;
    try { applyEdit(state, { kind, id: v.id }, { ...base, ...change }); } catch { refused = true; }
    assert.ok(refused, `${kind} edit ${JSON.stringify(change)} is refused`);
    assert.deepEqual(state, before);
  }
});
