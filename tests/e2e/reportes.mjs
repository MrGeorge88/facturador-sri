// E2E de /reportes y /reportes/caja contra la pila local y el servidor de desarrollo.
// Uso: node tests/e2e/reportes.mjs [http://127.0.0.1:3100]
// Crea sus propios datos (cliente, productos, ventas, nota de crédito, compra) por REST y verifica
// con DIFERENCIAS (después − antes), porque otros agentes pueden estar vendiendo en la misma base.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }

const base = process.argv[2] || 'http://127.0.0.1:3100';
const API = 'http://127.0.0.1:54321';
const capt = new URL('./capturas/', import.meta.url).pathname;
mkdirSync(capt, { recursive: true });
const claves = Object.fromEntries(readFileSync(new URL('../../dev/claves.env', import.meta.url), 'utf8')
  .split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const ANON = claves.NEXT_PUBLIC_SUPABASE_ANON_KEY;

const cent = (n) => Math.round(n * 100) / 100;
const casi = (a, b, msg) => assert.ok(Math.abs(Number(a) - Number(b)) < 0.005, `${msg}: ${a} ≠ ${b}`);
const paso = (t) => console.log('•', t);

// ------------------------------------------------------------------ REST
async function token(rol) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${rol}@facturador.test`, password: 'facturador1234' }),
  });
  const j = await r.json(); assert.ok(j.access_token, `login REST ${rol}`); return j.access_token;
}
let TP;
async function rpc(nombre, args = {}, tk = TP) {
  const r = await fetch(`${API}/rest/v1/rpc/${nombre}`, {
    method: 'POST', headers: { apikey: ANON, authorization: `Bearer ${tk}`, 'content-type': 'application/json' }, body: JSON.stringify(args),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${nombre}: ${j?.message ?? r.status}`);
  return j;
}
async function tabla(ruta, tk = TP, extra = {}) {
  const r = await fetch(`${API}/rest/v1/${ruta}`, { headers: { apikey: ANON, authorization: `Bearer ${tk}`, ...extra } });
  const j = await r.json(); if (!r.ok) throw new Error(`${ruta}: ${j?.message}`);
  return { datos: j, cabeceras: r.headers };
}
const pendientesRest = async () => {
  const { cabeceras } = await tabla('ventas?select=id&estado=eq.emitida&sri_estado=in.(pendiente,rechazada,enviada)&limit=1', TP, { prefer: 'count=exact' });
  return Number(cabeceras.get('content-range').split('/')[1]);
};

function cedulaValida() {
  const d = [1, 7, Math.floor(Math.random() * 6), ...Array.from({ length: 6 }, () => Math.floor(Math.random() * 10))];
  let s = 0; d.forEach((x, i) => { let p = x * (i % 2 === 0 ? 2 : 1); if (p > 9) p -= 9; s += p; });
  return d.join('') + String((10 - (s % 10)) % 10);
}

const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
const [ANIO, MES] = [Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7))];
const dmy = (f) => f.split('-').reverse().join('/');
const snap = async () => ({
  ventas: await rpc('reporte_ventas', { p_desde: hoy, p_hasta: hoy }),
  caja: await rpc('reporte_caja', { p_fecha: hoy }),
  iva: await rpc('reporte_iva', { p_anio: ANIO, p_mes: MES }),
  pend: await pendientesRest(),
});
const metodo = (lista, m) => Number(lista.find((x) => x.metodo === m)?.monto ?? 0);

// ------------------------------------------------------------------ CSV
function parsearCsv(texto) {
  assert.equal(texto.charCodeAt(0), 0xfeff, 'el CSV empieza con BOM UTF-8');
  const filas = []; let fila = []; let campo = ''; let q = false;
  for (let i = 1; i < texto.length; i++) {
    const c = texto[i];
    if (q) { if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else q = false; } else campo += c; }
    else if (c === '"') q = true;
    else if (c === ';') { fila.push(campo); campo = ''; }
    else if (c === '\r') { /* CRLF */ }
    else if (c === '\n') { fila.push(campo); filas.push(fila); fila = []; campo = ''; }
    else campo += c;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  const [enc, ...datos] = filas;
  return datos.map((f) => Object.fromEntries(enc.map((h, i) => [h, f[i]?.replace(/^="(.*)"$/, '$1') ?? ''])));
}
async function descargar(pag, clic) {
  const [dl] = await Promise.all([pag.waitForEvent('download', { timeout: 60000 }), clic()]);
  const ruta = await dl.path();
  return { texto: readFileSync(ruta, 'utf8'), nombre: dl.suggestedFilename(), bytes: readFileSync(ruta) };
}

// ------------------------------------------------------------------ datos de prueba
TP = await token('propietario');
const suf = Date.now().toString(36).toUpperCase();
const ced = cedulaValida();
paso(`datos de prueba ${suf}, cliente ${ced}`);
const { cliente_id } = await rpc('cliente_guardar', { p: { identificacion: ced, nombre: `PRUEBA REPORTES ${suf}` } });
const mkProd = async (letra, precio, iva, costo) => {
  const { producto_id } = await rpc('producto_guardar', { p: { codigo: `RPT-${suf}-${letra}`, nombre: `PRUEBA REPORTE ${suf} ${letra}`, precio, iva_pct: iva } });
  if (costo !== null) await rpc('costo_guardar', { p_producto_id: producto_id, p_costo: costo, p_confiable: true });
  await rpc('stock_ajustar', { p_producto_id: producto_id, p_nuevo_stock: 100, p_nota: 'prueba de reportes' });
  return producto_id;
};
const A = await mkProd('A', 10, 15, 6);
const B = await mkProd('B', 20, 15, 12);
const C = await mkProd('C', 5, 0, 3);
const D = await mkProd('D', 8, 15, null); // sin costo registrado

