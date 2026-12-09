/**
 * SupplyRelay: deterministic constraint-aware greedy allocation.
 *
 * Cargo units express a simplified, discrete capacity model, not weight/volume
 * measurements. All inputs are operator-provided. No routing or optimality claim.
 * Inventory is the gross stock for the scenario, including locked commitments.
 *
 * Optional extras, all off unless the operator enters them:
 *  - A window whose end is earlier than its start runs past midnight into the next day.
 *  - vehicle.leg (minutes between stops) and request.unload (minutes at a stop) switch on a
 *    stop-order estimate: stops are visited by earliest closing time and a stop that cannot be
 *    reached in time is not planned. The minutes are typed in; nothing is looked up or routed.
 *  - state.improve = true runs one local improvement pass after the greedy plan.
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
const DAY = 1440;
const MAX_MINUTES = 600;
const optionalMinutes = (v) => v === undefined || (Number.isSafeInteger(v) && v >= 0 && v <= MAX_MINUTES);

/** A window as [start, end) in minutes; an end that is not after the start runs into the next day. */
export function windowSpan(window) {
  const start = minutes(window.start);
  const end = minutes(window.end);
  return [start, end > start ? end : end + DAY];
}

/** True when the window ends the next day. */
export const crossesMidnight = (window) => minutes(window.end) < minutes(window.start);

/**
 * The receiving window placed on the vehicle's own timeline (shift start = its start minute),
 * or null when it does not overlap the shift. For windows inside one day this is the plain
 * overlap test the planner has always used.
 */
export function windowOn(request, vehicle) {
  const [vs, ve] = windowSpan(vehicle);
  const [rs, re] = windowSpan(request);
  for (const k of [0, 1, -1]) {
    const s = rs + k * DAY;
    const e = re + k * DAY;
    if (Math.max(s, vs) < Math.min(e, ve)) return [s, e];
  }
  return null;
}
const compatible = (request, vehicle) =>
  (vehicle.zone === request.zone || vehicle.zone === 'Any') && windowOn(request, vehicle) !== null;

/** HH:MM for a minute on a vehicle timeline; times on the next day carry a "+1" mark. */
export function clockText(minute) {
  const day = Math.floor(minute / DAY);
  const m = ((minute % DAY) + DAY) % DAY;
  const text = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  return day > 0 ? text + ' (+' + day + ')' : text;
}

const hasTravelCosts = (vehicle, requests) =>
  (vehicle.leg || 0) > 0 || requests.some((request) => (request.unload || 0) > 0);

/**
 * An estimate of one vehicle's stop order and timing. Stops are visited by earliest closing time.
 * The vehicle leaves at the start of its shift; each stop costs vehicle.leg minutes to reach and
 * request.unload minutes to serve, and waits for its window to open. A stop is late when service
 * would run past the end of its window or of the shift. Not a road route.
 * @param {object} vehicle
 * @param {object[]} requests the requests this vehicle serves
 * @returns {{stops: {request: object, arrive: number, start: number, finish: number, wait: number, late: boolean}[], returnsBy: number, lateCount: number}}
 */
export function estimateRoute(vehicle, requests) {
  const [vs, ve] = windowSpan(vehicle);
  const leg = vehicle.leg || 0;
  const placed = requests
    .map((request) => ({ request, win: windowOn(request, vehicle) }))
    .filter((entry) => entry.win)
    .sort((a, b) => a.win[1] - b.win[1] || a.win[0] - b.win[0] || compare(a.request.id, b.request.id));
  let at = vs;
  const stops = placed.map(({ request, win }) => {
    const arrive = at + leg;
    const start = Math.max(arrive, win[0]);
    const finish = start + (request.unload || 0);
    const close = Math.min(win[1], ve);
    const late = !(start < close && finish <= close);
    at = finish;
    return { request, arrive, start, finish, wait: start - arrive, late };
  });
  return { stops, returnsBy: at, lateCount: stops.filter((stop) => stop.late).length };
}

