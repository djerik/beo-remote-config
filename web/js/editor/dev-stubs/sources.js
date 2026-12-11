// DEVELOPMENT VERSION of js/sources/index.js. Only used with ?stub in the URL.
//
// Everything here is made up and works offline. Special search words for trying
// out the error display (apply to all searches):
//   "neterror" throws a network error (TypeError: Failed to fetch)
//   "429"      throws an error with status 429 (too many requests)
//   "empty"    returns no results

const wait = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));

async function simulate(query) {
  await wait();
  const text = String(query).toLowerCase();
  if (text.includes('neterror')) throw new TypeError('Failed to fetch');
  if (text.includes('429')) {
    const error = new Error('HTTP 429 Too Many Requests');
    error.status = 429;
    throw error;
  }
  return text.includes('empty');
}

const necCode = (bits) => ({
  type: 'nec',
  carrierHz: 38000,
  mark: 560,
  space0: 560,
  space1: 1690,
  preMark: 9000,
  preSpace: 4500,
  bits,
  gap: 40000,
  repeat: 'nec-repeat',
});

const toBits = (value) => value.toString(2).padStart(32, '0');

const DEVICES = [
  { provider: 'irdb', brand: 'Samsung', category: 'TV', label: 'UE series', ref: { provider: 'irdb', path: 'Samsung/TV/7,7' } },
  { provider: 'flipper-irdb', brand: 'Samsung', category: 'Soundbar', label: 'HW-Q60', ref: { provider: 'flipper-irdb', path: 'Samsung/HW-Q60' } },
  { provider: 'irdb', brand: 'LG', category: 'TV', label: 'OLED C series', ref: { provider: 'irdb', path: 'LG/TV/4,-1' } },
  { provider: 'irdb', brand: 'Apple', category: 'Media player', label: 'Apple TV', ref: { provider: 'irdb', path: 'Apple/TV/238,135' } },
];

const FUNCTIONS = ['Power', 'Volume Up', 'Volume Down', 'Mute', 'Channel Up', 'Channel Down', 'HDMI 1', 'HDMI 2', 'Menu', 'Home', 'Back', 'OK'];

export const IR_PROVIDERS = [
  { id: 'irdb', label: 'irdb' },
  { id: 'flipper-irdb', label: 'Flipper-IRDB' },
];

export async function searchIrDevices(query, { provider } = {}) {
  if (await simulate(query)) return [];
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return DEVICES.filter((d) => (!provider || d.provider === provider) && words.every((w) => `${d.brand} ${d.category} ${d.label}`.toLowerCase().includes(w)));
}

export async function loadIrDevice(ref) {
  await wait();
  const seed = Array.from(String(ref?.path ?? ''), (c) => c.charCodeAt(0)).reduce((a, b) => (a * 31 + b) >>> 0, 7);
  return {
    ref,
    functions: FUNCTIONS.map((name, index) => {
      const raw = index === FUNCTIONS.length - 1; // the last function exists only as a raw recording
      return {
        name,
        code: raw
          ? { type: 'raw', carrierHz: 38000, timings: [9000, 4500, 560, 560, 560, 1690, 560, 560, 560], gap: 40000 }
          : necCode(toBits((seed + index * 0x01010101) >>> 0)),
        protocolLabel: raw ? 'Raw recording' : `NEC · device ${seed % 256} · function ${index}`,
        exact: !raw && index % 4 !== 3,
      };
    }),
  };
}