const antes = await snap();
const antesMargen = await rpc('reporte_margen', { p_desde: hoy, p_hasta: hoy });

// S1 efectivo: A×2 + D×1 → base 28, IVA 4.20, total 32.20
const s1 = await rpc('venta_crear', { p: { cliente_id, items: [{ producto_id: A, cantidad: 2, precio_unit: 10 }, { producto_id: D, cantidad: 1, precio_unit: 8 }], pagos: [{ metodo: 'efectivo', monto: 32.2 }] } });
// S2 mixto: B + C×2 → base 15 % 20, base 0 % 10, IVA 3.00, total 33.00 (efectivo 13 + transferencia 20)
const s2 = await rpc('venta_crear', { p: { cliente_id, items: [{ producto_id: B, cantidad: 1, precio_unit: 20 }, { producto_id: C, cantidad: 2, precio_unit: 5 }], pagos: [{ metodo: 'efectivo', monto: 13 }, { metodo: 'transferencia', monto: 20 }] } });
// S3 crédito: A + B → base 30, IVA 4.50, total 34.50 (tarjeta 10 + crédito 24.50)
const s3 = await rpc('venta_crear', { p: { cliente_id, items: [{ producto_id: A, cantidad: 1, precio_unit: 10 }, { producto_id: B, cantidad: 1, precio_unit: 20 }], pagos: [{ metodo: 'tarjeta', monto: 10 }, { metodo: 'credito', monto: 24.5 }] } });
// S4 anulada: A → total 11.50
const s4 = await rpc('venta_crear', { p: { cliente_id, items: [{ producto_id: A, cantidad: 1, precio_unit: 10 }], pagos: [{ metodo: 'efectivo', monto: 11.5 }] } });
await rpc('venta_anular', { p_venta_id: s4.venta_id, p_motivo: 'prueba de reportes' });
// Nota de crédito sobre S3: devuelve A×1 → base 10, IVA 1.50, total 11.50. Solo se hace sobre una factura
// autorizada (revisión H10): se marca autorizada como lo haría el SRI.
{
  const pg = createRequire(import.meta.url)('pg');
  const db = new pg.Client({ host: '127.0.0.1', port: 54322, user: 'postgres', database: 'postgres' });
  await db.connect();
  await db.query(`update ventas set sri_estado = 'autorizada', sri_enviado = true, sri_ambiente = (select ambiente_sri from config where id = 1) where id = $1`, [s3.venta_id]);
  await db.end();
}
const { datos: itemsS3 } = await tabla(`venta_items?select=id,producto_id&venta_id=eq.${s3.venta_id}`);
const nc = await rpc('nc_crear', { p: { venta_id: s3.venta_id, motivo: 'Devolución de prueba', items: [{ venta_item_id: itemsS3.find((i) => i.producto_id === A).id, cantidad: 1, devuelve_stock: true }] } });
// Compra: A×10 a 6 (IVA 15) + C×10 a 3 (IVA 0) → base 15 % 60, base 0 % 30, IVA 9, total 99
const rucProv = `${cedulaValida()}001`;
const claveCompra = Array.from({ length: 49 }, () => Math.floor(Math.random() * 10)).join('').replace(/^0/, '1');
const numCompra = `001-001-${String(Date.now()).slice(-9)}`;
await rpc('compra_ingresar', { p: { proveedor: { ruc: rucProv, nombre: `PROVEEDOR PRUEBA ${suf}` }, numero_factura: numCompra, clave_acceso: claveCompra, fecha: hoy, origen: 'manual',
  items: [{ producto_id: A, descripcion: 'A', cantidad: 10, costo_unit: 6, iva_pct: 15 }, { producto_id: C, descripcion: 'C', cantidad: 10, costo_unit: 3, iva_pct: 0 }] } });

const despues = await snap();
const despuesMargen = await rpc('reporte_margen', { p_desde: hoy, p_hasta: hoy });

