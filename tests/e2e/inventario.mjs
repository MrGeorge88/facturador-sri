// E2E de /inventario y /inventario/conteo contra la pila local.
// Uso: node tests/e2e/inventario.mjs [http://127.0.0.1:3100]
// No supone valores absolutos de stock: crea sus propios artículos de prueba (códigos únicos).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const base = process.argv[2] || 'http://127.0.0.1:3100';
const capt = new URL('./capturas/', import.meta.url).pathname;
mkdirSync(capt, { recursive: true });
const env = Object.fromEntries(readFileSync(new URL('../../dev/claves.env', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const API = env.NEXT_PUBLIC_SUPABASE_URL, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const T = Date.now().toString(36).toUpperCase();
const CAT = `E2E${T}`, CAT_G = `E2EC${T}`;
const cod = (l) => `E2E${T}${l}`;
const r2 = (n) => Math.round(n * 100) / 100;
const paso = (m) => console.log('·', m);

// ---------------------------------------------------------------- REST
async function token(email) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'facturador1234' }) });
  const j = await r.json(); assert.ok(j.access_token, `login REST de ${email}`); return j.access_token;
}
async function rest(path, tk, init = {}) {
  const r = await fetch(`${API}/rest/v1/${path}`, { ...init, headers: { apikey: ANON, authorization: `Bearer ${tk}`, 'content-type': 'application/json', ...(init.headers || {}) } });
  const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
  if (!r.ok) throw new Error(`REST ${path}: ${r.status} ${txt}`);
  return j;
}
const rpc = (n, tk, args) => rest(`rpc/${n}`, tk, { method: 'POST', body: JSON.stringify(args) });
const stockDe = async (tk, c) => Number((await rest(`productos?codigo=eq.${encodeURIComponent(c)}&select=stock`, tk))[0].stock);
const idDe = async (tk, c) => Number((await rest(`productos?codigo=eq.${encodeURIComponent(c)}&select=id`, tk))[0].id);

// ---------------------------------------------------------------- Navegador
const nav = await pw.chromium.launch();
const errores = [];
async function sesion(rol, viewport) {
  const ctx = await nav.newContext({ viewport, deviceScaleFactor: 1 });
  const pag = await ctx.newPage();
  pag.on('pageerror', (e) => errores.push(`[${rol}] pageerror: ${e.message}`));
  pag.on('console', (m) => { if (m.type() === 'error' && !pag.__ignorarRed) errores.push(`[${rol}] console: ${m.text()}`); });
  await pag.goto(base + '/login'); await pag.getByLabel('Correo').waitFor({ timeout: 60000 });
  await pag.getByLabel('Correo').fill(`${rol}@facturador.test`); await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  await pag.setViewportSize({ width: 1366, height: 768 }); // el indicador de sincronización solo se ve en pantalla ancha
  await pag.waitForFunction(() => document.body.innerText.includes('Catálogo al día'), null, { timeout: 60000 });
  await pag.setViewportSize(viewport);
  return { ctx, pag };
}
const lab = (pag, t) => pag.getByRole('dialog').getByLabel(new RegExp(`^${t}(\\s*\\*)?$`));
const textoDom = (pag) => pag.evaluate(() => { const c = document.body.cloneNode(true); c.querySelectorAll('script,style,noscript').forEach((e) => e.remove()); return c.textContent; });
async function sinCostos(pag, donde) {
  const t = await textoDom(pag);
  for (const w of ['Costo', 'costo', 'Margen', 'Ganancia', 'Valor a costo']) assert.ok(!t.includes(w), `${donde}: el DOM del cajero contiene "${w}"`);
}
async function creaProducto(pag, { codigo, nombre, ubicacion, categoria, pvp, stock }) {
  await pag.goto(base + '/inventario');
  await pag.getByRole('button', { name: 'Nuevo producto' }).click({ timeout: 45000 }).catch(async (e) => { await pag.screenshot({ path: `${capt}depuracion-nuevo.png` }); throw e; });
  await lab(pag, 'Código').fill(codigo); await lab(pag, 'Nombre').fill(nombre);
  await lab(pag, 'Aplicación \\(vehículo\\)').fill('CHEVROLET SAIL E2E');
  await lab(pag, 'Categoría').fill(categoria); await lab(pag, 'Ubicación').fill(ubicacion);
  await lab(pag, 'Precio al público \\(con IVA\\)').fill(String(pvp));
  if (stock) await lab(pag, 'Stock inicial \\(opcional\\)').fill(String(stock));
  await pag.getByRole('button', { name: 'Crear producto' }).click();
  await pag.waitForURL(/\/inventario\/\d+$/, { timeout: 20000 });
  await pag.getByRole('heading', { name: codigo }).waitFor();
}

