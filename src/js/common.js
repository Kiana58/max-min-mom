export const data = JSON.parse(document.getElementById('site-data').textContent);

/** Builds an element. Children that are strings always become plain text. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
}

export function starIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M12 2.6l2.8 5.9 6.5.8-4.8 4.4 1.3 6.4L12 16.9l-5.8 3.2 1.3-6.4L2.7 9.3l6.5-.8z');
  svg.append(path);
  return svg;
}

let backend;
export function getBackend() {
  return (backend ??= (async () => {
    const { mode } = data.community;
    const module = await import(mode === 'firebase' ? './backend-firebase.js' : './backend-demo.js');
    return module.createBackend({ config: data.community, starters: data.starters });
  })());
}

export function aboutLabel(target) {
  return data.targets.find((t) => t.value === target)?.label ?? 'Max&Min&Mom';
}

export function when(ms) {
  return ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}