// ------------------------------------------------------------------ 1. deltas de la base (valores conocidos a mano)
paso('deltas de los RPC contra lo calculado a mano');
const dV = (k) => cent(Number(despues.ventas.totales[k]) - Number(antes.ventas.totales[k]));
assert.equal(despues.ventas.totales.n - antes.ventas.totales.n, 3, 'ventas emitidas +3 (si falla: otro agente vendió durante la prueba)');
casi(dV('total'), 99.7, 'Δ total'); casi(dV('subtotal'), 88, 'Δ subtotal'); casi(dV('iva'), 11.7, 'Δ IVA');
const dM = (m) => cent(metodo(despues.ventas.por_metodo, m) - metodo(antes.ventas.por_metodo, m));
casi(dM('efectivo'), 45.2, 'Δ efectivo'); casi(dM('transferencia'), 20, 'Δ transferencia'); casi(dM('tarjeta'), 10, 'Δ tarjeta'); casi(dM('credito'), 24.5, 'Δ crédito');
assert.equal(despues.ventas.anuladas.n - antes.ventas.anuladas.n, 1); casi(despues.ventas.anuladas.total - antes.ventas.anuladas.total, 11.5, 'Δ anuladas');
assert.equal(despues.ventas.notas_credito.n - antes.ventas.notas_credito.n, 1); casi(despues.ventas.notas_credito.total - antes.ventas.notas_credito.total, 11.5, 'Δ NC');
casi(Number(despues.ventas.ganancia) - Number(antes.ventas.ganancia), 28, 'Δ ganancia (32 de ventas − 4 de la devolución; D sin costo no cuenta)');
casi(metodo(despues.caja.por_metodo, 'efectivo') - metodo(antes.caja.por_metodo, 'efectivo'), 45.2, 'Δ efectivo esperado en caja');
casi(despues.caja.credito - antes.caja.credito, 24.5, 'Δ crédito en caja');
casi(despues.caja.total - antes.caja.total, 75.2, 'Δ total de caja (99.70 − crédito 24.50)');
const dI = (k) => cent(Number(despues.iva[k]) - Number(antes.iva[k]));
casi(dI('ventas_15'), 78, 'Δ ventas 15 %'); casi(dI('ventas_0'), 10, 'Δ ventas 0 %'); casi(dI('iva_ventas'), 11.7, 'Δ IVA ventas');
casi(dI('nc_15'), 10, 'Δ NC 15 %'); casi(dI('iva_nc'), 1.5, 'Δ IVA NC');
casi(dI('compras_15'), 60, 'Δ compras 15 %'); casi(dI('compras_0'), 30, 'Δ compras 0 %'); casi(dI('iva_compras'), 9, 'Δ IVA compras'); casi(dI('compras'), 90, 'Δ subtotal compras');
assert.equal(despues.pend - antes.pend, 2, 'pendientes del SRI +2 (la anulada no cuenta; S3 se autorizó para su nota de crédito)');
const fm = (arr, id) => arr.find((f) => f.producto_id === id);
// D se vendió sin costo: no entra a ganancia ni margen (null), y se informa aparte (venta_sin_costo).
const esperadoMargen = { [A]: [2, 20, 12, 8, 40], [B]: [2, 40, 24, 16, 40], [C]: [2, 10, 6, 4, 40], [D]: [1, 8, 0, null, null] };
for (const [id, [u, v, c, g, m]] of Object.entries(esperadoMargen)) {
  const f = fm(despuesMargen, Number(id)); assert.ok(f, `margen de ${id}`);
  const a = fm(antesMargen, Number(id)); assert.equal(a, undefined, 'producto nuevo, sin ventas antes');
  casi(f.unidades, u, `unidades ${id}`); casi(f.venta, v, `venta ${id}`); casi(f.costo, c, `costo ${id}`);
  if (g === null) assert.equal(f.ganancia, null, `ganancia ${id}`); else casi(f.ganancia, g, `ganancia ${id}`);
  if (m === null) assert.equal(f.margen, null, `margen ${id}`); else casi(f.margen, m, `margen ${id}`);
}
assert.equal(fm(despuesMargen, D).lineas_sin_costo, 1);
casi(fm(despuesMargen, D).venta_sin_costo, 8, 'venta sin costo de D');

// ------------------------------------------------------------------ 2. interfaz
const nav = await pw.chromium.launch();
const errores = [];
async function sesion(rol, ancho = 1366, alto = 768) {
  const ctx = await nav.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: 1, acceptDownloads: true });
  const pag = await ctx.newPage();
  pag.on('pageerror', (e) => errores.push(`${rol} pageerror: ${e.message}`));
  pag.on('console', (m) => { if (m.type() === 'error') errores.push(`${rol} console: ${m.text()}`); });
  await pag.goto(base + '/login');
  await pag.getByLabel('Correo').fill(`${rol}@facturador.test`);
  await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  return { ctx, pag };
}
const ir = async (pag, ruta, esperar) => { await pag.goto(base + ruta); await pag.locator(esperar).first().waitFor({ timeout: 60000 }); };
const txt = async (pag, id) => (await pag.getByTestId(id).innerText()).trim();
const dinN = (s) => Number(s.replace(/[$,\s−]/g, ''));
const foto = async (pag, nombre) => { await pag.evaluate(() => window.scrollTo(0, 0)); await pag.waitForTimeout(400); await pag.screenshot({ path: `${capt}reportes-${nombre}.png` }); await pag.screenshot({ path: `${capt}reportes-${nombre}-completa.png`, fullPage: true }); };
const tab = async (pag, nombre) => { await pag.getByRole('tab', { name: nombre, exact: true }).click(); };
// La base puede cambiar entre leer la pantalla y consultar el RPC (otros agentes): reintenta unos segundos.
async function igualARpc(leer, esperado, msg) {
  let ult;
  for (let i = 0; i < 6; i++) { ult = await leer(); const e = await esperado(); if (Math.abs(ult - e) < 0.005) return; await new Promise((r) => setTimeout(r, 700)); }
  assert.fail(`${msg}: pantalla ${ult}`);
}

