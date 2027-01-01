// Draws the arena: background, ships, shots, effects, minimap.
import { TILE, GRID } from './ship.js';
import { makeCanvas, drawRotated } from './sprites.js';
import { cellWorld } from './world.js';

const SHIP_PX = GRID * TILE + 2;   // +2 leaves room for the outline

export function createRenderer(canvas, sprites, settings) {
  const g = canvas.getContext('2d');
  const particles = [];
  const texts = [];
  const cache = new WeakMap();
  const cam = { x: 0, y: 0, zoom: 2, shake: 0 };
  let W = 0, H = 0, dpr = 1;
  // Glows and white outlines vanish on a light arena, so adapt to its colour.
  const n = parseInt(settings.background.slice(1), 16);
  const light = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 150;
  const glow = light ? 'source-over' : 'lighter';

  // Stars live in a repeating square so the field never runs out.
  const STAR_FIELD = 512;
  const stars = [0.25, 0.5, 0.75].map((depth, i) => ({
    depth,
    list: Array.from({ length: [60, 36, 18][i] }, () => ({
      x: Math.random() * STAR_FIELD, y: Math.random() * STAR_FIELD,
      s: i === 2 && Math.random() < 0.25 ? 3 : i > 0 ? 2 : 1, a: 0.25 + Math.random() * 0.5,
    })),
  }));

  function resize() {
    dpr = Math.min(3, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }

  /** One canvas per ship, redrawn only when its look changes (no tile seams). */
  function shipImage(ship) {
    let entry = cache.get(ship);
    if (entry && entry.version === ship.version) return entry.canvas;
    if (!entry) { entry = { canvas: makeCanvas(SHIP_PX, SHIP_PX), raw: makeCanvas(SHIP_PX, SHIP_PX) }; cache.set(ship, entry); }
    const raw = entry.raw.getContext('2d');
    raw.imageSmoothingEnabled = false;
    raw.clearRect(0, 0, SHIP_PX, SHIP_PX);
    for (const c of ship.cells) {
      const x = c.x * TILE + 1, y = c.y * TILE + 1;
      drawRotated(raw, sprites[c.id], x, y, TILE, c.rot);
      const damage = 1 - c.hp / c.maxHp;
      raw.globalCompositeOperation = 'source-atop';
      if (damage > 0.05) {
        // Cracks: more dark pixels the more hurt the bit is.
        raw.fillStyle = 'rgba(5,5,15,0.75)';
        const n = Math.ceil(damage * 14);
        for (let i = 0; i < n; i++) raw.fillRect(x + ((i * 5 + c.x) % 8), y + ((i * 3 + i * i + c.y) % 8), 1, 1);
      }
      if (c.flash > 0) { raw.fillStyle = 'rgba(255,255,255,0.8)'; raw.fillRect(x, y, TILE, TILE); }
      raw.globalCompositeOperation = 'source-over';
    }
    const out = entry.canvas.getContext('2d');
    out.clearRect(0, 0, SHIP_PX, SHIP_PX);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) out.drawImage(entry.raw, dx, dy);
    out.globalCompositeOperation = 'source-in';
    out.fillStyle = ship.isPlayer ? (light ? '#12141a' : '#ffffff') : '#5a1030';
    out.fillRect(0, 0, SHIP_PX, SHIP_PX);
    out.globalCompositeOperation = 'source-over';
    out.drawImage(entry.raw, 0, 0);
    entry.version = ship.version;
    return entry.canvas;
  }

  function drawShip(world, ship) {
    const img = shipImage(ship);
    g.save();
    g.translate(ship.x, ship.y);
    g.rotate(ship.angle);
    if (ship.invuln > 0) g.globalAlpha = 0.7 + 0.25 * Math.sin(world.time * 16);
    const o = (GRID / 2) * TILE;
    const offX = -o - 1 - (ship.cx), offY = -o - 1 - (ship.cy);
    g.drawImage(img, offX, offY);
    g.restore();
  }

  function drawShields(world, ship) {
    for (const c of ship.cells) {
      if (c.bit.kind !== 'shield' || c.shieldDown || c.shield <= 0) continue;
      const p = cellWorld(ship, c);
      const r = c.bit.radius || 16;
      const power = c.shield / c.bit.shield;
      const hit = c.shieldHit > 0;
      g.fillStyle = c.bit.fx;
      g.globalAlpha = hit ? 0.28 : 0.05 + power * 0.05;
      g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.fill();
      g.globalAlpha = hit ? 1 : 0.25 + power * 0.5;
      const n = Math.round(r * 1.6);
      for (let i = 0; i < n; i++) {
        if (i % 3 === 2) continue;
        const a = (i / n) * Math.PI * 2 + world.time * 0.9;
        g.fillRect(Math.round(p.x + Math.cos(a) * r - 0.5), Math.round(p.y + Math.sin(a) * r - 0.5), 1, 1);
      }
      g.globalAlpha = 1;
    }
  }

  function spawn(x, y, n, color, speed, life, size = 1.5) {
    for (let i = 0; i < n && particles.length < 600; i++) {
      const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7);
      const t = life * (0.5 + Math.random() * 0.5);
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: t, max: t, color, size });
    }
  }

  function thrusters(world, dt) {
    for (const ship of world.ships) {
      if (Math.abs(ship.x - cam.x) > 400 || Math.abs(ship.y - cam.y) > 500) continue;
      for (const c of ship.cells) {
        if (c.bit.kind !== 'propeller' || c.throttle < 0.15 || Math.random() > c.throttle * dt * 45) continue;
        const p = cellWorld(ship, c);
        const a = ship.angle + (c.rot * Math.PI) / 2;
        const dx = Math.sin(a), dy = -Math.cos(a);
        const t = 0.18 + Math.random() * 0.22;
        particles.push({
          x: p.x + dx * 4 + (Math.random() - 0.5) * 3, y: p.y + dy * 4 + (Math.random() - 0.5) * 3,
          vx: dx * 55 + ship.vx * 0.5, vy: dy * 55 + ship.vy * 0.5,
          life: t, max: t, color: c.bit.fx, size: c.bit.thrust > 500 ? 2.6 : 1.8,
        });
      }
    }
  }

  function handle(event, player) {
    const near = Math.abs(event.x - cam.x) < 300 && Math.abs(event.y - cam.y) < 400;
    if (event.type === 'hit') {
      if (near) spawn(event.x, event.y, 3, event.color || '#fff', 60, 0.3);
      if (event.ship === player) cam.shake = Math.min(5, cam.shake + 1.2);
    } else if (event.type === 'shield') {
      if (near) spawn(event.x, event.y, 4, event.color, 70, 0.3);
    } else if (event.type === 'break') {
      if (near) { spawn(event.x, event.y, 12, event.color || '#fff', 80, 0.5, 2); spawn(event.x, event.y, 6, '#ffd23f', 50, 0.4); }
    } else if (event.type === 'death') {
      spawn(event.x, event.y, 45, '#ffd23f', 120, 0.8, 2.5);
      spawn(event.x, event.y, 35, '#ff3b5c', 90, 1.0, 2);
      spawn(event.x, event.y, 20, '#ffffff', 160, 0.4);
      if (near) cam.shake = Math.min(8, cam.shake + 4);
      if (event.killer === player && event.ship !== player) {
        texts.push({ x: event.x, y: event.y, life: 1.8, text: `+${event.reward} COIN${event.reward === 1 ? '' : 'S'}` });
      }
    }
  }

  function background(world) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = settings.background;
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (const layer of stars) {
      const ox = -cam.x * layer.depth * cam.zoom, oy = -cam.y * layer.depth * cam.zoom;
      const tile = STAR_FIELD * dpr;
      g.fillStyle = settings.starColor;
      for (const st of layer.list) {
        g.globalAlpha = st.a * (0.4 + layer.depth * 0.6);
        const sx = (((st.x * dpr + ox * dpr) % tile) + tile) % tile;
        const sy = (((st.y * dpr + oy * dpr) % tile) + tile) % tile;
        const size = Math.max(1, Math.round(st.s * dpr * 0.8));
        for (let x = sx; x < canvas.width; x += tile) for (let y = sy; y < canvas.height; y += tile) g.fillRect(x | 0, y | 0, size, size);
      }
    }
    g.globalAlpha = 1;
  }

  function arena(world) {
    const halfW = W / 2 / cam.zoom, halfH = H / 2 / cam.zoom;
    const step = 64;
    g.fillStyle = settings.starColor;
    g.globalAlpha = 0.16;
    const x0 = Math.max(0, Math.floor((cam.x - halfW) / step) * step);
    const y0 = Math.max(0, Math.floor((cam.y - halfH) / step) * step);
    for (let x = x0; x <= Math.min(world.size, cam.x + halfW); x += step) {
      for (let y = y0; y <= Math.min(world.size, cam.y + halfH); y += step) {
        g.fillRect(x - 2, y, 5, 1); g.fillRect(x, y - 2, 1, 5);
      }
    }
    g.globalAlpha = 1;
    g.strokeStyle = '#ff3b5c';
    g.lineWidth = 3;
    g.strokeRect(-1.5, -1.5, world.size + 3, world.size + 3);
    g.globalAlpha = 0.25;
    g.lineWidth = 10;
    g.strokeRect(-7, -7, world.size + 14, world.size + 14);
    g.globalAlpha = 1;
  }

  function draw(world, player, dt) {
    const target = player || world.ships[0];
    if (target) {
      const k = 1 - Math.exp(-dt * 8);
      cam.x += (target.x - cam.x) * k;
      cam.y += (target.y - cam.y) * k;
    }
    // Bigger ships see a bit more of the arena.
    const view = 250 + Math.max(0, (player?.radius || 20) - 20) * 2.5;
    const want = Math.max(1, Math.min(W, H) / view);
    cam.zoom += (want - cam.zoom) * (1 - Math.exp(-dt * 3));
    cam.shake *= Math.exp(-dt * 9);

    background(world);
    const s = cam.zoom * dpr;
    const sx = (Math.random() - 0.5) * cam.shake, sy = (Math.random() - 0.5) * cam.shake;
    g.setTransform(s, 0, 0, s,
      Math.round(canvas.width / 2 - (cam.x + sx) * s), Math.round(canvas.height / 2 - (cam.y + sy) * s));
    g.imageSmoothingEnabled = false;
    arena(world);

    for (const d of world.debris) {
      g.save();
      g.globalAlpha = Math.min(1, d.life);
      g.translate(d.x, d.y);
      g.rotate(d.angle);
      g.drawImage(sprites[d.id], -TILE / 2, -TILE / 2);
      g.restore();
    }

    thrusters(world, dt);
    const visible = world.ships.filter((sh) =>
      Math.abs(sh.x - cam.x) < W / 2 / cam.zoom + sh.reach && Math.abs(sh.y - cam.y) < H / 2 / cam.zoom + sh.reach);

    g.globalCompositeOperation = glow;
    const alive = [];
    for (const p of particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94;
      g.globalAlpha = p.life / p.max;
      g.fillStyle = p.color;
      g.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      alive.push(p);
    }
    particles.length = 0;
    particles.push(...alive);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';

    for (const ship of visible) drawShip(world, ship);
    for (const ship of visible) drawShields(world, ship);

    g.globalCompositeOperation = glow;
    for (const shot of world.shots) {
      const len = shot.big ? 9 : 6, wid = shot.big ? 3.2 : 1.8;
      g.save();
      g.translate(shot.x, shot.y);
      g.rotate(Math.atan2(shot.vy, shot.vx));
      g.fillStyle = shot.color;
      g.globalAlpha = 0.35; g.fillRect(-len, -wid, len + 2, wid * 2);
      g.globalAlpha = 1; g.fillRect(-len * 0.7, -wid / 2, len, wid);
      g.fillStyle = '#fff'; g.fillRect(-1, -wid / 4, 3, wid / 2);
      g.restore();
    }
    g.globalCompositeOperation = 'source-over';

    // Labels are drawn in screen space so the text stays crisp.
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const toScreen = (x, y) => [(x - cam.x) * cam.zoom + W / 2, (y - cam.y) * cam.zoom + H / 2];
    g.textAlign = 'center';
    g.font = '11px Lexend, system-ui, sans-serif';
    for (const ship of visible) {
      const [x, y] = toScreen(ship.x, ship.y);
      const top = y - ship.radius * cam.zoom - 6;
      if (ship !== player) {
        g.fillStyle = light ? '#fff' : '#000a'; g.fillText(`${ship.name} · ${ship.cells.length}`, x + 1, top + 1);
        g.fillStyle = light ? '#8a1030' : '#ffd7de'; g.fillText(`${ship.name} · ${ship.cells.length}`, x, top);
      }
      const hp = Math.max(0, ship.core.hp / ship.core.maxHp);
      if (hp < 1 || ship === player) {
        const bw = 30, by = y + ship.radius * cam.zoom + 6;
        g.fillStyle = '#000a'; g.fillRect(x - bw / 2 - 1, by - 1, bw + 2, 5);
        g.fillStyle = hp > 0.5 ? '#54f29a' : hp > 0.25 ? '#ffd23f' : '#ff3b5c';
        g.fillRect(x - bw / 2, by, bw * hp, 3);
      }
    }
    g.font = '12px "Press Start 2P", monospace';
    for (let i = texts.length - 1; i >= 0; i--) {
      const t = texts[i];
      t.life -= dt; t.y -= dt * 14;
      if (t.life <= 0) { texts.splice(i, 1); continue; }
      const [x, y] = toScreen(t.x, t.y);
      g.globalAlpha = Math.min(1, t.life);
      g.fillStyle = '#000'; g.fillText(t.text, x + 2, y + 2);
      g.fillStyle = '#ffd23f'; g.fillText(t.text, x, y);
      g.globalAlpha = 1;
    }
    return { toScreen };
  }

  function minimap(target, world, player) {
    const m = target.getContext('2d');
    const size = target.width;
    m.clearRect(0, 0, size, size);
    for (const ship of world.ships) {
      const me = ship === player;
      const d = me ? 6 : ship.startCount > 16 ? 4 : 2;
      m.fillStyle = me ? '#12141a' : '#ff5c7a';
      m.fillRect((ship.x / world.size) * size - d / 2, (ship.y / world.size) * size - d / 2, d, d);
    }
  }

  function reset(x, y) {
    particles.length = 0; texts.length = 0;
    cam.x = x; cam.y = y; cam.shake = 0;
  }

  resize();
  return { resize, draw, handle, minimap, reset, cam };
}
