// Draws the arena: background, ships, shots, effects, minimap.
import { TILE, GRID } from './ship.js';
import { makeCanvas } from './sprites.js';
import { FLASH, cellWorld } from './world.js';

const SHIP_PX = GRID * TILE + 2;   // +2 leaves room for the outline

export function createRenderer(canvas, sprites, settings) {
  const g = canvas.getContext('2d');
  const particles = [];
  const texts = [];
  const cache = new WeakMap();
  const chunkCache = new WeakMap();
  const crumbs = [];           // single pixels knocked off
  const rgb = new Map();
  const toRgb = (hex) => {
    let v = rgb.get(hex);
    if (!v) { const k = parseInt(hex.slice(1), 16); rgb.set(hex, (v = [k >> 16, (k >> 8) & 255, k & 255])); }
    return v;
  };
  const cam = { x: 0, y: 0, zoom: 2, trauma: 0, time: 0 };

  // Camera shake after Squirrel Eiserloh's GDC talk "Juicing Your Cameras With
  // Math": hits add trauma (0..1), trauma fades in a straight line, and the
  // shake is trauma squared moved by smooth noise, in position and rotation.
  const SHAKE_PX = 16, SHAKE_ANGLE = 0.06;
  const noise = (seed, t) => {
    const at = (i) => { const v = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
    const i = Math.floor(t), f = t - i;
    return at(i) + (at(i + 1) - at(i)) * f * f * (3 - 2 * f);
  };
  const addTrauma = (amount) => { cam.trauma = Math.min(1, cam.trauma + amount); };
  /** Bigger final damage against weaker resistance shakes harder. */
  const traumaFor = (event) => 0.18 + 0.9 * Math.min(1, event.impact) + (event.crit ? 0.15 : 0);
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
    if (!entry) { entry = { canvas: makeCanvas(SHIP_PX, SHIP_PX) }; cache.set(ship, entry); }
    const out = entry.canvas.getContext('2d');
    const img = out.createImageData(SHIP_PX, SHIP_PX);
    const d = img.data;
    const put = (i, [r, g2, b]) => { d[i * 4] = r; d[i * 4 + 1] = g2; d[i * 4 + 2] = b; d[i * 4 + 3] = 255; };
    const drawn = new Uint8Array(SHIP_PX * SHIP_PX);   // pixels of the intact art
    const alive = [];
    for (const c of ship.cells) {
      for (let k = 0; k < TILE * TILE; k++) {
        if (!c.art.solid[k]) continue;
        const i = (c.y * TILE + 1 + Math.floor(k / TILE)) * SHIP_PX + c.x * TILE + 1 + (k % TILE);
        drawn[i] = 1;
        if (!c.px[k] || !c.art.color[k]) continue;
        let color = toRgb(c.art.color[k]);
        if (c.hp <= 0) {           // switched off: dull grey pixels
          const grey = (color[0] * 0.3 + color[1] * 0.5 + color[2] * 0.2) * 0.55 + 18;
          color = [grey, grey, grey + 6];
        }
        const x = k % TILE, y = Math.floor(k / TILE);
        const wound = c.left < c.art.total && [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]
          .some(([a, b]) => a >= 0 && b >= 0 && a < TILE && b < TILE && c.art.solid[b * TILE + a] && !c.px[b * TILE + a]);
        // Fresh wounds glow hot, old ones stay scorched.
        if (wound) {
          const heat = (c.flash / FLASH) ** 2;        // eases out
          const burnt = [color[0] * 0.5, color[1] * 0.4, color[2] * 0.4];
          color = burnt.map((v, n) => v + ([255, 176, 66][n] - v) * heat);
        }
        put(i, color);
        alive.push(i);
      }
    }
    // Outline the outer silhouette only, so holes show space through them.
    const edge = toRgb(ship.isPlayer ? (light ? '#12141a' : '#ffffff') : '#5a1030');
    for (const i of alive) {
      for (const j of [i - 1, i + 1, i - SHIP_PX, i + SHIP_PX]) if (!drawn[j] && !d[j * 4 + 3]) put(j, edge);
    }
    out.putImageData(img, 0, 0);
    entry.version = ship.version;
    return entry.canvas;
  }

  function chunkImage(chunk) {
    let c = chunkCache.get(chunk);
    if (c) return c;
    const r = Math.ceil(Math.max(...chunk.pixels.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))) + 1;
    c = makeCanvas(r * 2, r * 2);
    const cg = c.getContext('2d');
    for (const p of chunk.pixels) { cg.fillStyle = p.color; cg.fillRect(Math.round(p.x + r - 0.5), Math.round(p.y + r - 0.5), 1, 1); }
    chunkCache.set(chunk, c);
    return c;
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
      if (c.bit.kind !== 'shield' || c.hp <= 0 || c.shieldDown || c.shield <= 0) continue;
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
      if (event.ship === player) addTrauma(traumaFor(event));
      if (event.crit && near && (event.ship === player || event.attacker === player)) {
        texts.push({ x: event.x, y: event.y - 8, life: 0.8, text: 'CRITICAL HIT!' });
      }
    } else if (event.type === 'carve') {
      if (!near) return;
      // Knocked-off pixels spray back towards where the blow came from.
      for (const p of event.pixels) {
        if (!p.color || crumbs.length > 700) continue;
        const kick = 0.06 + Math.random() * 0.16;
        crumbs.push({
          x: p.x, y: p.y, color: p.color, life: 0.6 + Math.random() * 0.9,
          vx: event.ship.vx * 0.5 - event.vx * kick + (Math.random() - 0.5) * 55,
          vy: event.ship.vy * 0.5 - event.vy * kick + (Math.random() - 0.5) * 55,
        });
      }
    } else if (event.type === 'shield') {
      if (near) spawn(event.x, event.y, 4, event.color, 70, 0.3);
      if (event.ship === player) addTrauma(traumaFor(event));
    } else if (event.type === 'break') {
      if (near) { spawn(event.x, event.y, 12, event.color || '#fff', 80, 0.5, 2); spawn(event.x, event.y, 6, '#ffd23f', 50, 0.4); }
    } else if (event.type === 'death') {
      spawn(event.x, event.y, 45, '#ffd23f', 120, 0.8, 2.5);
      spawn(event.x, event.y, 35, '#ff3b5c', 90, 1.0, 2);
      spawn(event.x, event.y, 20, '#ffffff', 160, 0.4);
      if (near) addTrauma(0.35);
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
    cam.time += dt;
    cam.trauma = Math.max(0, cam.trauma - dt * 1.5);
    const shake = cam.trauma * cam.trauma * (settings.shake ?? 1);
    const t = cam.time * 22;

    background(world);
    const s = cam.zoom * dpr;
    const ox = SHAKE_PX * dpr * shake * noise(1, t), oy = SHAKE_PX * dpr * shake * noise(2, t);
    g.setTransform(1, 0, 0, 1, canvas.width / 2 + ox, canvas.height / 2 + oy);
    g.rotate(SHAKE_ANGLE * shake * noise(3, t));
    g.translate(Math.round(-cam.x * s), Math.round(-cam.y * s));
    g.scale(s, s);
    g.imageSmoothingEnabled = false;
    arena(world);

    for (const d of world.debris) {
      const img = chunkImage(d);
      g.save();
      g.globalAlpha = Math.min(1, d.life);
      g.translate(d.x, d.y);
      g.rotate(d.angle);
      g.drawImage(img, -img.width / 2, -img.height / 2);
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

    for (let i = crumbs.length - 1; i >= 0; i--) {
      const p = crumbs[i];
      p.life -= dt;
      if (p.life <= 0) { crumbs.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.97; p.vy *= 0.97;
      g.globalAlpha = Math.min(1, p.life * 2);
      g.fillStyle = p.color;
      g.fillRect(p.x - 0.5, p.y - 0.5, 1, 1);
    }
    g.globalAlpha = 1;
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
    particles.length = 0; texts.length = 0; crumbs.length = 0;
    cam.x = x; cam.y = y; cam.trauma = 0;
  }

  resize();
  return { resize, draw, handle, minimap, reset, cam };
}
