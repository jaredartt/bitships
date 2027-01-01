// A Procreate-style colour picker: Disc, Classic, Value and Palettes.
import { el } from './ui.js';
import { readJSON, writeJSON } from './data.js';
import { normalizeHex, hexToRgb, rgbToHex, rgbToHsv, hsvToHex, squareToDisc, discToSquare } from './color.js';

const STORE = 'bitships.colors.v1';
const SIZE = 260, RING = 28, DISC = 92;
const PALETTES = {
  'Bitships': ['#14182b', '#2b3256', '#5a6788', '#9aa8c4', '#eef4ff', '#3ce0ff', '#1a7fc2', '#ffd23f', '#ff8a2a', '#ff3b5c', '#a3163c', '#b65cff', '#5b2a9e', '#54f29a', '#1f9a6b', '#c9895a'],
  'Sweetie 16': ['#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57'],
  'PICO-8': ['#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa'],
};

const stored = () => ({ history: [], mine: [], tab: 'Disc', ...readJSON(STORE) });

export function openColorPicker({ value = '#ffffff', title = 'Colors', onChange, onClose }) {
  const memory = stored();
  const original = normalizeHex(value) || '#ffffff';
  let [h, s, v] = rgbToHsv(...hexToRgb(original));
  let tab = memory.tab;
  let updaters = [];

  const before = el('button', { class: 'swatch', 'aria-label': 'Previous colour', onclick: () => setHex(original) });
  const current = el('div', { class: 'swatch' });
  const body = el('div', { class: 'cp-body' });
  const hex = el('input', { class: 'cp-hex', type: 'text', maxlength: '7', spellcheck: 'false', autocapitalize: 'off', 'aria-label': 'Hex code' });
  const history = el('div', { class: 'swatches' });
  const tabs = el('div', { class: 'cp-tabs' });
  const sheet = el('div', { class: 'cp-sheet' },
    el('div', { class: 'cp-head' }, el('h3', {}, title), before, current,
      el('button', { class: 'btn small primary', onclick: close }, 'DONE')),
    body,
    el('div', { class: 'cp-row' }, el('span', { class: 'dim' }, 'HEX'), hex),
    history, tabs);
  const back = el('div', { class: 'cp-back', onpointerdown: (e) => { if (e.target === back) close(); } }, sheet);
  document.body.append(back);

  const now = () => hsvToHex(h, s, v);
  before.style.background = original;

  function emit() {
    sync();
    onChange?.(now());
  }
  function setHex(text) {
    const n = normalizeHex(text);
    if (!n) return;
    const [nh, ns, nv] = rgbToHsv(...hexToRgb(n));
    // Keep the hue when the colour is grey, so the ring does not jump.
    if (ns > 0 && nv > 0) h = nh;
    s = ns; v = nv;
    emit();
  }
  function sync() {
    current.style.background = now();
    if (document.activeElement !== hex) hex.value = now().toUpperCase();
    for (const u of updaters) u();
  }
  hex.addEventListener('input', () => { if (/^#?[0-9a-f]{6}$/i.test(hex.value.trim())) setHex(hex.value); });
  hex.addEventListener('change', () => { setHex(hex.value); hex.value = now().toUpperCase(); });

  function drag(node, fn) {
    const move = (e) => {
      const r = node.getBoundingClientRect();
      fn((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e);
    };
    node.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      node.setPointerCapture(e.pointerId);
      move(e);
    });
    node.addEventListener('pointermove', (e) => { if (node.hasPointerCapture(e.pointerId)) move(e); });
  }

  const clamp01 = (n) => Math.max(0, Math.min(1, n));

  function disc() {
    const canvas = el('canvas', { class: 'cp-disc' });
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = SIZE * dpr;
    const g = canvas.getContext('2d');
    const inner = el('canvas');
    inner.width = inner.height = DISC * 2 * dpr;
    let innerHue = null;
    const renderInner = () => {
      if (innerHue === h) return;
      innerHue = h;
      const n = inner.width, ig = inner.getContext('2d');
      const img = ig.createImageData(n, n);
      for (let py = 0; py < n; py++) {
        for (let px = 0; px < n; px++) {
          const u = (px + 0.5) / (n / 2) - 1, w = (py + 0.5) / (n / 2) - 1;
          const d = Math.hypot(u, w);
          if (d > 1) continue;
          const [x, y] = discToSquare(u, w);
          const rgb = hexToRgb(hsvToHex(h, (x + 1) / 2, (1 - y) / 2));
          img.data.set([...rgb, Math.min(1, (1 - d) * (n / 2)) * 255], (py * n + px) * 4);
        }
      }
      ig.putImageData(img, 0, 0);
    };
    const knob = (x, y, color, r) => {
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
      g.fillStyle = color; g.fill();
      g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke();
      g.lineWidth = 1; g.strokeStyle = '#000'; g.beginPath(); g.arc(x, y, r + 2, 0, Math.PI * 2); g.stroke();
    };
    const draw = () => {
      renderInner();
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, SIZE, SIZE);
      const c = SIZE / 2;
      const ring = g.createConicGradient(0, c, c);
      for (let i = 0; i <= 12; i++) ring.addColorStop(i / 12, hsvToHex((i * 30) % 360, 1, 1));
      g.strokeStyle = ring;
      g.lineWidth = RING;
      g.beginPath(); g.arc(c, c, c - RING / 2 - 2, 0, Math.PI * 2); g.stroke();
      g.drawImage(inner, c - DISC, c - DISC, DISC * 2, DISC * 2);
      const a = (h * Math.PI) / 180, rr = c - RING / 2 - 2;
      knob(c + Math.cos(a) * rr, c + Math.sin(a) * rr, hsvToHex(h, 1, 1), RING / 2 - 3);
      const [u, w] = squareToDisc(2 * s - 1, 1 - 2 * v);
      knob(c + u * DISC, c + w * DISC, now(), 11);
    };
    let mode = null;
    canvas.addEventListener('pointerdown', (e) => {
      const r = canvas.getBoundingClientRect();
      const d = Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2) * (SIZE / r.width);
      mode = d > SIZE / 2 - RING - 6 ? 'ring' : 'disc';
    }, { capture: true });
    drag(canvas, (x, y) => {
      const dx = x * SIZE - SIZE / 2, dy = y * SIZE - SIZE / 2;
      if (mode === 'ring') {
        h = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
      } else {
        let u = dx / DISC, w = dy / DISC;
        const d = Math.hypot(u, w);
        if (d > 1) { u /= d; w /= d; }
        const [sx, sy] = discToSquare(u, w);
        s = clamp01((sx + 1) / 2); v = clamp01((1 - sy) / 2);
      }
      emit();
    });
    updaters.push(draw);
    return [canvas];
  }

  function slider(label, max, get, set, gradient) {
    const knob = el('i');
    const track = el('div', { class: 'cp-track' }, knob);
    const out = el('span', { class: 'cp-num' });
    drag(track, (x) => { set(clamp01(x) * max); emit(); });
    updaters.push(() => {
      track.style.background = `linear-gradient(90deg, ${gradient().join(',')})`;
      knob.style.left = `${(get() / max) * 100}%`;
      out.textContent = Math.round(get());
    });
    return el('div', { class: 'cp-row' }, el('span', { class: 'dim' }, label), track, out);
  }

  const hues = () => Array.from({ length: 7 }, (_, i) => hsvToHex((i * 60) % 360, 1, 1));
  const hsvSliders = () => [
    slider('H', 360, () => h, (n) => { h = Math.min(359.9, n); }, hues),
    slider('S', 100, () => s * 100, (n) => { s = n / 100; }, () => [hsvToHex(h, 0, v), hsvToHex(h, 1, v)]),
    slider('B', 100, () => v * 100, (n) => { v = n / 100; }, () => ['#000000', hsvToHex(h, s, 1)]),
  ];

  function classic() {
    const dot = el('i');
    const square = el('div', { class: 'cp-square' }, dot);
    drag(square, (x, y) => { s = clamp01(x); v = 1 - clamp01(y); emit(); });
    updaters.push(() => {
      square.style.background = `linear-gradient(0deg,#000,transparent), linear-gradient(90deg,#fff,${hsvToHex(h, 1, 1)})`;
      dot.style.left = `${s * 100}%`;
      dot.style.top = `${(1 - v) * 100}%`;
    });
    return [square, ...hsvSliders()];
  }

  function values() {
    const channel = (label, i) => slider(label, 255,
      () => hexToRgb(now())[i],
      (n) => { const rgb = hexToRgb(now()); rgb[i] = n; [h, s, v] = rgbToHsv(...hexToRgb(rgbToHex(...rgb))); },
      () => {
        const a = hexToRgb(now()), b = [...a];
        a[i] = 0; b[i] = 255;
        return [rgbToHex(...a), rgbToHex(...b)];
      });
    return [...hsvSliders(), channel('R', 0), channel('G', 1), channel('B', 2)];
  }

  const swatchRow = (colors) => el('div', { class: 'swatches' },
    colors.map((c) => el('button', { class: 'swatch', style: `background:${c}`, 'aria-label': c, onclick: () => setHex(c) })));

  function palettes() {
    return [
      el('div', { class: 'cp-row' }, el('span', { class: 'dim grow' }, 'My palette'),
        el('button', { class: 'btn tiny', onclick: () => { memory.mine = [now(), ...memory.mine.filter((c) => c !== now())].slice(0, 32); remember(); show(); } }, '+ ADD CURRENT'),
        el('button', { class: 'btn tiny', onclick: () => { memory.mine = memory.mine.filter((c) => c !== now()); remember(); show(); } }, 'REMOVE')),
      swatchRow(memory.mine),
      ...Object.entries(PALETTES).flatMap(([name, colors]) => [el('span', { class: 'dim' }, name), swatchRow(colors)]),
    ];
  }

  const VIEWS = { Disc: disc, Classic: classic, Value: values, Palettes: palettes };

  function remember() { memory.tab = tab; writeJSON(STORE, memory); }

  function show() {
    updaters = [];
    if (!VIEWS[tab]) tab = 'Disc';
    body.replaceChildren(...VIEWS[tab]());
    tabs.replaceChildren(...Object.keys(VIEWS).map((name) =>
      el('button', { class: name === tab ? 'on' : '', onclick: () => { tab = name; remember(); show(); } }, name)));
    history.replaceChildren(...memory.history.slice(0, 10).map((c) =>
      el('button', { class: 'swatch', style: `background:${c}`, 'aria-label': c, onclick: () => setHex(c) })));
    sync();
  }

  function close() {
    const c = now();
    if (c !== original) memory.history = [c, ...memory.history.filter((x) => x !== c)].slice(0, 20);
    remember();
    back.remove();
    onClose?.(c);
  }

  show();
}

/** A button showing a colour and its hex code; tapping opens the picker. */
export function colorField(value, onChange, title) {
  const swatch = el('i');
  const code = el('span');
  const paint = (c) => { swatch.style.background = c; code.textContent = c.toUpperCase(); };
  paint(value);
  return el('button', {
    type: 'button', class: 'color-field',
    onclick: () => openColorPicker({ value: code.textContent, title, onChange: (c) => { paint(c); onChange(c); } }),
  }, swatch, code);
}
