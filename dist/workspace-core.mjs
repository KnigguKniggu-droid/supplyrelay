// Workspace logic that needs no page or browser storage, so it can be tested in Node.
import { ITEMS, seedState, solve, validateState } from './engine.mjs';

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

/** Dispatched lines whose vehicle is now offline. Replanning never moves them. */
export function strandedLines(state) {
  const offline = new Set(state.vehicles.filter((vehicle) => !vehicle.active).map((vehicle) => vehicle.id));
  return state.committed.filter((line) => line.status === 'dispatched' && offline.has(line.vehicleId));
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
  'Available inventory or cargo allocated to earlier requests': 'supplies went to earlier requests',
};

/** Recipients with unmet items: most urgent first, then most units, with short reasons. */
export function waitingRecipients(state, plan) {
  const found = new Map();
  for (const line of plan.unmet.filter((entry) => entry.qty > 0)) {
    const entry = found.get(line.requestId) || { units: 0, reasons: new Set() };
    entry.units += line.qty;
    for (const reason of line.reason.replace(/\.$/, '').split('; ')) entry.reasons.add(SHORT_REASONS[reason] || reason);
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
  const rows = [
    ['recipient', 'vehicle', 'item', 'quantity', 'cargo_units', 'status', 'reason'],
    ...plan.lines.map((l) => [
      recipient(l.requestId),
      vehicle(l.vehicleId),
      itemLabel(l.item),
      l.qty,
      l.cu,
      l.status,
      l.reason,
    ]),
    ...plan.unmet.map((l) => [recipient(l.requestId), '', itemLabel(l.item), l.qty, 0, 'unmet', l.reason]),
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
  if (kind === 'request') {
    if (text('start') >= text('end')) throw Error('Receiving end time must be after the start time.');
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
    const existing = next.requests.find((entry) => entry.id === request.id);
    if (existing) Object.assign(existing, request);
    else next.requests.push(request);
  } else if (kind === 'inventory') {
    for (const key of Object.keys(ITEMS)) next.inventory[key] = number('item-' + key);
  } else {
    if (text('start') >= text('end')) throw Error('Shift end time must be after the start time.');
    if (!text('name').trim()) throw Error('Enter a vehicle name.');
    Object.assign(
      next.vehicles.find((vehicle) => vehicle.id === id),
      {
        name: text('name').trim(),
        zone: text('zone'),
        capacity: number('capacity'),
        active: text('active') === 'yes',
        start: text('start'),
        end: text('end'),
      }
    );
  }
  validateState(next);
  return next;
}
