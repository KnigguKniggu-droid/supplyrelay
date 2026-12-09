// Workspace logic that needs no page or browser storage, so it can be tested in Node.
import { ITEMS, estimateRoute, seedState, solve, validateState, windowOn } from './engine.mjs';

export const STORAGE_KEY = 'supplyrelay-workspace-v1';

export const itemLabel = (key) => ITEMS[key]?.label || key;

/** Reads saved text. `recovered` is true when saved data existed but could not be used. */
export function loadState(raw) {
  try {
    const saved = raw ? JSON.parse(raw) : null;
    if (!saved) return { state: seedState(), recovered: false };
    solve(saved);
    return { state: saved, recovered: false };
  } catch {
    return { state: seedState(), recovered: true };
  }
}

export const plannedLines = (plan, requestId = null) =>
  plan.lines.filter((line) => line.status === 'planned' && (!requestId || line.requestId === requestId));

/** Locks the planned lines (every request, or one) and returns them. */
export function commitPlanned(state, mode, requestId = null) {
  const lines = plannedLines(solve(state, mode), requestId);
  state.committed.push(...lines.map((line) => ({ ...line, status: 'dispatched' })));
  return lines;
}

export function markDelivered(state, lineId) {
  const line = state.committed.find((entry) => entry.id === lineId);
  if (line) line.status = 'delivered';
  return Boolean(line);
}

export function undoDelivery(state, lineId) {
  const line = state.committed.find((entry) => entry.id === lineId && entry.status === 'delivered');
  if (line) line.status = 'dispatched';
  return Boolean(line);
}

/**
 * Releases one dispatched line because the coordinator says so. Replanning never calls this,
 * and delivered lines cannot be released.
 */
export function cancelDispatch(state, lineId) {
  const index = state.committed.findIndex((entry) => entry.id === lineId && entry.status === 'dispatched');
  return index < 0 ? null : state.committed.splice(index, 1)[0];
}

/**
 * Removes a request or vehicle that no dispatched or delivered line depends on. Returns what
 * restoreRecord needs to put it back, or null when there is no such record.
 */
export function removeRecord(state, kind, id) {
  const [list, key] = kind === 'request' ? ['requests', 'requestId'] : ['vehicles', 'vehicleId'];
  if (state.committed.some((line) => line[key] === id)) {
    throw Error(`This ${kind} has dispatched or delivered lines, so it cannot be removed.`);
  }
  const index = state[list].findIndex((entry) => entry.id === id);
  if (index < 0) return null;
  const [record] = state[list].splice(index, 1);
  return { kind, index, record };
}

/** Puts a removed record back where it was. Returns false when it is already there. */
export function restoreRecord(state, { kind, index, record }) {
  const list = state[kind === 'request' ? 'requests' : 'vehicles'];
  if (list.some((entry) => entry.id === record.id)) return false;
  list.splice(index, 0, record);
  return true;
}

/** How many requests get everything they asked for, overall and among critical ones. */
export function filledRequests(state, plan) {
  const waiting = new Set(plan.unmet.filter((line) => line.qty > 0).map((line) => line.requestId));
  const count = (requests) => ({ filled: requests.filter((r) => !waiting.has(r.id)).length, total: requests.length });
  return { all: count(state.requests), critical: count(state.requests.filter((r) => r.urgency === 3)) };
}

/** Dispatched lines whose vehicle is now offline. Replanning never moves them. */
export function strandedLines(state) {
  const offline = new Set(state.vehicles.filter((vehicle) => !vehicle.active).map((vehicle) => vehicle.id));
  return state.committed.filter((line) => line.status === 'dispatched' && offline.has(line.vehicleId));
}

const cargoOn = (state, vehicleId) =>
  state.committed
    .filter((line) => line.vehicleId === vehicleId)
    .reduce((total, line) => total + line.qty * ITEMS[line.item].cu, 0);

// The validator is the one place that knows which vehicle may carry which commitment.
function accepts(state, lineId, vehicleId) {
  const next = structuredClone(state);
  next.committed.find((line) => line.id === lineId).vehicleId = vehicleId;
  try {
    return validateState(next);
  } catch {
    return false;
  }
}

/**
 * Active vehicles that could take the whole of a dispatched line whose own vehicle is offline,
 * with the cargo space each has left after its own commitments.
 */
export function moveTargets(state, lineId) {
  if (!strandedLines(state).some((line) => line.id === lineId)) return [];
  return state.vehicles
    .filter((vehicle) => vehicle.active && accepts(state, lineId, vehicle.id))
    .map((vehicle) => ({ vehicle, free: vehicle.capacity - cargoOn(state, vehicle.id) }));
}

/**
 * Moves one stranded line to another vehicle because the coordinator says so. Replanning never
 * calls this. The line stays dispatched; only its vehicle and note change.
 */
