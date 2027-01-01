// One stick on the left to fly and aim, one button on the right for each thing
// the ship can switch on. On computers: WASD, mouse, Space, Shift and E.
import { spriteURL } from './sprites.js';

const DEAD = 0.12;        // a resting thumb does nothing
const FLY = 0.42;         // inside this ring the ship only turns
const FULL = 0.9;

/** Where each button sits: [ring, degrees] going from the left of the big one to above it. */
const SLOTS = [[0, 0], [1, 0], [1, 45], [1, 90], [2, 45], [2, 70], [2, 95], [3, 60], [3, 80]];

/** The switches a ship has: its weapons by type, then shields, then engines. */
export function actionsFor(ship) {
  const byId = new Map();
  for (const c of ship.cells) if (c.bit.kind === 'laser') byId.set(c.id, c.bit);
  const out = [...byId].sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0))
    .map(([id, bit]) => ({ key: `fire:${id}`, id, kind: 'laser', label: bit.name, bit }));
  for (const [kind, key, label] of [['shield', 'shield', 'Shield'], ['propeller', 'boost', 'Boost']]) {
    const cell = ship.cells.find((c) => c.bit.kind === kind);
    if (cell) out.push({ key, kind, label, bit: cell.bit });
  }
  return out;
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
    if (thumb || e.clientX > surface.clientWidth / 2) return;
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
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => clear());
  addEventListener('orientationchange', () => clear());

  function clear() {
    keys.clear(); mouse.down = false;
    thumb = null; knob();
    fingers.clear(); paint();
  }

  return {
    enable(on) {
      enabled = on;
      clear();
      stick.hidden = !(on && touch);
      pad.hidden = !on;
    },
    /** Lays out the buttons for a freshly launched ship. */
    setShip(ship) {
      shields = false;
      buttons.clear();
      pad.replaceChildren(...actionsFor(ship).slice(0, SLOTS.length).map((action, i) => {
        const [ring, deg] = SLOTS[i];
        const node = document.createElement('div');
        node.className = `act${i ? '' : ' main'}`;
        node.dataset.key = action.key;
        node.setAttribute('role', 'button');
        node.setAttribute('aria-label', action.label);
        node.style.setProperty('--dx', Math.cos((deg * Math.PI) / 180).toFixed(3));
        node.style.setProperty('--dy', Math.sin((deg * Math.PI) / 180).toFixed(3));
        node.style.setProperty('--r', ring ? `var(--r${ring})` : '0px');
        const icon = document.createElement('img');
        icon.src = spriteURL(action.bit.sprite);
        icon.alt = '';
        const label = document.createElement('span');
        label.textContent = action.label;
        node.append(icon, label);
        buttons.set(action.key, { node, action });
        return node;
      }));
    },
    /** Greys out what has been shot off, and shows shield charge and boost fuel. */
    refresh(ship) {
      for (const { node, action } of buttons.values()) {
        const working = ship.cells.filter((c) => c.hp > 0 && (action.id ? c.id === action.id : c.bit.kind === action.kind));
        node.classList.toggle('dead', !working.length);
        let charge = 1;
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
      const arms = {};
      for (const { action } of buttons.values()) if (action.id && down.has(action.key)) arms[action.id] = true;
      return { mx, my, aim, fire, arms, shields, boost: down.has('boost') || keys.has('ShiftLeft') || keys.has('ShiftRight') };
    },
  };
}
