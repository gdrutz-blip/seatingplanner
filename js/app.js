(function () {
  'use strict';
  const { hasSeat, endCell, isHoriz, seatId, listSeats, solve, shuffle } = window.SeatSolver;

  const KEY = 'seatingplanner.v1';
  const ROOM_W = 32, ROOM_H = 20, SW = 3, SH = 2;
  const $ = id => document.getElementById(id);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const clone = o => JSON.parse(JSON.stringify(o));
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  function fill(el, ...kids) { el.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false)); }

  /* ---------------- state ---------------- */
  function defaultLayout() { return { tables: [] }; }
  function newClass(name) {
    return { id: uid(), name, students: [], layout: defaultLayout(), assignment: {}, rules: [], versions: [] };
  }
  function loadState() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && Array.isArray(s.classes) && s.classes.length) return s;
    } catch (e) { /* fall through */ }
    const c = newClass('My class');
    return { classes: [c], current: c.id };
  }
  let state = loadState();
  const ui = { tab: 'students', rshuf: null, flip: false, sel: null, selTable: null, closing: false, printIds: null, printFlip: false };
  const BKEY = 'seatingplanner.lastBackup', PKEY = 'seatingplanner.prefs';
  const prefs = Object.assign({ style: 'random', speed: 'normal', checks: true, presentShuffle: false }, (() => { try { return JSON.parse(localStorage.getItem(PKEY)) || {}; } catch (e) { return {}; } })());

  // Every save() that changes something becomes one undo step.
  let savedJson = JSON.stringify(state);
  const undoStack = [], redoStack = [];
  function persist() {
    try { localStorage.setItem(KEY, savedJson); }
    catch (e) { alert('Could not save to this browser\'s storage. Use Backup to keep your work.'); }
  }
  function save() {
    const j = JSON.stringify(state);
    if (j !== savedJson) {
      undoStack.push(savedJson); if (undoStack.length > 80) undoStack.shift();
      redoStack.length = 0; savedJson = j;
    }
    persist();
  }
  function timeTravel(from, to) {
    if (!from.length) return;
    to.push(savedJson); savedJson = from.pop();
    state = JSON.parse(savedJson);
    ui.sel = ui.selTable = null;
    persist(); render();
  }
  const undo = () => timeTravel(undoStack, redoStack), redo = () => timeTravel(redoStack, undoStack);
  const cur = () => state.classes.find(c => c.id === state.current) || state.classes[0];
  const studentName = (cls, id) => (cls.students.find(s => s.id === id) || {}).name || '';
  const seatOf = (cls, sid) => Object.keys(cls.assignment).find(k => cls.assignment[k] === sid);
  const tableById = (cls, id) => cls.layout.tables.find(t => t.id === id);
  const pinsOf = cls => cls.pins || (cls.pins = []);
  /* Pinned students who are in a seat: { studentId: seatId }. */
  const pinMap = cls => { const m = {}; for (const sid of pinsOf(cls)) { const seat = seatOf(cls, sid); if (seat) m[sid] = seat; } return m; };
  const itemsOf = cls => cls.layout.items || (cls.layout.items = []);
  const closedOf = cls => cls.layout.closed || (cls.layout.closed = []);
  const openSeats = cls => listSeats(cls.layout).filter(s => !closedOf(cls).includes(s.id));
  const dims = o => o.cols ? { w: o.cols * SW, h: o.rows * SH } : { w: o.w, h: o.h };
  /* A table can be set on an angle (t.angle, in degrees, clockwise). It turns about its own centre,
     so t.x and t.y still describe the table as if it were straight. */
  const angleOf = o => (o.cols && +o.angle) || 0;
  /* The area a table or label covers on the floor plan, allowing for its angle. */
  function box(o) {
    const d = dims(o), a = angleOf(o) * Math.PI / 180;
    if (!a) return { x: o.x, y: o.y, w: d.w, h: d.h };
    const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const w = d.w * c + d.h * s, hh = d.w * s + d.h * c;
    return { x: o.x + (d.w - w) / 2, y: o.y + (d.h - hh) / 2, w, h: hh };
  }
  function corners(o) {
    const d = dims(o), a = angleOf(o) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const cx = o.x + d.w / 2, cy = o.y + d.h / 2;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
      const x = i * d.w / 2, y = j * d.h / 2;
      return [cx + x * c - y * s, cy + x * s + y * c];
    });
  }
  /* Do two tables overlap? Straight tables keep a gap above and below for their labels;
     when either is on an angle, the desks themselves just must not overlap. */
  function clash(p, q) {
    if (!angleOf(p) && !angleOf(q)) {
      const a = dims(p), b = dims(q);
      return p.x < q.x + b.w && q.x < p.x + a.w && p.y < q.y + b.h + 1 && q.y < p.y + a.h + 1;
    }
    const P = corners(p), Q = corners(q);
    for (const R of [P, Q]) for (let i = 0; i < 2; i++) {
      const ex = R[i + 1][0] - R[i][0], ey = R[i + 1][1] - R[i][1], len = Math.hypot(ex, ey) || 1;
      const proj = C => C.map(([x, y]) => (x * ex + y * ey) / len);
      const a = proj(P), b = proj(Q);
      if (Math.max(...a) - .01 <= Math.min(...b) || Math.max(...b) - .01 <= Math.min(...a)) return false;
    }
    return true;
  }
  const tableName = t => 'Table ' + t.num;

  /* Drop seat assignments and rules that point at things that no longer exist. */
  function prune(cls) {
    const all = new Set(listSeats(cls.layout).map(s => s.id));
    cls.layout.closed = closedOf(cls).filter(id => all.has(id));
    const seats = new Set(openSeats(cls).map(s => s.id));
    const studs = new Set(cls.students.map(s => s.id));
    cls.pins = pinsOf(cls).filter(id => studs.has(id));
    const tabs = new Set(cls.layout.tables.map(t => t.id));
    const seen = new Set();
    for (const [seat, sid] of Object.entries(cls.assignment)) {
      if (!seats.has(seat) || !studs.has(sid) || seen.has(sid)) delete cls.assignment[seat];
      else seen.add(sid);
    }
    cls.rules = cls.rules.filter(r => {
      if (r.type === 'atmost') { r.group = r.group.filter(x => studs.has(x)); return r.group.length > (r.max || 1); }
      if (!studs.has(r.a)) return false;
      if (r.type === 'tables') { r.tables = r.tables.filter(t => tabs.has(t)); return r.tables.length > 0; }
      if (r.type === 'seat') return seats.has(r.seat);
      r.others = r.others.filter(o => studs.has(o));
      return r.others.length > 0;
    });
  }

  function snapshot(cls, name, auto) {
    cls.versions.unshift({ id: uid(), name, ts: Date.now(), auto: !!auto, layout: clone(cls.layout), assignment: clone(cls.assignment) });
    // Keep the 20 newest automatic saves, plus the last plan of every day so rotation can still see older plans.
    const days = new Set(), lastOfDay = new Set();
    for (const v of cls.versions) { const d = new Date(v.ts).toDateString(); if (!days.has(d)) { days.add(d); lastOfDay.add(v); } }
    let autos = 0;
    cls.versions = cls.versions.filter(v => !v.auto || ++autos <= 20 || lastOfDay.has(v));
  }
  /* The plan each earlier day ended with, newest first: the plans students actually sat in.
     Today's plans are left out because they may still be drafts. */
  function recentPlans(cls, n) {
    const today = new Date().toDateString(), days = new Set(), out = [];
    for (const v of cls.versions) {
      if (out.length >= n) break;
      const d = new Date(v.ts).toDateString();
      if (d === today || days.has(d)) continue;
      days.add(d);
      if (Object.keys(v.assignment).length) out.push(v);
    }
    return out;
  }

  /* ---------------- room rendering ---------------- */
  function bounds(layout, crop) {
    const things = layout.tables.concat(layout.items || []);
    if (!crop || !things.length) return { x: 0, y: 0, w: ROOM_W, h: ROOM_H };
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const t of things) {
      const d = box(t);
      x0 = Math.min(x0, d.x); y0 = Math.min(y0, d.y);
      x1 = Math.max(x1, d.x + d.w); y1 = Math.max(y1, d.y + d.h);
    }
    return { x: x0 - .5, y: y0 - 1.1, w: x1 - x0 + 1, h: y1 - y0 + 2.2 };
  }
  function nameScale(name) {
    const words = name.split(/\s+/);
    const longest = Math.max(...words.map(w => w.length), 1);
    return Math.min(.62, 2.6 / (.6 * longest), 1.7 / (1.1 * Math.min(words.length, 3)));
  }
  const U = n => `calc(var(--u) * ${n})`;

  /* o: { flip, mode: 'seat'|'layout'|'view', crop, assignment } */
  function renderRoom(cls, o) {
    const b = bounds(cls.layout, o.crop);
    const asg = o.assignment || cls.assignment;
    const fx = (x, w) => o.flip ? b.w - (x - b.x) - w : x - b.x;
    const fy = (y, hh) => o.flip ? b.h - (y - b.y) - hh : y - b.y;
    const room = h('div', { class: 'room mode-' + o.mode });
    room.style.width = U(b.w); room.style.height = U(b.h);
    const closed = new Set(cls.layout.closed || []);
    for (const it of cls.layout.items || []) {
      const el = h('div', {
        class: 'item kind-' + it.kind + (it.h > it.w ? ' tall' : '') + (o.mode === 'layout' && ui.selTable === it.id ? ' sel' : ''), 'data-item': it.id,
      }, h('span', {}, it.text));
      Object.assign(el.style, { left: U(fx(it.x, it.w)), top: U(fy(it.y, it.h)), width: U(it.w), height: U(it.h) });
      room.append(el);
    }
    for (const t of cls.layout.tables) {
      const w = t.cols * SW, hh = t.rows * SH;
      const tx = fx(t.x, w), ty = fy(t.y, hh);
      const e = endCell(t), horiz = isHoriz(t);
      const tEl = h('div', { class: 'table' + (e ? ' hasend' : '') + (o.mode === 'layout' && ui.selTable === t.id ? ' sel' : ''), 'data-table': t.id });
      Object.assign(tEl.style, { left: U(tx), top: U(ty), width: U(w), height: U(hh) });
      // On an angle: the table, its label and each desk turn about the table's centre.
      // Turning the whole room round for the students' view keeps the same angle.
      const ang = angleOf(t), rad = ang * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
      const ccx = t.x + w / 2, ccy = t.y + hh / 2;
      const turn = (x, y) => ang ? [ccx + (x - ccx) * cos - (y - ccy) * sin, ccy + (x - ccx) * sin + (y - ccy) * cos] : [x, y];
      if (ang) tEl.style.transform = `rotate(${ang}deg)`;
      // Where the desk on the end sits: centred across the end of the table.
      const ex = e && (horiz ? t.x + e.c * SW : t.x + (w - SW) / 2);
      const ey = e && (horiz ? t.y + (hh - SH) / 2 : t.y + e.r * SH);
      if (e) {
        const gx = t.x + (horiz && t.end === 'first' ? SW : 0), gy = t.y + (!horiz && t.end === 'first' ? SH : 0);
        const gw = horiz ? w - SW : w, gh = horiz ? hh : hh - SH;
        for (const [x, y, ww, h2] of [[gx, gy, gw, gh], [ex, ey, SW, SH]]) {
          const part = h('div', { class: 'tpart' });
          Object.assign(part.style, { left: U(fx(x, ww) - tx), top: U(fy(y, h2) - ty), width: U(ww), height: U(h2) });
          tEl.append(part);
        }
      }
      const lab = h('div', { class: 'tlabel' }, tableName(t));
      Object.assign(lab.style, { left: U(tx), top: U(ty - .9), width: U(w) });
      if (ang) {
        // Just above the table's top edge, turned with it (a little further out, so slanted text clears the edge).
        const k = hh / 2 + .7, lx = fx(ccx, 0) + k * sin, ly = fy(ccy, 0) - k * cos;
        Object.assign(lab.style, { left: U(lx - w / 2), top: U(ly - .45), transform: `rotate(${ang}deg)` });
      }
      room.append(tEl, lab);
      for (let r = 0; r < t.rows; r++) for (let c = 0; c < t.cols; c++) {
        if (!hasSeat(t, r, c)) continue;
        const id = seatId(t, r, c);
        const shut = closed.has(id);
        const sid = shut ? null : asg[id];
        const name = sid ? studentName(cls, sid) : '';
        const inner = h('div', {}, shut ? '\u2715' : name);
        if (name) inner.style.fontSize = U(nameScale(name).toFixed(3));
        const pinned = sid && o.pins && o.pins.has(sid);
        const sEl = h('div', {
          class: 'seat' + (pinned ? ' pinned' : '') + (shut ? ' closed' : name ? '' : ' empty') + (o.mark && o.mark.has(sid) ? ' mark' : '') + (ui.sel && ui.sel === sid && o.mode === 'seat' ? ' sel' : ''),
          'data-seat': id, draggable: o.mode === 'seat' && !!sid && !pinned ? 'true' : null,
        }, inner);
        const isEnd = e && e.r === r && e.c === c;
        const [scx, scy] = turn((isEnd ? ex : t.x + c * SW) + SW / 2, (isEnd ? ey : t.y + r * SH) + SH / 2);
        Object.assign(sEl.style, { left: U(fx(scx - SW / 2, SW)), top: U(fy(scy - SH / 2, SH)), width: U(SW), height: U(SH) });
        if (ang) { sEl.style.transform = `rotate(${ang}deg)`; sEl.dataset.angle = ang; }
        room.append(sEl);
      }
    }
    const front = h('div', { class: 'front' }, 'FRONT');
    const wrap = h('div', { class: 'roomwrap' }, o.flip ? [front, room] : [room, front]);
    wrap._b = b;
    return wrap;
  }
  function fit(wrap, availW, availH) {
    const u = Math.max(8, Math.min(availW / wrap._b.w, availH / (wrap._b.h + 1.7)));
    wrap.style.setProperty('--u', u.toFixed(2) + 'px');
    return u;
  }

  /* ---------------- top bar ---------------- */
  function renderHeader() {
    const sel = $('classSelect');
    sel.replaceChildren(...state.classes.map(c => h('option', { value: c.id, selected: c.id === cur().id }, c.name)));
    document.querySelectorAll('nav button[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.tab));
    $('chkFlip').checked = ui.flip;
    $('btnUndo').disabled = !undoStack.length; $('btnRedo').disabled = !redoStack.length;
    const last = +localStorage.getItem(BKEY) || 0, days = Math.floor((Date.now() - last) / 864e5);
    const hasData = state.classes.some(c => c.students.length);
    const note = $('backupNote');
    note.textContent = !last ? (hasData ? 'Not backed up yet' : '') : days < 1 ? 'Backed up today' : days === 1 ? 'Backed up yesterday' : `Backed up ${days} days ago`;
    note.classList.toggle('stale', hasData && (!last || days >= 14));
  }
  $('btnUndo').onclick = undo; $('btnRedo').onclick = redo;
  function switchClass(id) { state.current = id; ui.sel = ui.selTable = null; save(); render(); }

  $('classSelect').onchange = e => switchClass(e.target.value);
  $('btnNewClass').onclick = () => {
    const name = prompt('Name for the new class:');
    if (!name || !name.trim()) return;
    const c = newClass(name.trim());
    if (confirm('Copy the desk layout from "' + cur().name + '"?\n(Cancel = start with an empty room)')) {
      c.layout = clone(cur().layout);
    }
    state.classes.push(c); switchClass(c.id);
  };
  $('btnRenameClass').onclick = () => {
    const name = prompt('Class name:', cur().name);
    if (name && name.trim()) { cur().name = name.trim(); save(); render(); }
  };
  $('btnDupClass').onclick = () => {
    const c = clone(cur()); c.id = uid(); c.name += ' (copy)';
    state.classes.push(c); switchClass(c.id);
  };
  $('btnDelClass').onclick = () => {
    if (!confirm('Delete "' + cur().name + '" and all its saved seating plans? This cannot be undone.')) return;
    state.classes = state.classes.filter(c => c !== cur());
    if (!state.classes.length) state.classes.push(newClass('My class'));
    switchClass(state.classes[0].id);
  };
  $('btnBackup').onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'seating-backup-' + new Date().toISOString().slice(0, 10) + '.json' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    localStorage.setItem(BKEY, Date.now()); renderHeader();
  };
  $('btnRestore').onclick = () => $('fileRestore').click();
  $('fileRestore').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const s = JSON.parse(await f.text());
      if (!s || !Array.isArray(s.classes) || !s.classes.length) throw new Error('bad file');
      if (!confirm('Replace everything in this browser with the ' + s.classes.length + ' class(es) from the backup?')) return;
      state = s; state.classes.forEach(prune); localStorage.setItem(BKEY, Date.now()); save(); render();
    } catch (err) { alert('That file is not a seating planner backup.'); }
  };
  document.querySelectorAll('nav button[data-tab]').forEach(b => {
    b.onclick = () => { if (ui.rshuf && ui.rshuf.busy) return; ui.tab = b.dataset.tab; ui.sel = ui.swapFrom = null; ui.seatMode = null; ui.closing = false; ui.randomBlank = true; render(); };
  });
  $('chkFlip').onchange = e => { ui.flip = e.target.checked; render(); };

  /* ---------------- seating tab ---------------- */
  /* The assignment after moving a student to a seat; whoever was there swaps into their old seat. */
  function moved(asg, sid, seat) {
    const a = Object.assign({}, asg);
    const from = Object.keys(a).find(k => a[k] === sid), occ = a[seat];
    if (from === seat) return a;
    if (from) delete a[from];
    if (occ && from) a[from] = occ;
    a[seat] = sid;
    return a;
  }
  function place(cls, sid, seat) { cls.assignment = moved(cls.assignment, sid, seat); }
  /* Trade everyone at table a with everyone at table b. Each student keeps the same spot at the
     new table (same row and column when the tables match, else the same place in seat order).
     Closed seats stay out of it. Returns a reason if it can't be done, else null. */
  function swapTables(cls, a, b) {
    const pins = new Set(pinsOf(cls)), shut = new Set(closedOf(cls)), asg = cls.assignment;
    const usable = tid => listSeats(cls.layout).filter(s => s.table === tid && !shut.has(s.id));
    const pinned = listSeats(cls.layout).filter(s => (s.table === a || s.table === b) && pins.has(asg[s.id]));
    if (pinned.length) return `${joinOr(pinned.map(s => studentName(cls, asg[s.id])), 'and')} ${pinned.length > 1 ? 'are' : 'is'} pinned. Unpin them first to swap these tables.`;
    const sa = usable(a), sb = usable(b);
    const moves = (from, to) => {
      const free = new Set(to.map(s => s.id)), out = [];
      const pick = (s, i) => {
        const same = to.find(x => x.r === s.r && x.c === s.c), byIndex = to[i];
        for (const x of [same, byIndex, ...to]) if (x && free.has(x.id)) { free.delete(x.id); return x.id; }
        return null;
      };
      // Match rows and columns only when both tables are the same shape.
      const ta = tableById(cls, from[0] ? from[0].table : null), tb = tableById(cls, to[0] ? to[0].table : null);
      const sameShape = ta && tb && ['rows', 'cols', 'n', 'end', 'vert'].every(k => ta[k] === tb[k]);
      from.forEach((s, i) => {
        if (!asg[s.id]) return;
        const seat = sameShape ? pick(s, i) : pick({}, i);
        out.push([asg[s.id], seat]);
      });
      return out;
    };
    const ab = moves(sa, sb), ba = moves(sb, sa);
    if (ab.concat(ba).some(m => !m[1])) {
      const n = tid => tableName(tableById(cls, tid));
      return `${n(a)} has ${ab.length} students and ${n(b)} has ${ba.length}, but they have ${sa.length} and ${sb.length} open seats, so not everyone would fit.`;
    }
    const next = Object.assign({}, asg);
    for (const s of sa.concat(sb)) delete next[s.id];
    for (const [sid, seat] of ab.concat(ba)) next[seat] = sid;
    cls.assignment = next;
    return null;
  }
  function unseat(cls, sid) { const s = seatOf(cls, sid); if (s) delete cls.assignment[s]; }

  function issueText(cls, i) {
    const n = id => studentName(cls, id);
    switch (i.kind) {
      case 'rule': return (i.rule.soft ? 'Prefer: ' : 'Must: ') + ruleText(cls, i.rule);
      case 'apart': return `${n(i.who[0])} and ${n(i.who[1])} should be at different tables`;
      case 'front': return `${n(i.who[0])} needs a front table`;
      case 'lonely': return `${n(i.who[0])} has no friend ${i.beside ? 'beside them' : 'at their table'}`;
      case 'friends': return `${n(i.who[0])} and ${n(i.who[1])} are friends at the same table`;
      case 'priority': return `★ ${n(i.who[0])} isn't ${i.beside ? 'beside' : 'at a table with'} ${n(i.who[1])}`;
      case 'gender': { const t = tableById(cls, i.table), tn = t ? tableName(t) : 'A table', w = i.g === 'f' ? 'girl' : 'boy';
        return i.how === 'lone' ? `${n(i.who[0])} is the only ${w} at ${tn}` : `${tn} has only ${w}s`; }
      case 'tag': { const t = tableById(cls, i.table); return `${t ? tableName(t) : 'A table'} has ${i.who.length} ${i.tag.name} (limit ${i.tag.max || 1})`; }
    }
    return '';
  }

  // Floating note that follows the pointer while a student is being moved.
  const moveNote = h('div', { class: 'movenote', hidden: true });
  document.body.append(moveNote);

  function renderSeating(cls) {
    const seated = new Set(Object.values(cls.assignment));
    const unseated = cls.students.filter(s => !seated.has(s.id));
    const pins = new Set(pinsOf(cls));
    const done = () => { ui.sel = null; save(); render(); };
    let dragging = null;

    const chips = h('div', {
      class: 'chips',
      onclick: e => { if (e.target === chips && ui.sel) { unseat(cls, ui.sel); done(); } },
      ondragover: e => { e.preventDefault(); chips.classList.add('over'); },
      ondragleave: () => chips.classList.remove('over'),
      ondrop: e => { e.preventDefault(); const sid = e.dataTransfer.getData('text/plain'); if (sid && !pins.has(sid)) { unseat(cls, sid); done(); } },
    }, unseated.map(s => h('span', {
      class: 'chip' + (ui.sel === s.id ? ' sel' : ''), draggable: 'true',
      onclick: () => { ui.sel = ui.sel === s.id ? null : s.id; render(); },
      ondragstart: e => { e.dataTransfer.setData('text/plain', s.id); dragging = s.id; hints(s.id); },
      ondragend: () => { dragging = null; clearHints(); },
    }, s.name)));

    // Live checks against the seating rules and the notes from Build a plan.
    const check = prefs.checks ? window.SeatBuilder.checker(buildOpts(cls)) : null;
    const current = check ? check(cls.assignment) : [];
    const curKeys = new Set(current.map(i => i.key));
    const b = buildPrefs(cls);
    const report = check && window.SeatBuilder.evaluate(Object.assign({ assignment: cls.assignment }, buildOpts(cls)));
    const fr = report && report.friend;
    const friendLine = fr && (report.mode === 'with' || report.mode === 'beside') && fr.asked > 0 && h('p', { class: 'summary' },
      `${fr.asked - fr.lonely.length} of ${fr.asked} students have a friend ${report.mode === 'beside' ? 'beside them' : 'at their table'}.`);
    const pr = report && report.priority;
    const prioLine = pr && pr.total ? h('p', { class: 'summary' },
      `★ ${pr.total - pr.missed.length} of ${pr.total} priority pair${pr.total > 1 ? 's' : ''} ${pr.beside ? 'beside each other' : 'at the same table'}.`) : null;
    // Shown even with Checks off, so a table that couldn't be mixed is never missed.
    const gr = window.SeatBuilder.evaluate(Object.assign({ assignment: cls.assignment }, buildOpts(cls))).gender;
    const mixLine = gr.on && gr.broken.length ? h('p', { class: 'warn' },
      gr.broken.length === 1 ? 'One table isn\'t mixed the way you asked' : `${gr.broken.length} tables aren't mixed the way you asked`,
      check ? ' (see Checks below). ' : '. ',
      'If Build a plan can\'t fix it, there may not be enough girls or boys for every table.') : null;
    const hasNotes = cls.rules.length ||
      b.mix || Object.values(b.students).some(p => p.front || p.apart.length || (b.friends !== 'ignore' && p.friends.length));

    const nSeats = openSeats(cls).length;
    const shut = closedOf(cls);
    const mode = ui.seatMode;
    const modeBtn = (m, on, off) => h('button', { class: mode === m ? 'on' : '', onclick: () => { ui.seatMode = mode === m ? null : m; ui.sel = ui.swapFrom = null; render(); } }, mode === m ? on : off);
    fill($('sidebar'),
      h('button', { id: 'btnBuild', class: 'primary', onclick: () => runBuild(cls) }, 'Build a plan'),
      h('p', { class: 'hint' }, 'Seats everyone to fit your Preferences as well as possible. Pinned students stay put; Undo brings back the previous seating.'),
      mixLine,
      h('button', {
        onclick: () => {
          if (!confirm('Remove everyone from their seats?' + (pins.size ? ' Pinned students stay.' : ''))) return;
          const keep = pinMap(cls); cls.assignment = {};
          for (const sid in keep) cls.assignment[keep[sid]] = sid;
          done();
        },
      }, 'Clear all seats'),
      h('button', {
        onclick: () => {
          const name = prompt('Name for this saved plan:', new Date().toLocaleDateString());
          if (name) { snapshot(cls, name.trim() || 'Saved plan'); save(); alert('Saved. Find it under History.'); }
        },
      }, 'Save this plan…'),
      modeBtn('pin', 'Done pinning', 'Pin or unpin students…'),
      mode === 'pin' && h('p', { class: 'hint' }, 'Click a student to pin them to their seat. Pinned students can\'t be moved, and Shuffle and Build leave them where they are.'),
      modeBtn('swap', 'Done swapping', 'Swap two tables…'),
      mode === 'swap' && h('p', { class: 'hint' }, ui.swapFrom && tableById(cls, ui.swapFrom)
        ? `Now click the table to trade places with ${tableName(tableById(cls, ui.swapFrom))}.`
        : 'Click a table, then another table. Everyone at the two tables trades places and keeps the same spots.'),
      h('p', { class: 'hint' }, `${cls.students.length} students, ${nSeats} seats` + (shut.length ? `, ${shut.length} closed` : '') + (pins.size ? `, ${pins.size} pinned.` : '.')),
      h('div', { class: 'checkhead' }, h('h3', {}, 'Checks' + (check && current.length ? ` (${current.length})` : '')),
        h('label', { class: 'hint' }, h('input', {
          type: 'checkbox', checked: prefs.checks,
          onchange: e => { prefs.checks = e.target.checked; localStorage.setItem(PKEY, JSON.stringify(prefs)); render(); },
        }), ' Show')),
      prioLine,
      friendLine,
      check && (current.length
        ? h('ul', { class: 'checks' }, current.map(i => h('li', {}, issueText(cls, i))))
        : h('p', { class: 'hint' }, hasNotes ? 'Every Must rule and preference is met.' : 'Nothing to check yet. Add Must rules or preferences on the Preferences tab.')),
      check && h('p', { class: 'hint' }, 'While you move a student, seats turn red if they would break something and green if they would fix something.'),
      h('h3', {}, `Not seated (${unseated.length})`), chips,
      h('p', { class: 'hint' }, 'Drag a name onto a seat, or click a name and then a seat. Drop one student on another to swap them.'),
    );

    const wrap = renderRoom(cls, { flip: ui.flip, mode: 'seat', pins, mark: new Set(current.flatMap(i => i.who)) });

    function clearHints() {
      wrap.querySelectorAll('.seat').forEach(el => { el.classList.remove('hint-bad', 'hint-good', 'locked'); el._hint = null; });
      showMove(null);
    }
    function hints(sid) {
      clearHints();
      if (!sid) return;
      wrap.querySelectorAll('.seat').forEach(el => {
        const seat = el.dataset.seat, occ = cls.assignment[seat];
        if (shut.includes(seat) || occ === sid) return;
        if (occ && pins.has(occ)) { el.classList.add('locked'); return; }
        if (!check) return;
        const after = check(moved(cls.assignment, sid, seat)), keys = new Set(after.map(i => i.key));
        el._hint = { sid, added: after.filter(i => !curKeys.has(i.key)), fixed: current.filter(i => !keys.has(i.key)) };
        if (el._hint.added.length) el.classList.add('hint-bad');
        else if (el._hint.fixed.length) el.classList.add('hint-good');
      });
    }
    function showMove(el, x, y) {
      const hi = el && el._hint;
      if (!hi || (!hi.added.length && !hi.fixed.length)) { moveNote.hidden = true; return; }
      fill(moveNote, h('b', {}, `Moving ${studentName(cls, hi.sid)} here`),
        hi.added.map(i => h('div', { class: 'bad' }, '✗ ' + issueText(cls, i))),
        hi.fixed.map(i => h('div', { class: 'good' }, '✓ Fixes: ' + issueText(cls, i))));
      moveNote.hidden = false;
      moveNote.style.left = Math.min(x + 18, window.innerWidth - moveNote.offsetWidth - 8) + 'px';
      moveNote.style.top = Math.min(y + 18, window.innerHeight - moveNote.offsetHeight - 8) + 'px';
    }

    if (mode === 'swap') {
      const from = ui.swapFrom && tableById(cls, ui.swapFrom) ? ui.swapFrom : (ui.swapFrom = null);
      wrap.querySelector('.room').classList.add('swapping');
      const tableOf = el => el.dataset.table || el.dataset.seat.split(':')[0];
      const els = wrap.querySelectorAll('.table, .seat');
      const mark = (tid, cl, on) => els.forEach(x => { if (tableOf(x) === tid) x.classList.toggle(cl, on); });
      if (from) mark(from, 'swapsel', true);
      els.forEach(el => {
        const tid = tableOf(el);
        el.draggable = false;
        el.onmouseenter = () => mark(tid, 'swaphover', true);
        el.onmouseleave = () => mark(tid, 'swaphover', false);
        el.onclick = () => {
          if (!from) { ui.swapFrom = tid; return render(); }
          ui.swapFrom = null;
          if (tid === from) return render();
          const why = swapTables(cls, from, tid);
          if (why) { alert(why); return render(); }
          done();
        };
      });
      showRoom(wrap);
      return;
    }
    wrap.querySelectorAll('.seat').forEach(el => {
      const seat = el.dataset.seat;
      const occ = cls.assignment[seat];
      const blocked = () => shut.includes(seat) || (occ && pins.has(occ));
      el.onclick = () => {
        if (mode === 'pin') {
          if (!occ) return;
          cls.pins = pins.has(occ) ? pinsOf(cls).filter(x => x !== occ) : [...pinsOf(cls), occ];
          return done();
        }
        if (blocked()) return;
        if (ui.sel) { place(cls, ui.sel, seat); done(); }
        else if (occ) { ui.sel = occ; render(); }
      };
      el.onmousemove = e => { if (ui.sel && !mode) showMove(el, e.clientX, e.clientY); };
      el.onmouseleave = () => { if (!dragging) showMove(null); };
      el.ondragstart = e => { e.dataTransfer.setData('text/plain', occ); dragging = occ; hints(occ); };
      el.ondragend = () => { dragging = null; clearHints(); };
      el.ondragover = e => {
        if (blocked()) return;
        e.preventDefault(); el.classList.add('over');
        showMove(el, e.clientX, e.clientY);
      };
      el.ondragleave = () => { el.classList.remove('over'); showMove(null); };
      el.ondrop = e => {
        e.preventDefault(); showMove(null);
        const sid = e.dataTransfer.getData('text/plain');
        if (sid && !blocked() && !pins.has(sid)) { place(cls, sid, seat); done(); }
      };
    });
    showRoom(wrap);
    if (ui.sel && !mode) hints(ui.sel);
  }
  function showRoom(wrap) {
    const st = $('stage');
    st.replaceChildren(wrap);
    fit(wrap, st.clientWidth - 40, st.clientHeight - 50);
  }

  /* Tables that count as the front: the ones ticked on Preferences, or else the nearest row. */
  function autoFront(cls) {
    const ts = cls.layout.tables;
    if (!ts.length) return [];
    const d = t => ROOM_H - (t.y + t.rows * SH), near = Math.min(...ts.map(d));
    return ts.filter(t => d(t) - near <= SH).map(t => t.id);
  }
  function frontTables(cls) {
    const ids = new Set(cls.layout.tables.map(t => t.id));
    const picked = (buildPrefs(cls).frontTables || []).filter(t => ids.has(t));
    return picked.length ? picked : autoFront(cls);
  }
  /* Rules for the whole class: the ones on the Preferences list plus "must be at the front" notes. */
  function allRules(cls) {
    const b = buildPrefs(cls), front = frontTables(cls);
    const fronts = front.length ? Object.entries(b.students).filter(([, p]) => p.front === 'must')
      .map(([a]) => ({ type: 'tables', a, tables: front, frontNote: true })) : [];
    return cls.rules.concat(fronts);
  }
  /* What Random seating follows. */
  /* What Random seating follows: pins, musts, and three kinds of preference. */
  function randomOpts(b) {
    const r = Object.assign({ pins: true, musts: true, gender: true }, b.random || {});
    const old = b.random && 'prefs' in b.random ? !!b.random.prefs : b.randomUses === 'all';
    for (const k of ['friends', 'front', 'prefer']) if (!(k in r)) r[k] = old;
    if (!('apart' in r)) r.apart = r.friends; // keep-away used to share the friends box
    delete r.prefs;
    return r;
  }
  // Prefer rules only count when the class has some.
  const leansOnPrefs = (ro, cls) => (ro.gender && buildPrefs(cls).mix) || ro.friends || ro.apart || ro.front || (ro.prefer && cls.rules.some(r => r.soft)) || priorityPairs(cls).length > 0;
  /* o.pins / o.musts set to false leave pins or Must rules out. */
  function trySolve(cls, o = {}) {
    const pinRules = o.pins === false ? [] : Object.entries(pinMap(cls)).map(([a, seat]) => ({ type: 'seat', a, seat }));
    const rules = o.musts === false ? [] : allRules(cls);
    return solve({ students: cls.students, layout: cls.layout, rules: rules.concat(pinRules), closed: closedOf(cls) });
  }
  function runBuild(cls) {
    if (!cls.students.length) return alert('Add students first (Students tab).');
    const btn = $('btnBuild'); btn.textContent = 'Building…'; btn.disabled = true;
    setTimeout(() => {
      const r = window.SeatBuilder.build(buildOpts(cls));
      if (!r.ok) { alert('There are more students than seats. Add seats on the Desks tab.'); return render(); }
      cls.assignment = r.assignment;
      snapshot(cls, 'Built plan', true);
      ui.sel = null; save(); render();
    }, 30);
  }
  /* The plan for Random seating: Must rules and pins always, plus preferences if that option is on. */
  function randomPlan(cls) {
    if (!cls.students.length) return { ok: false, reason: 'students' };
    const ro = randomOpts(buildPrefs(cls));
    const strict = trySolve(cls, ro);
    if (!strict.ok || !leansOnPrefs(ro, cls)) return strict;
    const opts = buildOpts(cls, ro), r = window.SeatBuilder.build(opts);
    if (!r.ok) return strict;
    const mustBroken = ro.musts !== false && window.SeatBuilder.checker(opts)(r.assignment).some(i => i.kind === 'rule' && !i.rule.soft);
    return mustBroken ? strict : r;
  }

  /* ---------------- layout tab ---------------- */
  /* Shape of a table: n desks, in `lines` rows, running across (or down if vert). */
  function shapeOf(t) {
    const vert = t.vert == null ? t.rows > t.cols : t.vert;
    return { n: t.n == null ? t.cols * t.rows : t.n, lines: vert ? t.cols : t.rows, vert, end: t.end || '' };
  }
  function setShape(t, n, lines, vert, end) {
    n = Math.max(1, Math.min(24, n));
    if (n < 2) end = '';
    const g = end ? n - 1 : n;
    lines = Math.max(1, Math.min(4, lines, g));
    const per = Math.ceil(g / lines);
    lines = Math.ceil(g / per);
    const span = per + (end ? 1 : 0);
    Object.assign(t, { n, vert, end: end || undefined, cols: vert ? lines : span, rows: vert ? span : lines });
    clamp(t);
  }
  function renderLayout(cls) {
    const t = tableById(cls, ui.selTable);
    const it = itemsOf(cls).find(x => x.id === ui.selTable);
    const changed = () => { const sel = tableById(cls, ui.selTable); if (sel) settle(cls, sel); prune(cls); save(); render(); };
    const addItem = (kind, text, w, hh) => {
      const ni = { id: uid(), kind, text, x: (ROOM_W - w) / 2, y: ROOM_H - hh, w, h: hh };
      // Start along the front wall, in the first stretch not already taken.
      const things = cls.layout.tables.concat(itemsOf(cls));
      const hits = x => things.some(o => { const d = box(o); return x < d.x + d.w && d.x < x + w && ni.y < d.y + d.h && d.y < ni.y + hh; });
      for (let x = 0; x <= ROOM_W - w; x += .5) if (!hits(x)) { ni.x = x; break; }
      itemsOf(cls).push(ni); ui.selTable = ni.id; changed();
    };
    const nextNum = () => Math.max(0, ...cls.layout.tables.map(x => +x.num || 0)) + 1;
    const addTable = (n, lines) => {
      const nt = { id: uid(), num: nextNum(), x: 1, y: 1 };
      setShape(nt, n, lines, false);
      // Drop it in the first gap, leaving a little space around it.
      const hits = (x, y) => cls.layout.tables.some(o => { const d = box(o); return x < d.x + d.w + 1 && d.x < x + nt.cols * SW + 1 &&
        y < d.y + d.h + 1 && d.y < y + nt.rows * SH + 1; });
      search: for (let y = 1; y <= ROOM_H - nt.rows * SH; y++)
        for (let x = 1; x <= ROOM_W - nt.cols * SW; x += .5)
          if (!hits(x, y)) { nt.x = x; nt.y = y; break search; }
      cls.layout.tables.push(nt); ui.selTable = nt.id; changed();
    };
    const stepper = (label, value, set, min, max) => h('div', { class: 'row' }, h('label', {}, label),
      h('button', { disabled: value <= min, onclick: () => { set(value - 1); changed(); } }, '−'),
      h('b', { class: 'stepval' }, String(value)),
      h('button', { disabled: value >= max, onclick: () => { set(value + 1); changed(); } }, '+'));
    const sh = t && shapeOf(t);
    const setAngle = (tt, a) => { if (a) tt.angle = a; else delete tt.angle; clamp(tt); changed(); };
    fill($('sidebar'), 
      h('h3', {}, 'Add'),
      h('div', { class: 'row' },
        h('button', { onclick: () => addTable(1, 1) }, 'Single desk'),
        h('button', { onclick: () => addTable(2, 1) }, 'Pair')),
      h('div', { class: 'row' },
        h('button', { onclick: () => addTable(4, 2) }, 'Group of 4'),
        h('button', { onclick: () => addTable(6, 2) }, 'Group of 6')),
      h('button', { onclick: () => addItem('label', 'Label', 4, 1) }, 'Add a label'),
      h('p', { class: 'hint' }, 'Labels mark anything else in the room, such as the door or your desk. Drag anything to move it; click it to rename, resize, rotate or angle it.'),
      it && [
        h('h3', {}, 'Selected: ' + it.text),
        h('input', { type: 'text', value: it.text, maxlength: 30, onchange: ev => { it.text = ev.target.value.trim() || it.text; changed(); } }),
        stepper('Width', it.w, v => { it.w = v; clamp(it); }, 1, ROOM_W),
        stepper('Height', it.h, v => { it.h = v; clamp(it); }, 1, ROOM_H),
        h('button', { onclick: () => { [it.w, it.h] = [it.h, it.w]; clamp(it); changed(); } }, 'Rotate'),
        h('button', { class: 'danger', onclick: () => { cls.layout.items = itemsOf(cls).filter(x => x !== it); ui.selTable = null; changed(); } }, 'Delete'),
      ],
      t ? [
        h('h3', {}, 'Selected: ' + tableName(t)),
        stepper('Desks', sh.n, v => setShape(t, v, sh.lines, sh.vert, sh.end), 1, 24),
        stepper('Rows of desks', sh.lines, v => setShape(t, sh.n, v, sh.vert, sh.end), 1, Math.min(4, sh.end ? sh.n - 1 : sh.n)),
        stepper('Table number', +t.num || 1, v => { t.num = v; }, 1, 99),
        sh.n >= 2 && h('label', {}, h('input', {
          type: 'checkbox', checked: !!sh.end,
          onchange: ev => { setShape(t, sh.n, sh.lines, sh.vert, ev.target.checked ? 'last' : ''); changed(); },
        }), ' One desk sticks out on the end'),
        h('div', { class: 'row' },
          // A quarter turn clockwise: the end desk goes right, bottom, left, top.
          h('button', {
            onclick: () => {
              const end = sh.end && sh.vert ? (sh.end === 'last' ? 'first' : 'last') : sh.end;
              setShape(t, sh.n, sh.lines, !sh.vert, end); changed();
            },
          }, 'Rotate'),
          sh.end && h('button', {
            onclick: () => { setShape(t, sh.n, sh.lines, sh.vert, sh.end === 'last' ? 'first' : 'last'); changed(); },
          }, 'Flip')),
        h('div', { class: 'row', title: 'Set the table on an angle, 15 degrees at a time' }, h('label', {}, 'Angle'),
          h('button', { title: 'Turn left', disabled: angleOf(t) <= -45, onclick: () => setAngle(t, angleOf(t) - 15) }, '\u21BA'),
          h('b', { class: 'stepval wide' }, angleOf(t) + '\u00B0'),
          h('button', { title: 'Turn right', disabled: angleOf(t) >= 45, onclick: () => setAngle(t, angleOf(t) + 15) }, '\u21BB')),
        h('button', {
          onclick: () => {
            const nt = Object.assign(clone(t), { id: uid(), num: nextNum(), x: t.x + 1, y: t.y + 1 });
            clamp(nt); cls.layout.tables.push(nt); ui.selTable = nt.id; changed();
          },
        }, 'Duplicate'),
        h('button', {
          class: 'danger',
          onclick: () => { cls.layout.tables = cls.layout.tables.filter(x => x !== t); ui.selTable = null; changed(); },
        }, 'Delete'),
      ] : !it && h('p', { class: 'hint' }, 'Nothing selected.'),
      h('h3', {}, 'Desks'),
      h('button', { class: ui.closing ? 'on' : '', onclick: () => { ui.closing = !ui.closing; ui.selTable = null; render(); } },
        ui.closing ? 'Done closing desks' : 'Close or reopen desks…'),
      ui.closing && h('p', { class: 'hint' }, 'Click a desk to close it, or a closed desk to reopen it. Closed desks are never used.'),
      h('h3', {}, 'Whole room'),
      h('button', {
        class: 'danger', disabled: !cls.layout.tables.length && !itemsOf(cls).length,
        onclick: () => {
          if (confirm('Remove everything from this room? Students will be unseated.')) { cls.layout = defaultLayout(); ui.selTable = null; changed(); }
        },
      }, 'Clear the room'),
      !cls.layout.tables.length && h('p', { class: 'hint' }, 'The room is empty. Use the Add buttons above to put in desks.'),
    );

    if (ui.closing) {
      const shut = closedOf(cls);
      const cw = renderRoom(cls, { flip: ui.flip, mode: 'close' });
      cw.querySelectorAll('.seat').forEach(el => {
        el.onclick = () => {
          const seat = el.dataset.seat, i = shut.indexOf(seat);
          if (i >= 0) shut.splice(i, 1); else { shut.push(seat); delete cls.assignment[seat]; }
          prune(cls); save(); render();
        };
      });
      return showRoom(cw);
    }
    const wrap = renderRoom(cls, { flip: ui.flip, mode: 'layout' });
    showRoom(wrap);
    wrap.querySelectorAll('.table, .item').forEach(el => {
      el.onpointerdown = e => startDrag(e, cls, el.dataset.table || el.dataset.item);
    });
    wrap.querySelector('.room').onpointerdown = e => {
      if (e.target.classList.contains('room') && ui.selTable) { ui.selTable = null; render(); }
    };
  }
  function clamp(t) {
    const d = box(t), dx = d.x - t.x, dy = d.y - t.y;
    t.x = Math.max(-dx, Math.min(ROOM_W - d.w - dx, t.x));
    t.y = Math.max((t.cols ? 1 : 0) - dy, Math.min(ROOM_H - d.h - dy, t.y));
  }
  /* If a table sits on top of another, move it to the nearest clear spot.
     Tables may touch side by side but keep a gap above and below for the labels. */
  function settle(cls, t) {
    const d = box(t), dx = d.x - t.x, dy = d.y - t.y;
    const hits = (x, y) => cls.layout.tables.some(o => o !== t && clash(Object.assign({}, t, { x, y }), o));
    if (!hits(t.x, t.y)) return;
    let best = null, bd = 1e9;
    // Search on the same half-unit grid that dragging snaps to.
    for (let y = Math.ceil((1 - dy) * 2) / 2; y <= ROOM_H - d.h - dy; y += .5) for (let x = Math.ceil(-dx * 2) / 2; x <= ROOM_W - d.w - dx; x += .5) {
      const dist = (x - t.x) ** 2 + (y - t.y) ** 2;
      if (dist < bd && !hits(x, y)) { bd = dist; best = [x, y]; }
    }
    if (best) [t.x, t.y] = best;
  }
  function startDrag(e, cls, tid) {
    e.preventDefault();
    const t = tableById(cls, tid) || itemsOf(cls).find(x => x.id === tid);
    const u = parseFloat(getComputedStyle(e.target.closest('.roomwrap')).getPropertyValue('--u'));
    const sx = e.clientX, sy = e.clientY, ox = t.x, oy = t.y, dir = ui.flip ? -1 : 1;
    ui.selTable = tid;
    const move = ev => {
      t.x = Math.round((ox + dir * (ev.clientX - sx) / u) * 2) / 2;
      t.y = Math.round((oy + dir * (ev.clientY - sy) / u) * 2) / 2;
      clamp(t);
      renderLayoutRoomOnly(cls);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (t.cols) settle(cls, t);
      save(); render();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  function renderLayoutRoomOnly(cls) {
    const wrap = renderRoom(cls, { flip: ui.flip, mode: 'layout' });
    showRoom(wrap);
  }

  /* ---------------- students tab ---------------- */
  function applyStudents(cls, text) {
    const names = text.split('\n').map(s => s.trim()).filter(Boolean);
    const old = cls.students.slice();
    const used = new Set();
    const out = names.map(name => {
      const m = old.find(s => s.name === name && !used.has(s.id));
      if (m) { used.add(m.id); return m; }
      return { id: null, name };
    });
    // A changed line in the same position is treated as a rename, so the seat is kept.
    out.forEach((s, i) => {
      if (s.id) return;
      const o = old[i];
      if (o && !used.has(o.id)) { used.add(o.id); s.id = o.id; } else s.id = uid();
    });
    cls.students = out;
    prune(cls);
  }
  function renderStudents(cls) {
    fill($('sidebar'), 
      h('h3', {}, 'Class list'),
      h('p', { class: 'hint' }, 'One student per line. You can paste a list from a spreadsheet column.'),
      h('p', { class: 'hint' }, 'Removing a line removes that student from their seat. Editing a name in place keeps their seat.'),
    );
    const ta = h('textarea', { spellcheck: 'false', placeholder: 'Alice\nBen\nCarol' });
    ta.value = cls.students.map(s => s.name).join('\n');
    const count = h('span', { class: 'muted' }, cls.students.length + ' students');
    $('stage').replaceChildren(h('div', { class: 'panel' },
      h('h2', {}, 'Students in ' + cls.name), ta,
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => { applyStudents(cls, ta.value); save(); render(); } }, 'Save list'),
        count)));
  }

  /* ---------------- history tab ---------------- */
  function renderHistory(cls) {
    fill($('sidebar'), 
      h('h3', {}, 'Saved plans'),
      h('p', { class: 'hint' }, 'Each saved plan remembers the desk layout and who sat where. A plan is also saved automatically every time you shuffle.'),
      h('button', {
        class: 'primary',
        onclick: () => {
          const name = prompt('Name for this saved plan:', new Date().toLocaleDateString());
          if (name) { snapshot(cls, name.trim() || 'Saved plan'); save(); render(); }
        },
      }, 'Save current plan…'),
    );
    const items = cls.versions.map(v => h('li', {},
      h('div', { class: 'vname' }, v.name, h('small', {}, new Date(v.ts).toLocaleString() + ` · ${Object.keys(v.assignment).length} seated`)),
      h('button', {
        onclick: () => {
          if (!confirm('Load "' + v.name + '"? The plan on screen now will be replaced.')) return;
          cls.layout = clone(v.layout); cls.assignment = clone(v.assignment);
          prune(cls); save(); ui.tab = 'seating'; render();
        },
      }, 'Load'),
      h('button', { onclick: () => { const n = prompt('Rename:', v.name); if (n) { v.name = n; v.auto = false; save(); render(); } } }, 'Rename'),
      h('button', { class: 'danger', onclick: () => { cls.versions = cls.versions.filter(x => x !== v); save(); render(); } }, 'Delete'),
    ));
    $('stage').replaceChildren(h('div', { class: 'panel' },
      h('h2', {}, 'History for ' + cls.name),
      items.length ? h('ul', { class: 'vlist' }, items) : h('p', { class: 'muted' }, 'No saved plans yet.')));
  }

  /* ---------------- preferences tab ----------------
     Rules (Must or Prefer) and per-student notes. Must rules bind every shuffle and build;
     preferences are what Build a plan on the Seats tab works towards. */
  function buildPrefs(cls) {
    const b = cls.build || (cls.build = { friends: 'with', students: {}, tags: [] });
    const valid = new Set(cls.students.map(s => s.id)), tagIds = new Set(b.tags.map(t => t.id));
    for (const id of Object.keys(b.students)) {
      if (!valid.has(id)) { delete b.students[id]; continue; }
      const p = b.students[id];
      p.friends = (p.friends || []).filter(x => valid.has(x));
      p.apart = (p.apart || []).filter(x => valid.has(x));
      p.tags = (p.tags || []).filter(x => tagIds.has(x));
      if (p.priority && !p.friends.includes(p.priority)) delete p.priority;
    }
    return b;
  }

  /* ---- priority partners ----
     A student can star one of their friends as the one to sit with this time. Build a plan and
     Random seating both work hard to seat the pair together (only Must rules count for more),
     whatever the Friends setting. The star stays until it is clicked off or cleared. */
  function priorityPairs(cls) {
    const b = buildPrefs(cls), out = [], seen = new Set();
    for (const [id, p] of Object.entries(b.students)) {
      if (!p.priority) continue;
      const key = [id, p.priority].sort().join('|');
      if (!seen.has(key)) { seen.add(key); out.push([id, p.priority]); }
    }
    return out;
  }
  /* Adds a star to each chip in a student's friends cell; click it to make that friend the priority. */
  function addPriorityStars(cls, cell, sid, keep) {
    const b = buildPrefs(cls), p = b.students[sid];
    if (!p) return cell;
    cell.querySelectorAll('.chip.small').forEach((chip, i) => {
      const fid = p.friends[i];
      if (!fid) return;
      const on = p.priority === fid;
      chip.classList.toggle('priority', on);
      chip.prepend(h('button', {
        class: 'star', tabindex: -1, title: on ? 'Priority partner. Click to turn off.' : `Make ${studentName(cls, fid)} the priority partner for ${studentName(cls, sid)}`,
        onclick: () => { if (on) delete p.priority; else p.priority = fid; keep(); },
      }, on ? '★' : '☆'));
    });
    return cell;
  }
  const rotationOf = b => b.rotation == null ? 3 : b.rotation;
  const buildOpts = (cls, o = {}) => {
    const b0 = buildPrefs(cls);
    // Leave out any kind of preference that o switches off (Build a plan passes nothing, so uses all).
    const b = Object.assign({}, b0, { tags: [], students: {} });
    if (o.friends === false) b.friends = 'ignore';
    if (o.gender === false) b.mix = false;
    for (const [id, p] of Object.entries(b0.students)) b.students[id] = Object.assign({}, p, {
      apart: o.apart === false ? [] : p.apart,
      front: p.front === 'must' ? (o.musts === false ? false : 'must') : o.front === false ? false : p.front,
    });
    let rules = o.musts === false ? cls.rules.filter(r => r.soft) : allRules(cls);
    if (o.prefer === false) rules = rules.filter(r => !r.soft);
    const plans = []; // rotation is hidden for now; recentPlans(cls, rotationOf(b)) brings it back
    return {
      students: cls.students, layout: cls.layout, closed: closedOf(cls),
      rules, prefs: b, roomH: ROOM_H, seatH: SH, fixed: o.pins === false ? {} : pinMap(cls),
      frontTables: frontTables(cls),
      // The most recent plan counts most.
      recent: plans.map((v, i) => ({ weight: plans.length - i, table: Object.fromEntries(Object.entries(v.assignment).map(([seat, sid]) => [sid, seat.split(':')[0]])) })),
    };
  };
  const RULE_TYPES = [
    ['tables', 'sits at one of these tables'],
    ['with', 'shares a table with at least one of'],
    ['beside', 'sits beside at least one of'],
    ['notwith', 'does not share a table with any of'],
    ['notbeside', 'does not sit beside any of'],
    ['atmost', 'Group: at most N of these at one table'],
  ];
  const joinOr = (a, word) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' ' + word + ' ' + a[a.length - 1];
  function ruleText(cls, r) {
    const a = studentName(cls, r.a);
    const names = (r.others || []).map(o => studentName(cls, o));
    switch (r.type) {
      case 'tables': if (r.frontNote) return `${a} sits at a front table`;
        return `${a} sits at ${joinOr(r.tables.map(t => tableName(tableById(cls, t))), 'or')}`;
      case 'with': return `${a} shares a table with ${joinOr(names, 'or')}`;
      case 'beside': return `${a} sits beside ${joinOr(names, 'or')}`;
      case 'notwith': return `${a} does not share a table with ${joinOr(names, 'or')}`;
      case 'notbeside': return `${a} does not sit beside ${joinOr(names, 'or')}`;
      case 'seat': return `${a} stays in their seat at ${tableName(tableById(cls, r.seat.split(':')[0]))}`;
      case 'atmost': return `At most ${r.max} of ${joinOr(r.group.map(x => studentName(cls, x)), 'and')} at one table`;
    }
    return '';
  }
  const form = { a: '', type: 'tables', picks: new Set(), soft: false, max: 2 };

  function renderPrefs(cls) {
    prune(cls);
    const b = buildPrefs(cls);
    const sp = id => b.students[id] || (b.students[id] = { friends: [], apart: [], tags: [], front: false });
    const keep = () => { const y = $('stage').scrollTop; save(); render(); $('stage').scrollTop = y; };
    const sorted = cls.students.slice().sort((x, y) => x.name.localeCompare(y.name));
    const ro = randomOpts(b), front = frontTables(cls);

    fill($('sidebar'),
      h('h3', {}, 'Building a plan'),
      h('p', { class: 'hint' }, 'Build a plan (on Seats) always follows pinned students and Must rules, then meets as many preferences as it can.'),
      h('label', { class: 'field' }, 'Friends',
        h('select', { onchange: e => { b.friends = e.target.value; keep(); } },
          [['with', 'At least one friend at their table'], ['beside', 'At least one friend beside them'], ['apart', 'Keep friends at different tables'], ['ignore', 'Ignore friends']]
            .map(([v, l]) => h('option', { value: v, selected: b.friends === v }, l)))),
      (() => {
        const n = priorityPairs(cls).length;
        return n ? h('p', { class: 'hint' }, `★ ${n} priority pair${n > 1 ? 's' : ''} will be seated ${b.friends === 'beside' ? 'beside each other' : 'together'} first. `,
          h('a', { href: '#', onclick: e => { e.preventDefault(); for (const p of Object.values(b.students)) delete p.priority; keep(); } }, 'Clear stars'))
          : null;
      })(),
      h('label', { title: 'Avoid tables of only girls or only boys' }, h('input', {
        type: 'checkbox', checked: !!b.mix, onchange: e => { b.mix = e.target.checked; keep(); },
      }), ' Mix genders at each table'),
      b.mix && (() => {
        const set = cls.students.filter(s => (b.students[s.id] || {}).g).length;
        return h('p', { class: 'hint' }, 'No table of only girls or only boys, and nobody the only girl or boy at a table of 4 or more. ' +
          (set < cls.students.length ? `Set each student's gender in the Gender column (${set} of ${cls.students.length} set). Students left blank aren't counted.` : 'Every student has a gender set.'));
      })(),
      (b.friends === 'beside' || cls.rules.some(r => r.type === 'beside' || r.type === 'notbeside')) &&
        h('p', { class: 'hint' }, '"Beside" means next to each other, or across from each other at the end of a table. Across in the middle doesn\'t count.'),
      h('h3', {}, 'Random seating'),
      h('p', { class: 'hint' }, 'Random seating follows:'),
      [['pins', 'Pinned students'], ['musts', 'Must rules'], ['friends', 'Friend preferences'], ['apart', 'Keep-away preferences'], ['front', 'Front-of-room preferences'],
        cls.rules.some(r => r.soft) && ['prefer', 'Prefer rules'], b.mix && ['gender', 'Mixed genders']].filter(Boolean).map(([k, l]) =>
        h('label', {}, h('input', {
          type: 'checkbox', checked: !!ro[k],
          onchange: e => { b.random = Object.assign({}, ro, { [k]: e.target.checked }); keep(); },
        }), ' ' + l)),
      h('p', { class: 'hint' }, leansOnPrefs(ro, cls) ? (ro.musts || ro.pins ? 'Ticked pins and Must rules always come first. The other ticks are soft: results look random but lean towards them.' : 'The ticks are soft: results look random but lean towards them.')
        : ro.musts || ro.pins ? 'Otherwise completely random.' : 'Completely random.'),
    );

    if (!cls.students.length) return $('stage').replaceChildren(h('div', { class: 'panel wide' }, h('p', { class: 'muted' }, 'Add students first (Students tab).')));

    // ---- rules
    const strict = trySolve(cls);
    const musts = allRules(cls).filter(r => !r.soft).length;
    const status = strict.ok
      ? h('div', { class: 'status ok' }, musts ? 'All Must rules can be met.' : 'No Must rules yet.')
      : h('div', { class: 'status bad' }, strict.reason === 'seats' ? 'There are more students than seats.'
        : 'The Must rules can\'t all be met with this room and these pins. Random seating won\'t run until one is changed.');
    const list = cls.rules.length ? h('ul', { class: 'rulelist' }, cls.rules.map(r => h('li', {},
      h('button', { class: 'strength ' + (r.soft ? 'prefer' : 'must'), title: 'Click to switch between Must and Prefer', onclick: () => { r.soft = !r.soft; keep(); } }, r.soft ? 'Prefer' : 'Must'),
      h('span', {}, ruleText(cls, r)),
      h('button', { class: 'danger', onclick: () => { cls.rules = cls.rules.filter(x => x !== r); keep(); } }, 'Remove')))) : null;

    const isTables = form.type === 'tables', isGroup = form.type === 'atmost';
    const options = isTables
      ? cls.layout.tables.slice().sort((x, y) => x.num - y.num).map(t => [t.id, tableName(t)])
      : sorted.filter(s => isGroup || s.id !== form.a).map(s => [s.id, s.name]);
    const picker = h('div', { class: 'picker' }, options.map(([id, label]) => h('label', {}, h('input', {
      type: 'checkbox', checked: form.picks.has(id),
      onchange: e => { e.target.checked ? form.picks.add(id) : form.picks.delete(id); },
    }), ' ' + label)));
    const add = () => {
      const picks = [...form.picks].filter(id => options.some(o => o[0] === id));
      if (isGroup) {
        if (picks.length <= form.max) return alert(`Tick more than ${form.max} students for this rule.`);
        cls.rules.push({ type: 'atmost', group: picks, max: form.max, soft: form.soft });
      } else {
        if (!form.a) return alert('Choose a student.');
        if (!picks.length) return alert('Tick at least one ' + (isTables ? 'table.' : 'student.'));
        cls.rules.push(isTables ? { type: 'tables', a: form.a, tables: picks, soft: form.soft } : { type: form.type, a: form.a, others: picks, soft: form.soft });
      }
      form.picks = new Set(); keep();
    };
    const ruleForm = h('div', { class: 'ruleform' },
      h('div', { class: 'row' },
        h('select', { onchange: e => { form.soft = e.target.value === 'prefer'; } },
          h('option', { value: 'must', selected: !form.soft }, 'Must'), h('option', { value: 'prefer', selected: form.soft }, 'Prefer')),
        !isGroup && h('select', { onchange: e => { form.a = e.target.value; form.picks.delete(form.a); keep(); } },
          h('option', { value: '' }, 'Student…'), sorted.map(s => h('option', { value: s.id, selected: s.id === form.a }, s.name))),
        h('select', { onchange: e => { form.type = e.target.value; form.picks = new Set(); keep(); } },
          RULE_TYPES.map(([v, label]) => h('option', { value: v, selected: v === form.type }, label))),
        isGroup && h('label', {}, 'N = ', h('input', { type: 'number', min: 1, max: 9, value: form.max, onchange: e => { form.max = Math.max(1, Math.min(9, +e.target.value || 1)); } }))),
      isGroup && h('p', { class: 'hint', style: 'margin:0' }, 'Tick the students in the group. For example, three friends with N = 2 can sit in pairs but never all three together.'),
      picker,
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: add }, 'Add rule')));

    // ---- per-student notes
    // Each list ends in a small type-ahead box: type part of a name and press Enter to add it.
    // The box keeps focus after each add, so the next name can be typed straight away.
    const findNames = (pool, q) => {
      q = q.trim().toLowerCase();
      if (!q) return pool;
      const starts = [], words = [], inside = [];
      for (const s of pool) {
        const n = s.name.toLowerCase();
        if (n.startsWith(q)) starts.push(s);
        else if (n.split(/[\s\-']+/).some(w => w.startsWith(q))) words.push(s);
        else if (n.includes(q)) inside.push(s);
      }
      return [...starts, ...words, ...inside];
    };
    // One typed or pasted name: an exact name, or the only name that fits.
    const resolveName = (pool, q) => {
      const t = q.trim().toLowerCase();
      if (!t) return null;
      const exact = pool.find(s => s.name.toLowerCase() === t);
      if (exact) return exact;
      const m = findNames(pool, t);
      return m.length === 1 ? m[0] : null;
    };
    const pickBox = (col, sid) => $('stage').querySelector(`input.pick[data-col="${col}"][data-sid="${sid}"]`);
    const people = (col, sid, ids, max, exclude, addId, remove) => {
      const pool = sorted.filter(s => !exclude.includes(s.id));
      const chips = ids.map(id => h('span', { class: 'chip small' }, studentName(cls, id), h('button', { title: 'Remove', tabindex: -1, onclick: () => { remove(id); keep(); } }, '×')));
      if (ids.length >= max) return h('div', { class: 'people' }, chips);
      let hi = 0, matches = [];
      const list = h('ul', { class: 'suggest', hidden: true });
      const input = h('input', { type: 'text', class: 'pick', placeholder: '+', autocomplete: 'off', spellcheck: 'false', 'data-col': col, 'data-sid': sid, 'aria-label': 'Add a name' });
      const close = () => { list.hidden = true; };
      const show = () => {
        matches = findNames(pool, input.value);
        hi = Math.min(hi, Math.max(0, matches.length - 1));
        list.replaceChildren(...matches.map((s, i) => h('li', {
          class: i === hi ? 'on' : '',
          onmousedown: e => { e.preventDefault(); commit([s], '', true); },
        }, s.name)));
        if (!matches.length) list.append(h('li', { class: 'none' }, pool.length ? 'No match' : 'Everyone is added'));
        list.hidden = false;
        const on = list.children[hi];
        if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
      };
      // Add the chosen students, re-draw, and put the cursor back in this row's box.
      const commit = (chosen, leftover, reopen) => {
        chosen.slice(0, max - ids.length).forEach(s => addId(s.id));
        keep();
        const box = pickBox(col, sid);
        if (!box) return;
        box.value = leftover || '';
        box.focus({ preventScroll: true });
        if (leftover) box.title = 'Not matched: ' + leftover;
        if (reopen) box.dispatchEvent(new Event('click'));
      };
      const addList = text => {
        const seen = new Set(), chosen = [], missed = [];
        for (const part of text.split(/[,;\n\t]+/).map(x => x.trim()).filter(Boolean)) {
          const s = resolveName(pool, part);
          if (s && !seen.has(s.id)) { seen.add(s.id); chosen.push(s); } else if (!s) missed.push(part);
        }
        commit(chosen, missed.join(', '));
      };
      const move = step => {
        const all = [...$('stage').querySelectorAll(`input.pick[data-col="${col}"]`)];
        const next = all[all.indexOf(input) + step];
        if (next) { next.focus({ preventScroll: true }); next.scrollIntoView({ block: 'nearest' }); }
      };
      input.addEventListener('click', show);
      input.addEventListener('input', () => { hi = 0; input.title = ''; show(); });
      input.addEventListener('blur', close);
      input.addEventListener('paste', e => {
        const text = (e.clipboardData || window.clipboardData).getData('text');
        if (/[,;\n\t]/.test(text)) { e.preventDefault(); addList(input.value + ',' + text); }
      });
      input.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (list.hidden) show();
          else if (matches.length) { hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length; show(); }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const v = input.value;
          if (e.ctrlKey || e.metaKey || !v.trim()) move(e.shiftKey ? -1 : 1);
          else if (/[,;]/.test(v)) addList(v);
          else if (matches[hi]) commit([matches[hi]], '');
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          if (input.value || !list.hidden) { input.value = ''; input.title = ''; close(); } else input.blur();
        } else if (e.key === 'Backspace' && !input.value && ids.length) {
          e.preventDefault(); remove(ids[ids.length - 1]); commit([], '');
        }
      });
      return h('div', { class: 'people' }, chips, h('span', { class: 'pickwrap' }, input, list));
    };
    const rows = sorted.map(s => {
      const p = b.students[s.id] || { friends: [], apart: [], tags: [], front: false };
      return h('tr', {},
        h('th', {}, s.name),
        h('td', {}, addPriorityStars(cls, people('friends', s.id, p.friends, 10, [s.id, ...p.friends], id => sp(s.id).friends.push(id), id => { sp(s.id).friends = sp(s.id).friends.filter(x => x !== id); }), s.id, keep)),
        h('td', {}, people('apart', s.id, p.apart, 6, [s.id, ...p.apart],
          id => { sp(s.id).apart.push(id); if (!sp(id).apart.includes(s.id)) sp(id).apart.push(s.id); },
          id => { sp(s.id).apart = sp(s.id).apart.filter(x => x !== id); sp(id).apart = sp(id).apart.filter(x => x !== s.id); })),
        h('td', {}, h('select', {
          class: 'frontsel' + (p.front === 'must' ? ' must' : p.front ? ' prefer' : ''),
          onchange: e => { const v = e.target.value; sp(s.id).front = v === 'must' ? 'must' : v === 'prefer'; keep(); },
        }, [['', '—'], ['prefer', 'Prefer'], ['must', 'Must']].map(([v, l]) => h('option', { value: v, selected: (p.front === 'must' ? 'must' : p.front ? 'prefer' : '') === v }, l)))),
        b.mix && h('td', {}, h('select', {
          class: 'gendersel', title: 'Gender, for mixing tables',
          onchange: e => { const v = e.target.value; if (v) sp(s.id).g = v; else delete sp(s.id).g; keep(); },
        }, [['', '—'], ['f', 'Girl'], ['m', 'Boy']].map(([v, l]) => h('option', { value: v, selected: (p.g || '') === v }, l)))));
    });

    $('stage').replaceChildren(h('div', { class: 'panel wide' },
      h('h2', {}, 'Must and Prefer rules'),
      h('p', { class: 'muted', style: 'margin:0 0 10px' }, 'Must rules are always followed by Build a plan, and by Random seating unless you untick that in the sidebar. Prefer rules are goals that Build a plan works towards. Click a Must or Prefer label to switch it.'),
      status, list, ruleForm,
      h('h2', { style: 'margin-top:22px' }, 'Student preferences'),
      h('p', { class: 'muted', style: 'margin:0' }, 'Friends and keep-away are preferences; for something that must never happen, add a Must rule above. Click ☆ on a friend to seat that pair together first. Front of room can be Prefer or Must (for example, for an IEP).'),
      h('p', { class: 'hint keys' }, 'Tip: click a + box, type part of a name and press Enter. The box stays ready for the next name. Enter on an empty box moves to the next student, Backspace removes the last name, and you can paste a list separated by commas.'),
      h('table', { class: 'notes' },
        h('thead', {}, h('tr', {}, ['Student', b.friends === 'beside' ? 'Friends (up to 10)' : 'Friends (same table, up to 10)', 'Keep away from', 'Front of room', b.mix && 'Gender'].filter(Boolean).map(x => h('th', {}, x)))),
        h('tbody', {}, rows)),
      h('h3', { class: 'subhead' }, 'Which tables count as the front?'),
      h('p', { class: 'muted', style: 'margin:0 0 6px' }, 'Used by the Front of room column above.' +
        ((b.frontTables || []).length ? '' : ' Picked automatically for now: the tables nearest the front.')),
      h('div', { class: 'tablepicks' }, cls.layout.tables.slice().sort((x, y) => x.num - y.num).map(t => h('label', {}, h('input', {
        type: 'checkbox', checked: front.includes(t.id),
        onchange: e => {
          const now = new Set(front); e.target.checked ? now.add(t.id) : now.delete(t.id);
          b.frontTables = [...now]; keep();
        },
      }), ' ' + tableName(t))))));
  }

  /* ---------------- random seating tab ---------------- */
  function renderRandom(cls) {
    const b = buildPrefs(cls);
    const p = ui.rshuf;
    const busy = p && p.busy;
    fill($('sidebar'),
      h('button', { class: 'primary big', onclick: () => tabShuffle(cls) }, busy ? 'Skip to the end' : 'Shuffle'),
      h('button', { disabled: busy, onclick: () => openPresent(true) }, 'Full screen'),
      h('h3', {}, 'Style'),
      h('select', { onchange: e => setPref('style', e.target.value) }, STYLES.map(([v, l]) => h('option', { value: v, selected: prefs.style === v }, l))),
      h('h3', {}, 'Speed'),
      h('select', { onchange: e => setPref('speed', e.target.value) }, SPEEDS.map(([v, l]) => h('option', { value: v, selected: prefs.speed === v }, l))),
      h('p', { class: 'hint', id: 'randomMsg', role: 'status', 'aria-live': 'polite' }, ''),
      h('p', { class: 'hint' }, 'The board starts empty each time you open this tab. The result becomes the class\'s current plan, so you can adjust it on Seats.'),
      (() => {
        // Pins and Must rules are always kept; everything else only nudges the shuffle.
        const ro = randomOpts(b), hard = [ro.pins && 'pinned students', ro.musts && 'Must rules'].filter(Boolean),
          soft = [ro.friends && 'friend preferences', ro.apart && 'keep-away preferences',
          ro.front && 'front-of-room preferences', ro.gender && b.mix && 'mixed genders', ro.prefer && cls.rules.some(r => r.soft) && 'Prefer rules', priorityPairs(cls).length && '★ priority partners'].filter(Boolean);
        const said = [hard.length && 'Always keeps ' + joinOr(hard, 'and'), soft.length && (hard.length ? 'leans towards ' : 'Leans towards ') + joinOr(soft, 'and')].filter(Boolean);
        return h('p', { class: 'hint' }, said.length ? said.join(', then ') + '. Change this on Preferences.' : 'Completely random. Change this on Preferences.');
      })(),
    );
    const shown = busy ? p.shown : ui.randomBlank ? {} : cls.assignment;
    const title = h('div', { class: 'rtitle' }, cls.name);
    const wrap = renderRoom(cls, { flip: ui.flip, mode: 'view', crop: true, assignment: shown });
    const box = h('div', { class: 'randombox' }, title, wrap);
    $('stage').replaceChildren(box);
    fit(wrap, $('stage').clientWidth - 40, $('stage').clientHeight - 110);
  }
  async function tabShuffle(cls) {
    if (ui.rshuf && ui.rshuf.busy) { ui.rshuf.skip = true; return; }
    const r = randomPlan(cls);
    if (!r.ok) {
      $('randomMsg').textContent = r.reason === 'students' ? 'Add students first.' : r.reason === 'seats' ? 'There are more students than seats.' : 'Shuffle isn\'t available: the Must rules can\'t all be met.';
      return;
    }
    const p = ui.rshuf = { busy: true, skip: false, shown: {} };
    render();
    await reveal(cls, r.assignment, p, { root: $('stage'), title: $('stage').querySelector('.rtitle') });
    ui.randomBlank = false; ui.rshuf = null;
    if (ui.tab === 'random') render();
  }

  /* ---------------- print tab ---------------- */
  function renderPrint() {
    if (!ui.printIds) ui.printIds = state.classes.map(c => c.id);
    ui.printIds = ui.printIds.filter(id => state.classes.some(c => c.id === id));
    const chosen = state.classes.filter(c => ui.printIds.includes(c.id));
    fill($('sidebar'), 
      h('h3', {}, 'Classes to print'),
      state.classes.map(c => h('label', {}, h('input', {
        type: 'checkbox', checked: ui.printIds.includes(c.id),
        onchange: e => { ui.printIds = e.target.checked ? [...ui.printIds, c.id] : ui.printIds.filter(i => i !== c.id); render(); },
      }), ' ' + c.name)),
      h('p', { class: 'hint' }, 'Two classes fit on each portrait page, one above the other.'),
      h('h3', {}, 'Drawn from'),
      h('label', {}, h('input', { type: 'radio', name: 'pv', checked: !ui.printFlip, onchange: () => { ui.printFlip = false; render(); } }), ' Teacher\'s view (front at bottom)'),
      h('label', {}, h('input', { type: 'radio', name: 'pv', checked: ui.printFlip, onchange: () => { ui.printFlip = true; render(); } }), ' Students\' view (front at top)'),
      h('button', { class: 'primary', disabled: !chosen.length, onclick: () => window.print() }, 'Print / Save as PDF'),
      h('p', { class: 'hint' }, 'In the print window choose "Save as PDF" as the printer to get a PDF. Turn off "Headers and footers" for a cleaner page.'),
    );
    const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    const pages = [];
    for (let i = 0; i < chosen.length; i += 2) {
      pages.push(h('div', { class: 'page' }, chosen.slice(i, i + 2).map(c => {
        const wrap = renderRoom(c, { flip: ui.printFlip, mode: 'view', crop: true });
        const u = Math.min(7.4 / wrap._b.w, 4.25 / (wrap._b.h + 1.7));
        wrap.style.setProperty('--u', u.toFixed(4) + 'in');
        return h('div', { class: 'pblock' }, h('div', { class: 'ptitle' }, h('span', {}, c.name), h('small', {}, date)), wrap);
      })));
    }
    $('stage').replaceChildren(h('div', { class: 'pages' }, pages.length ? pages : h('p', { class: 'muted' }, 'Tick at least one class.')));
  }

  /* ---------------- present ---------------- */
  let pres = null;
  /* blank: start with an empty board (from the Random seating tab). */
  function openPresent(blank) {
    pres = { flip: true, blank: !!blank, shown: blank ? {} : null, busy: false, skip: false };
    $('present').hidden = false;
    $('presentMsg').textContent = '';
    $('pShuffle').textContent = 'Shuffle';
    syncShuffleToggle();
    renderPresent();
    const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    if (p && p.catch) p.catch(() => {});
  }
  /* Shuffle in full screen can be switched off (the default) so Present just shows the plan.
     The blank board from the Random seating tab always keeps it, since that is its purpose. */
  function shuffleOn() { return !!(pres && (pres.blank || prefs.presentShuffle)); }
  function syncShuffleToggle() {
    const on = shuffleOn();
    $('pShufOn').checked = on;
    $('pShufOn').parentNode.hidden = !!(pres && pres.blank);
    for (const id of ['pShuffle', 'pStyle', 'pSpeed']) $(id).hidden = !on;
  }
  function closePresent() {
    if (!pres) return;
    if (pres.shown && !pres.busy) ui.randomBlank = Object.keys(pres.shown).length === 0;
    pres.skip = true; pres = null;
    $('present').hidden = true;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    render();
  }
  function renderPresent() {
    if (!pres) return;
    const cls = cur();
    $('presentTitle').textContent = cls.name;
    const wrap = renderRoom(cls, { flip: pres.flip, mode: 'view', crop: true, assignment: pres.shown || cls.assignment });
    $('presentStage').replaceChildren(wrap);
    fit(wrap, window.innerWidth - 40, window.innerHeight - 180);
  }
  const pick = a => a[Math.floor(Math.random() * a.length)];
  /* Each animation only reveals a result that has already been decided and saved.
     c.entries is [seat, studentId] in a random order. */
  const ANIMS = {
    // One desk at a time, names flickering before each lands.
    async slots(c) {
      for (const [seat, sid] of c.entries) {
        for (let k = 0; k < 7 && !c.p.skip; k++) { c.show(seat, c.rand()); await c.wait(45); }
        c.land(seat, sid); await c.wait(110);
      }
    },
    // A whole table spins together, then locks in desk by desk.
    async tables(c) {
      const by = {};
      for (const e of c.entries) (by[e[0].split(':')[0]] = by[e[0].split(':')[0]] || []).push(e);
      for (const group of shuffle(Object.values(by))) {
        for (let k = 0; k < 10 && !c.p.skip; k++) { group.forEach(([seat]) => c.show(seat, c.rand())); await c.wait(60); }
        for (const [seat, sid] of group) { c.land(seat, sid); await c.wait(150); }
        await c.wait(250);
      }
    },
    // Every desk spins at once and they stop one after another.
    async together(c) {
      const left = c.entries.slice();
      for (let k = 0; k < 12 && !c.p.skip; k++) { left.forEach(([seat]) => c.show(seat, c.rand())); await c.wait(50); }
      while (left.length) {
        for (let k = 0; k < 3 && !c.p.skip; k++) { left.forEach(([seat]) => c.show(seat, c.rand())); await c.wait(45); }
        const [seat, sid] = left.shift(); c.land(seat, sid);
      }
    },
    // A name is called, hops around the empty desks, then settles.
    async spotlight(c) {
      for (const [seat, sid] of c.entries) {
        const name = studentName(c.cls, sid);
        c.title.textContent = name;
        const empties = [...c.root.querySelectorAll('.seat.empty')].map(e => e.dataset.seat).filter(x => x !== seat);
        for (const hop of shuffle(empties).slice(0, 5)) {
          if (c.p.skip) break;
          c.show(hop, name); await c.wait(85); c.clear(hop);
        }
        c.land(seat, sid); await c.wait(170);
      }
    },
    // Names are dealt out from the front of the room like cards.
    async deal(c) {
      const front = c.root.querySelector('.front').getBoundingClientRect();
      const flights = [];
      for (const [seat, sid] of c.entries) {
        if (c.p.skip) break;
        const el = c.el(seat); if (!el) continue;
        // A desk on an angle has a larger outline on screen, so use its own size and centre.
        const r = el.getBoundingClientRect(), name = studentName(c.cls, sid), ang = +el.dataset.angle || 0;
        const to = { width: el.offsetWidth, height: el.offsetHeight };
        to.left = r.left + r.width / 2 - to.width / 2; to.top = r.top + r.height / 2 - to.height / 2;
        const card = h('div', { class: 'floater' }, name);
        Object.assign(card.style, {
          left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px',
          fontSize: (nameScale(name) * to.width / SW).toFixed(1) + 'px', transitionDuration: (480 * c.k) + 'ms',
          transform: `translate(${front.left + front.width / 2 - to.left - to.width / 2}px, ${front.top + front.height / 2 - to.top - to.height / 2}px) scale(.3) rotate(${Math.random() * 60 - 30}deg)`,
        });
        document.body.append(card);
        card.getBoundingClientRect();
        card.style.transform = ang ? `rotate(${ang}deg)` : 'none';
        flights.push(sleep(480 * c.k).then(() => { card.remove(); c.land(seat, sid); }));
        await c.wait(120);
      }
      if (!c.p.skip) await Promise.all(flights);
    },
  };
  const STYLES = [['random', 'Surprise me'], ['slots', 'One by one'], ['tables', 'Table by table'], ['together', 'All at once'], ['spotlight', 'Name call'], ['deal', 'Deal the cards']];
  const SPEEDS = [['fast', 'Fast'], ['normal', 'Normal'], ['slow', 'Dramatic']];
  function setPref(key, value) { prefs[key] = value; localStorage.setItem(PKEY, JSON.stringify(prefs)); $('pStyle').value = prefs.style; $('pSpeed').value = prefs.speed; }

  /* Commit a shuffle result, then animate it into the seats inside `where.root`.
     p tracks progress: { busy, skip, shown }. */
  async function reveal(cls, assignment, p, where) {
    cls.assignment = assignment;
    snapshot(cls, 'Random seating', true);
    save();
    p.busy = true; p.skip = false; p.shown = {};
    const pool = cls.students.map(s => s.name);
    const k = { fast: .45, normal: 1, slow: 2.2 }[prefs.speed] || 1;
    const el = seat => where.root.querySelector(`[data-seat="${seat}"]`);
    const put = (seat, name) => { const e = el(seat); if (e) { e.firstChild.textContent = name; e.firstChild.style.fontSize = U(nameScale(name || 'x').toFixed(3)); } return e; };
    const c = {
      cls, p, k, el, root: where.root, title: where.title, entries: shuffle(Object.entries(assignment)),
      wait: ms => p.skip ? Promise.resolve() : sleep(ms * k),
      rand: () => pick(pool),
      show(seat, name) { const e = put(seat, name); if (e) { e.classList.remove('empty'); e.classList.add('rolling'); } },
      clear(seat) { const e = put(seat, ''); if (e) { e.classList.add('empty'); e.classList.remove('rolling'); } },
      land(seat, sid) {
        const e = put(seat, studentName(cls, sid));
        if (e) { e.classList.remove('rolling', 'empty'); e.classList.add('landed'); }
        if (p.shown) p.shown[seat] = sid;
      },
    };
    const style = ANIMS[prefs.style] ? prefs.style : pick(Object.keys(ANIMS).filter(n => n !== reveal.last));
    reveal.last = style;
    await ANIMS[style](c);
    document.querySelectorAll('.floater').forEach(f => f.remove());
    if (where.title) where.title.textContent = cls.name;
    p.busy = false; p.shown = null;
  }
  async function presentShuffle() {
    const cls = cur(), p = pres;
    if (!p) return;
    if (p.busy) { p.skip = true; return; }
    if (!shuffleOn()) return;
    $('presentMsg').textContent = '';
    const r = randomPlan(cls);
    if (!r.ok) { $('presentMsg').textContent = 'Shuffle isn\'t available right now.'; return; }
    p.shown = {}; renderPresent();
    $('pShuffle').textContent = 'Skip';
    await reveal(cls, r.assignment, p, { root: $('presentStage'), title: $('presentTitle') });
    ui.randomBlank = false;
    $('pShuffle').textContent = 'Shuffle';
    if (pres === p) renderPresent();
  }
  for (const [id, key] of [['pStyle', 'style'], ['pSpeed', 'speed']]) {
    $(id).value = prefs[key];
    $(id).onchange = e => { setPref(key, e.target.value); e.target.blur(); };
  }
  $('btnPresent').onclick = () => openPresent(false);
  $('pExit').onclick = closePresent;
  $('pFlip').onclick = () => { if (pres && !pres.busy) { pres.flip = !pres.flip; renderPresent(); } };
  $('pShuffle').onclick = presentShuffle;
  $('pShufOn').onchange = e => {
    prefs.presentShuffle = e.target.checked; localStorage.setItem(PKEY, JSON.stringify(prefs));
    if (pres && pres.busy) pres.skip = true;
    syncShuffleToggle(); e.target.blur();
  };

  window.addEventListener('keydown', e => {
    if (pres) {
      if (e.key === 'Escape') closePresent();
      else if (e.key === ' ' || e.key.toLowerCase() === 's') { e.preventDefault(); presentShuffle(); }
      else if (e.key.toLowerCase() === 'f') $('pFlip').click();
      return;
    }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && !typing && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if ((e.ctrlKey || e.metaKey) && !typing && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (e.key === 'Escape' && ui.sel) { ui.sel = null; render(); }
  });
  document.addEventListener('fullscreenchange', () => { if (pres) renderPresent(); });
  window.addEventListener('resize', () => { if (pres) renderPresent(); else if (!(ui.rshuf && ui.rshuf.busy)) render(); });

  /* ---------------- main ---------------- */
  if (cur().students.length) ui.tab = 'seating';
  function render() {
    const cls = cur();
    moveNote.hidden = true;
    renderHeader();
    document.querySelector('.viewtoggle').style.visibility = ['seating', 'layout', 'random'].includes(ui.tab) ? '' : 'hidden';
    if (ui.tab === 'seating') renderSeating(cls);
    else if (ui.tab === 'layout') renderLayout(cls);
    else if (ui.tab === 'students') renderStudents(cls);
    else if (ui.tab === 'prefs') renderPrefs(cls);
    else if (ui.tab === 'random') renderRandom(cls);
    else if (ui.tab === 'history') renderHistory(cls);
    else renderPrint();
  }
  state.classes.forEach(prune);
  render();
})();
