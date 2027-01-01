// Small DOM helpers shared by the game and the admin page.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k in node && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

let toastTimer = 0;
export function toast(message) {
  const t = document.getElementById('toast');
  t.textContent = message;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

/** A small list of actions. */
export function menu(title, actions) {
  const close = () => back.remove();
  const back = el('div', { class: 'modal', onpointerdown: (e) => { if (e.target === back) close(); } },
    el('div', { class: 'panel' }, el('h3', {}, title),
      actions.map(([label, run]) => el('button', { type: 'button', class: 'btn small', onclick: () => { close(); run(); } }, label)),
      el('button', { type: 'button', class: 'btn small ghost', onclick: close }, 'CLOSE')));
  document.body.append(back);
}

/** A modal that resolves with the input text, true, or null when cancelled. */
export function dialog({ title, message, value, ok = 'OK', danger = false }) {
  return new Promise((resolve) => {
    const input = value === undefined ? null : el('input', { type: 'text', maxlength: '24', autocomplete: 'off' });
    if (input) input.value = value;
    const close = (result) => { back.remove(); resolve(result); };
    const form = el('form', { class: 'panel', onsubmit: (e) => { e.preventDefault(); close(input ? input.value.trim() || null : true); } },
      el('h3', {}, title),
      message && el('p', { class: 'sub' }, message),
      input,
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'btn small', onclick: () => close(null) }, 'CANCEL'),
        el('button', { type: 'submit', class: `btn small ${danger ? 'danger' : 'primary'}` }, ok)));
    const back = el('div', { class: 'modal' }, form);
    document.body.append(back);
    input?.select();
  });
}
