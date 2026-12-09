/**
 * SupplyRelay: deterministic constraint-aware greedy allocation.
 *
 * Cargo units express a simplified, discrete capacity model, not weight/volume
 * measurements. All inputs are operator-provided. No routing or optimality claim.
 * Inventory is the gross stock for the scenario, including locked commitments.
 */

export const ITEMS = Object.freeze({
  hygiene: Object.freeze({ label: 'Hygiene kits', cu: 1 }),
  school: Object.freeze({ label: 'School kits', cu: 1 }),
  pantry: Object.freeze({ label: 'Pantry packs', cu: 2 }),
  blanket: Object.freeze({ label: 'Blankets', cu: 3 }),
});

const itemKeys = Object.keys(ITEMS);
const zones = new Set(['North', 'South', 'East', 'West']);
const statuses = new Set(['planned', 'dispatched', 'delivered']);
const integer = (v) => Number.isSafeInteger(v) && v >= 0;
const clock = (s) => typeof s === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const minutes = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const compatible = (request, vehicle) =>
  (vehicle.zone === request.zone || vehicle.zone === 'Any') &&
  Math.max(minutes(request.start), minutes(vehicle.start)) <
    Math.min(minutes(request.end), minutes(vehicle.end));

function requireCondition(condition, message) {
  if (!condition) throw new TypeError(message);
}

/**
 * Validate a proposed scenario or throw a descriptive TypeError.
 * Checks the shape of stock, requests and vehicles, that ids are unique, that every
 * quantity is a safe non-negative integer and every time is HH:MM, and that locked
 * commitments still fit stock, vehicle capacity, demand, zone and hours.
 * @param {{inventory: Record<string, number>, requests: object[], vehicles: object[], committed?: object[]}} state
 * @returns {true} when the scenario is usable
 * @throws {TypeError} with a plain-language message naming the record at fault
 */