// ---------- propietario, escritorio
{
  const { ctx, pag } = await sesion('propietario');
  await ir(pag, '/reportes', '[data-testid="resumen"]');
  paso('propietario: resumen de hoy');
  assert.match(await txt(pag, 'etiqueta-periodo'), new RegExp(`El ${dmy(hoy)}`));
  const rv = () => rpc('reporte_ventas', { p_desde: hoy, p_hasta: hoy });
  await igualARpc(async () => dinN(await txt(pag, 'r-total')), async () => (await rv()).totales.total, 'total del resumen');
  await igualARpc(async () => dinN(await txt(pag, 'r-ganancia')), async () => (await rv()).ganancia, 'ganancia del resumen');
  await igualARpc(async () => dinN(await txt(pag, 'r-anuladas')), async () => (await rv()).anuladas.total, 'anuladas del resumen');
  await igualARpc(async () => dinN(await txt(pag, 'r-nc')), async () => (await rv()).notas_credito.total, 'notas de crédito del resumen');
  const tbl = await pag.getByText('Cómo pagaron').locator('xpath=ancestor::section').innerText();
  for (const m of ['Efectivo', 'Transferencia', 'Tarjeta', 'Crédito']) assert.ok(tbl.includes(m), `método ${m} en el resumen`);
  const comp = await txt(pag, 'comparacion');
  assert.match(comp, /ayer|anteayer/, 'la comparación nombra el período anterior');
  paso(`  comparación: ${comp}`);
  // gráfico a escala
  const barras = await pag.locator('[data-testid="grafico-dias"] g[data-total]').evaluateAll((gs) => gs.map((g) => ({ total: Number(g.dataset.total), h: Number(g.querySelector('rect')?.getAttribute('height') ?? 0), dia: g.dataset.dia })));
  assert.ok(barras.some((b) => b.dia === hoy && b.total > 0), 'barra de hoy');
  const conVentas = barras.filter((b) => b.total > 0);
  const maxB = conVentas.reduce((a, b) => (b.total > a.total ? b : a));
  assert.ok(Math.abs(maxB.h - 186) < 1, `la barra más alta ocupa todo el alto útil (${maxB.h})`);
  for (const b of conVentas) assert.ok(Math.abs(b.h / b.total - maxB.h / maxB.total) < 0.01, 'altura proporcional al valor');
  assert.ok((await pag.locator('[data-testid="grafico-dias"] text').evaluateAll((ts) => ts.map((t) => t.textContent))).some((t) => t.includes('$')), 'etiquetas de valor');
  await foto(pag, 'resumen-1366');

  // períodos
  paso('propietario: selector de período');
  await pag.getByRole('radio', { name: 'Este mes' }).click();
  await pag.getByText(new RegExp(`Del 01/${String(MES).padStart(2, '0')}/${ANIO} al ${dmy(hoy)}`)).first().waitFor();
  await pag.getByTestId('comparacion').waitFor();
  assert.match(await txt(pag, 'comparacion'), /el mes pasado \(mismos días\)|No hubo ventas en el mes pasado/);
  await pag.getByRole('radio', { name: 'Mes pasado' }).click();
  await pag.getByTestId('resumen').waitFor();
  await pag.getByRole('radio', { name: 'Esta semana' }).click();
  await pag.getByTestId('resumen').waitFor();
  assert.match(await txt(pag, 'etiqueta-periodo'), /^Del \d\d\/\d\d\/\d{4} al \d\d\/\d\d\/\d{4}$|^El /);
  await pag.getByRole('radio', { name: 'Otro rango' }).click();
  await pag.getByLabel('Desde').fill(hoy); await pag.getByLabel('Hasta').fill(hoy);
  await pag.getByTestId('resumen').waitFor();
  await pag.getByRole('radio', { name: 'Hoy' }).click();
  await pag.getByTestId('resumen').waitFor();

  // pendientes
  paso('propietario: facturas pendientes de enviar al SRI');
  const caja = pag.getByTestId('pendientes-sri');
  await caja.waitFor();
  assert.match(await caja.innerText(), /Estas ventas aún no son facturas válidas/);
  assert.ok(await caja.getByRole('link', { name: /historial de ventas/i }).getAttribute('href') === '/vender/historial');
  await igualARpc(async () => Number(await txt(pag, 'pendientes-n')), pendientesRest, 'pendientes del SRI');
  assert.equal(await pag.getByTestId('pendientes-lista').count(), 0, 'la lista de pendientes empieza cerrada');
  await caja.getByRole('button', { name: /Ver la lista/ }).click();
  await pag.getByTestId('pendientes-lista').waitFor();
  assert.ok((await pag.getByTestId('pendientes-lista').innerText()).includes(s1.numero), 'la lista muestra mis ventas pendientes');
  await foto(pag, 'pendientes-1366');
  await caja.getByRole('button', { name: /Ocultar la lista/ }).click();

  // ventas (detalle) + CSV
  paso('propietario: ventas, detalle y CSV');
  await tab(pag, 'Ventas');
  await pag.getByTestId('lista-ventas').waitFor();
  await pag.getByRole('tabpanel').locator('table tbody tr').first().waitFor();
  const filasPantalla = await pag.getByRole('tabpanel').locator('table tbody tr').count();
  assert.ok(filasPantalla >= 1 && filasPantalla <= 50, 'página de máximo 50');
  await pag.getByRole('radio', { name: 'Anuladas' }).click();
  await pag.getByRole('tabpanel').locator('table tbody tr').first().waitFor();
  assert.ok((await pag.getByRole('tabpanel').locator('table tbody').innerText()).includes(s4.numero), 'filtro Anuladas muestra la anulada');
  assert.ok(!(await pag.getByRole('tabpanel').locator('table tbody').innerText()).includes(s1.numero), 'filtro Anuladas oculta las emitidas');
  await pag.getByRole('radio', { name: 'Todas' }).click();
  await pag.getByRole('tabpanel').locator('table tbody tr').first().waitFor();
  const dv = await descargar(pag, () => pag.getByRole('button', { name: /Exportar CSV/ }).click());
  assert.match(dv.nombre, new RegExp(`^ventas_${hoy}_${hoy}\\.csv$`));
  const filasCsv = parsearCsv(dv.texto);
  const mis = Object.fromEntries(filasCsv.filter((f) => [s1, s2, s3, s4].some((s) => s.numero === f['Número'])).map((f) => [f['Número'], f]));
  assert.equal(Object.keys(mis).length, 4, 'las 4 facturas están en el CSV');
  const chk = (f, o) => { for (const [k, v] of Object.entries(o)) typeof v === 'number' ? casi(f[k], v, `${f['Número']} ${k}`) : assert.equal(f[k], v, `${f['Número']} ${k}`); };
  chk(mis[s1.numero], { 'Subtotal 15%': 28, 'Subtotal 0%': 0, IVA: 4.2, Total: 32.2, Efectivo: 32.2, Estado: 'Emitida', Identificación: ced, Cliente: `PRUEBA REPORTES ${suf}` });
  chk(mis[s2.numero], { 'Subtotal 15%': 20, 'Subtotal 0%': 10, IVA: 3, Total: 33, Efectivo: 13, Transferencia: 20 });
  chk(mis[s3.numero], { 'Subtotal 15%': 30, 'Subtotal 0%': 0, IVA: 4.5, Total: 34.5, Tarjeta: 10, Crédito: 24.5, 'Estado SRI': 'Solo PRUEBAS: no válida' });
  chk(mis[s1.numero], { 'Estado SRI': 'Pendiente: no válida todavía' });
  chk(mis[s4.numero], { Total: 11.5, Estado: 'Anulada' });
  assert.ok(/^\d+\.\d\d$/.test(mis[s1.numero].Total), 'decimales con punto');
  assert.equal(dv.bytes.subarray(0, 3).toString('hex'), 'efbbbf', 'BOM');
  assert.ok(dv.texto.includes('\r\n'), 'CRLF');
  // el CSV suma lo que dice la pantalla
  const sumaEmitidas = cent(filasCsv.filter((f) => f.Estado === 'Emitida').reduce((s, f) => s + Number(f.Total), 0));
  const subEmitidas = cent(filasCsv.filter((f) => f.Estado === 'Emitida').reduce((s, f) => s + Number(f['Subtotal 15%']) + Number(f['Subtotal 0%']), 0));
  const ivaEmitidas = cent(filasCsv.filter((f) => f.Estado === 'Emitida').reduce((s, f) => s + Number(f.IVA), 0));
  assert.equal(filasCsv.filter((f) => f.Estado === 'Emitida').length, Number(await txt(pag, 'd-n')), 'n del CSV = n de la pantalla');
  casi(sumaEmitidas, dinN(await txt(pag, 'd-total')), 'CSV total = pantalla');
  casi(subEmitidas, dinN(await txt(pag, 'd-subtotal')), 'CSV subtotal = pantalla');
  casi(ivaEmitidas, dinN(await txt(pag, 'd-iva')), 'CSV IVA = pantalla');
  assert.match(await txt(pag, 'resultado-exportacion'), /coincide con el total de arriba/);
  await foto(pag, 'ventas-1366');

  // notas de crédito + CSV
  paso('propietario: notas de crédito y CSV');
  await tab(pag, 'Notas de crédito');
  await pag.getByTestId('lista-nc').waitFor();
  await pag.getByRole('tabpanel').locator('table tbody tr').first().waitFor();
  const dn = await descargar(pag, () => pag.getByRole('button', { name: /Exportar CSV/ }).click());
  const ncs = parsearCsv(dn.texto);
  const miNc = ncs.find((f) => f['Número'] === nc.numero);
  assert.ok(miNc, 'mi nota de crédito en el CSV');
  chk(miNc, { 'Subtotal 15%': 10, IVA: 1.5, Total: 11.5, 'Factura que corrige': s3.numero, Motivo: 'Devolución de prueba', Identificación: ced });
  casi(cent(ncs.filter((f) => f.Estado === 'Emitida').reduce((s, f) => s + Number(f.Total), 0)), dinN(await txt(pag, 'd-total')), 'CSV NC = pantalla');

  // compras + CSV
  paso('propietario: compras y CSV');
  await tab(pag, 'Compras');
  await pag.getByTestId('lista-compras').waitFor();
  await pag.getByText(numCompra).first().waitFor();
  const dc = await descargar(pag, () => pag.getByRole('button', { name: /Exportar CSV/ }).click());
  const compras = parsearCsv(dc.texto);
  const mc = compras.find((f) => f.Factura === numCompra);
  assert.ok(mc, 'mi compra en el CSV');
  chk(mc, { 'RUC proveedor': rucProv, Proveedor: `PROVEEDOR PRUEBA ${suf}`, 'Clave de acceso': claveCompra, 'Base 15%': 60, 'Base 0%': 30, IVA: 9, Total: 99 });
  const sc = (k) => cent(compras.reduce((s, f) => s + Number(f[k]), 0));
  casi(sc('Base 15%'), dinN(await txt(pag, 'c-b15')), 'compras base 15 % = pantalla'); casi(sc('Base 0%'), dinN(await txt(pag, 'c-b0')), 'compras base 0 % = pantalla');
  casi(sc('IVA'), dinN(await txt(pag, 'c-iva')), 'compras IVA = pantalla'); casi(sc('Total'), dinN(await txt(pag, 'c-total')), 'compras total = pantalla');
  assert.equal(compras.length, Number(await txt(pag, 'c-n')));
  await foto(pag, 'compras-1366');

  // IVA del mes
  paso('propietario: IVA del mes');
  await tab(pag, 'IVA del mes');
  await pag.getByTestId('iva-mes').waitFor();
  await pag.locator('[data-valor="ventas_15"]').waitFor();
  assert.match(await txt(pag, 'aviso-iva'), /Cifras de control tomadas de este sistema; la declaración oficial la prepara su contadora con los datos del SRI\./);
  const ivaNow = await rpc('reporte_iva', { p_anio: ANIO, p_mes: MES });
  const val = async (id) => dinN(await pag.locator(`[data-valor="${id}"]`).innerText());
  for (const [id, k] of [['ventas_15', 'ventas_15'], ['ventas_0', 'ventas_0'], ['iva_ventas', 'iva_ventas'], ['nc_15', 'nc_15'], ['iva_nc', 'iva_nc'], ['compras_15', 'compras_15'], ['compras_0', 'compras_0'], ['iva_compras', 'iva_compras']]) {
    await igualARpc(() => val(id), async () => Number((await rpc('reporte_iva', { p_anio: ANIO, p_mes: MES }))[k]), `IVA ${id}`);
  }
  const aPagar = cent(Number(ivaNow.iva_ventas) - Number(ivaNow.iva_nc) - Number(ivaNow.iva_compras));
  await igualARpc(() => val('resultado'), async () => { const r = await rpc('reporte_iva', { p_anio: ANIO, p_mes: MES }); return Math.abs(cent(Number(r.iva_ventas) - Number(r.iva_nc) - Number(r.iva_compras))); }, 'resultado IVA');
  assert.match(await pag.locator('[data-linea="resultado"]').innerText(), aPagar >= 0 ? /IVA a pagar/ : /Crédito tributario/);
  assert.equal(await pag.locator('[data-linea]').count(), 12, 'hoja de trabajo con 12 líneas');
  assert.ok((await pag.locator('[data-linea="ventas_15"] p').nth(1).innerText()).length > 20, 'cada cifra trae su explicación');
  const di = await descargar(pag, () => pag.getByRole('button', { name: /Exportar CSV/ }).click());
  const filasIva = parsearCsv(di.texto);
  const enCsv = (c) => Number(filasIva.find((f) => f.Concepto.startsWith(c))['Valor (USD)']);
  casi(enCsv('Ventas con IVA (15'), await val('ventas_15'), 'CSV IVA ventas 15 % = pantalla');
  casi(enCsv('IVA pagado en compras'), await val('iva_compras'), 'CSV IVA compras = pantalla');
  casi(enCsv('IVA cobrado en ventas'), await val('iva_ventas'), 'CSV IVA ventas = pantalla');
  await foto(pag, 'iva-1366');

  // márgenes
  paso('propietario: márgenes');
  await tab(pag, 'Márgenes');
  await pag.getByTestId('margenes').waitFor();
  await pag.getByLabel('Buscar por código o nombre').fill(`PRUEBA REPORTE ${suf}`);
  await pag.getByRole('link', { name: `PRUEBA REPORTE ${suf} A` }).last().waitFor();
  const filaDe = async (letra) => (await pag.getByRole('tabpanel').locator('table tbody tr', { has: pag.getByText(`RPT-${suf}-${letra}`) }).last().innerText()).replace(/\s+/g, ' ');
  const verFila = async (letra, u, v, c, g, m) => {
    const t = await filaDe(letra);
    for (const x of [`$${v.toFixed(2)}`, `$${c.toFixed(2)}`, g === null ? '—' : `$${g.toFixed(2)}`, m === null ? '—' : `${m}%`]) assert.ok(t.includes(x), `fila ${letra} debe contener ${x}: ${t}`);
    assert.ok(new RegExp(`(^| )${u}( |$)`).test(t.replace(/\$[\d,.]+/g, '')), `unidades ${u} en ${t}`);
  };
  await verFila('A', 2, 20, 12, 8, 40); await verFila('B', 2, 40, 24, 16, 40); await verFila('C', 2, 10, 6, 4, 40); await verFila('D', 1, 8, 0, null, null);
  assert.ok((await filaDe('D')).includes('Sin costo: no se calcula'), 'D marcado sin costo');
  const hrefA = await pag.getByRole('link', { name: `PRUEBA REPORTE ${suf} A` }).last().getAttribute('href');
  assert.equal(hrefA, `/precios?producto=${A}`);
  // la ganancia de la búsqueda ya no cuenta los $8 de D sin costo (antes: $36)
  assert.match(await txt(pag, 'm-busqueda'), /La búsqueda muestra 4 productos: venta \$78\.00, ganancia \$28\.00/);
  await pag.getByLabel('Buscar por código o nombre').fill('');
  await pag.getByTestId('margenes').getByText('Sin costo registrado').first().waitFor();
  await igualARpc(async () => dinN(await txt(pag, 'm-ganancia')), async () => (await rpc('reporte_margen', { p_desde: hoy, p_hasta: hoy })).reduce((s, f) => s + Number(f.ganancia), 0), 'ganancia total de márgenes');
  const dm = await descargar(pag, () => pag.getByRole('button', { name: /Exportar CSV/ }).click());
  const margenes = parsearCsv(dm.texto);
  const g = (arr) => cent(arr.reduce((s, f) => s + Number(f.Ganancia || 0), 0));
  casi(g(margenes), dinN(await txt(pag, 'm-ganancia')), 'CSV ganancia = pantalla');
  casi(cent(margenes.reduce((s, f) => s + Number(f['Venta (sin IVA)']), 0)), dinN(await txt(pag, 'm-venta')), 'CSV venta = pantalla');
  casi(cent(margenes.reduce((s, f) => s + Number(f.Costo), 0)), dinN(await txt(pag, 'm-costo')), 'CSV costo = pantalla');
  const fa = margenes.find((f) => f['Código'] === `RPT-${suf}-A`);
  casi(fa.Ganancia, 8, 'CSV ganancia A'); casi(fa['Margen %'], 40, 'CSV margen A');
  await foto(pag, 'margenes-1366');
  // orden
  await pag.getByLabel('Ordenar por').selectOption({ label: 'Nombre' });
  await pag.getByRole('radio', { name: 'Menor primero' }).click();
  await pag.getByRole('tabpanel').locator('table tbody tr').first().waitFor();
  await ctx.close();
}

