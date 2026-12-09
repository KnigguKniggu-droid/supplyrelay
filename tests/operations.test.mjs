import test from 'node:test';
import assert from 'node:assert/strict';
import { ITEMS, seedState, solve, validateState } from '../dist/engine.mjs';
import {
  applyEdit,
  cancelDispatch,
  commitPlanned,
  loadSheets,
  markDelivered,
  moveDispatch,
  moveTargets,
  removeRecord,
  restoreRecord,
  strandedLines,
  toggleOutage,
  toggleVehicle,
  undoDelivery,
} from '../dist/workspace-core.mjs';

// A fixed-seed random walk over every coordinator action. After each step the saved state must
// still be valid, replanning must leave committed lines exactly as they were, and a rejected
// edit must leave the state untouched.
test('random coordinator actions keep the workspace valid and never change committed lines by replanning', () => {
  let seed = 0x5eed1234;
  const next = (n) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed % n;
  };
  const pick = (list) => list[next(list.length)];
  const items = Object.keys(ITEMS);
  const zones = ['North', 'South', 'East', 'West'];

  const seen = { commit: 0, cancel: 0, move: 0, edit: 0, rejected: 0, remove: 0 };
  for (let run = 0; run < 60; run++) {
    const state = seedState();
    let removed = [];
    for (let step = 0; step < 40; step++) {
      const action = next(11);
      const before = structuredClone(state);
      let changesCommitted = false;
      try {
        if (action === 0) {
          commitPlanned(state, pick(['priority', 'fifo']), next(2) ? pick(state.requests)?.id : null);
          changesCommitted = true;
          seen.commit++;
        } else if (action === 1) {
          const v = pick(state.vehicles);
          if (v) toggleVehicle(state, v.id);
        } else if (action === 2) {
          toggleOutage(state);
        } else if (action === 3) {
          const line = pick(state.committed);
          if (line && cancelDispatch(state, line.id)) {
            changesCommitted = true;
            seen.cancel++;
          }
        } else if (action === 4) {
          const line = pick(state.committed);
          if (line) {
            markDelivered(state, line.id);
            changesCommitted = true;
          }
        } else if (action === 5) {
          const line = pick(state.committed);
          if (line) {
            undoDelivery(state, line.id);
            changesCommitted = true;
          }
        } else if (action === 6) {
          const kind = next(2) ? 'request' : 'vehicle';
          const record = pick(state[kind === 'request' ? 'requests' : 'vehicles']);
          if (record) {
            const gone = removeRecord(state, kind, record.id);
            if (gone) {
              removed.push(gone);
              seen.remove++;
            }
          }
        } else if (action === 7) {
          const gone = removed.pop();
          if (gone) restoreRecord(state, gone);
        } else if (action === 8) {
          const stranded = strandedLines(state);
          const line = pick(stranded);
          if (line) {
            const target = pick(moveTargets(state, line.id));
            if (target) {
              const moved = moveDispatch(state, line.id, target.vehicle.id);
              assert.equal(moved.qty, line.qty);
              assert.equal(moved.item, line.item);
              assert.equal(moved.requestId, line.requestId);
              assert.equal(moved.status, 'dispatched');
              changesCommitted = true;
              seen.move++;
            }
          }
        } else if (action === 9) {
          const request = pick(state.requests);
          if (request) {
            const values = {
              name: request.name,
              zone: pick(zones),
              urgency: String(next(3) + 1),
              submitted: request.submitted,
              start: request.start,
              end: request.end,
              ...Object.fromEntries(items.map((k) => ['item-' + k, String(next(30))])),
            };
            const edited = applyEdit(state, { kind: 'request', id: request.id }, values);
            Object.assign(state, edited);
            seen.edit++;
          }
        } else {
          const vehicle = pick(state.vehicles);
          if (vehicle) {
            const values = {
              name: vehicle.name,
              zone: pick([...zones, 'Any']),
              capacity: String(next(100)),
              active: next(2) ? 'yes' : 'no',
              start: vehicle.start,
              end: vehicle.end,
            };
            Object.assign(state, applyEdit(state, { kind: 'vehicle', id: vehicle.id }, values));
          }
        }
      } catch (error) {
        // A refused action is fine, but it must not leave half an edit behind.
        assert.ok(error instanceof Error);
        seen.rejected++;
        if (action >= 9) assert.deepEqual(state, before, 'a rejected edit changed the workspace');
      }

      validateState(state);
      const committedNow = structuredClone(state.committed);
      for (const mode of ['priority', 'fifo']) {
        const plan = solve(state, mode);
        assert.deepEqual(state.committed, committedNow, 'replanning changed a committed line');
        assert.ok(plan.metrics.usedCU <= plan.metrics.totalCU);
      }
      if (!changesCommitted && action !== 6 && action !== 7 && action < 9) {
        assert.deepEqual(state.committed, before.committed, 'an action changed committed lines it should not touch');
      }
      loadSheets(state).forEach((sheet) => assert.ok(sheet.units >= 0));
    }
  }
  // The walk must reach every kind of action, or it proves nothing.
  for (const [name, count] of Object.entries(seen)) assert.ok(count > 0, name + ' never happened in the random walk');
});