export function validateState(state) {
  requireCondition(state && typeof state === 'object', 'Scenario must be an object.');
  const { inventory, requests, vehicles, committed = [] } = state;
  requireCondition(inventory && typeof inventory === 'object', 'Inventory is required.');
  for (const key of itemKeys) {
    requireCondition(integer(inventory[key]), `Inventory for ${ITEMS[key].label} must be a non-negative integer.`);
  }
  requireCondition(Object.keys(inventory).every(key => itemKeys.includes(key)), 'Inventory contains an unknown item.');
  requireCondition(Array.isArray(requests), 'Requests must be a list.');
  requireCondition(Array.isArray(vehicles), 'Vehicles must be a list.');
  requireCondition(Array.isArray(committed), 'Committed allocations must be a list.');

  const byRequest = new Map();
  const byVehicle = new Map();
  for (const request of requests) {
    requireCondition(request && typeof request === 'object', 'Every request must be an object.');
    requireCondition(typeof request.id === 'string' && request.id.length > 0 && !byRequest.has(request.id), 'Request IDs must be unique, non-empty strings.');
    requireCondition(typeof request.name === 'string' && request.name.trim(), 'Every request needs a name.');
    requireCondition(zones.has(request.zone), `Request ${request.name} needs a valid zone.`);
    requireCondition([1, 2, 3].includes(request.urgency), `Request ${request.name} needs urgency 1, 2, or 3.`);
    requireCondition(clock(request.start) && clock(request.end) && request.start < request.end, `Request ${request.name} needs a valid start and end time.`);
    requireCondition(clock(request.submitted), `Request ${request.name} needs a valid submission time.`);
    requireCondition(request.demand && typeof request.demand === 'object' && !Array.isArray(request.demand), `Request ${request.name} needs demand quantities.`);
    for (const [key, qty] of Object.entries(request.demand)) {
      requireCondition(itemKeys.includes(key) && integer(qty), `Request ${request.name} contains an invalid demand.`);
    }
    byRequest.set(request.id, request);
  }

  for (const vehicle of vehicles) {
    requireCondition(vehicle && typeof vehicle === 'object', 'Every vehicle must be an object.');
    requireCondition(typeof vehicle.id === 'string' && vehicle.id.length > 0 && !byVehicle.has(vehicle.id), 'Vehicle IDs must be unique, non-empty strings.');
    requireCondition(typeof vehicle.name === 'string' && vehicle.name.trim(), 'Every vehicle needs a name.');
    requireCondition(zones.has(vehicle.zone) || vehicle.zone === 'Any', `Vehicle ${vehicle.name} needs a valid zone.`);
    requireCondition(integer(vehicle.capacity), `Vehicle ${vehicle.name} needs a non-negative integer capacity.`);
    requireCondition(clock(vehicle.start) && clock(vehicle.end) && vehicle.start < vehicle.end, `Vehicle ${vehicle.name} needs a valid start and end time.`);
    requireCondition(typeof vehicle.active === 'boolean', `Vehicle ${vehicle.name} needs an availability setting.`);
    byVehicle.set(vehicle.id, vehicle);
  }

  const commitIds = new Set();
  const stockReserved = Object.fromEntries(itemKeys.map(key => [key, 0]));
  const capacityReserved = new Map(vehicles.map(v => [v.id, 0]));
  const demandReserved = new Map(requests.map(r => [r.id, Object.fromEntries(itemKeys.map(key => [key, 0]))]));
  for (const line of committed) {
    requireCondition(line && typeof line === 'object', 'Every commitment must be an object.');
    requireCondition(typeof line.id === 'string' && line.id.length > 0 && !commitIds.has(line.id), 'Commitment IDs must be unique, non-empty strings.');
    const request = byRequest.get(line.requestId);
    const vehicle = byVehicle.get(line.vehicleId);
    requireCondition(request, `Unknown committed request: ${line.requestId}.`);
    requireCondition(vehicle, `Unknown committed vehicle: ${line.vehicleId}.`);
    requireCondition(Object.hasOwn(ITEMS, line.item) && integer(line.qty) && line.qty > 0, 'Commitments must have a known item and positive integer quantity.');
    requireCondition(line.status === 'dispatched' || line.status === 'delivered', 'Commitments must be dispatched or delivered.');
    // A dispatched/delivered vehicle may subsequently be marked unavailable; its
    // existing commitment still reserves stock/cargo/demand. Never assign new work to it.
    requireCondition(compatible(request, vehicle), `${vehicle.name} already carries dispatched cargo for ${request.name}. Keep their zones and hours compatible.`);
    const cu = line.qty * ITEMS[line.item].cu;
    requireCondition(line.cu === undefined || line.cu === cu, `Commitment ${line.id} has inconsistent cargo units.`);
    commitIds.add(line.id);
    stockReserved[line.item] += line.qty;
    capacityReserved.set(vehicle.id, capacityReserved.get(vehicle.id) + cu);
    demandReserved.get(request.id)[line.item] += line.qty;
    requireCondition(stockReserved[line.item] <= inventory[line.item], `Locked commitments exceed inventory for ${ITEMS[line.item].label}.`);
    requireCondition(capacityReserved.get(vehicle.id) <= vehicle.capacity, `Locked commitments exceed capacity for ${vehicle.name}.`);
    requireCondition(demandReserved.get(request.id)[line.item] <= (request.demand[line.item] ?? 0), `Locked commitments exceed demand for ${request.name}.`);
  }
  return true;
}

/**
 * Reproducible fictional neighborhood scenario; not observed/pilot data.
 * Returns a fresh object on every call, so callers may change it freely.
 * @returns {{inventory: Record<string, number>, requests: object[], vehicles: object[], committed: object[]}}
 */