// ---------- propietario, cierre de caja
{
  const { ctx, pag } = await sesion('propietario');
  await ir(pag, '/reportes/caja', '[data-testid="cierre-caja"]');
  await pag.getByTestId('c-esperado').waitFor();
  paso('propietario: cierre de caja');
  assert.match(await txt(pag, 'aviso-conteo'), /no se guarda en el sistema/);
  const cajaNow = () => rpc('reporte_caja', { p_fecha: hoy });
  await igualARpc(async () => dinN(await txt(pag, 'c-esperado')), async () => metodo((await cajaNow()).por_metodo, 'efectivo'), 'efectivo esperado');
  await igualARpc(async () => dinN(await txt(pag, 'c-transferencia')), async () => metodo((await cajaNow()).por_metodo, 'transferencia'), 'transferencias');
  await igualARpc(async () => dinN(await txt(pag, 'c-credito')), async () => (await cajaNow()).credito, 'crédito');
  await igualARpc(async () => dinN(await txt(pag, 'c-total')), async () => (await cajaNow()).total, 'total de caja');
  const esperado = dinN(await txt(pag, 'c-esperado'));
  // conteo directo
  const campo = pag.locator('#contado-total');
  await campo.fill(String(cent(esperado + 5))); await campo.blur();
  let d = pag.getByTestId('diferencia');
  assert.match(await d.innerText(), /Sobra/); casi(await d.getAttribute('data-valor'), 5, 'sobra 5');
  assert.match(await d.innerText(), /\$5\.00/);
  await campo.fill(String(cent(esperado - 3.5))); await campo.blur();
  assert.match(await d.innerText(), /Falta/); casi(await d.getAttribute('data-valor'), -3.5, 'falta 3.50'); assert.match(await d.innerText(), /\$3\.50/);
  await campo.fill(String(esperado)); await campo.blur();
  assert.match(await d.innerText(), /Cuadra/);
  // conteo por billetes: 1×20 + 2×5 + 3×1 + monedas 1.25 = 34.25
  await pag.getByRole('radio', { name: 'Contar por billetes' }).click();
  for (const [id, v] of [['den-20', '1'], ['den-10', '0'], ['den-5', '2'], ['den-1', '3'], ['den-monedas', '1.25']]) { await pag.locator(`#${id}`).fill(v); await pag.locator(`#${id}`).blur(); }
  assert.equal(dinN(await txt(pag, 'contado')), 34.25, 'suma por billetes');
  casi(await d.getAttribute('data-valor'), cent(34.25 - esperado), 'diferencia por billetes');
  await foto(pag, 'caja-1366');
  // recibo de 80 mm
  await pag.emulateMedia({ media: 'print' });
  assert.equal(await pag.getByTestId('recibo-caja').evaluate((e) => getComputedStyle(e).display), 'block', 'el recibo se ve al imprimir');
  assert.deepEqual(await pag.evaluate(() => [...document.body.children].filter((c) => !c.classList.contains('recibo-caja')).map((c) => getComputedStyle(c).display).filter((d) => d !== 'none')), [], 'todo lo demás se oculta al imprimir');
  const recibo = await pag.getByTestId('recibo-caja').evaluate((e) => e.textContent);
  for (const t of ['CIERRE DE CAJA', 'EFECTIVO ESPERADO', 'Firma de quien cierra', dmy(hoy), 'Usuario']) assert.ok(recibo.includes(t), `recibo contiene ${t}`);
  const pdf = await pag.pdf({ preferCSSPageSize: true });
  writeFileSync(`${capt}reportes-recibo-caja.pdf`, pdf);
  const paginas = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  assert.equal(paginas, 1, 'el recibo cabe en una sola página');
  const ancho = await pag.getByTestId('recibo-caja').evaluate((e) => e.getBoundingClientRect().width);
  assert.ok(ancho > 270 && ancho < 290, `el recibo mide 74 mm (≈280 px) de ancho, mide ${ancho}`);
  await pag.emulateMedia({ media: 'screen' });
  await pag.screenshot({ path: `${capt}reportes-recibo-pantalla.png` });
  // otra fecha
  await pag.getByLabel('Fecha').fill('2026-01-05');
  await pag.getByText('Caja del 05/01/2026').waitFor();
  await ctx.close();
}

