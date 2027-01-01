// Twin sticks on touch screens; WASD + mouse on computers.
export function createInput(surface, sticks) {
  const keys = new Set();
  const pointers = { move: null, aim: null };
  const mouse = { x: 0, y: 0, down: false, used: false };
  const RADIUS = 48;
  let enabled = false;

  const show = (side, p) => {
    const el = sticks[side];
    el.hidden = !p;
    if (!p) return;
    el.style.left = `${p.ox}px`;
    el.style.top = `${p.oy}px`;
    el.firstElementChild.style.transform = `translate(${p.x * RADIUS}px, ${p.y * RADIUS}px)`;
  };

  surface.addEventListener('pointerdown', (e) => {
    if (!enabled) return;
    e.preventDefault();
    if (e.pointerType === 'mouse') { mouse.down = true; mouse.used = true; return; }
    const side = e.clientX < surface.clientWidth / 2 ? 'move' : 'aim';
    if (pointers[side]) return;
    pointers[side] = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 };
    surface.setPointerCapture(e.pointerId);
    show(side, pointers[side]);
  });

  surface.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') { mouse.x = e.clientX; mouse.y = e.clientY; mouse.used = true; return; }
    for (const side of ['move', 'aim']) {
      const p = pointers[side];
      if (!p || p.id !== e.pointerId) continue;
      let dx = (e.clientX - p.ox) / RADIUS, dy = (e.clientY - p.oy) / RADIUS;
      const d = Math.hypot(dx, dy);
      if (d > 1) {
        // Drag the base along so reversing direction is instant.
        p.ox += (dx / d) * (d - 1) * RADIUS;
        p.oy += (dy / d) * (d - 1) * RADIUS;
        dx /= d; dy /= d;
      }
      p.x = dx; p.y = dy;
      show(side, p);
    }
  });

  const release = (e) => {
    if (e.pointerType === 'mouse') { mouse.down = false; return; }
    for (const side of ['move', 'aim']) {
      if (pointers[side]?.id === e.pointerId) { pointers[side] = null; show(side, null); }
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
    show('move', null); show('aim', null);
  }

  return {
    enable(on) { enabled = on; clear(); },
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