export function seedState() {
  return {
    inventory: { hygiene: 60, school: 40, pantry: 50, blanket: 30 },
    requests: [
      { id: 'r-001', name: 'North Youth Club', zone: 'North', urgency: 1, start: '09:00', end: '12:00', submitted: '08:05', demand: { school: 18, hygiene: 12, pantry: 10 } },
      { id: 'r-002', name: 'South Outreach Pantry', zone: 'South', urgency: 2, start: '11:00', end: '14:00', submitted: '08:12', demand: { pantry: 18, hygiene: 12 } },
      { id: 'r-003', name: 'East Library Program', zone: 'East', urgency: 1, start: '09:00', end: '11:00', submitted: '08:16', demand: { school: 15, blanket: 5, hygiene: 8 } },
      { id: 'r-004', name: 'West Community Center', zone: 'West', urgency: 2, start: '13:00', end: '15:00', submitted: '08:20', demand: { blanket: 10, pantry: 8, hygiene: 8 } },
      { id: 'r-005', name: 'North Family Support', zone: 'North', urgency: 3, start: '10:00', end: '12:00', submitted: '08:30', demand: { hygiene: 20, pantry: 8, blanket: 6 } },
      { id: 'r-006', name: 'East Temporary Housing', zone: 'East', urgency: 3, start: '10:00', end: '12:00', submitted: '08:32', demand: { blanket: 10, hygiene: 16, pantry: 8 } },
      { id: 'r-007', name: 'South Family Resource Hub', zone: 'South', urgency: 3, start: '12:00', end: '14:00', submitted: '08:35', demand: { pantry: 16, hygiene: 12, blanket: 4 } },
      { id: 'r-008', name: 'West Emergency Support', zone: 'West', urgency: 3, start: '13:00', end: '15:00', submitted: '08:40', demand: { blanket: 12, hygiene: 10, pantry: 6 } },
      { id: 'r-009', name: 'North Homework Room', zone: 'North', urgency: 2, start: '11:00', end: '12:00', submitted: '08:45', demand: { school: 8, hygiene: 4 } },
      { id: 'r-010', name: 'South Student Network', zone: 'South', urgency: 2, start: '12:00', end: '14:00', submitted: '08:50', demand: { school: 10, pantry: 5 } },
    ],
    vehicles: [
      { id: 'v-north', name: 'North Van', zone: 'North', capacity: 48, start: '09:00', end: '12:00', active: true },
      { id: 'v-south', name: 'South Van', zone: 'South', capacity: 54, start: '11:00', end: '14:00', active: true },
      { id: 'v-east', name: 'East Pickup', zone: 'East', capacity: 54, start: '09:00', end: '12:30', active: true },
      { id: 'v-west', name: 'West Van', zone: 'West', capacity: 54, start: '13:00', end: '16:00', active: true },
      { id: 'v-flex', name: 'Flexible Volunteer', zone: 'Any', capacity: 36, start: '10:00', end: '15:00', active: true },
    ],
    committed: [],
  };
}

function allocationReason(request, vehicle, mode) {
  const basis = mode === 'priority'
    ? request.urgency === 3 ? 'Critical need prioritized' : request.urgency === 2 ? 'High-priority need' : 'Standard-priority need'
    : 'Earlier requests served first';
  const zone = vehicle.zone === 'Any' ? 'flexible-zone vehicle' : 'same-zone vehicle';
  const start = request.start > vehicle.start ? request.start : vehicle.start;
  const end = request.end < vehicle.end ? request.end : vehicle.end;
  return `${basis}; ${zone}; overlapping availability ${start}–${end}; stock and capacity available.`;
}

/**
 * Compute an allocation using a deterministic greedy heuristic.
 * Priority mode orders urgency (3 to 1), then time submitted, then ID.
 * FIFO mode uses the same constraints but orders solely by submission time (then ID).
 * Locked commitments are reserved first and returned unchanged. The input is not modified.
 * The result is a feasible plan, not a proven optimum.
 * @param {object} state a scenario accepted by validateState
 * @param {'priority'|'fifo'} [mode='priority'] the allocation policy
 * @returns {{
 *   lines: object[],
 *   unmet: {requestId: string, item: string, qty: number, reason: string}[],
 *   metrics: {requested: number, allocated: number, criticalRequested: number, criticalAllocated: number, usedCU: number, totalCU: number},
 *   remainingInventory: Record<string, number>,
 *   remainingCapacity: Record<string, number>
 * }} assigned lines (planned, dispatched or delivered), unmet demand with reasons, totals, and what is left
 * @throws {TypeError} when the mode or the scenario is invalid
 */