// ---------- cajero
{
  const { ctx, pag } = await sesion('cajero');
  await ir(pag, '/reportes/caja', '[data-testid="cierre-caja"]');
  await pag.getByTestId('c-esperado').waitFor();
  paso('cajero: solo cierre de caja, sin costos ni márgenes');
  const cuerpo = await pag.locator('body').innerText();
  assert.ok(!/ganancia|margen|costo/i.test(cuerpo), `el cajero no ve ganancia/margen/costo: ${cuerpo.match(/ganancia|margen|costo/i)}`);
  assert.ok(!/ganancia|margen|costo/i.test(await pag.locator('body').textContent()), 'ni en el recibo oculto');
  const menu = (await pag.locator('aside nav a').allInnerTexts()).map((t) => t.trim());
  assert.ok(menu.includes('Cierre de caja') && !menu.includes('Reportes'), `menú del cajero: ${menu}`);
  await igualARpc(async () => dinN(await txt(pag, 'c-esperado')), async () => metodo((await rpc('reporte_caja', { p_fecha: hoy })).por_metodo, 'efectivo'), 'efectivo esperado del cajero');
  await pag.locator('#contado-total').fill('10'); await pag.locator('#contado-total').blur();
  await pag.getByTestId('diferencia').waitFor();
  await foto(pag, 'caja-cajero-1366');
  await pag.goto(base + '/reportes');
  await pag.getByText('No tiene acceso').waitFor();
  const acceso = await pag.locator('body').innerText();
  assert.ok(!/Resumen|IVA del mes|Márgenes/.test(acceso), 'el cajero no ve los reportes');
  await pag.setViewportSize({ width: 390, height: 844 });
  await pag.goto(base + '/reportes/caja'); await pag.getByTestId('c-esperado').waitFor();
  assert.ok(await pag.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'sin scroll horizontal en 390 px (cajero)');
  await pag.locator('#contado-total').fill('10'); await pag.locator('#contado-total').blur();
  await foto(pag, 'caja-cajero-390');
  await ctx.close();
}