export function moveDispatch(state, lineId, vehicleId) {
  if (!moveTargets(state, lineId).some((target) => target.vehicle.id === vehicleId)) return null;
  const line = state.committed.find((entry) => entry.id === lineId);
  const from = state.vehicles.find((vehicle) => vehicle.id === line.vehicleId).name;
  line.vehicleId = vehicleId;
  line.reason = `Moved by the coordinator from ${from} after it went offline.`;
  return line;
}

/**
 * What each vehicle still has to hand over: dispatched, not yet delivered lines, grouped by stop.
 * Stops are ordered by receiving window; once minutes are entered they follow the planner's travel-time
 * estimate (earliest closing time first). `estimate` is set only when minutes between stops or unloading minutes were entered for
 * this vehicle; it is arithmetic on those minutes, not a road route.
 */
export function loadSheets(state) {
  const open = state.committed.filter((line) => line.status === 'dispatched');
  return state.vehicles
    .map((vehicle) => {
      const lines = open.filter((line) => line.vehicleId === vehicle.id);
      const stops = state.requests
        .filter((request) => lines.some((line) => line.requestId === request.id))
        .map((request) => ({ request, lines: lines.filter((line) => line.requestId === request.id) }));
      const timed = (vehicle.leg || 0) > 0 || stops.some((stop) => (stop.request.unload || 0) > 0);
      const route = estimateRoute(vehicle, stops.map((stop) => stop.request));
      const order = new Map(route.stops.map((stop, index) => [stop.request.id, index]));
      // Without entered minutes keep the plain window order; with them, use the estimate's stop order.
      stops.sort((a, b) =>
        (timed ? (order.get(a.request.id) ?? 99) - (order.get(b.request.id) ?? 99) : 0) ||
        // Position on the shift, so a 23:00 window comes before a 01:00 window on a night shift.
        (windowOn(a.request, vehicle)?.[0] ?? 0) - (windowOn(b.request, vehicle)?.[0] ?? 0) ||
        a.request.end.localeCompare(b.request.end) || a.request.name.localeCompare(b.request.name));
      if (timed) for (const stop of stops) stop.estimate = route.stops.find((entry) => entry.request.id === stop.request.id) || null;
      const units = lines.reduce((total, line) => total + line.qty, 0);
      const cargo = lines.reduce((total, line) => total + line.qty * ITEMS[line.item].cu, 0);
      return { vehicle, stops, units, cargo, timed, returnsBy: timed ? route.returnsBy : null, lateCount: timed ? route.lateCount : 0 };
    })
    .filter((sheet) => sheet.stops.length);
}

/** Switches one vehicle and returns the message to show, or null when there is no such vehicle. */
export function toggleVehicle(state, id) {
  const vehicle = state.vehicles.find((entry) => entry.id === id);
  if (!vehicle) return null;
  vehicle.active = !vehicle.active;
  return vehicle.name + (vehicle.active ? ' restored. Plan recalculated.' : ' taken offline. Plan recalculated.');
}

/** The one-button outage control: restore what is offline, or take the largest vehicle offline. */
export function toggleOutage(state) {
  const offline = state.vehicles.filter((vehicle) => !vehicle.active);
  if (offline.length > 1) {
    offline.forEach((vehicle) => (vehicle.active = true));
    return offline.length + ' vehicles restored. Plan recalculated.';
  }
  const target = offline[0] || [...state.vehicles].sort((a, b) => b.capacity - a.capacity)[0];
  return target ? toggleVehicle(state, target.id) : null;
}

const SHORT_REASONS = {
  'Insufficient stock': 'out of stock',
  'Compatible vehicle capacity exhausted': 'no vehicle space',
  'No active zone/time-compatible vehicle': 'no vehicle for its zone and hours',
  'No time left on compatible vehicles after earlier stops and travel': 'no time left after earlier stops and travel',
  'Available inventory or cargo allocated to earlier requests': 'supplies went to earlier requests',
};

/** Recipients with unmet items: most urgent first, then most units, with short reasons. */
export function waitingRecipients(state, plan) {
  const found = new Map();
  // With no vehicle in service, zone and hours are not the cause.
  const noneActive = !state.vehicles.some((vehicle) => vehicle.active);
  for (const line of plan.unmet.filter((entry) => entry.qty > 0)) {
    const entry = found.get(line.requestId) || { units: 0, reasons: new Set() };
    entry.units += line.qty;
    for (const reason of line.reason.replace(/\.$/, '').split('; ')) {
      const noVehicle = noneActive && reason === 'No active zone/time-compatible vehicle';
      entry.reasons.add(noVehicle ? 'every vehicle is offline' : SHORT_REASONS[reason] || reason);
    }
    found.set(line.requestId, entry);
  }
  return [...found]
    .map(([id, { units, reasons }]) => {
      const request = state.requests.find((entry) => entry.id === id);
      return { id, name: request?.name || id, urgency: request?.urgency || 1, units, reasons: [...reasons] };
    })
    .sort((a, b) => b.urgency - a.urgency || b.units - a.units || a.name.localeCompare(b.name));
}