/** Would adding one more stop to this vehicle keep the new stop and every earlier stop on time? */
function routeAllows(vehicle, current, request) {
  if (current.some((entry) => entry.id === request.id)) return true;
  if (!hasTravelCosts(vehicle, [...current, request])) return true;
  const before = estimateRoute(vehicle, current);
  const after = estimateRoute(vehicle, [...current, request]);
  const wasLate = new Set(before.stops.filter((stop) => stop.late).map((stop) => stop.request.id));
  return after.stops.every((stop) => !stop.late || (stop.request.id !== request.id && wasLate.has(stop.request.id)));
}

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
    requireCondition(clock(request.start) && clock(request.end) && request.start !== request.end, `Request ${request.name} needs a valid start and end time. An end earlier than the start means the window runs past midnight.`);
    requireCondition(optionalMinutes(request.unload), `Request ${request.name} needs unloading minutes between 0 and ${MAX_MINUTES}.`);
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
    requireCondition(clock(vehicle.start) && clock(vehicle.end) && vehicle.start !== vehicle.end, `Vehicle ${vehicle.name} needs a valid start and end time. An end earlier than the start means the shift runs past midnight.`);
    requireCondition(optionalMinutes(vehicle.leg), `Vehicle ${vehicle.name} needs minutes between stops from 0 to ${MAX_MINUTES}.`);
    requireCondition(typeof vehicle.active === 'boolean', `Vehicle ${vehicle.name} needs an availability setting.`);
    byVehicle.set(vehicle.id, vehicle);
  }

  // Sums and cargo units (up to three per item) must stay exact, so refuse totals past the safe integer range.
  const total = (values) => values.reduce((sum, value) => sum + value, 0);
  const demandTotal = total(requests.map(request => total(Object.values(request.demand))));
  requireCondition(
    total(itemKeys.map(key => inventory[key])) * 3 <= Number.MAX_SAFE_INTEGER &&
      demandTotal * 3 <= Number.MAX_SAFE_INTEGER &&
      total(vehicles.map(vehicle => vehicle.capacity)) <= Number.MAX_SAFE_INTEGER,
    'Stock, requests or vehicle capacity add up to more than can be counted exactly. Use smaller numbers.'
  );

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
 * The result is a feasible plan, not a proven optimum. With state.improve set, one extra local
 * pass then tries to place still-unmet demand by moving planned (never locked) loads between
 * vehicles; it only ever adds units, so no request ends up with less than the plain plan gave it.
 * @param {object} state a scenario accepted by validateState
 * @param {'priority'|'fifo'} [mode='priority'] the allocation policy
 * @returns {{
 *   lines: object[],
 *   unmet: {requestId: string, item: string, qty: number, reason: string}[],
 *   metrics: {requested: number, allocated: number, criticalRequested: number, criticalAllocated: number, usedCU: number, totalCU: number},
 *   byItem: Record<string, {requested: number, allocated: number, criticalRequested: number, criticalAllocated: number}>,
 *   remainingInventory: Record<string, number>,
 *   remainingCapacity: Record<string, number>,
 *   routes: Record<string, ReturnType<typeof estimateRoute>>,
 *   improvement: {moved: number, added: number} | null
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
  const stopsOn = new Map(vehicles.map(v => [v.id, []]));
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
    const stops = stopsOn.get(line.vehicleId);
    if (!stops.some(stop => stop.id === line.requestId)) stops.push(requestLookup.get(line.requestId));
  };
  const uniqueId = base => {
    let id = base;
    let suffix = 2;
    while (ids.has(id)) id = `${base}-${suffix++}`;
    return id;
  };
  const canReach = (vehicle, request) => routeAllows(vehicle, stopsOn.get(vehicle.id), request);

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
      const candidates = eligible.filter(v => canReach(v, request)).sort((a, b) =>
        Number(a.zone === 'Any') - Number(b.zone === 'Any') ||
        windowSpan(a)[1] - windowSpan(b)[1] ||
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
        const id = uniqueId(`plan-${request.id}-${vehicle.id}-${item}`);
        reserve({
          id, requestId: request.id, vehicleId: vehicle.id, item, qty,
          cu: qty * unitCU, status: 'planned', reason: allocationReason(request, vehicle, mode),
        });
        if (demand[item] === 0) break;
      }
    }
  }

  // Optional local improvement: for demand the plain plan could not place, try making room by
  // moving planned loads (never locked ones) to another compatible vehicle. Every move keeps all
  // constraints, and a trial that cannot make room is rolled back, so the pass only adds units.
  const rebuildStops = () => {
    for (const stops of stopsOn.values()) stops.length = 0;
    for (const line of lines) {
      const stops = stopsOn.get(line.vehicleId);
      if (!stops.some(stop => stop.id === line.requestId)) stops.push(requestLookup.get(line.requestId));
    }
  };
  const preferred = (a, b) =>
    Number(a.zone === 'Any') - Number(b.zone === 'Any') ||
    windowSpan(a)[1] - windowSpan(b)[1] ||
    remainingCapacity[b.id] - remainingCapacity[a.id] ||
    compare(a.id, b.id);
  const improvePlan = () => {
    let moved = 0;
    let added = 0;
    const MOVE_NOTE = ' Moved by the improvement pass to make room for another request.';
    for (const request of ordered) {
      const eligible = vehicles.filter(v => v.active && compatible(request, v));
      for (const item of itemKeys) {
        const unitCU = ITEMS[item].cu;
        const demand = remainingDemand.get(request.id);
        let progress = true;
        while (progress && demand[item] > 0 && remainingInventory[item] > 0) {
          progress = false;
          const want = Math.min(demand[item], remainingInventory[item]);
          for (const vehicle of eligible.filter(v => canReach(v, request)).sort(preferred)) {
            const snapshot = {
              lines: lines.map(line => ({ ...line })),
              capacity: { ...remainingCapacity },
              ids: new Set(ids),
            };
            let trialMoves = 0;
            const movable = lines
              .filter(line => line.vehicleId === vehicle.id && line.status === 'planned')
              .sort((a, b) =>
                requestLookup.get(a.requestId).urgency - requestLookup.get(b.requestId).urgency ||
                compare(a.id, b.id));
            for (const line of movable) {
              const shortfall = want * unitCU - remainingCapacity[vehicle.id];
              if (shortfall <= 0) break;
              const owner = requestLookup.get(line.requestId);
              const lineCU = ITEMS[line.item].cu;
              const targets = vehicles
                .filter(w => w.active && w.id !== vehicle.id && compatible(owner, w) &&
                  remainingCapacity[w.id] >= lineCU && canReach(w, owner))
                .sort(preferred);
              const target = targets[0];
              if (!target) continue;
              const qty = Math.min(line.qty, Math.floor(remainingCapacity[target.id] / lineCU), Math.ceil(shortfall / lineCU));
              if (qty <= 0) continue;
              line.qty -= qty;
              line.cu -= qty * lineCU;
              remainingCapacity[vehicle.id] += qty * lineCU;
              remainingCapacity[target.id] -= qty * lineCU;
              const twin = lines.find(other => other !== line && other.status === 'planned' &&
                other.vehicleId === target.id && other.requestId === line.requestId && other.item === line.item);
              if (twin) {
                twin.qty += qty;
                twin.cu += qty * lineCU;
              } else {
                const id = uniqueId(`plan-${line.requestId}-${target.id}-${line.item}`);
                ids.add(id);
                lines.push({
                  id, requestId: line.requestId, vehicleId: target.id, item: line.item, qty,
                  cu: qty * lineCU, status: 'planned',
                  reason: allocationReason(owner, target, mode) + MOVE_NOTE,
                });
              }
              if (line.qty === 0) {
                lines.splice(lines.indexOf(line), 1);
                ids.delete(line.id);
              }
              rebuildStops();
              trialMoves += 1;
            }
            const qty = Math.min(want, Math.floor(remainingCapacity[vehicle.id] / unitCU));
            if (trialMoves > 0 && qty > 0) {
              const id = uniqueId(`plan-${request.id}-${vehicle.id}-${item}`);
              reserve({
                id, requestId: request.id, vehicleId: vehicle.id, item, qty, cu: qty * unitCU,
                status: 'planned',
                reason: allocationReason(request, vehicle, mode) + ' Placed by the improvement pass after rebalancing planned loads.',
              });
              moved += trialMoves;
              added += qty;
              progress = true;
              break;
            }
            lines.splice(0, lines.length, ...snapshot.lines);
            Object.assign(remainingCapacity, snapshot.capacity);
            ids.clear();
            snapshot.ids.forEach(id => ids.add(id));
            rebuildStops();
          }
        }
      }
    }
    return { moved, added };
  };
  const improvement = state.improve === true ? improvePlan() : null;

  for (const request of ordered) {
    const eligible = vehicles.filter(v => v.active && compatible(request, v));
    for (const item of itemKeys) {
      const qty = remainingDemand.get(request.id)[item];
      if (qty <= 0) continue;
      const reachable = eligible.filter(v => canReach(v, request));
      const hasCargo = reachable.some(v => remainingCapacity[v.id] >= ITEMS[item].cu);
      const reasons = [];
      if (remainingInventory[item] < qty) reasons.push('Insufficient stock');
      if (!eligible.length) reasons.push('No active zone/time-compatible vehicle');
      else if (!reachable.length) reasons.push('No time left on compatible vehicles after earlier stops and travel');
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
  // Units of different items are never meant to be read as one number, so each item keeps its own totals.
  const byItem = Object.fromEntries(itemKeys.map(key => [key, { requested: 0, allocated: 0, criticalRequested: 0, criticalAllocated: 0 }]));
  for (const request of requests) {
    for (const key of itemKeys) {
      const qty = request.demand[key] ?? 0;
      byItem[key].requested += qty;
      if (request.urgency === 3) byItem[key].criticalRequested += qty;
    }
  }
  for (const line of lines) {
    byItem[line.item].allocated += line.qty;
    if (requestLookup.get(line.requestId).urgency === 3) byItem[line.item].criticalAllocated += line.qty;
  }
  const routes = Object.fromEntries(vehicles.map(v => [v.id, estimateRoute(v, stopsOn.get(v.id))]));
  return {
    lines, unmet,
    metrics: { requested, allocated, criticalRequested, criticalAllocated, usedCU, totalCU },
    byItem,
    remainingInventory,
    remainingCapacity,
    routes,
    improvement,
  };
}