// ---------- contadora
{
  const { ctx, pag } = await sesion('contadora');
  await ir(pag, '/reportes', '[data-testid="resumen"]');
  paso('contadora: ve todo y no puede editar nada');
  await pag.getByTestId('r-ganancia').waitFor();
  for (const t of ['Ventas', 'Notas de crédito', 'Compras', 'IVA del mes', 'Márgenes']) {
    await tab(pag, t);
    await pag.getByRole('tabpanel').locator('table, [data-testid="iva-mes"], [data-testid="margenes"], [data-testid="lista-compras"]').first().waitFor({ timeout: 30000 }).catch(() => undefined);
    assert.ok(!/No tiene acceso/.test(await pag.locator('main').innerText()), `contadora abre ${t}`);
  }
  const botones = await pag.locator('main button').allInnerTexts();
  assert.ok(!botones.some((b) => /anular|guardar|editar|eliminar|borrar|nuevo|nueva|aplicar|emitir|enviar al sri/i.test(b)), `la contadora no tiene botones de edición: ${botones}`);
  await tab(pag, 'Márgenes');
  assert.ok(await pag.getByTestId('margenes').isVisible());
  await tab(pag, 'Resumen');
  await pag.getByTestId('r-margen').waitFor({ timeout: 30000 });
  await ctx.close();
}

