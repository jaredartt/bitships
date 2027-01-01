// One stick on the left to fly and aim, one button on the right for each thing
// the ship can switch on. On computers: WASD, mouse, Space, Shift and E.
import { spriteURL } from './sprites.js';

const DEAD = 0.12;        // a resting thumb does nothing
const FLY = 0.42;         // inside this ring the ship only turns
const FULL = 0.9;

const SWITCHED = ['laser', 'pulse', 'cloak'];     // one button for each type of these

/** The switches a ship has: weapons and gadgets by type, then shields, then engines. */
export function actionsFor(ship) {
  const byId = new Map();
  for (const c of ship.cells) if (SWITCHED.includes(c.bit.kind)) byId.set(c.id, c.bit);
  const out = [...byId].sort((a, b) => SWITCHED.indexOf(a[1].kind) - SWITCHED.indexOf(b[1].kind) || (a[1].order ?? 0) - (b[1].order ?? 0))
    .map(([id, bit]) => ({ key: `use:${id}`, id, kind: bit.kind, label: bit.name, bit }));
  for (const [kind, key, label] of [['shield', 'shield', 'Shield'], ['propeller', 'boost', 'Boost']]) {
    const cell = ship.cells.find((c) => c.bit.kind === kind);
    if (cell) out.push({ key, kind, label, bit: cell.bit });
  }
  return out;
}

/**
 * Places `count` round buttons of diameter `small` in arcs around a big one at
 * (cx, cy), closest first, keeping clear of `blocked` circles and the screen edges.
 */
export function arcLayout(count, { cx, cy, main, small, width, top, height, blocked = [] }) {
  const placed = [{ x: cx, y: cy, r: main / 2 }, ...blocked];
  const out = [];
  const r = small / 2;
  for (let ring = 0; ring < 9 && out.length < count; ring++) {
    const radius = main / 2 + r + 14 + ring * (small + 8);
    for (let deg = 0; deg <= 112 && out.length < count; deg += 2) {
      const x = cx - radius * Math.cos((deg * Math.PI) / 180), y = cy - radius * Math.sin((deg * Math.PI) / 180);
      if (x - r < 4 || x + r > width - 4 || y - r < top || y + r > height - 4) continue;
      if (placed.some((p) => Math.hypot(x - p.x, y - p.y) < r + p.r + 6)) continue;
      placed.push({ x, y, r });
      out.push({ x, y });
    }
  }
  return out;
}

/**
 * Keeps the buttons full size unless so many of them would not fit. `soft`
 * blocked circles are only given up on screens too small to respect them.
 */
export function fitButtons(count, opts) {
  const firm = (opts.blocked || []).filter((b) => !b.soft);
  for (const blocked of [opts.blocked, firm]) {
    for (let small = opts.small; small >= 46; small -= 4) {
      const spots = arcLayout(count, { ...opts, blocked, small });
      if (spots.length >= count) return { small, spots };
    }
  }
  return { small: 46, spots: arcLayout(count, { ...opts, blocked: firm, small: 46 }) };
}

