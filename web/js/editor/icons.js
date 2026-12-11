// Icons: 24 × 24 stroke icons, defined as <symbol id="i-…"> in index.html.

const SVG_NS = 'http://www.w3.org/2000/svg';

/** <svg><use href="#i-name"/></svg> */
export function icon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  if (cls) svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}