// ---------- teléfono 390 px: propietario
{
  const { ctx, pag } = await sesion('propietario', 390, 844);
  await ir(pag, '/reportes', '[data-testid="resumen"]');
  paso('propietario en 390 px');
  await pag.getByTestId('r-total').waitFor();
  await foto(pag, 'resumen-390');
  const sinScroll = async (n) => assert.ok(await pag.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `sin scroll horizontal de página: ${n}`);
  await sinScroll('resumen');
  await pag.getByTestId('pendientes-sri').getByRole('button', { name: /Ver la lista/ }).click();
  await pag.getByTestId('pendientes-lista').waitFor();
  await sinScroll('pendientes');
  await foto(pag, 'pendientes-390');
  await pag.getByTestId('pendientes-sri').getByRole('button', { name: /Ocultar la lista/ }).click();
  for (const [t, id, nombre] of [['Ventas', 'lista-ventas', 'ventas'], ['Compras', 'lista-compras', 'compras'], ['IVA del mes', 'iva-mes', 'iva'], ['Márgenes', 'margenes', 'margenes']]) {
    await tab(pag, t); await pag.getByTestId(id).waitFor(); await pag.waitForTimeout(1200);
    await sinScroll(t);
    await foto(pag, `${nombre}-390`);
  }
  const tarjetas = await pag.evaluate(() => getComputedStyle(document.querySelector('table')).display);
  assert.equal(tarjetas, 'block', 'las tablas se vuelven tarjetas en el teléfono');
  await pag.goto(base + '/reportes/caja'); await pag.getByTestId('c-esperado').waitFor();
  await sinScroll('caja');
  await foto(pag, 'caja-390');
  await ctx.close();
}

await nav.close();
assert.deepEqual(errores.filter((e) => !/favicon/.test(e)), [], 'sin errores de consola ni de página');
console.log('TODO OK');