export function parsePronto(hexText) {
  const words = String(hexText).trim().split(/\s+/).filter(Boolean);
  if (words.length < 6) throw new Error('Too few numbers for a Pronto code.');
  if (!words.every((w) => /^[0-9a-f]{4}$/i.test(w))) throw new Error('A Pronto code consists of four-digit hex numbers.');
  const n = words.map((w) => parseInt(w, 16));
  if (n[0] !== 0) throw new Error('Only Pronto codes of type 0000 (learned code) are understood.');
  if (n[1] === 0) throw new Error('The frequency field is 0.');
  const unit = n[1] * 0.241246; // microseconds per period
  const once = n[2] * 2;
  const repeat = n[3] * 2;
  if (words.length !== 4 + once + repeat) throw new Error(`The length does not match: expected ${4 + once + repeat} numbers, got ${words.length}.`);
  const us = (list) => list.map((v) => Math.round(v * unit));
  const first = us(n.slice(4, 4 + once));
  const second = us(n.slice(4 + once));
  const main = first.length ? first : second;
  return {
    type: 'raw',
    carrierHz: Math.round(1e6 / unit),
    timings: main.slice(0, -1),
    ...(first.length && second.length ? { repeatTimings: second.slice(0, -1) } : {}),
    gap: main[main.length - 1],
    origin: { db: 'pronto', label: 'Pasted as Pronto hex' },
  };
}

const ADDRESSES = [
  { name: 'TV', value: 0x00, label: 'TV' },
  { name: 'RADIO', value: 0x01, label: 'Radio' },
  { name: 'AUDIO', value: 0x01, label: 'Audio' },
  { name: 'LIGHT', value: 0x1b, label: 'Light' },
];
const COMMANDS = [
  { name: 'TV', value: 0x80, label: 'TV', group: 'Sources' },
  { name: 'RADIO', value: 0x81, label: 'Radio', group: 'Sources' },
  { name: 'DTV', value: 0x8a, label: 'DTV', group: 'Sources' },
  { name: 'STANDBY', value: 0x0c, label: 'Standby', group: 'Operation' },
  { name: 'STEP_UP', value: 0x1e, label: 'Step up', group: 'Operation' },
  { name: 'STEP_DOWN', value: 0x1f, label: 'Step down', group: 'Operation' },
  { name: 'VOLUME_UP', value: 0x60, label: 'Volume up', group: 'Sound' },
  { name: 'VOLUME_DOWN', value: 0x64, label: 'Volume down', group: 'Sound' },
];

export async function beoCommands() {
  await wait(60);
  return { addresses: ADDRESSES, commands: COMMANDS, table: { stub: true }, origin: 'stub (made-up values)' };
}

export function makeBeoCode({ address, command, link = false, follow = 0, format = 'F0', unit }) {
  if (!ADDRESSES.some((a) => a.name === address)) throw new Error(`Unknown address: ${address}`);
  if (!COMMANDS.some((c) => c.name === command)) throw new Error(`Unknown command: ${command}`);
  return { type: 'beo', format, link: Boolean(link), address, command, follow, ...(format === 'F1' ? { unit: unit ?? 0 } : {}) };
}

function svgUrl(text, background, foreground, width = 240, height = 120) {
  const label = text.replace(/[<&>]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" rx="18" fill="${background}"/><text x="50%" y="54%" font-family="Arial, sans-serif" font-weight="700" font-size="${Math.round(height * 0.42)}" fill="${foreground}" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function imageResults(query, kind, palette) {
  const base = String(query).trim().slice(0, 8) || kind;
  return palette.map(([background, foreground], index) => {
    const name = `${base}${index ? ` ${index + 1}` : ''}`;
    return {
      name: `${name} (${kind})`,
      thumbUrl: svgUrl(name, background, foreground, 120, 60),
      imageUrl: svgUrl(name, background, foreground),
      license: index % 2 ? 'CC BY-SA 4.0' : 'Public domain',
      attribution: index % 2 ? 'Sample photographer, Wikimedia Commons' : '',
      sourceUrl: `https://commons.wikimedia.org/wiki/File:Example_${index + 1}.svg`,
      db: 'wikimedia-commons',
    };
  });
}

export async function searchChannelLogos(query, { country } = {}) {
  if (await simulate(query)) return [];
  return imageResults(query, country ? `logo, ${country}` : 'logo', [['#c8102e', '#ffffff'], ['#101010', '#ffd400'], ['#0b5cad', '#ffffff']]);
}

export async function searchProductImages(query) {
  if (await simulate(query)) return [];
  return imageResults(query, 'product', [['#2b2b2f', '#e8e8e8'], ['#e8e8e8', '#202020']]);
}

export async function fetchImageBlob(url) {
  await wait(60);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}
