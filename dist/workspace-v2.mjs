import { ITEMS, clockText, seedState, solve } from './engine.mjs';
import {
  STORAGE_KEY,
  applyEdit,
  cancelDispatch,
  commitPlanned,
  filledRequests,
  itemLabel,
  loadSheets,
  loadState,
  moveDispatch,
  moveTargets,
  markDelivered,
  planCsv,
  plannedLines,
  removeRecord,
  restoreRecord,
  strandedLines,
  toggleOutage,
  toggleVehicle,
  undoDelivery,
  waitingRecipients,
} from './workspace-core.mjs?v=31';
const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}) => Object.assign(document.createElement(tag), attrs);
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
const items = Object.keys(ITEMS);
const cu = (k) => ITEMS[k]?.cu || 1;
const icons = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  inbox: '<path d="M4 5h16l2 10v5H2v-5L4 5Z"/><path d="M2 15h6l2 2h4l2-2h6"/>',
  truck: '<path d="M3 5h12v12H3V5Zm12 5h4l3 4v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
  check: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m7 12 3 3 7-7"/>',
  book: '<path d="M4 4h6l2 2 2-2h6v15h-6l-2 1-2-1H4V4Zm8 2v14"/>',
  reset: '<path d="M3 4v6h6M3 10a9 9 0 1 1 2 9"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  alert: '<path d="m12 3 10 18H2L12 3Zm0 6v5m0 3v1"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  box: '<path d="m3 7 9-5 9 5-9 5-9-5Zm0 0v10l9 5 9-5V7M12 12v10"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  edit: '<path d="m4 16 12-12 4 4-12 12H4v-4Zm10-10 4 4"/>',
  sliders: '<path d="M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6"/>',
};
const icon = (k) =>
  '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
  (icons[k] || icons.box) +
  '</svg>';
document.querySelectorAll('[data-icon]').forEach((n) => (n.innerHTML = icon(n.dataset.icon)));
let saved = null;
try {
  saved = localStorage.getItem(STORAGE_KEY);
} catch {}
let { state, recovered } = loadState(saved);
if (recovered) {
  try {
    localStorage.setItem(STORAGE_KEY + '-unreadable', saved);
  } catch {}
}
const pageNames = ['studio', 'requests', 'resources', 'dispatch', 'method'];
let page = pageNames.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'studio',
  mode = 'priority',
  previous = null,
  shockMessage = '',
  toastTimer,
  pendingCommitId = null,
  pendingLineId = null,
  pendingRemoval = null,
  lastRemoval = null,
  showAllRequests = false,
  showAllIssues = false,
  routeObserver = null;
const persist = () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
};
const urgency = (n) => (n === 3 ? 'Critical' : n === 2 ? 'High' : 'Standard');
const urgencyClass = (n) => (n === 3 ? 'critical' : n === 2 ? 'high' : 'standard');
// A window that ends before it starts runs into the next day.
const windowText = (w) => esc(w.start) + '–' + esc(w.end) + (w.end < w.start ? ' (next day)' : '');
const unit = (n) => Number(n || 0).toLocaleString('en-US');
// "1 Blanket", "2 Blankets": every item label is a plural noun, so drop the s for a count of one.
const qtyLabel = (qty, item) => {
  const label = itemLabel(item);
  return unit(qty) + ' ' + (Number(qty) === 1 ? label.replace(/s$/, '') : label);
};
// "20 Hygiene kits, 5 Pantry packs": each item type counted on its own, never added together.
const itemSummary = (lines) =>
  items
    .map((k) => [k, sum(lines.filter((l) => l.item === k))])
    .filter(([, qty]) => qty > 0)
    .map(([k, qty]) => qtyLabel(qty, k))
    .join(', ') || 'Nothing';
const unitsWord = (n) => unit(n) + (Number(n) === 1 ? ' unit' : ' units');
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const exactPct = (a, b) => (b ? ((a / b) * 100).toFixed(1) : '0.0');
const reqTotal = (r) => items.reduce((n, k) => n + Number(r.demand[k] || 0), 0);
const sum = (arr, k = 'qty') => arr.reduce((n, a) => n + Number(a[k] || 0), 0);
const plans = () => ({ priority: solve(state, 'priority'), fifo: solve(state, 'fifo') });
const notify = (msg) => {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3600);
  // The toast is display:none until it shows, and screen readers often skip a live region that appears with its text.
  // This one is always in the page, so the message is announced reliably.
  const sr = $('#sr-status');
  sr.textContent = '';
  setTimeout(() => (sr.textContent = msg), 60);
};
const badge = (n) => '<span class="priority-label ' + urgencyClass(n) + '">' + urgency(n) + '</span>';
const statusPill = (s) =>
  '<span class="pill status ' + esc(s) + '">' + esc(s.charAt(0).toUpperCase() + s.slice(1)) + '</span>';
const bar = (val, max, cls = '') =>
  '<div class="progress-track"><div class="progress-fill ' +
  cls +
  '" style="width:' +
  pct(val, max) +
  '%"></div></div>';
const button = (label, action, style = 'ghost', ic = '', extra = '') =>
  '<button type="button" class="button ' +
  style +
  '" data-action="' +
  action +
  '" ' +
  extra +
  '>' +
  (ic ? icon(ic) : '') +
  '<span>' +
  label +
  '</span></button>';
function route(target, writeHistory = true) {
  if (!pageNames.includes(target)) return;
  closeDialog();
  page = target;
  if (writeHistory && location.hash !== '#' + target) history.pushState({}, '', '#' + target);
  render();
  window.scrollTo({ top: 0, behavior: 'auto' });
}
function getReq(id) {
  return state.requests.find((r) => r.id === id);
}
function getVeh(id) {
  return state.vehicles.find((v) => v.id === id);
}
function labelVehicle(id) {
  return getVeh(id)?.name || id || '—';
}
function summarizeRequest(r, plan) {
  const lines = plan.lines.filter((l) => l.requestId === r.id);
  return { lines, allocated: sum(lines), total: reqTotal(r), unmet: plan.unmet.filter((l) => l.requestId === r.id) };
}
function metric(label, value, detail, accent = '') {
  return (
    '<div class="metric ' +
    accent +
    '"><div class="metric-top">' +
    label +
    '</div><strong class="metric-value">' +
    value +
    '</strong><div class="metric-detail">' +
    detail +
    '</div></div>'
  );
}
function pageHead(kicker, title, desc, actions = '') {
  return (
    '<div class="page-heading"><div><h1>' +
    title +
    '</h1>' +
    (desc ? '<p>' + desc + '</p>' : '') +
    '</div><div class="page-actions">' +
    actions +
    '</div></div>'
  );
}
function panelHead(title, sub, action = '') {
  return '<div class="panel-head"><div><h2>' + title + '</h2><p>' + sub + '</p></div>' + action + '</div>';
}
function removalNotice() {
  if (!lastRemoval) return '';
  return (
    '<div class="insight removed" role="status"><div><b>' +
    esc(lastRemoval.record.name) +
    ' was removed.</b></div><div class="row-actions"><button type="button" class="button ghost" data-action="undo-removal"><span>Undo removal</span></button><button type="button" class="text-button" data-action="dismiss-removal">Dismiss</button></div></div>'
  );
}
// Replanning never moves a commitment, so say when one now sits on an offline vehicle.
function strandedNotice() {
  const lines = strandedLines(state);
  if (!lines.length) return '';
  const names = (ids) => [...new Set(ids)].join(', ');
  const others = sum(state.committed) - sum(lines);
  return (
    '<div class="insight shock stranded" role="alert"><div>' +
    icon('alert') +
    ' <b>' +
    unit(sum(lines)) +
    ' committed units are on an offline vehicle: ' +
    esc(names(lines.map((l) => labelVehicle(l.vehicleId)))) +
    '</b><span>Waiting: ' +
    esc(names(lines.map((l) => getReq(l.requestId)?.name || l.requestId))) +
    '. These lines stay locked and still count as assigned. Restore the vehicle, move a load that can be transferred, or cancel a dispatch that never left.' +
    (others ? ' ' + unit(others) + (others === 1 ? ' other committed unit is' : ' other committed units are') + ' not affected.' : '') +
    '</span></div>' +
    (page === 'dispatch' ? '' : '<button type="button" class="button ghost" data-page="dispatch"><span>Open dispatch log</span></button>') +
    '</div>'
  );
}
// Moves only the phone tab strip. scrollIntoView would also pull the page back to the top.
function showActiveTab() {
  const tab = document.querySelector('#navigation .nav-item.active');
  if (!tab) return;
  const strip = tab.parentElement;
  const box = tab.getBoundingClientRect();
  const view = strip.getBoundingClientRect();
  // Centre a hidden tab, which matches the strip's scroll snapping.
  if (box.left < view.left || box.right > view.right)
    strip.scrollLeft += box.left + box.width / 2 - (view.left + view.width / 2);
}