export function createInput(surface, stick, pad) {
  const keys = new Set();
  const mouse = { x: 0, y: 0, down: false, used: false };
  const fingers = new Map();     // pointer id -> key of the button under it
  const buttons = new Map();     // key -> { node, action }
  const touch = matchMedia('(pointer: coarse)').matches;
  let thumb = null;              // { id, x, y } on the stick
  let shields = false;
  let enabled = false;

  // ---------- stick: it never moves, only the knob does ----------
  const knob = () => {
    const r = stick.clientWidth / 2;
    stick.firstElementChild.style.transform = thumb ? `translate(${thumb.x * r}px, ${thumb.y * r}px)` : '';
  };

  function track(e) {
    const box = stick.getBoundingClientRect();
    let x = (e.clientX - box.left - box.width / 2) / (box.width / 2);
    let y = (e.clientY - box.top - box.height / 2) / (box.height / 2);
    const d = Math.hypot(x, y);
    if (d > 1) { x /= d; y /= d; }
    thumb.x = x; thumb.y = y;
    knob();
  }

  surface.addEventListener('pointerdown', (e) => {
    if (!enabled) return;
    e.preventDefault();
    if (e.pointerType === 'mouse') { mouse.down = true; mouse.used = true; return; }
    if (e.clientX > surface.clientWidth / 2) return;
    // The newest finger always takes the stick, so it can never stay stuck.
    thumb = { id: e.pointerId, x: 0, y: 0 };
    surface.setPointerCapture(e.pointerId);
    stick.hidden = false;
    track(e);
  });
  surface.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') { mouse.x = e.clientX; mouse.y = e.clientY; mouse.used = true; return; }
    if (thumb?.id === e.pointerId) track(e);
  });
  const release = (e) => {
    if (e.pointerType === 'mouse') { mouse.down = false; return; }
    if (thumb?.id === e.pointerId) { thumb = null; knob(); }
  };
  surface.addEventListener('pointerup', release);
  surface.addEventListener('pointercancel', release);

  // ---------- buttons: hold to fire, and a thumb can slide between them ----------
  const held = () => new Set(fingers.values());
  const paint = () => {
    const down = held();
    for (const [key, { node }] of buttons) node.classList.toggle('on', key === 'shield' ? shields : down.has(key));
  };
  const under = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest('.act')?.dataset.key ?? null;
  function press(id, key) {
    if (fingers.get(id) === key) return;
    if (key === 'shield') shields = !shields;
    fingers.set(id, key);
    paint();
  }
  const lift = (e) => { if (fingers.delete(e.pointerId)) paint(); };

  pad.addEventListener('pointerdown', (e) => {
    const key = under(e);
    if (!enabled || !key) return;
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    press(e.pointerId, key);
  });
  pad.addEventListener('pointermove', (e) => { if (fingers.has(e.pointerId)) press(e.pointerId, under(e)); });
  pad.addEventListener('pointerup', lift);
  pad.addEventListener('pointercancel', lift);

  // ---------- keyboard ----------
  addEventListener('keydown', (e) => {
    if (!enabled) return;
    keys.add(e.code);
    if (e.code === 'KeyE' && !e.repeat) { shields = !shields; paint(); }
    if (/^Digit[1-9]$/.test(e.code) && !e.repeat) { shields = [...buttons.keys()][e.code.slice(5) - 1] === 'shield' ? !shields : shields; paint(); }
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => clear());
  addEventListener('pagehide', () => clear());
  addEventListener('orientationchange', () => clear());
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });

  function lettingGo() {
    thumb = null; knob();
    fingers.clear(); paint();
  }
  function clear() {
    keys.clear(); mouse.down = false;
    lettingGo();
  }

  // Phones sometimes never say that a finger was lifted (system gestures,
  // notifications, calls), which left the stick pushed to one side.
  addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && e.isPrimary) lettingGo(); }, true);
  addEventListener('pointerup', (e) => { release(e); lift(e); });
  addEventListener('pointercancel', (e) => { release(e); lift(e); });
  surface.addEventListener('lostpointercapture', release);
  for (const type of ['touchend', 'touchcancel']) {
    addEventListener(type, (e) => { if (!e.touches.length) lettingGo(); }, { passive: true });
  }

  /** Puts the buttons where the thumb reaches them on this screen. */
  function layout() {
    if (pad.hidden) return;
    const [big, ...rest] = [...pad.children];
    if (!big) return;
    const box = pad.getBoundingClientRect();
    const main = box.width, cx = box.left + main / 2, cy = box.top + main / 2;
    big.style.left = big.style.top = '0px';
    if (!rest.length) return;
    rest.forEach((node) => { node.style.width = node.style.height = ''; });
    const full = rest[0].offsetWidth;
    const s = stick.getBoundingClientRect();
    // Your own ship sits in the middle of the screen: never cover it.
    const blocked = [{ x: innerWidth / 2, y: innerHeight / 2, r: 58, soft: true }];
    if (s.width) blocked.push({ x: s.left + s.width / 2, y: s.top + s.height / 2, r: s.width / 2 + 4 });
    const { small, spots } = fitButtons(rest.length, { cx, cy, main, small: full, width: innerWidth, height: innerHeight, top: 60, blocked });
    rest.forEach((node, i) => {
      const p = spots[i] || { x: cx, y: cy - (i + 2) * small };
      node.style.width = node.style.height = `${small}px`;
      node.style.left = `${p.x - box.left - small / 2}px`;
      node.style.top = `${p.y - box.top - small / 2}px`;
    });
  }
  addEventListener('resize', () => requestAnimationFrame(layout));
  addEventListener('orientationchange', () => setTimeout(layout, 320));

  return {
    enable(on) {
      enabled = on;
      clear();
      stick.hidden = !(on && touch);
      pad.hidden = !on;
      layout();
    },
    /** Builds the buttons for a freshly launched ship. */
    setShip(ship) {
      shields = false;
      buttons.clear();
      pad.replaceChildren(...actionsFor(ship).map((action, i) => {
        const node = document.createElement('div');
        node.className = `act${i ? '' : ' main'}`;
        node.dataset.key = action.key;
        node.setAttribute('role', 'button');
        node.setAttribute('aria-label', action.label);
        const icon = document.createElement('img');
        icon.src = spriteURL(action.bit.sprite);
        icon.alt = '';
        const label = document.createElement('span');
        label.textContent = action.label;
        node.append(icon, label);
        buttons.set(action.key, { node, action });
        return node;
      }));
      layout();
    },
    /** Greys out what has been shot off, and shows shield charge and boost fuel. */
    refresh(ship) {
      for (const { node, action } of buttons.values()) {
        const working = ship.cells.filter((c) => c.hp > 0 && (action.id ? c.id === action.id : c.bit.kind === action.kind));
        node.classList.toggle('dead', !working.length);
        let charge = 1;
        // Slow weapons and gadgets show how long until they are ready again.
        if (action.id && (action.bit.cooldown || 0) >= 0.8) charge = Math.max(0, ...working.map((c) => 1 - Math.max(0, c.cool) / c.bit.cooldown));
        node.classList.toggle('stunned', ship.stun > 0);
        if (action.kind === 'propeller') charge = ship.fuel;
        if (action.kind === 'shield') charge = working.reduce((s, c) => s + c.shield / c.bit.shield, 0) / (working.length || 1);
        node.style.setProperty('--charge', charge.toFixed(2));
      }
    },
    /** shipScreen: where the player's ship is on screen, for mouse aiming. */
    read(shipScreen) {
      const key = (...c) => (c.some((k) => keys.has(k)) ? 1 : 0);
      let mx = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft');
      let my = key('KeyS', 'ArrowDown') - key('KeyW', 'ArrowUp');
      const len = Math.hypot(mx, my);
      if (len > 1) { mx /= len; my /= len; }
      let aim = null, fire = keys.has('Space');
      if (thumb) {
        const d = Math.hypot(thumb.x, thumb.y);
        mx = my = 0;
        if (d > DEAD) {
          aim = Math.atan2(thumb.x, -thumb.y);
          const push = Math.min(1, Math.max(0, (d - FLY) / (FULL - FLY)));
          mx = (thumb.x / d) * push;
          my = (thumb.y / d) * push;
        }
      } else if (mouse.used && shipScreen) {
        aim = Math.atan2(mouse.x - shipScreen[0], -(mouse.y - shipScreen[1]));
        fire ||= mouse.down;
      }
      const down = held();
      [...buttons.keys()].forEach((k, i) => { if (keys.has(`Digit${i + 1}`)) down.add(k); });
      const arms = {};
      for (const { action } of buttons.values()) if (action.id && down.has(action.key)) arms[action.id] = true;
      return { mx, my, aim, fire, arms, shields, boost: down.has('boost') || keys.has('ShiftLeft') || keys.has('ShiftRight') };
    },
  };
}
