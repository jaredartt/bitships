// Twin sticks on touch screens; WASD + mouse on computers.
export function createInput(surface, sticks) {
  const keys = new Set();
  const pointers = { move: null, aim: null };
  const mouse = { x: 0, y: 0, down: false, used: false };
  const RADIUS = 48;
  const DEAD = 0.12;             // a resting thumb does not drift
  const touch = matchMedia('(pointer: coarse)').matches;
  let enabled = false;

  // The sticks never move: CSS places them, and we only move the knobs.
  const knob = (side) => {
    const p = pointers[side];
    sticks[side].firstElementChild.style.transform = p ? `translate(${p.x * RADIUS}px, ${p.y * RADIUS}px)` : '';
  };
  const reveal = (on) => { sticks.move.hidden = sticks.aim.hidden = !on; };

  function track(side, e) {
    const p = pointers[side];
    const box = sticks[side].getBoundingClientRect();
    let x = (e.clientX - box.left - box.width / 2) / RADIUS, y = (e.clientY - box.top - box.height / 2) / RADIUS;
    const d = Math.hypot(x, y);
    if (d > 1) { x /= d; y /= d; } else if (d < DEAD) { x = 0; y = 0; }
    p.x = x; p.y = y;
    knob(side);
  }

  surface.addEventListener('pointerdown', (e) => {
    if (!enabled) return;
    e.preventDefault();
    if (e.pointerType === 'mouse') { mouse.down = true; mouse.used = true; return; }
    const side = e.clientX < surface.clientWidth / 2 ? 'move' : 'aim';
    if (pointers[side]) return;
    pointers[side] = { id: e.pointerId, x: 0, y: 0 };
    surface.setPointerCapture(e.pointerId);
    reveal(true);
    track(side, e);
  });

  surface.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') { mouse.x = e.clientX; mouse.y = e.clientY; mouse.used = true; return; }
    for (const side of ['move', 'aim']) if (pointers[side]?.id === e.pointerId) track(side, e);
  });

  const release = (e) => {
    if (e.pointerType === 'mouse') { mouse.down = false; return; }
    for (const side of ['move', 'aim']) {
      if (pointers[side]?.id === e.pointerId) { pointers[side] = null; knob(side); }
    }
  };
  surface.addEventListener('pointerup', release);
  surface.addEventListener('pointercancel', release);
  surface.addEventListener('contextmenu', (e) => e.preventDefault());

  addEventListener('keydown', (e) => { if (enabled) { keys.add(e.code); if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault(); } });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); mouse.down = false; });

  function clear() {
    keys.clear(); mouse.down = false;
    pointers.move = pointers.aim = null;
    knob('move'); knob('aim');
  }

  return {
    enable(on) { enabled = on; clear(); reveal(on && touch); },
    /** shipScreen: where the player's ship is on screen, for mouse aiming. */
    read(shipScreen) {
      const key = (...c) => (c.some((k) => keys.has(k)) ? 1 : 0);
      let mx = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft');
      let my = key('KeyS', 'ArrowDown') - key('KeyW', 'ArrowUp');
      const len = Math.hypot(mx, my);
      if (len > 1) { mx /= len; my /= len; }
      let aim = null, fire = false;
      if (pointers.move) { mx = pointers.move.x; my = pointers.move.y; }
      if (pointers.aim) {
        const { x, y } = pointers.aim;
        if (Math.hypot(x, y) > 0.25) { aim = Math.atan2(x, -y); fire = true; }
      } else if (mouse.used && shipScreen) {
        aim = Math.atan2(mouse.x - shipScreen[0], -(mouse.y - shipScreen[1]));
        fire = mouse.down;
      }
      if (keys.has('Space')) fire = true;
      return { mx, my, aim, fire };
    },
  };
}