const TK = { prop: await token('propietario@facturador.test'), caj: await token('cajero@facturador.test') };

// ================================================================ PROPIETARIO · lista
const dueno = await sesion('propietario', { width: 1366, height: 768 });
let pag = dueno.pag;
await pag.goto(base + '/inventario');
await pag.getByRole('radio', { name: /^Todos \(/ }).waitFor();
await pag.waitForFunction(() => /\d+ artículos/.test(document.body.innerText));
const chips = async () => Object.fromEntries((await pag.getByRole('radio').allInnerTexts()).map((t) => { const m = /^(.*?) \(([\d,]+)\)$/.exec(t.trim()); return [m[1], Number(m[2].replace(/,/g, ''))]; }));
let c = await chips();
paso('chips: ' + JSON.stringify(c));
assert.ok(c['Todos'] > 0, 'hay artículos');
assert.equal(c['Con stock'] + c['Sin stock'], c['Todos'], 'con stock + sin stock = todos');
assert.ok(c['Por reponer'] <= c['Todos'] && c['Sin movimiento'] <= c['Con stock'] && c['En oferta'] <= c['Todos'], 'conteos coherentes');
assert.ok(await pag.getByText('Valor a costo').first().isVisible(), 'resumen con valor a costo (propietario)');
assert.ok(await pag.getByText('Valor a precio de venta').first().isVisible());
assert.ok((await pag.locator('tbody tr').count()) <= 60, 'la lista pinta a lo sumo 60 filas');
assert.ok(await pag.getByRole('columnheader', { name: 'Costo' }).isVisible(), 'columna de costo (propietario)');
// filtro "Sin stock" cambia el total y "Ver más" pagina
await pag.getByRole('radio', { name: /^Sin stock/ }).click();
await pag.waitForFunction((n) => document.body.innerText.includes(`${n} artículos`), c['Sin stock'].toLocaleString('en-US'));
await pag.getByRole('radio', { name: /^Todos \(/ }).click();
if (c['Todos'] > 60) { await pag.getByRole('button', { name: /Ver más/ }).click(); assert.ok((await pag.locator('tbody tr').count()) > 60); }
// búsqueda local
await pag.getByRole('searchbox', { name: 'Buscar artículo' }).fill('zzzzqqqq');
await pag.getByText('No hay artículos así').waitFor();
await pag.getByRole('searchbox', { name: 'Buscar artículo' }).fill('');
await pag.screenshot({ path: `${capt}inventario-lista-1366.png` });

// ================================================================ Crear productos de prueba (por la interfaz)
const P = {
  A: { codigo: cod('A'), nombre: `PRUEBA E2E ${T} A`, ubicacion: 'E2E-1', categoria: CAT, pvp: 4.6, stock: 10 },
  B: { codigo: cod('B'), nombre: `PRUEBA E2E ${T} B`, ubicacion: 'E2E-2', categoria: CAT, pvp: 4.6, stock: 10 },
  C: { codigo: cod('C'), nombre: `PRUEBA E2E ${T} C`, ubicacion: 'E2E-3', categoria: CAT, pvp: 4.6, stock: 10 },
  D: { codigo: cod('D'), nombre: `PRUEBA E2E ${T} D`, ubicacion: 'E2E-4', categoria: CAT, pvp: 4.6, stock: 10 },
  E: { codigo: cod('E'), nombre: `PRUEBA E2E ${T} E`, ubicacion: 'E2E-5', categoria: CAT, pvp: 4.6, stock: 10 },
  F: { codigo: cod('F'), nombre: `PRUEBA E2E ${T} F`, ubicacion: 'E2E-6', categoria: CAT, pvp: 4.6, stock: 7 },
  G: { codigo: cod('G'), nombre: `PRUEBA E2E ${T} G COMPRAS`, ubicacion: 'E2E-7', categoria: CAT_G, pvp: 11.5, stock: 0 },
};
for (const k of Object.keys(P)) { await creaProducto(pag, P[k]); }
paso('7 productos creados por la interfaz');
for (const k of 'ABCDEF') assert.equal(await stockDe(TK.prop, P[k].codigo), P[k].stock, `stock inicial ${k}`);
// código repetido: error visible
await pag.goto(base + '/inventario');
await pag.getByRole('button', { name: 'Nuevo producto' }).click();
pag.__ignorarRed = true; // la base responde 400 a propósito
await lab(pag, 'Código').fill(P.A.codigo); await lab(pag, 'Nombre').fill('REPETIDO');
await pag.getByRole('button', { name: 'Crear producto' }).click();
await pag.getByRole('alert').filter({ hasText: /.+/ }).first().waitFor();
paso('código repetido rechazado: ' + (await pag.getByRole('alert').first().innerText()).slice(0, 80));
await pag.getByRole('button', { name: 'Cancelar' }).click();
pag.__ignorarRed = false;

// ================================================================ PROPIETARIO · detalle, costos y compras
const idG = await idDe(TK.prop, P.G.codigo);
for (const [fecha, nf, cant, costo] of [['2026-10-01', '001-001-000000101', 10, 2.0], ['2026-10-20', '001-001-000000102', 5, 2.4], ['2026-11-10', '001-001-000000103', 5, 2.2]]) {
  await rpc('compra_ingresar', TK.prop, { p: { proveedor: { ruc: '1790012345001', nombre: 'PROVEEDOR PRUEBA E2E' }, numero_factura: `${nf}-${T}`, fecha, origen: 'manual', items: [{ producto_id: idG, descripcion: P.G.nombre, cantidad: cant, costo_unit: costo, iva_pct: 15 }] } });
}
await pag.goto(base + `/inventario/${idG}`);
await pag.getByRole('heading', { name: 'Costos' }).waitFor();
await pag.getByText('Último precio que compró').waitFor();
await pag.getByText('$2.1500').first().waitFor(); // promedio ponderado: (20+12+11)/20
assert.ok(await pag.getByText(/más caro/).first().isVisible(), 'compró más caro que el promedio');
assert.ok(await pag.getByText(/más barato/).first().isVisible(), 'una compra fue más barata que la anterior');
assert.ok(await pag.locator('svg[role="img"]').first().isVisible(), 'sparkline');
assert.ok(await pag.getByText('Ganancia por unidad').isVisible() && await pag.getByText('Margen actual').isVisible());
assert.equal(await pag.locator('tbody tr').count(), 3, 'tres compras en el historial');
await pag.screenshot({ path: `${capt}inventario-detalle-1366.png`, fullPage: true });
// confirmar / corregir costo
await pag.getByRole('button', { name: /Corregir costo|Confirmar costo/ }).click();
await pag.getByLabel(/^Costo por unidad/).fill('2.5');
await pag.getByRole('button', { name: 'Guardar costo' }).click();
await pag.getByText('Costo guardado').first().waitFor();
await pag.getByText('$2.5000').first().waitFor();
const k = (await rest(`producto_costos?producto_id=eq.${idG}&select=costo_ultimo,fuente`, TK.prop))[0];
assert.equal(Number(k.costo_ultimo), 2.5); assert.equal(k.fuente, 'manual');
paso('costo corregido y fuente manual');

// ================================================================ PROPIETARIO · editar y ajustar stock
const idA = await idDe(TK.prop, P.A.codigo);
await pag.goto(base + `/inventario/${idA}`);
await pag.getByRole('button', { name: 'Editar' }).click();
await lab(pag, 'Aplicación \\(vehículo\\)').fill('KIA PICANTO E2E');
await pag.getByRole('button', { name: 'Guardar cambios' }).click();
await pag.getByText('KIA PICANTO E2E').first().waitFor();
assert.equal((await rest(`productos?id=eq.${idA}&select=aplicacion`, TK.prop))[0].aplicacion, 'KIA PICANTO E2E');
paso('edición guardada');
await pag.getByRole('button', { name: 'Ajustar stock' }).click();
await pag.getByLabel(/^Cuántas unidades hay/).fill('12');
await pag.getByRole('button', { name: 'Guardar ajuste' }).click();
await pag.getByText('Debe').first().waitFor({ timeout: 1500 }).catch(() => {}); // (sin motivo: debe quedar el aviso)
assert.ok(await pag.getByText('Escriba el motivo del ajuste.').isVisible(), 'el motivo es obligatorio');
await lab(pag, 'Motivo \\(obligatorio\\)').fill('prueba e2e: se encontraron 2 más');
await pag.getByRole('button', { name: 'Guardar ajuste' }).click();
await pag.getByText(/Stock de .* ajustado a 12/).first().waitFor();
await pag.getByRole('tab', { name: 'Movimientos' }).click();
await pag.getByText('Ajuste de stock').first().waitFor();
await pag.getByText('prueba e2e: se encontraron 2 más').first().waitFor();
assert.ok(await pag.getByText('+2').first().isVisible(), 'el kardex muestra +2');
assert.equal(await stockDe(TK.prop, P.A.codigo), 12);
await pag.screenshot({ path: `${capt}inventario-kardex-1366.png` });
// A vuelve a 10 para que todos los artículos de prueba arranquen con 10
await pag.getByRole('tab', { name: 'Datos' }).click();
await pag.getByRole('button', { name: 'Ajustar stock' }).click();
await pag.getByLabel(/^Cuántas unidades hay/).fill('10');
await lab(pag, 'Motivo \\(obligatorio\\)').fill('prueba e2e: vuelve a 10');
await pag.getByRole('button', { name: 'Guardar ajuste' }).click();
await pag.getByText(/ajustado a 10/).first().waitFor();
// descarga CSV
await pag.goto(base + '/inventario');
await pag.getByRole('searchbox', { name: 'Buscar artículo' }).fill(`E2E${T}`);
await pag.getByRole('button', { name: 'Descargar lista' }).waitFor();
const [desc] = await Promise.all([pag.waitForEvent('download'), pag.getByRole('button', { name: 'Descargar lista' }).click()]);
const csvTxt = readFileSync(await desc.path(), 'utf8');
assert.ok(csvTxt.includes(P.B.codigo) && csvTxt.includes('costo_ultimo'), 'CSV del propietario con costos');
paso('CSV descargado: ' + desc.suggestedFilename());

// ================================================================ CAJERO · sin costos ni acciones de edición
const cajera = await sesion('cajero', { width: 390, height: 844 });
const pc = cajera.pag;
await pc.goto(base + '/inventario');
await pc.getByRole('radio', { name: /^Todos \(/ }).waitFor();
await pc.getByRole('searchbox', { name: 'Buscar artículo' }).fill(`E2E${T}`);
await pc.getByText(P.A.codigo).first().waitFor();
await sinCostos(pc, 'lista');
assert.equal(await pc.getByRole('button', { name: 'Nuevo producto' }).count(), 0);
assert.equal(await pc.getByText('Valor a precio de venta').count(), 0);
await pc.screenshot({ path: `${capt}inventario-lista-390.png` });
await pc.goto(base + `/inventario/${idA}`);
await pc.getByRole('heading', { name: P.A.codigo }).waitFor();
await pc.getByText('Existencias y precios').waitFor();
await sinCostos(pc, 'detalle');
for (const n of ['Editar', 'Ajustar stock', 'Calcular precio', 'Confirmar costo', 'Corregir costo']) assert.equal(await pc.getByRole('button', { name: n }).count() + await pc.getByRole('link', { name: n }).count(), 0, `cajero sin "${n}"`);
await pc.getByRole('tab', { name: 'Movimientos' }).click();
await pc.getByText('Ajuste de stock').first().waitFor();
await sinCostos(pc, 'kardex');
await pc.screenshot({ path: `${capt}inventario-detalle-390.png`, fullPage: true });
paso('cajero: sin costos ni botones de edición');
const costosIDB = await pc.evaluate(() => new Promise((res) => { const r = indexedDB.open('facturador-local'); r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains('costos')) return res(0); const q = db.transaction('costos').objectStore('costos').count(); q.onsuccess = () => res(q.result); }; r.onerror = () => res(-1); }));
assert.equal(costosIDB, 0, 'el cajero no baja costos');

// ================================================================ CONTEO · el propietario abre uno a ciegas
await pag.goto(base + '/inventario/conteo');
await pag.getByRole('button', { name: 'Nuevo conteo' }).click();
const nombreConteo = `E2E conteo ${T}`;
await pag.getByLabel(/^Nombre del conteo/).fill(nombreConteo);
await pag.getByLabel('Qué se espera contar').selectOption({ label: 'Una categoría' });
await pag.getByLabel('Categoría', { exact: true }).selectOption(CAT);
assert.ok(await pag.getByLabel(/Contar a ciegas/).isChecked(), 'a ciegas por defecto');
await pag.screenshot({ path: `${capt}conteo-nuevo-1366.png` });
await pag.getByRole('button', { name: 'Abrir conteo' }).click();
await pag.waitForURL(/\/inventario\/conteo\/\d+$/);
const urlConteo = pag.url(); const idConteo = Number(urlConteo.split('/').pop());
await pag.getByText('Contados 0 de 6').waitFor();
paso(`conteo ${idConteo} abierto (a ciegas, categoría ${CAT})`);

// ---------------------------------------------------------------- el cajero cuenta con el celular
await pc.goto(base + '/inventario/conteo');
await pc.getByText(nombreConteo).first().waitFor();
assert.equal(await pc.getByRole('button', { name: 'Nuevo conteo' }).count(), 0, 'el cajero no abre conteos');
await pc.screenshot({ path: `${capt}conteo-lista-390.png` });
await pc.getByText(nombreConteo).first().click();
await pc.waitForURL(/\/inventario\/conteo\/\d+$/);
await pc.getByText('Contados 0 de 6').waitFor();
// la lista de pendientes sigue el orden de ubicación
const filasPend = await pc.locator('section[aria-label="Pendientes"] li').allInnerTexts();
assert.equal(filasPend.length, 6); assert.ok(filasPend[0].includes(P.A.codigo) && filasPend[5].includes(P.F.codigo), 'pendientes por ubicación');
const entrada = pc.getByLabel('Código o nombre del artículo');
const cantidadIn = pc.getByLabel('Cantidad contada');
const contado = {};
async function porCodigo(letra) { await entrada.fill(P[letra].codigo); await entrada.press('Enter'); await pc.getByTestId('codigo-grande').filter({ hasText: P[letra].codigo }).waitFor(); }
const hecho = async (letra, n) => { contado[letra] = n; await pc.getByText('Guardado').first().waitFor({ timeout: 8000 }).catch(() => {}); };

// A: código exacto + Enter
await porCodigo('A');
assert.equal(await pc.getByText(/Sistema:/).count(), 0, 'conteo a ciegas: no se ve el stock del sistema');
assert.equal(await pc.getByRole('button', { name: 'Igual al sistema' }).count(), 0, 'sin "Igual al sistema" a ciegas');
await cantidadIn.fill('8'); await pc.screenshot({ path: `${capt}conteo-contar-390.png` });
await cantidadIn.press('Enter'); contado.A = 8;
// salta solo al siguiente pendiente (B)
await pc.getByTestId('codigo-grande').filter({ hasText: P.B.codigo }).waitFor();
// B con los botones + y guardar
for (let i = 0; i < 5; i++) await pc.getByRole('button', { name: 'Sumar uno' }).click();
assert.equal(await cantidadIn.inputValue(), '5');
await pc.getByRole('button', { name: 'Guardar y siguiente' }).click(); contado.B = 5;
// C: botón 0
await pc.getByTestId('codigo-grande').filter({ hasText: P.C.codigo }).waitFor();
await pc.getByRole('button', { name: /^0 \(no hay\)/ }).click();
await pc.getByRole('button', { name: 'Guardar y siguiente' }).click(); contado.C = 0;
await pc.getByText('Contados 3 de 6').waitFor();
// D: la red falla en el primer envío (se reintenta sola)
let abortado = 0;
pc.__ignorarRed = true;
await pc.route('**/rpc/conteo_registrar', (ruta) => { if (abortado < 2) { abortado++; ruta.abort(); } else ruta.continue(); });
await pc.getByTestId('codigo-grande').filter({ hasText: P.D.codigo }).waitFor();
await cantidadIn.fill('3'); await cantidadIn.press('Enter'); contado.D = 3;
await pc.getByTestId('sin-enviar').waitFor({ timeout: 4000 });
paso('envío fallido: aviso "sin enviar" visible');
await pc.screenshot({ path: `${capt}conteo-error-390.png` });
// E: se sigue contando mientras tanto
await pc.getByTestId('codigo-grande').filter({ hasText: P.E.codigo }).waitFor();
await cantidadIn.fill('14'); await cantidadIn.press('Enter'); contado.E = 14;
await pc.getByRole('tab', { name: /^Contados/ }).click();
await pc.locator('[data-estado="error"]').first().waitFor({ timeout: 5000 });
assert.ok(await pc.getByText('Error: no se guardó').first().isVisible(), 'estado por artículo: error con texto');
paso('estado por artículo: error visible, con reintento manual disponible');
await pc.screenshot({ path: `${capt}conteo-error-contados-390.png` });
await pc.getByTestId('sin-enviar').waitFor({ state: 'detached', timeout: 30000 });
assert.equal(await pc.locator('[data-estado="guardado"]').count(), 5, 'los 5 quedaron guardados tras el reintento');
assert.equal(abortado, 2, 'fallaron dos envíos y el tercero pasó');
paso('el reintento automático recuperó el envío');
await pc.screenshot({ path: `${capt}conteo-contados-390.png` });
// Recuento de A: reemplaza el valor
await pc.getByRole('tab', { name: 'Contar' }).click();
await porCodigo('A');
await pc.getByText(/Ya contado: 8/).waitFor();
await cantidadIn.fill('9'); await cantidadIn.press('Enter'); contado.A = 9;
await pc.getByRole('tab', { name: /^Contados/ }).click();
await pc.waitForFunction(() => document.querySelectorAll('[data-estado="guardado"]').length === 5 && !document.querySelector('[data-estado="enviando"]'));
await pc.unroute('**/rpc/conteo_registrar');
await sinCostos(pc, 'conteo');
// Lo que quedó en el servidor
const itemsSrv = await rest(`v_conteo_items?conteo_id=eq.${idConteo}&select=producto_id,contado,stock_sistema`, TK.prop);
assert.equal(itemsSrv.length, 5, 'cinco artículos contados (A..E), F sin contar');
const idsP = Object.fromEntries(await Promise.all([...'ABCDEF'].map(async (l) => [l, await idDe(TK.prop, P[l].codigo)])));
const sistemaAlContar = {};
for (const l of 'ABCDE') { const it = itemsSrv.find((x) => x.producto_id === idsP[l]); assert.equal(Number(it.contado), contado[l], `contado ${l}`); sistemaAlContar[l] = Number(it.stock_sistema); }
assert.equal(sistemaAlContar.A, 10, 'stock del sistema al contar A');
paso('contado en el servidor: ' + JSON.stringify(contado));

// ---------------------------------------------------------------- una venta entre el conteo y la aplicación
const precioA = Number((await rest(`productos?id=eq.${idsP.A}&select=precio`, TK.caj))[0].precio);
const ventaR = await rpc('venta_crear', TK.caj, { p: { consumidor_final: true, items: [{ producto_id: idsP.A, cantidad: 2, precio_unit: precioA }, { producto_id: idsP.D, cantidad: 1, precio_unit: precioA }], pagos: [{ metodo: 'efectivo', monto: r2(3 * precioA * 1.15) }] } });
paso(`venta ${ventaR.numero} de 2×A y 1×D después de contar`);

// ---------------------------------------------------------------- el propietario revisa y aplica
await pag.goto(urlConteo);
await pag.getByText('Contados 5 de 6').waitFor();
await pag.getByRole('tab', { name: 'Revisar y aplicar' }).click();
await pag.getByText('Cómo se aplica:').waitFor();
assert.ok(await pag.getByText(/ventas hechas después de contar se respetan/).isVisible());
await pag.getByText('No contados (1)').waitFor();
assert.ok(await pag.getByText('Valor a costo').first().isVisible(), 'propietario ve valor a costo');
// solo diferencias: A(-1) B(-5) C(-10) D(-7) E(+4) → las 5 tienen diferencia
assert.equal(await pag.locator('tbody tr').count(), 5);
await pag.screenshot({ path: `${capt}conteo-revision-1366.png`, fullPage: true });
const antes = {}; for (const l of 'ABCDEF') antes[l] = await stockDe(TK.prop, P[l].codigo);
assert.equal(antes.A, 8, 'la venta bajó A a 8 antes de aplicar'); assert.equal(antes.D, 9);
await pag.getByRole('button', { name: 'Aplicar conteo' }).click();
await pag.getByText('¿Aplicar este conteo?').waitFor();
await pag.screenshot({ path: `${capt}conteo-confirmar-1366.png` });
await pag.getByRole('button', { name: 'Aplicar conteo' }).click();
await pag.getByText('Conteo aplicado').first().waitFor({ timeout: 20000 });
await pag.getByText(/Se ajustó el stock de 5 artículos/).waitFor();
for (const l of 'ABCDE') assert.equal(await stockDe(TK.prop, P[l].codigo), r2(antes[l] + (contado[l] - sistemaAlContar[l])), `stock final de ${l} = antes + (contado − stock al contar)`);
assert.equal(await stockDe(TK.prop, P.F.codigo), antes.F, 'F (no contado) no cambió');
paso('stock final correcto: ' + JSON.stringify(Object.fromEntries(await Promise.all([...'ABCDEF'].map(async (l) => [l, await stockDe(TK.prop, P[l].codigo)])))));
// el catálogo local del dueño ya se actualizó (sincronizar) y el conteo figura aplicado
await pag.goto(base + '/inventario/conteo');
await pag.getByText(nombreConteo).first().waitFor();
await pag.getByText('Aplicado').first().waitFor();
await pag.screenshot({ path: `${capt}conteo-lista-1366.png` });
// el cajero ve el conteo cerrado y ya no puede contar
await pc.goto(urlConteo);
await pc.getByText('Aplicado').first().waitFor();
assert.equal(await pc.getByLabel('Código o nombre del artículo').count(), 0, 'conteo cerrado: no se cuenta');
// kardex del producto A muestra el movimiento "Toma de inventario"
await pag.goto(base + `/inventario/${idsP.A}`);
await pag.getByRole('tab', { name: 'Movimientos' }).click();
await pag.getByText('Toma de inventario').first().waitFor();
// teléfono: revisión del propietario
await pag.setViewportSize({ width: 390, height: 844 });
await pag.goto(urlConteo); await pag.getByRole('tab', { name: 'Diferencias' }).click(); await pag.getByText('Cómo se aplica:').waitFor();
await pag.screenshot({ path: `${capt}conteo-revision-390.png` });

await dueno.ctx.close(); await cajera.ctx.close(); await nav.close();
assert.deepEqual(errores, [], 'sin errores de consola ni de página:\n' + errores.join('\n'));
console.log('TODO OK');