// Quote every cell and neutralise text a spreadsheet would run as a formula.
const csvCell = (value) =>
  '"' +
  String(value ?? '')
    .replace(/^(\s*[=+\-@]|[\t\r\n])/, "'$1")
    .replaceAll('"', '""') +
  '"';

/** The plan as CSV: one row per assigned line, then one per unmet line. */
export function planCsv(state, plan) {
  const recipient = (id) => state.requests.find((request) => request.id === id)?.name || id;
  const vehicle = (id) => state.vehicles.find((entry) => entry.id === id)?.name || id || '—';
  const context = (id) => {
    const r = state.requests.find((request) => request.id === id);
    return r ? [r.urgency === 3 ? 'critical' : r.urgency === 2 ? 'high' : 'standard', r.zone, `${r.start}-${r.end}`] : [];
  };
  const rows = [
    ['recipient', 'vehicle', 'item', 'quantity', 'cargo_units', 'status', 'reason', 'urgency', 'zone', 'window'],
    ...plan.lines.map((l) => [
      recipient(l.requestId),
      vehicle(l.vehicleId),
      itemLabel(l.item),
      l.qty,
      l.cu,
      l.status,
      l.reason,
      ...context(l.requestId),
    ]),
    ...plan.unmet.map((l) => [
      recipient(l.requestId),
      '',
      itemLabel(l.item),
      l.qty,
      0,
      'unmet',
      l.reason,
      ...context(l.requestId),
    ]),
  ];
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

/**
 * Returns a validated copy of the state with one edit form applied. The input is never changed,
 * so a rejected edit leaves the workspace as it was.
 */
export function applyEdit(state, { kind, id, newId }, values) {
  const next = structuredClone(state);
  const text = (key) => String(values[key] || '');
  const number = (key) => Number(values[key] ?? null);
  // A box left empty is a mistake for stock and capacity, so ask for a number (0 is allowed) instead of reading it as zero.
  const required = (key, what) => {
    if (String(values[key] ?? '').trim() === '') throw Error('Enter ' + what + ', or 0.');
    return number(key);
  };
  // Empty means "not used". Anything else must be a number, so a typo is refused instead of dropped.
  const optionalMinutes = (key) => {
    if (String(values[key] ?? '').trim() === '') return 0;
    const minutes = number(key);
    if (!Number.isFinite(minutes)) throw Error('Enter minutes as a whole number, or leave the box empty.');
    return minutes;
  };
  if (kind === 'request') {
    if (text('start') === text('end')) throw Error('Receiving end time must differ from the start time. An end earlier than the start means the window runs past midnight.');
    const demand = Object.fromEntries(Object.keys(ITEMS).map((key) => [key, number('item-' + key)]));
    if (!Object.values(demand).some((quantity) => quantity > 0)) throw Error('Enter at least one requested item.');
    if (!text('name').trim()) throw Error('Enter an organization name.');
    const request = {
      id: id || newId,
      name: text('name').trim(),
      zone: text('zone'),
      urgency: number('urgency'),
      submitted: text('submitted'),
      start: text('start'),
      end: text('end'),
      demand,
    };
    // Optional minutes are only stored when entered, so a scenario that never uses them stays as it was.
    const unload = optionalMinutes('unload');
    const existing = next.requests.find((entry) => entry.id === request.id);
    if (existing) {
      Object.assign(existing, request);
      if (unload) existing.unload = unload;
      else delete existing.unload;
    } else next.requests.push(unload ? { ...request, unload } : request);
  } else if (kind === 'inventory') {
    for (const key of Object.keys(ITEMS)) next.inventory[key] = required('item-' + key, 'a stock quantity for ' + ITEMS[key].label);
  } else {
    if (text('start') === text('end')) throw Error('Shift end time must differ from the start time. An end earlier than the start means the shift runs past midnight.');
    if (!text('name').trim()) throw Error('Enter a vehicle name.');
    const changes = {
      name: text('name').trim(),
      zone: text('zone'),
      capacity: required('capacity', 'a cargo capacity'),
      active: text('active') === 'yes',
      start: text('start'),
      end: text('end'),
    };
    const leg = optionalMinutes('leg');
    const existing = next.vehicles.find((vehicle) => vehicle.id === id);
    if (existing) {
      Object.assign(existing, changes);
      if (leg) existing.leg = leg;
      else delete existing.leg;
    } else next.vehicles.push(leg ? { id: newId, ...changes, leg } : { id: newId, ...changes });
  }
  validateState(next);
  return next;
}