export function solve(state, mode = 'priority') {
  requireCondition(mode === 'priority' || mode === 'fifo', 'Allocation mode must be priority or fifo.');
  validateState(state);
  const { inventory, requests, vehicles, committed = [] } = state;
  const requestLookup = new Map(requests.map(request => [request.id, request]));
  const remainingInventory = { ...inventory };
  // Object.fromEntries treats arbitrary IDs (including "__proto__") as data keys.
  const remainingCapacity = Object.fromEntries(vehicles.map(v => [v.id, v.capacity]));
  const remainingDemand = new Map(requests.map(request => [
    request.id,
    Object.fromEntries(itemKeys.map(key => [key, request.demand[key] ?? 0])),
  ]));
  const lines = [];
  const ids = new Set();
  const unmet = [];
  let requested = 0;
  let criticalRequested = 0;
  for (const request of requests) {
    const total = itemKeys.reduce((sum, key) => sum + (request.demand[key] ?? 0), 0);
    requested += total;
    if (request.urgency === 3) criticalRequested += total;
  }

  const reserve = line => {
    lines.push(line);
    ids.add(line.id);
    remainingInventory[line.item] -= line.qty;
    remainingCapacity[line.vehicleId] -= line.cu;
    remainingDemand.get(line.requestId)[line.item] -= line.qty;
  };

  // Preserve all operator-locked assignments before either ordering policy runs.
  for (const original of committed) {
    reserve({
      ...original,
      cu: original.qty * ITEMS[original.item].cu,
      reason: original.reason || 'Operator-locked commitment; reserved before replanning.',
    });
  }
  const ordered = [...requests].sort((a, b) =>
    (mode === 'priority' ? b.urgency - a.urgency : 0) ||
    compare(a.submitted, b.submitted) || compare(a.id, b.id)
  );

  for (const request of ordered) {
    const eligible = vehicles.filter(v => v.active && compatible(request, v));
    for (const item of itemKeys) {
      const demand = remainingDemand.get(request.id);
      const unitCU = ITEMS[item].cu;
      if (!demand[item]) continue;
      // Keep local vehicles ahead of flexible vehicles, then favor smaller
      // deadlines and larger remaining cargo slots for deterministic results.
      const candidates = [...eligible].sort((a, b) =>
        Number(a.zone === 'Any') - Number(b.zone === 'Any') ||
        compare(a.end, b.end) ||
        remainingCapacity[b.id] - remainingCapacity[a.id] ||
        compare(a.id, b.id)
      );
      for (const vehicle of candidates) {
        const qty = Math.min(
          demand[item],
          remainingInventory[item],
          Math.floor(remainingCapacity[vehicle.id] / unitCU),
        );
        if (qty <= 0) continue;
        const base = `plan-${request.id}-${vehicle.id}-${item}`;
        let id = base;
        let suffix = 2;
        while (ids.has(id)) id = `${base}-${suffix++}`;
        reserve({
          id, requestId: request.id, vehicleId: vehicle.id, item, qty,
          cu: qty * unitCU, status: 'planned', reason: allocationReason(request, vehicle, mode),
        });
        if (demand[item] === 0) break;
      }
    }
  }

  for (const request of ordered) {
    const eligible = vehicles.filter(v => v.active && compatible(request, v));
    for (const item of itemKeys) {
      const qty = remainingDemand.get(request.id)[item];
      if (qty <= 0) continue;
      const hasCargo = eligible.some(v => remainingCapacity[v.id] >= ITEMS[item].cu);
      const reasons = [];
      if (remainingInventory[item] < qty) reasons.push('Insufficient stock');
      if (!eligible.length) reasons.push('No active zone/time-compatible vehicle');
      else if (!hasCargo) reasons.push('Compatible vehicle capacity exhausted');
      if (!reasons.length) reasons.push('Available inventory or cargo allocated to earlier requests');
      unmet.push({ requestId: request.id, item, qty, reason: reasons.join('; ') + '.' });
    }
  }

  const allocated = lines.reduce((sum, line) => sum + line.qty, 0);
  const criticalAllocated = lines.reduce((sum, line) =>
    sum + (requestLookup.get(line.requestId).urgency === 3 ? line.qty : 0), 0);
  const usedCU = lines.reduce((sum, line) => sum + line.cu, 0);
  // Include reserved cargo on unavailable vehicles so cargo utilization remains
  // valid when a shock removes a vehicle after an assignment was dispatched.
  const totalCU = vehicles.reduce((sum, v) =>
    sum + (v.active ? v.capacity : v.capacity - remainingCapacity[v.id]), 0);
  return {
    lines, unmet,
    metrics: { requested, allocated, criticalRequested, criticalAllocated, usedCU, totalCU },
    remainingInventory,
    remainingCapacity,
  };
}
