// Genera los PNG de la PWA (public/icons) a partir del logo con Playwright.
// Uso: node scripts/generar-iconos.mjs   (solo hace falta al cambiar el logo; los PNG ya están en el repo)
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require('/opt/npm-tools/node_modules/playwright'); }

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const salida = join(raiz, 'public', 'icons');
mkdirSync(salida, { recursive: true });

// Mostrador blanco sobre rojo. `margen` = fracción del lado que se deja libre alrededor (maskable necesita ~20%).
const svg = (lado, margen, redondeo) => {
  const util = lado * (1 - 2 * margen);
  const e = util / 64;
  const x = (lado - 64 * e) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="0 0 ${lado} ${lado}">
  <rect width="${lado}" height="${lado}" rx="${lado * redondeo}" fill="#C8102E"/>
  <g transform="translate(${x} ${x}) scale(${e})"><rect x="4" y="30" width="56" height="10" rx="3" fill="#fff"/><rect x="10" y="40" width="44" height="20" rx="2" fill="#fff" opacity="0.9"/><rect x="22" y="8" width="20" height="18" rx="2" fill="#fff" opacity="0.9"/><rect x="26" y="12" width="12" height="3" fill="#C8102E"/><rect x="26" y="18" width="8" height="3" fill="#C8102E"/></g></svg>`;
};

const iconos = [
  ['icono-192.png', 192, 0.2, 0.2],
  ['icono-512.png', 512, 0.2, 0.2],
  ['icono-maskable-512.png', 512, 0.26, 0],
  ['apple-touch-icon.png', 180, 0.2, 0],
];

const nav = await playwright.chromium.launch();
const pag = await nav.newPage({ deviceScaleFactor: 1 });
for (const [archivo, lado, margen, redondeo] of iconos) {
  await pag.setViewportSize({ width: lado, height: lado });
  await pag.setContent(`<body style="margin:0">${svg(lado, margen, redondeo)}</body>`);
  writeFileSync(join(salida, archivo), await pag.screenshot({ omitBackground: true }));
  console.log('listo', archivo);
}
await nav.close();