function render() {
  document.querySelectorAll('[data-page]').forEach((b) => {
    b.classList.toggle('active', b.dataset.page === page);
    if (b.dataset.page === page) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('#nav-count').textContent = state.requests.length;
  showActiveTab();
  const pageTitle = {
    studio: 'Distribution plan',
    requests: 'Requests',
    resources: 'Fleet & inventory',
    dispatch: 'Dispatch log',
    method: 'How it works',
  }[page];
  $('#breadcrumb').textContent = pageTitle;
  // Each view gets its own tab title so a screen reader announces the change when someone moves between pages.
  document.title = pageTitle + ' · SupplyRelay';
  const both = plans(),
    plan = both[mode];
  if (routeObserver) {
    routeObserver.disconnect();
    routeObserver = null;
  }
  $('#page').innerHTML =
    removalNotice() +
    strandedNotice() +
    {
      studio: renderStudio,
      requests: renderRequests,
      resources: renderResources,
      dispatch: renderDispatch,
      method: renderMethod,
    }[page](plan, both);
  // A sideways-scrolling table needs a keyboard stop, or keyboard users cannot reach its off-screen columns.
  document.querySelectorAll('#page .table-wrap').forEach((w) => {
    w.tabIndex = 0;
    w.setAttribute('role', 'region');
    w.setAttribute('aria-label', ((w.closest('.load-sheet')?.querySelector('h3') || w.closest('section')?.querySelector('h2'))?.textContent.trim() || 'Data') + ' table');
  });
  // Below 560 px these tables are laid out as cards (display:flex drops the table semantics), so restore them with roles.
  document.querySelectorAll('#page table.card-table').forEach((t) => {
    t.setAttribute('role', 'table');
    t.querySelectorAll('thead,tbody').forEach((g) => g.setAttribute('role', 'rowgroup'));
    t.querySelectorAll('tr').forEach((r) => r.setAttribute('role', 'row'));
    t.querySelectorAll('th').forEach((c) => c.setAttribute('role', 'columnheader'));
    t.querySelectorAll('td').forEach((c) => {
      c.setAttribute('role', 'cell');
      if (c.querySelector('.progress-track')) c.classList.add('has-bar');
    });
  });
  markChangedNumbers();
  if (page === 'studio') setupRoutes(plan);
}
// After a dispatch, outage or restore, briefly mark the totals that moved so the change is easy to find.
let lastNumbers = { page: null, values: new Map() };
function markChangedNumbers() {
  const values = new Map();
  document.querySelectorAll('#page .summary-strip>div, #page .metric').forEach((el) => {
    const key = el.querySelector('span, .metric-top')?.textContent.trim();
    const strong = el.querySelector('strong');
    if (!key || !strong) return;
    const text = strong.textContent.trim();
    values.set(key, text);
    if (lastNumbers.page === page && lastNumbers.values.has(key) && lastNumbers.values.get(key) !== text) {
      strong.classList.add('number-changed');
    }
  });
  lastNumbers = { page, values };
}
function setupRoutes(plan) {
  const canvas = $('.flow-canvas'),
    svg = canvas?.querySelector('.route-layer');
  if (!canvas || !svg) return;
  const ns = 'http://www.w3.org/2000/svg';
  let raf = 0,
    focusedId = null;
  function draw() {
    if (!canvas.isConnected) return;
    const box = canvas.getBoundingClientRect();
    svg.setAttribute('viewBox', '0 0 ' + box.width + ' ' + box.height);
    svg.replaceChildren();
    if (box.width < 760) return;
    const pos = (node, side) => {
      const r = node.getBoundingClientRect();
      return { x: (side === 'right' ? r.right : r.left) - box.left, y: r.top + r.height / 2 - box.top };
    };
    const makePath = (from, to, amount, id, type, urgency) => {
      if (!from || !to) return;
      const a = pos(from, 'right'),
        b = pos(to, 'left');
      if (b.x - a.x < 10) return;
      let mid = (a.x + b.x) / 2;
      const p = document.createElementNS(ns, 'path');
      p.setAttribute(
        'd',
        'M ' + a.x + ' ' + a.y + ' C ' + mid + ' ' + a.y + ' ' + mid + ' ' + b.y + ' ' + b.x + ' ' + b.y
      );
      p.setAttribute('class', 'route-edge route-' + type + (urgency === 3 ? ' route-critical' : ''));
      p.setAttribute('stroke-width', String(Math.min(4.5, 1.1 + Math.sqrt(amount) / 2.2)));
      p.setAttribute('data-route-id', id);
      if (id === focusedId) p.classList.add('is-focused');
      svg.append(p);
    };
    const reqNodes = [...canvas.querySelectorAll('.request-card')];
    for (const node of reqNodes) {
      let id = node.dataset.id,
        request = getReq(id),
        lines = plan.lines.filter((l) => l.requestId === id);
      if (!request) continue;
      for (const k of items) {
        const amount = sum(lines.filter((l) => l.item === k));
        if (amount)
          makePath(canvas.querySelector('[data-item="' + k + '"]'), node, amount, id, 'incoming', request.urgency);
      }
      for (const v of state.vehicles) {
        const amount = sum(lines.filter((l) => l.vehicleId === v.id));
        if (amount)
          makePath(
            node,
            canvas.querySelector('[data-node="' + CSS.escape(v.id) + '"]'),
            amount,
            id,
            'outgoing',
            request.urgency
          );
      }
    }
  }
  function schedule() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(draw);
  }
  schedule();
  if (typeof ResizeObserver === 'function') {
    routeObserver = new ResizeObserver(schedule);
    routeObserver.observe(canvas);
  }
  const spotlight = (id) => {
    focusedId = id;
    canvas.classList.toggle('route-focused', !!id);
    svg.querySelectorAll('path').forEach((p) => p.classList.toggle('is-focused', p.dataset.routeId === id));
  };
  canvas.querySelectorAll('.request-card').forEach((node) => {
    node.addEventListener('pointerenter', () => spotlight(node.dataset.id));
    node.addEventListener('pointerleave', () => spotlight(null));
    node.addEventListener('focus', () => spotlight(node.dataset.id));
    node.addEventListener('blur', () => spotlight(null));
  });
}
function disruptionDiff(oldPlan, newPlan) {
  if (!oldPlan) return '';
  const changes = state.requests
    .map((r) => {
      const before = sum(oldPlan.lines.filter((l) => l.requestId === r.id)),
        after = sum(newPlan.lines.filter((l) => l.requestId === r.id));
      return { r, before, after, diff: after - before };
    })
    .filter((x) => x.diff !== 0)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  return (
    '<section class="panel disruption-panel">' +
    panelHead(
      'Reallocation audit',
      'Changes to assigned units since the previous fleet state.',
      '<span class="muted">' + unitsWord(sum(state.committed)) + ' locked</span>'
    ) +
    (changes.length
      ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>Recipient</th><th>Urgency</th><th>Before</th><th>After</th><th>Change</th></tr></thead><tbody>' +
        changes
          .map(
            ({ r, before, after, diff }) =>
              '<tr><td><b>' +
              esc(r.name) +
              '</b></td><td>' +
              badge(r.urgency) +
              '</td><td>' +
              unit(before) +
              '</td><td>' +
              unit(after) +
              '</td><td><b class="' +
              (diff < 0 ? 'diff-negative' : 'diff-positive') +
              '">' +
              (diff > 0 ? '+' : '') +
              unit(diff) +
              '</b></td></tr>'
          )
          .join('') +
        '</tbody></table></div>'
      : '<div class="empty">Assigned quantities are unchanged.</div>') +
    '</section>'
  );
}
// Names who is still waiting beside the totals, so the coordinator does not have to scroll for it.
function waitingLine(plan) {
  const waiting = waitingRecipients(state, plan);
  if (!waiting.length) return '';
  const shown = waiting.slice(0, 3);
  const more = waiting.length - shown.length;
  return (
    '<section class="waiting-line" aria-label="Recipients still waiting"><b>Still waiting: ' +
    unit(waiting.length) +
    (waiting.length === 1 ? ' recipient' : ' recipients') +
    '</b><ul>' +
    shown
      .map(
        (w) =>
          '<li><b>' +
          esc(w.name) +
          '</b> <span>' +
          urgency(w.urgency) +
          ' · ' +
          unit(w.units) +
          (w.units === 1 ? ' unit' : ' units') +
          ' · ' +
          esc(w.reasons.join(', ')) +
          '</span></li>'
      )
      .join('') +
    '</ul><button type="button" class="text-button" data-action="show-unmet">' +
    (more ? 'See ' + unit(more) + ' more and every item' : 'See every item') +
    '</button></section>'
  );
}
// A short, closable path through the workspace for a first visit. Whether it is open is remembered in this browser only.
const TRY_KEY = 'supplyrelay-try-it';
function tryItGuide() {
  let saved = null;
  try {
    saved = localStorage.getItem(TRY_KEY);
  } catch {
    // Storage may be blocked; fall back to the default.
  }
  const open = saved ? saved === 'open' : innerWidth >= 760;
  return (
    '<details class="try-it"' +
    (open ? ' open' : '') +
    '><summary>Try it in about a minute</summary><ol>' +
    '<li>Switch between <b>Urgency first</b> and <b>First come first served</b> and watch who is served.</li>' +
    '<li>Open the unmet lines to read why each request is still waiting.</li>' +
    '<li>Press <b>Review &amp; dispatch</b> to lock the plan.</li>' +
    '<li>Press <b>Simulate van outage</b>. Locked dispatches stay put and only open requests move.</li>' +
    '<li>Open the <b>Dispatch log</b> to confirm, move or cancel a load, or export the CSV.</li>' +
    '</ol><p>Sample data only. Nothing leaves this browser.</p></details>'
  );
}
/** The per-item stock rows of the allocation network. */
function inventoryRows(plan) {
  return items
    .map((k) => {
      const available = Number(state.inventory[k] || 0);
      const allocated = sum(plan.lines.filter((l) => l.item === k));
      return (
        '<div class="inventory-mini" data-item="' +
        k +
        '"><div class="node-heading"><b>' +
        esc(itemLabel(k)) +
        '</b><strong>' +
        unit(available - allocated) +
        '</strong></div><div class="node-sub"><span>' +
        unit(allocated) +
        ' of ' +
        unit(available) +
        ' assigned</span><span>remaining</span></div>' +
        bar(allocated, available) +
        '</div>'
      );
    })
    .join('');
}
/** The vehicle cards of the allocation network, with their outage buttons. */
function fleetCards(plan) {
  return state.vehicles
    .map((v) => {
      const used = sum(
        plan.lines.filter((l) => l.vehicleId === v.id),
        'cu'
      );
      return (
        '<div class="vehicle-card ' +
        (!v.active ? 'inactive' : '') +
        '" data-node="' +
        esc(v.id) +
        '"><div class="vehicle-head"><div><b>' +
        esc(v.name) +
        '</b><small>' +
        esc(v.zone) +
        ' / ' +
        windowText(v) +
        '</small></div>' +
        (!v.active ? '<span class="priority-label critical">Offline</span>' : '') +
        '</div>' +
        bar(used, v.capacity) +
        '<div class="vehicle-foot"><span>' +
        unit(used) +
        ' / ' +
        unit(v.capacity) +
        ' CU</span><button type="button" class="text-button" data-action="toggle-vehicle" data-id="' +
        esc(v.id) +
        '">' +
        (v.active ? 'Take offline' : 'Restore') +
        '</button></div></div>'
      );
    })
    .join('');
}
/** Unmet item lines, most urgent first. */
function unmetLines(plan) {
  return plan.unmet
    .filter((l) => l.qty > 0)
    .sort((a, b) => (getReq(b.requestId)?.urgency || 1) - (getReq(a.requestId)?.urgency || 1));
}
/** The visible unmet rows: four by default, all when the coordinator asks. */
function unmetRows(issues) {
  return (showAllIssues ? issues : issues.slice(0, 4))
    .map(
      (i) =>
        '<div class="issue-row"><div><b>' +
        esc(getReq(i.requestId)?.name || i.requestId) +
        '</b><small>' +
        esc(qtyLabel(i.qty, i.item)) +
        ': ' +
        esc(i.reason) +
        '</small></div></div>'
    )
    .join('');
}
function renderStudio(plan, both) {
  const m = plan.metrics,
    priority = both.priority.metrics,
    fifo = both.fifo.metrics;
  const pc = Number(exactPct(priority.criticalAllocated, priority.criticalRequested)),
    fc = Number(exactPct(fifo.criticalAllocated, fifo.criticalRequested));
  const diffPP = priority.criticalRequested
    ? (100 * (priority.criticalAllocated - fifo.criticalAllocated)) / priority.criticalRequested
    : 0;
  const delivered = sum(state.committed.filter((l) => l.status === 'delivered'));
  const allLocked =
    state.committed.length > 0 && ![...both.priority.lines, ...both.fifo.lines].some((l) => l.status === 'planned');
  const reserved = sum(state.committed.filter((l) => l.status === 'dispatched'));
  const pending = plan.lines.filter((l) => l.status === 'planned');
  const shock = state.vehicles.find((v) => !v.active);
  const delta = previous ? plan.metrics.criticalAllocated - previous.metrics.criticalAllocated : 0;
  const sorted = [...state.requests].sort((a, b) => b.urgency - a.urgency || a.submitted.localeCompare(b.submitted));
  const flow = (showAllRequests ? sorted : sorted.slice(0, 4))
    .map((r) => {
      const summary = summarizeRequest(r, plan);
      const p = pct(summary.allocated, summary.total);
      return (
        '<button type="button" class="request-card flow-row ' +
        (r.urgency === 3 ? 'critical-request' : '') +
        '" data-action="inspect" data-id="' +
        esc(r.id) +
        '"><div class="request-head"><div class="request-name"><b>' +
        esc(r.name) +
        '</b><small>' +
        esc(r.zone) +
        ' / ' +
        windowText(r) +
        '</small></div>' +
        badge(r.urgency) +
        '</div><div class="request-progress"><span><b>' +
        unit(summary.allocated) +
        '</b> of ' +
        unit(summary.total) +
        ' assigned</span><span>' +
        p +
        '%</span></div>' +
        bar(summary.allocated, summary.total, r.urgency === 3 ? 'urgent-fill' : '') +
        '<div class="flow-meta">' +
        esc([...new Set(summary.lines.map((l) => labelVehicle(l.vehicleId)))].join(', ') || 'No eligible allocation') +
        '</div></button>'
      );
    })
    .join('');
  const itemRows = inventoryRows(plan);
  const fleet = fleetCards(plan);
  const issues = unmetLines(plan);
  const issueRows = unmetRows(issues);
  const stock = Object.values(state.inventory).reduce((a, b) => a + b, 0);
  const filled = filledRequests(state, plan);
  const workflow =
    '<section class="ops-workflow" aria-label="Distribution workflow"><div class="ops-workflow-head"><span>Distribution workflow</span><span>Current sample plan: ' +
    (mode === 'priority' ? 'Urgency first' : 'First come first served') +
    '</span></div><div class="ops-stages">' +
    '<button class="ops-stage" data-page="resources" type="button"><img src="./film/depot-exploded-480.webp" width="480" height="270" srcset="./film/depot-exploded-480.webp 480w, ./film/depot-exploded-800.webp 800w" sizes="140px" alt="" loading="lazy" decoding="async"><span class="ops-stage-copy"><small>Supply depot</small><b>' +
    unit(stock) +
    ' <span>stock units</span></b><span>' +
    unit(state.vehicles.filter((v) => v.active).length) +
    ' available vehicles</span><strong>Manage stock & fleet</strong></span></button>' +
    '<button class="ops-stage" data-page="requests" type="button"><img src="./film/hub-exploded-480.webp" width="480" height="270" srcset="./film/hub-exploded-480.webp 480w, ./film/hub-exploded-800.webp 800w" sizes="140px" alt="" loading="lazy" decoding="async"><span class="ops-stage-copy"><small>Community hub</small><b>' +
    unit(m.requested) +
    ' <span>requested units</span></b><span>' +
    unit(state.requests.length) +
    ' recipient requests</span><strong>Review demand</strong></span></button>' +
    '<button class="ops-stage" data-page="dispatch" type="button"><img src="./film/homes-exploded-480.webp" width="480" height="246" srcset="./film/homes-exploded-480.webp 480w, ./film/homes-exploded-800.webp 800w" sizes="140px" alt="" loading="lazy" decoding="async"><span class="ops-stage-copy"><small>Receiving neighborhood</small><b>' +
    unit(m.allocated) +
    ' <span>assigned units</span></b><span>' +
    unit(reserved + delivered) +
    ' committed units</span><strong>Dispatch log</strong></span></button></div></section>';
  return (
    pageHead(
      '',
      'Distribution plan',
      'Manage inventory, prioritize demand and review feasible assignments.',
      button('New request', 'add-request', 'ghost', 'plus') +
        button('Review & dispatch', 'commit-all', 'primary', 'check', pending.length ? '' : 'disabled')
    ) +
    tryItGuide() +
    workflow +
    '<div class="plan-toolbar"><div class="plan-mode"><span>Allocation policy</span><div class="tabs" role="group" aria-label="Allocation policy"><button data-action="mode" data-mode="priority" class="' +
    (mode === 'priority' ? 'active' : '') +
    '" aria-pressed="' +
    (mode === 'priority') +
    '">Urgency first</button><button data-action="mode" data-mode="fifo" class="' +
    (mode === 'fifo' ? 'active' : '') +
    '" aria-pressed="' +
    (mode === 'fifo') +
    '">First come first served</button></div></div><div class="toolbar-right">' +
    (shock
      ? '<span class="priority-label critical">' +
        unit(state.vehicles.filter((v) => !v.active).length) +
        ' offline</span>'
      : '') +
    button(
      state.improve ? 'Improvement pass: on' : 'Improvement pass: off',
      'toggle-improve',
      'ghost',
      'sliders',
      'aria-pressed="' + Boolean(state.improve) + '"'
    ) +
    button(shock ? 'Restore fleet' : 'Simulate van outage', 'shock', 'ghost') +
    '</div></div>' +
    '<section class="summary-strip" aria-label="Allocation summary"><div class="summary-primary"><span>Critical demand assigned</span><strong>' +
    unit(m.criticalAllocated) +
    '<small> / ' +
    unit(m.criticalRequested) +
    '</small></strong><span class="coverage">' +
    exactPct(m.criticalAllocated, m.criticalRequested) +
    '% coverage</span><span>' +
    unit(filled.critical.filled) +
    ' of ' +
    unit(filled.critical.total) +
    ' critical requests filled</span></div><div><span>All item units assigned</span><strong>' +
    unit(m.allocated) +
    '<small> / ' +
    unit(m.requested) +
    '</small></strong><span>' +
    unit(filled.all.filled) +
    ' of ' +
    unit(filled.all.total) +
    ' requests filled</span><span>Different items counted together</span></div><div><span>Unassigned units</span><strong>' +
    unit(m.requested - m.allocated) +
    '</strong>' +
    (issues.length
      ? '<button type="button" class="text-button summary-jump" data-action="show-unmet">' +
        unit(issues.length) +
        (issues.length === 1 ? ' unmet line' : ' unmet lines') +
        ': see why</button>'
      : '<span>0 unmet item lines</span>') +
    '</div><div><span>Cargo capacity used</span><strong>' +
    unit(m.usedCU) +
    '<small> / ' +
    unit(m.totalCU) +
    '</small></strong><span>Illustrative cargo units</span></div></section>' +
    (shockMessage
      ? '<div class="insight' +
        (shockMessage.includes(' restored') ? '' : ' shock') +
        '"><div>' +
        icon(shockMessage.includes(' restored') ? 'info' : 'alert') +
        ' <b>' +
        esc(shockMessage) +
        '</b><span>' +
        (previous
          ? 'Critical units assigned changed by ' + (delta >= 0 ? '+' : '') + delta + '. Locked dispatches retained.'
          : 'The fleet has changed.') +
        '</span></div>' +
        button('Dismiss', 'dismiss-shock', 'ghost', 'close') +
        '</div>'
      : '') +
    waitingLine(plan) +
    (shockMessage ? disruptionDiff(previous, plan) : '') +
    '<section class="panel flow-panel">' +
    panelHead(
      'Allocation network',
      'Select a recipient to inspect exact items, assigned vehicles and unmet demand.',
      '<span class="network-key"><i></i> Assigned connections</span>'
    ) +
    '<div class="flow-canvas"><svg class="route-layer" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"></svg><div class="flow-col inventory-col"><div class="flow-column-title">Supply stock <span>' +
    unitsWord(Object.values(state.inventory).reduce((a, b) => a + b, 0)) +
    '</span></div>' +
    itemRows +
    '</div><div class="connector-column" aria-hidden="true"></div><div class="flow-col request-col"><div class="flow-column-title">Recipient requests <span>' +
    unit(showAllRequests ? sorted.length : Math.min(4, sorted.length)) +
    ' of ' +
    unit(sorted.length) +
    '</span></div>' +
    (flow || '<div class="empty">No community requests yet.</div>') +
    (sorted.length > 4
      ? '<button type="button" class="text-button show-requests" data-action="show-requests">' +
        (showAllRequests ? 'Show top 4 requests' : 'Show all ' + sorted.length + ' requests') +
        '</button>'
      : '') +
    '</div><div class="connector-column" aria-hidden="true"></div><div class="flow-col fleet-col"><div class="flow-column-title">Assigned fleet <span>' +
    unit(state.vehicles.filter((v) => v.active).length) +
    ' available</span></div>' +
    (fleet || '<div class="empty">No vehicles yet.</div>') +
    '</div></div><div class="flow-bottom"><span>Connections show assignments, not road routes. CU = illustrative cargo units.</span><button class="text-button" data-page="method">Allocation rules</button></div></section>' +
    '<section class="policy-comparison">' +
    panelHead('Compare allocation policies', 'Same demand, stock and fleet availability.') +
    '<div class="policy-table"><div class="policy-row policy-heading"><span>Policy</span><span>Critical demand covered</span><span>All items assigned (units added together)</span></div><div class="policy-row ' +
    (mode === 'priority' ? 'selected-policy' : '') +
    '"><b>Urgency first</b><div class="policy-coverage"><span>' +
    unit(priority.criticalAllocated) +
    ' / ' +
    unit(priority.criticalRequested) +
    ' (' +
    pc +
    '%)</span>' +
    bar(priority.criticalAllocated, priority.criticalRequested, 'priority-bar') +
    '</div><strong>' +
    unit(priority.allocated) +
    '</strong></div><div class="policy-row ' +
    (mode === 'fifo' ? 'selected-policy' : '') +
    '"><b>First come first served</b><div class="policy-coverage"><span>' +
    unit(fifo.criticalAllocated) +
    ' / ' +
    unit(fifo.criticalRequested) +
    ' (' +
    fc +
    '%)</span>' +
    bar(fifo.criticalAllocated, fifo.criticalRequested, 'fifo-bar') +
    '</div><strong>' +
    unit(fifo.allocated) +
    '</strong></div></div><p class="comparison-note">' +
    (!state.requests.length
      ? 'Add a request to compare the two policies.'
      : allLocked
      ? 'Nothing is left to plan, so both policies show the same locked dispatches. Reset the demonstration, or add stock or capacity, to compare them again.'
      : 'Urgency-first coverage is ' +
        (diffPP >= 0 ? '+' : '') +
        diffPP.toFixed(1) +
        ' percentage points compared with first come first served. It assigns ' +
        unitsWord(priority.allocated) +
        ' overall versus ' +
        unit(fifo.allocated) +
        '.') +
    '</p></section>' +
    itemTotalsSection(plan) +
    '<div class="section-grid"><section class="panel" id="unmet" tabindex="-1">' +
    panelHead('Unmet requests', issues.length + (issues.length === 1 ? ' item line' : ' item lines') + ' with remaining need.') +
    '<div class="issue-list">' +
    (issueRows || '<div class="empty">' + (state.requests.length ? 'All demand is assigned.' : 'No requests to plan yet.') + '</div>') +
    '</div>' +
    (issues.length > 4
      ? '<div class="panel-foot"><button type="button" class="text-button" data-action="show-issues" aria-expanded="' +
        showAllIssues +
        '">' +
        (showAllIssues ? 'Show the first 4 lines' : 'Show all ' + issues.length + ' unmet lines') +
        '</button></div>'
      : '') +
    '</section><section class="panel">' +
    panelHead('Dispatch status', '') +
    '<div class="dispatch-progress"><div><span>Planned</span><strong>' +
    unit(sum(pending)) +
    '</strong>' +
    bar(sum(pending), m.allocated) +
    '</div><div><span>Dispatched</span><strong>' +
    unit(reserved) +
    '</strong>' +
    bar(reserved, m.allocated) +
    '</div><div><span>Confirmed delivered</span><strong>' +
    unit(delivered) +
    '</strong>' +
    bar(delivered, m.allocated, 'success-fill') +
    '</div></div><div class="panel-foot"><button class="text-button" data-page="dispatch">Open dispatch log</button></div></section></div>'
  );
}
/** Each item type on its own: a kit, a pack and a blanket are different things, so they are never summed here. */
function itemTotalsSection(plan) {
  const note = !state.improve
    ? ''
    : plan.improvement && plan.improvement.added
    ? ' The improvement pass moved ' + plan.improvement.moved + (plan.improvement.moved === 1 ? ' planned load' : ' planned loads') + ' between vehicles to place ' + unitsWord(plan.improvement.added) + ' more. Locked dispatches were not touched.'
    : ' The improvement pass found nothing it could add to this plan.';
  return (
    '<section class="panel item-totals">' +
    panelHead(
      'Totals by item type',
      'Each item is counted on its own, because a kit, a pack and a blanket are different things. The single unit totals elsewhere add them together and are only a rough size.' + note
    ) +
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>Item</th><th>Requested</th><th>Assigned</th><th>Still unmet</th><th>Critical requests covered</th></tr></thead><tbody>' +
    items
      .map((k) => {
        const t = plan.byItem[k];
        return (
          '<tr><td><b>' + esc(itemLabel(k)) + '</b></td><td>' + unit(t.requested) + '</td><td>' + unit(t.allocated) +
          '</td><td>' + unit(t.requested - t.allocated) + '</td><td>' + unit(t.criticalAllocated) + ' of ' + unit(t.criticalRequested) + '</td></tr>'
        );
      })
      .join('') +
    '</tbody></table></div></section>'
  );
}
function renderRequests(plan) {
  let rows = state.requests
    .map((r) => {
      const s = summarizeRequest(r, plan);
      return (
        '<tr><td><b>' +
        esc(r.name) +
        '</b><small>' +
        esc(r.zone) +
        '</small></td><td>' +
        badge(r.urgency) +
        '</td><td>' +
        windowText(r) +
        '</td><td data-label="Requested">' +
        unit(s.total) +
        '</td><td data-label="Assigned">' +
        unit(s.allocated) +
        ' ' +
        bar(s.allocated, s.total) +
        '</td><td><div class="row-actions"><button class="text-button" data-action="inspect" data-id="' +
        esc(r.id) +
        '">Inspect</button><button class="text-button" data-action="edit-request" data-id="' +
        esc(r.id) +
        '">Edit</button></div></td></tr>'
      );
    })
    .join('');
  return (
    pageHead(
      'Requests',
      'Community requests',
      'Record anonymous organization-level needs, urgency and receiving windows.',
      button('New request', 'add-request', 'primary', 'plus')
    ) +
    '<section class="panel">' +
    panelHead('Request register', state.requests.length + ' organizations. Do not enter personal information.') +
    '<div class="table-wrap"><table class="data-table card-table"><thead><tr><th>Organization</th><th>Urgency</th><th>Receiving window</th><th>Requested</th><th>Assigned</th><th>Actions</th></tr></thead><tbody>' +
    rows +
    '</tbody></table></div>' +
    (rows ? '' : '<div class="empty">Start with your first request.</div>') +
    '</section><div class="insight"><div>' +
    icon('info') +
    ' <b>What does urgency mean?</b><span>Critical = immediate need; High = near-term need; Standard = routine restocking. The coordinator supplies these labels; the app does not infer need from personal data.</span></div></div>'
  );
}
function renderResources(plan) {
  return (
    pageHead(
      'Resources',
      'Fleet & inventory',
      'Edit stock quantities and vehicle availability.',
      button('Edit inventory', 'edit-inventory', 'primary', 'edit')
    ) +
    '<section class="panel">' +
    panelHead('Supply inventory', 'Cargo units are illustrative volume weights.') +
    '<div class="table-wrap"><table class="data-table card-table"><thead><tr><th>Item</th><th>Stock</th><th>Assigned</th><th>Remaining</th><th>CU per item</th></tr></thead><tbody>' +
    items
      .map((k) => {
        let qty = state.inventory[k] || 0,
          used = sum(plan.lines.filter((l) => l.item === k));
        return (
          '<tr><td><b>' +
          esc(itemLabel(k)) +
          '</b></td><td data-label="Stock">' +
          unit(qty) +
          '</td><td data-label="Assigned">' +
          unit(used) +
          '</td><td data-label="Remaining">' +
          unit(qty - used) +
          '</td><td data-label="CU per item">' +
          cu(k) +
          '</td></tr>'
        );
      })
      .join('') +
    '</tbody></table></div></section>' +
    '<section class="panel">' +
    panelHead(
      'Volunteer fleet',
      'Each vehicle has a shift, a zone it can serve and a cargo limit.',
      '<div class="row-actions">' +
        button('Add vehicle', 'add-vehicle', 'ghost', 'plus') +
        button(state.vehicles.some((v) => !v.active) ? 'Restore fleet' : 'Simulate outage', 'shock', 'ghost', 'bolt') +
        '</div>'
    ) +
    '<div class="table-wrap"><table class="data-table card-table"><thead><tr><th>Vehicle</th><th>Zone</th><th>Shift</th><th>Cargo assigned</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
    state.vehicles
      .map((v) => {
        const used = sum(
          plan.lines.filter((l) => l.vehicleId === v.id),
          'cu'
        );
        return (
          '<tr><td><b>' +
          esc(v.name) +
          '</b></td><td>' +
          esc(v.zone) +
          '</td><td>' +
          windowText(v) +
          '</td><td>' +
          unit(used) +
          ' / ' +
          unit(v.capacity) +
          ' CU ' +
          bar(used, v.capacity) +
          '</td><td>' +
          statusPill(v.active ? 'available' : 'offline') +
          '</td><td><div class="row-actions"><button data-action="edit-vehicle" data-id="' +
          esc(v.id) +
          '" class="text-button">Edit</button><button data-action="toggle-vehicle" data-id="' +
          esc(v.id) +
          '" class="text-button">' +
          (v.active ? 'Take offline' : 'Restore') +
          '</button></div></td></tr>'
        );
      })
      .join('') +
    '</tbody></table></div>' +
    (state.vehicles.length ? '' : '<div class="empty">No vehicles yet. Add a vehicle so the plan has somewhere to put stock.</div>') +
    '</section>'
  );
}
function loadSheetSection() {
  const sheets = loadSheets(state);
  if (!sheets.length) return '';
  return (
    '<section class="panel load-sheets">' +
    panelHead(
      'Load sheets',
      'What each vehicle still has to hand over. Stops follow the receiving windows; when you enter minutes between stops, arrival times are estimates from those minutes, not a navigation route. Sample data only.',
      button('Print load sheets', 'print-sheets', 'ghost')
    ) +
    sheets
      .map(
        ({ vehicle, stops, cargo, timed, returnsBy, lateCount }) =>
          '<div class="load-sheet"><h3>' +
          esc(vehicle.name) +
          '</h3><p>Shift ' +
          windowText(vehicle) +
          ' · ' +
          esc(itemSummary(stops.flatMap((stop) => stop.lines))) +
          ' · ' +
          unit(cargo) +
          ' of ' +
          unit(vehicle.capacity) +
          ' cargo units</p>' +
          (timed
            ? '<p class="muted">Estimate from ' +
              unit(vehicle.leg || 0) +
              ' minutes between stops and the unloading minutes entered. Last stop done by about ' +
              esc(clockText(returnsBy)) +
              '.' +
              (lateCount
                ? ' <b>' + lateCount + (lateCount === 1 ? ' stop is' : ' stops are') + ' likely to miss its window.</b>'
                : '') +
              '</p>'
            : '') +
          (vehicle.active ? '' : '<p class="sheet-warning"><b>This vehicle is offline. Do not hand this sheet to a driver.</b></p>') +
          '<div class="table-wrap"><table class="data-table"><thead><tr><th>Window</th>' + (timed ? '<th>Estimated arrival</th>' : '') + '<th>Recipient</th><th>Zone</th><th>Items</th><th>Received</th></tr></thead><tbody>' +
          stops
            .map(
              ({ request, lines, estimate }) =>
                '<tr><td>' +
                windowText(request) +
                '</td>' +
                (timed
                  ? '<td>' +
                    (estimate
                      ? esc(clockText(estimate.start)) + (estimate.late ? ' <b>(too late)</b>' : '')
                      : '—') +
                    '</td>'
                  : '') +
                '<td><b>' +
                esc(request.name) +
                '</b></td><td>' +
                esc(request.zone) +
                '</td><td>' +
                lines.map((l) => esc(qtyLabel(l.qty, l.item))).join('<br>') +
                '</td><td class="sheet-box"><span aria-hidden="true"></span></td></tr>'
            )
            .join('') +
          '</tbody></table></div></div>'
      )
      .join('') +
    '</section>'
  );
}
function printLoadSheets() {
  document.body.classList.add('print-sheets');
  window.addEventListener('afterprint', () => document.body.classList.remove('print-sheets'), { once: true });
  window.print();
}
function renderDispatch(plan) {
  const records = state.committed;
  const rows = records
    .map(
      (l) =>
        '<tr role="row"><td role="cell"><b>' +
        esc(getReq(l.requestId)?.name || l.requestId) +
        '</b></td><td role="cell">' +
        esc(itemLabel(l.item)) +
        '</td><td role="cell">' +
        unit(l.qty) +
        '</td><td role="cell">' +
        esc(labelVehicle(l.vehicleId)) +
        '</td><td role="cell">' +
        statusPill(l.status) +
        (l.status === 'dispatched' && getVeh(l.vehicleId)?.active === false ? '<small>Vehicle offline</small>' : '') +
        '</td><td role="cell">' +
        '<div class="row-actions">' +
        (l.status === 'delivered'
          ? '<button type="button" class="text-button" data-action="undo-delivery" data-id="' + esc(l.id) + '">Undo delivery</button>'
          : button('Confirm delivery', 'deliver', 'ghost', 'check', 'data-id="' + esc(l.id) + '"') +
            (getVeh(l.vehicleId)?.active === false
              ? '<button type="button" class="text-button" data-action="move-line" data-id="' + esc(l.id) + '">Move load</button>'
              : '') +
            '<button type="button" class="text-button" data-action="cancel-line" data-id="' +
            esc(l.id) +
            '">Cancel dispatch</button>') +
        '</div>' +
        '</td></tr>'
    )
    .join('');
  return (
    pageHead(
      'Dispatch',
      'Dispatch log',
      'Record what has been dispatched and confirm deliveries. Dispatched lines stay fixed when the plan is recalculated.',
      button(
        'Dispatch planned lines',
        'commit-all',
        'primary',
        'check',
        plan.lines.some((l) => l.status === 'planned') ? '' : 'disabled'
      )
    ) +
    '<div class="metrics small-metrics">' +
    metric(
      'Planned units',
      unit(sum(plan.lines.filter((l) => l.status === 'planned'))),
      'Available to commit',
      '',
      'box'
    ) +
    metric(
      'Dispatched units',
      unit(sum(records.filter((l) => l.status === 'dispatched'))),
      'Locked in the plan',
      '',
      'truck'
    ) +
    metric(
      'Delivered units',
      unit(sum(records.filter((l) => l.status === 'delivered'))),
      'Manually confirmed',
      'positive',
      'check'
    ) +
    '</div><section class="panel">' +
    panelHead(
      'Committed dispatches',
      'A log kept in this browser. No real deliveries or messages are sent.',
      button('Export full plan', 'export', 'ghost', 'download')
    ) +
    (rows
      ? '<div class="table-wrap"><table class="data-table dispatch-table" role="table"><thead role="rowgroup"><tr role="row"><th role="columnheader">Recipient</th><th role="columnheader">Item</th><th role="columnheader">Units</th><th role="columnheader">Vehicle</th><th role="columnheader">Status</th><th role="columnheader">Action</th></tr></thead><tbody role="rowgroup">' +
        rows +
        '</tbody></table></div>'
      : '<div class="empty"><h3>No dispatches recorded</h3><p>Review the distribution plan, then dispatch the plan to lock its assignments.</p>' +
        button('Review plan', 'studio', 'primary', 'grid') +
        '</div>') +
    '</section>' +
    loadSheetSection()
  );
}
function renderMethod() {
  return (
    pageHead(
      'Reference',
      'The allocation model',
      'Every result is worked out in your browser from the current scenario, and each decision can be explained.'
    ) +
    '<section class="panel method-panel">' +
    panelHead('Allocation rules', '') +
    '<div class="method-grid"><article><h3>Check feasibility</h3><p>Require vehicle and recipient time-window overlap (windows may cross midnight) and compatible zones. If you entered travel or unloading minutes, also require that the vehicle can reach the stop before its window closes. Exclude offline vehicles from new allocations.</p></article><article><h3>Respect constraints</h3><p>For each eligible line, cap by remaining demand, inventory and cargo capacity. Cargo units are illustrative volume weights.</p></article><article><h3>Prioritize need</h3><p>In urgency-aware mode, critical requests come first; ties use submission time. Compare with first-come-first-served using the same inputs.</p></article><article><h3>Commit & adapt</h3><p>Dispatched or delivered lines reserve inventory and capacity. If a vehicle becomes unavailable, recompute only the uncommitted plan. Only the coordinator can move or cancel a dispatch.</p></article></div></section>' +
    '<section class="panel method-panel">' +
    panelHead('Scope and limitations', '') +
    '<div class="method-copy"><h3>Working features</h3><ul><li>Editable organization requests and donation inventory</li><li>Repeatable matching that respects cargo limits and vehicle availability, a side-by-side policy comparison, and a reason for every unmet request</li><li>Totals for each item type, so kits, packs and blankets are never only added together</li><li>Receiving windows and shifts that run past midnight, such as 22:00 to 02:00</li><li>An optional travel-time estimate: type the minutes between stops and the unloading minutes, and the plan skips a stop a vehicle cannot reach before its window closes</li><li>An optional improvement pass that tries to place unmet demand by moving planned loads between vehicles</li><li>Simulated vehicle outages with automatic replanning, a log kept in this browser, and CSV export</li><li>Adding and removing requests and vehicles, cancelling a dispatch and undoing a delivery confirmation</li><li>Moving a dispatched load off an offline vehicle when another vehicle can take all of it</li><li>Printable load sheets showing what each vehicle still has to hand over</li></ul><h3>Limitations</h3><p>SupplyRelay is a single-browser prototype. The scenario is fictional, and every quantity, cargo unit and minute is typed in or is a demonstration value. It has no live partner data and does not confirm deliveries: &ldquo;Confirm delivery&rdquo; records what the coordinator clicks. It sends no external messages.</p><ul><li><b>One browser.</b> Data is saved only in this browser. Several people cannot share or edit one plan, because that needs a server and accounts, which this project does not have.</li><li><b>Travel.</b> The estimate is arithmetic on the minutes you enter, visiting stops by earliest closing time. It uses no maps, road distances or traffic, and it is not route optimization. With no minutes entered, only window overlap is checked.</li><li><b>Not a proven optimum.</b> The urgency-aware method is a greedy heuristic, and the improvement pass is one local search step. Neither is a globally optimal solver.</li><li><b>Units.</b> Each item has its own totals. The single unit counts elsewhere add unlike items and are a rough size, not a measure of need. Cargo units are illustrative, not weight or volume.</li><li><b>Time.</b> A window is a daily time range and may cross midnight. A plan covers one operating period, not several dates, and submission times are compared as clock times within a day, so first come first served does not model orders that straddle midnight.</li></ul><h3>AI development disclosure</h3><p>ChatGPT, Google Gemini and Claude supported product ideation, architecture, design and code development. The live planning engine uses deterministic logic, not an LLM.</p><h3>Project materials</h3><p><a class="button ghost" href="./" target="_blank" rel="noopener">Open the story page</a> <a class="button ghost" href="./source.zip?v=31" download>Download source</a></p></div></section>'
  );
}
function openDialog(title, body, footer = '') {
  const d = $('#dialog');
  $('#dialog-content').innerHTML =
    '<div class="dialog-header"><h2 id="dialog-title">' +
    title +
    '</h2><button class="icon-button" aria-label="Close" data-action="close-dialog">' +
    icon('close') +
    '</button></div><div class="dialog-body">' +
    body +
    '</div>' +
    footer;
  d.showModal();
}
function closeDialog() {
  if ($('#dialog').open) $('#dialog').close();
}
function inspect(id) {
  const r = getReq(id);
  if (!r) return;
  const plan = solve(state, mode),
    s = summarizeRequest(r, plan);
  openDialog(
    esc(r.name),
    '<div class="inspect-summary">' +
      badge(r.urgency) +
      '<span>' +
      esc(r.zone) +
      ' · ' +
      windowText(r) +
      '</span></div><div class="inspect-count"><strong>' +
      unit(s.allocated) +
      ' / ' +
      unit(s.total) +
      '</strong><span>units assigned</span>' +
      bar(s.allocated, s.total) +
      '</div><h3>Allocation receipts</h3><div class="receipt-list">' +
      (s.lines
        .map(
          (l) =>
            '<div class="receipt"><div><b>' +
            esc(qtyLabel(l.qty, l.item)) +
            '</b><small>' +
            esc(labelVehicle(l.vehicleId)) +
            ' · ' +
            unit(l.cu) +
            ' CU · ' +
            esc(l.status) +
            '</small><p>' +
            esc(l.reason || 'Feasible allocation within constraints') +
            '</p></div></div>'
        )
        .join('') || '<div class="empty">No assigned units.</div>') +
      '</div><h3>Unmet need</h3><div class="receipt-list">' +
      (s.unmet
        .map(
          (l) =>
            '<div class="receipt unmet"><b>' +
            esc(qtyLabel(l.qty, l.item)) +
            '</b><p>' +
            esc(l.reason) +
            '</p></div>'
        )
        .join('') || '<p class="muted">All requested units have been assigned.</p>') +
      '</div>',
    '<div class="dialog-footer">' +
      button('Edit request', 'edit-request', 'ghost', 'edit', 'data-id="' + esc(id) + '"') +
      (s.lines.some((l) => l.status === 'planned')
        ? button('Dispatch this request', 'commit-request', 'primary', 'check', 'data-id="' + esc(id) + '"')
        : button('Done', 'close-dialog', 'primary')) +
      '</div>'
  );
}
function field(label, name, value, type = 'text', extra = '') {
  return (
    '<label class="field"><span>' +
    label +
    '</span><input name="' +
    name +
    '" type="' +
    type +
    '" value="' +
    esc(value) +
    '" ' +
    extra +
    ' required></label>'
  );
}
function select(label, name, value, options) {
  return (
    '<label class="field"><span>' +
    label +
    '</span><select name="' +
    name +
    '">' +
    options
      .map(
        ([v, t]) =>
          '<option value="' +
          esc(v) +
          '" ' +
          (String(v) === String(value) ? 'selected' : '') +
          '>' +
          esc(t) +
          '</option>'
      )
      .join('') +
    '</select></label>'
  );
}
function optionalField(label, name, value, extra = '') {
  return (
    '<label class="field"><span>' + label + '</span><input name="' + name + '" type="number" inputmode="numeric" value="' +
    esc(value) + '" ' + extra + '></label>'
  );
}
function formRequest(id) {
  const r = id ? getReq(id) : null;
  const locked = state.committed.filter((l) => l.requestId === id);
  closeDialog();
  openDialog(
    r ? 'Edit request' : 'New community request',
    '<form id="edit-form" data-form="request" data-id="' +
      esc(id || '') +
      '"><p class="muted">Organization-level information only. Use a non-sensitive label.</p><div class="form-grid">' +
      field('Organization name', 'name', r?.name || '', 'text', 'maxlength="60"') +
      select('Zone', 'zone', r?.zone || 'North', [
        ['North', 'North'],
        ['South', 'South'],
        ['East', 'East'],
        ['West', 'West'],
      ]) +
      select('Urgency', 'urgency', r?.urgency || 2, [
        [3, 'Critical'],
        [2, 'High'],
        [1, 'Standard'],
      ]) +
      field('Submitted at', 'submitted', r?.submitted || '08:30', 'time') +
      field('Receive from', 'start', r?.start || '09:00', 'time') +
      field('Receive until', 'end', r?.end || '13:00', 'time') +
      optionalField('Minutes to unload (optional)', 'unload', r?.unload || '', 'min="0" max="600" step="1" placeholder="0"') +
      '</div><p class="muted">An end time earlier than the start means the window runs past midnight, for example 22:00 to 02:00. Unloading minutes only matter if a vehicle has minutes between stops or the window is tight.</p><h3>Requested items</h3><div class="form-grid">' +
      items
        .map((k) =>
          field(
            itemLabel(k),
            'item-' + k,
            r?.demand[k] || 0,
            'number',
            'min="' + sum(locked.filter((l) => l.item === k)) + '" max="10000" step="1"'
          )
        )
        .join('') +
      '</div>' +
      (r ? removeControl('request', id) : '') +
      '<p class="form-error" role="alert" id="form-error"></p><div class="form-actions">' +
      button('Cancel', 'close-dialog', 'ghost') +
      '<button type="submit" class="button primary">Save request</button></div></form>'
  );
}
function formInventory() {
  openDialog(
    'Edit inventory',
    '<form id="edit-form" data-form="inventory"><p class="muted">Quantities cannot be reduced below committed dispatches.</p><div class="form-grid">' +
      items
        .map((k) =>
          field(
            itemLabel(k),
            'item-' + k,
            state.inventory[k] || 0,
            'number',
            'min="' + sum(state.committed.filter((l) => l.item === k)) + '" max="10000" step="1"'
          )
        )
        .join('') +
      '</div><p class="form-error" id="form-error" role="alert"></p><div class="form-actions">' +
      button('Cancel', 'close-dialog', 'ghost') +
      '<button type="submit" class="button primary">Save inventory</button></div></form>'
  );
}
function formVehicle(id) {
  const v = id ? getVeh(id) : { name: '', zone: 'Any', capacity: 40, active: true, start: '09:00', end: '13:00' };
  if (!v) return;
  openDialog(
    id ? 'Edit vehicle' : 'Add vehicle',
    '<form id="edit-form" data-form="vehicle" data-id="' +
      esc(id || '') +
      '"><div class="form-grid">' +
      field('Vehicle name', 'name', v.name, 'text', 'maxlength="60"') +
      select('Compatible zone', 'zone', v.zone, [
        ['Any', 'Any zone'],
        ['North', 'North'],
        ['South', 'South'],
        ['East', 'East'],
        ['West', 'West'],
      ]) +
      field(
        'Cargo capacity (CU)',
        'capacity',
        v.capacity,
        'number',
        'min="' +
          sum(
            state.committed.filter((l) => l.vehicleId === id),
            'cu'
          ) +
          '" max="100000" step="1"'
      ) +
      select('Status', 'active', v.active ? 'yes' : 'no', [
        ['yes', 'Available'],
        ['no', 'Offline'],
      ]) +
      field('Shift begins', 'start', v.start, 'time') +
      field('Shift ends', 'end', v.end, 'time') +
      optionalField('Minutes between stops (optional)', 'leg', v.leg || '', 'min="0" max="600" step="1" placeholder="0"') +
      '</div><p class="muted">An end time earlier than the start means the shift runs past midnight. Minutes between stops are yours to estimate; with them the plan skips a stop this vehicle cannot reach before its window closes. They are not looked up from a map.</p>' +
      (id ? removeControl('vehicle', id) : '') +
      '<p class="form-error" id="form-error" role="alert"></p><div class="form-actions">' +
      button('Cancel', 'close-dialog', 'ghost') +
      '<button type="submit" class="button primary">Save vehicle</button></div></form>'
  );
}
// Keeps the plan from before a fleet change, so the page can show what moved.
function changeFleet(change) {
  const before = solve(state, mode);
  const message = change(state);
  if (!message) return false;
  previous = before;
  persist();
  shockMessage = message;
  render();
  notify(message);
  return true;
}
function commit(id = null) {
  pendingCommitId = id;
  const plan = solve(state, mode);
  const wanted = plannedLines(plan, id);
  if (!wanted.length) {
    notify('Nothing to dispatch.');
    return;
  }
  closeDialog();
  const recipients = new Set(wanted.map((l) => l.requestId)).size;
  const everything = id
    ? ''
    : '<p><b>This dispatches the whole plan at once, for ' +
      recipients +
      (recipients === 1 ? ' recipient' : ' recipients') +
      '.</b> Locked units do not move when you switch the allocation policy or take a van offline. To try replanning, cancel and dispatch a single request instead.</p>';
  openDialog(
    'Commit dispatch plan',
    everything +
      '<p>Lock ' +
      unit(sum(wanted)) +
      ' assigned units across ' +
      wanted.length +
      ' allocation lines. New plans will preserve these dispatches even if the fleet changes.</p><p class="muted">This is a local demonstration. No notifications will be sent and no real transport is booked.</p>',
    '<div class="dialog-footer">' +
      button('Cancel', 'close-dialog', 'ghost') +
      button('Confirm dispatch', 'commit-confirm', 'primary', 'check') +
      '</div>'
  );
}
function confirmCancel(id) {
  const line = state.committed.find((entry) => entry.id === id && entry.status === 'dispatched');
  if (!line) return;
  pendingLineId = id;
  openDialog(
    'Cancel this dispatch?',
    '<p>' +
      esc(qtyLabel(line.qty, line.item)) +
      ' for ' +
      esc(getReq(line.requestId)?.name || line.requestId) +
      ' on ' +
      esc(labelVehicle(line.vehicleId)) +
      ' will be unlocked. The plan may then give them to someone else.</p><p class="muted">Do this only if the cargo did not leave, or is back at the depot. This is a local demonstration and no real transport is affected.</p>',
    '<div class="dialog-footer">' +
      button('Keep dispatch', 'close-dialog', 'ghost') +
      button('Cancel dispatch', 'cancel-confirm', 'primary', 'close') +
      '</div>'
  );
}
function confirmMove(id) {
  const line = strandedLines(state).find((entry) => entry.id === id);
  if (!line) return;
  pendingLineId = id;
  const request = getReq(line.requestId);
  const targets = moveTargets(state, id);
  const load =
    '<p>' +
    esc(qtyLabel(line.qty, line.item)) +
    ' for ' +
    esc(request?.name || line.requestId) +
    ' (' +
    unit(line.cu) +
    ' cargo units) are on ' +
    esc(labelVehicle(line.vehicleId)) +
    ', which is offline.</p>';
  if (!targets.length) {
    openDialog(
      'No vehicle can take this load',
      load +
        '<p>No active vehicle serves ' +
        esc(request.zone) +
        ' between ' +
        esc(request.start) +
        ' and ' +
        esc(request.end) +
        ' with enough free cargo space. Cancel the dispatch to let the plan reassign what it can, or add a vehicle.</p>',
      '<div class="dialog-footer">' + button('Close', 'close-dialog', 'ghost') + '</div>'
    );
    return;
  }
  openDialog(
    'Move this load?',
    load +
      '<div class="move-target">' +
      select(
        'New vehicle',
        'move-target',
        targets[0].vehicle.id,
        targets.map(({ vehicle, free }) => [vehicle.id, vehicle.name + ', ' + unit(free) + ' cargo units free'])
      ) +
      '</div>' +
      '<p class="muted">Do this only if the cargo can actually be transferred. The line stays dispatched. This is a local demonstration and no real transport is affected.</p>',
    '<div class="dialog-footer">' +
      button('Keep as is', 'close-dialog', 'ghost') +
      button('Move load', 'move-confirm', 'primary', 'check') +
      '</div>'
  );
}
function removeControl(kind, id) {
  const locked = state.committed.some((line) => (kind === 'request' ? line.requestId : line.vehicleId) === id);
  return locked
    ? '<p class="muted">This ' + kind + ' has dispatched or delivered lines, so it cannot be removed.</p>'
    : '<p><button type="button" class="text-button" data-action="remove-record" data-kind="' +
        kind +
        '" data-id="' +
        esc(id) +
        '">Remove this ' +
        kind +
        '</button></p>';
}
function confirmRemoval(kind, id) {
  const record = kind === 'request' ? getReq(id) : getVeh(id);
  if (!record) return;
  pendingRemoval = { kind, id };
  closeDialog();
  openDialog(
    'Remove ' + kind + '?',
    '<p>' + esc(record.name) + ' will be removed from this browser and the plan recalculated. You can undo this from the notice that appears next, until you dismiss it or reload the page.</p>',
    '<div class="dialog-footer">' +
      button('Keep it', 'close-dialog', 'ghost') +
      button('Remove', 'remove-confirm', 'primary', 'close') +
      '</div>'
  );
}
function exportPlan() {
  const csv = planCsv(state, solve(state, mode));
  // The leading byte order mark makes Excel read the file as UTF-8.
  const u = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = el('a', { href: u, download: 'supplyrelay-allocation.csv' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
  notify('Allocation plan exported.');
}
$('#navigation').addEventListener('click', (e) => {
  const b = e.target.closest('[data-page]');
  if (b) route(b.dataset.page);
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const a = b.dataset.action,
    id = b.dataset.id;
  if (b.dataset.page && !b.closest('#navigation')) {
    route(b.dataset.page);
    return;
  }
  if (!a) return;
  if (b.type === 'submit' && b.closest('form')) return;
  switch (a) {
    case 'mode':
      mode = b.dataset.mode;
      previous = null;
      shockMessage = '';
      render();
      document.querySelector('[data-action=mode][data-mode=' + mode + ']')?.focus({ preventScroll: true });
      break;
    case 'toggle-improve':
      state.improve = !state.improve;
      previous = null;
      shockMessage = '';
      persist();
      render();
      document.querySelector('[data-action=toggle-improve]')?.focus({ preventScroll: true });
      notify(state.improve ? 'Improvement pass on. Plan recalculated.' : 'Improvement pass off. Plan recalculated.');
      break;
    case 'show-requests':
      showAllRequests = !showAllRequests;
      render();
      break;
    case 'show-issues':
      showAllIssues = !showAllIssues;
      render();
      document.querySelector('[data-action=show-issues]')?.focus({ preventScroll: true });
      break;
    case 'show-unmet': {
      const panel = $('#unmet');
      panel.scrollIntoView({ block: 'start' });
      panel.focus({ preventScroll: true });
      break;
    }
    case 'inspect':
      inspect(id);
      break;
    case 'add-request':
      formRequest();
      break;
    case 'edit-request':
      formRequest(id);
      break;
    case 'edit-inventory':
      formInventory();
      break;
    case 'edit-vehicle':
      formVehicle(id);
      break;
    case 'toggle-vehicle':
      changeFleet((s) => toggleVehicle(s, id));
      break;
    case 'shock':
      if (!changeFleet(toggleOutage)) notify('No fleet vehicles available.');
      break;
    case 'dismiss-shock':
      shockMessage = '';
      previous = null;
      render();
      break;
    case 'commit-all':
      commit();
      break;
    case 'commit-request':
      commit(id);
      break;
    case 'commit-confirm': {
      const lines = commitPlanned(state, mode, pendingCommitId);
      persist();
      closeDialog();
      render();
      notify(unitsWord(sum(lines)) + ' committed.');
      break;
    }
    case 'deliver':
      if (markDelivered(state, id)) {
        persist();
        render();
        notify('Delivery marked confirmed in this browser.');
      }
      break;
    case 'undo-delivery':
      if (undoDelivery(state, id)) {
        persist();
        render();
        notify('Delivery confirmation undone. The line is dispatched again.');
      }
      break;
    case 'cancel-line':
      confirmCancel(id);
      break;
    case 'cancel-confirm': {
      const line = cancelDispatch(state, pendingLineId);
      closeDialog();
      if (line) {
        previous = null;
        shockMessage = '';
        persist();
        render();
        notify(unitsWord(line.qty) + ' released. Plan recalculated.');
      }
      break;
    }
    case 'move-line':
      confirmMove(id);
      break;
    case 'move-confirm': {
      const line = moveDispatch(state, pendingLineId, $('#dialog [name="move-target"]')?.value);
      closeDialog();
      if (line) {
        previous = null;
        shockMessage = '';
        persist();
        render();
        $('#page').focus();
        notify(unitsWord(line.qty) + ' moved to ' + labelVehicle(line.vehicleId) + '.');
      }
      break;
    }
    case 'add-vehicle':
      formVehicle();
      break;
    case 'remove-record':
      confirmRemoval(b.dataset.kind, id);
      break;
    case 'remove-confirm': {
      const removal = pendingRemoval && removeRecord(state, pendingRemoval.kind, pendingRemoval.id);
      if (removal) {
        lastRemoval = removal;
        previous = null;
        shockMessage = '';
        persist();
        closeDialog();
        render();
        $('[data-action="undo-removal"]')?.focus();
        notify('Removed. Plan recalculated.');
      }
      break;
    }
    case 'undo-removal': {
      const removal = lastRemoval;
      lastRemoval = null;
      const restored = removal && restoreRecord(state, removal);
      if (restored) {
        previous = null;
        shockMessage = '';
        persist();
      }
      render();
      $('#page').focus();
      if (restored) notify(removal.record.name + ' restored. Plan recalculated.');
      break;
    }
    case 'dismiss-removal':
      lastRemoval = null;
      render();
      $('#page').focus();
      break;
    case 'close-dialog':
      e.preventDefault();
      closeDialog();
      break;
    case 'print-sheets':
      printLoadSheets();
      break;
    case 'export':
      exportPlan();
      break;
    case 'studio':
      route('studio');
      break;
    case 'reset-confirm':
      state = seedState();
      mode = 'priority';
      lastRemoval = null;
      showAllRequests = false;
      showAllIssues = false;
      previous = null;
      shockMessage = '';
      persist();
      closeDialog();
      route('studio');
      notify('Demo scenario restored.');
      break;
  }
});
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'edit-form') return;
  e.preventDefault();
  const f = e.target;
  if (!f.reportValidity()) return;
  try {
    state = applyEdit(
      state,
      {
        kind: f.dataset.form,
        id: f.dataset.id,
        newId: (f.dataset.form === 'vehicle' ? 'V-' : 'R-') + Date.now().toString(36).toUpperCase(),
      },
      Object.fromEntries(new FormData(f))
    );
    previous = null;
    shockMessage = '';
    persist();
    closeDialog();
    render();
    notify('Changes saved. Plan recalculated.');
  } catch (ex) {
    $('#form-error').textContent = ex.message;
  }
});
// Clear an old error message as soon as the person edits a field, so it does not sit beside a newer browser message.
$('#dialog').addEventListener('input', () => {
  const message = $('#form-error');
  if (message) message.textContent = '';
});
$('#reset-demo').addEventListener('click', () =>
  openDialog(
    'Reset demonstration?',
    '<p>Replace local edits and dispatch records with the original fictional scenario. This only affects this browser.</p>',
    '<div class="dialog-footer">' +
      button('Cancel', 'close-dialog', 'ghost') +
      button('Reset demo', 'reset-confirm', 'primary', 'reset') +
      '</div>'
  )
);
$('#export-plan').addEventListener('click', exportPlan);
$('.skip-link').addEventListener('click', (e) => {
  e.preventDefault();
  $('#page').focus();
});
$('.brand').addEventListener('click', (e) => {
  e.preventDefault();
  route('studio');
});
window.addEventListener('popstate', () =>
  route(pageNames.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'studio', false)
);
$('#dialog').addEventListener('click', (e) => {
  if (e.target === $('#dialog')) closeDialog();
});
document.addEventListener('click', (e) => {
  const summary = e.target.closest('.try-it > summary');
  if (!summary) return;
  try {
    localStorage.setItem(TRY_KEY, summary.parentElement.open ? 'closed' : 'open');
  } catch {
    // Storage may be blocked; the guide just reopens next time.
  }
});
render();
if (recovered) notify('Saved work could not be read, so the sample scenario is showing.');
// An action that redraws the page replaces the button that was used, which drops keyboard focus to the top of the page.
// Note the control before the main click handler runs, then put focus back once the redraw has happened.
let usedControl = null;
document.addEventListener(
  'click',
  (e) => {
    const b = e.target.closest('#page [data-action]');
    usedControl = b ? { a: b.dataset.action, id: b.dataset.id } : null;
    if (usedControl) dialogOpener = usedControl;
  },
  true
);
// A dialog that saves a change closes after the page behind it was redrawn, so the control that opened it no longer exists.
// Put focus on its replacement instead of leaving it at the top of the page.
let dialogOpener = null;
$('#dialog').addEventListener('close', () => {
  const used = dialogOpener;
  dialogOpener = null;
  setTimeout(() => {
    if (!used || (document.activeElement && document.activeElement !== document.body)) return;
    const same = [...document.querySelectorAll('#page [data-action="' + used.a + '"]')];
    (same.find((n) => n.dataset.id === used.id) || same[0] || $('#page')).focus({ preventScroll: true });
  }, 0);
});
document.addEventListener('click', () => {
  const used = usedControl;
  usedControl = null;
  if (!used || document.querySelector('dialog[open]')) return;
  if (document.activeElement && document.activeElement !== document.body) return;
  const same = [...document.querySelectorAll('#page [data-action="' + used.a + '"]')];
  (same.find((n) => n.dataset.id === used.id) || same[0] || $('#page')).focus({ preventScroll: true });
});
