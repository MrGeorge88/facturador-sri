// E2E de /cuentas y /clientes contra la pila local. Uso: node tests/e2e/cuentas.mjs [http://127.0.0.1:3100]
// No asume números absolutos (otros agentes venden en la misma base): crea sus propios clientes con
// identificación única y compara siempre contra lo que lee de la API REST justo antes y después.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const base = process.argv[2] || 'http://127.0.0.1:3100';
const capt = new URL('./capturas/', import.meta.url).pathname;
mkdirSync(capt, { recursive: true });
const env = Object.fromEntries(readFileSync(new URL('../../dev/claves.env', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const SUPA = env.NEXT_PUBLIC_SUPABASE_URL, ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// ---------------------------------------------------------------- API REST (verificación independiente de la pantalla)
async function token(rol) {
  const r = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${rol}@facturador.test`, password: 'facturador1234' }) });
  const j = await r.json(); assert.ok(j.access_token, `login REST ${rol}`); return j.access_token;
}
const api = (tk) => async (ruta, opciones = {}) => {
  const r = await fetch(`${SUPA}/rest/v1/${ruta}`, { ...opciones, headers: { apikey: ANON, Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json', ...(opciones.headers || {}) } });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) throw new Error(`${ruta}: ${t}`);
  return j;
};
const rpc = (a, nombre, args) => a(`rpc/${nombre}`, { method: 'POST', body: JSON.stringify(args) });

// Cédula ecuatoriana válida única (provincia 17, tercer dígito < 6, módulo 10)
function cedulaGenerada() {
  for (;;) {
    const d = [1, 7, Math.floor(Math.random() * 6), ...Array.from({ length: 6 }, () => Math.floor(Math.random() * 10))];
    let s = 0; d.forEach((x, i) => { let v = x * (i % 2 === 0 ? 2 : 1); if (v > 9) v -= 9; s += v; });
    return d.join('') + ((10 - (s % 10)) % 10);
  }
}
const dinero = (n) => `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

const nav = await pw.chromium.launch();
const errores = [];
let tolerar = null; // URL cuyo error de red es ESPERADO en este momento (rechazos de negocio con HTTP 400)
async function sesion(rol, viewport = { width: 1366, height: 768 }) {
  const ctx = await nav.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { window.__imprimio = 0; window.print = () => { window.__imprimio++; }; });
  const pag = await ctx.newPage();
  pag.on('pageerror', (e) => errores.push(`[${rol}] pageerror: ${e.message}`));
  pag.on('console', (m) => {
    if (m.type() !== 'error') return;
    const u = m.location()?.url || '';
    if (tolerar && u.includes(tolerar)) return;
    if (u.includes('/api/sri/emitir')) return; // la ruta del SRI la construye otro agente; su ausencia no debe romper el flujo
    errores.push(`[${rol}] console.error: ${m.text()} ${u}`);
  });
  await pag.goto(base + '/login');
  await pag.getByLabel('Correo').waitFor({ timeout: 90000 });
  await pag.getByLabel('Correo').fill(`${rol}@facturador.test`);
  await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
  await pag.waitForFunction(() => /al día/i.test(document.body.innerText), null, { timeout: 90000 });
  return { ctx, pag };
}
const sinScrollHorizontal = async (pag, donde) => {
  const [sw, iw] = await pag.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(sw <= iw + 1, `scroll horizontal en ${donde}: ${sw} > ${iw}`);
};
const textoPagina = (pag) => pag.evaluate(() => document.body.innerText);
const sinCostos = async (pag, donde) => {
  const t = await textoPagina(pag);
  assert.ok(!/costo|margen|ganancia/i.test(t), `el cajero ve costos/márgenes en ${donde}: ${(t.match(/.{0,30}(costo|margen|ganancia).{0,30}/i) || [''])[0]}`);
};

// ---------------------------------------------------------------- Preparación
const tkCajero = await token('cajero'), tkProp = await token('propietario'), tkConta = await token('contadora');
const apiC = api(tkCajero), apiP = api(tkProp);

// Cliente propio y tres artículos con buen stock y poco movimiento (para no chocar con otros agentes)
const identTaller = cedulaGenerada();
const nombreTaller = `TALLER PRUEBA ${identTaller.slice(-4)}`;
const { cliente_id: clienteTaller } = await rpc(apiC, 'cliente_guardar', { p: { identificacion: identTaller, nombre: nombreTaller, telefono: '0987654321' } });
const cands = await apiC('productos?select=id,codigo,nombre,precio,precio_oferta,iva_pct,stock&activo=eq.true&stock=gte.12&precio=gte.0.5&limit=60');
const buenos = cands.filter((p) => /^[A-Za-z0-9-]{3,}$/.test(p.codigo)).sort(() => Math.random() - 0.5); // al azar: otros agentes venden los mismos artículos
assert.ok(buenos.length >= 4, 'hay artículos de prueba');
const [A, B, C, D] = buenos.slice(0, 4);
const stockDe = async (id, a = apiC) => Number((await a(`productos?select=stock&id=eq.${id}`))[0].stock);
console.log('Cliente', nombreTaller, identTaller, '· artículos', [A, B, C, D].map((p) => p.codigo).join(', '));

// ================================================================ CAJERO (teléfono)
let cuentaId;
{
  const { ctx, pag } = await sesion('cajero', { width: 390, height: 844 });
  await pag.goto(base + '/cuentas');
  await pag.getByRole('heading', { name: 'Cuentas abiertas' }).waitFor();
  await pag.getByTestId('abrir-cuenta').waitFor();
  await pag.waitForFunction(() => !document.body.innerText.includes('Cargando'), null, { timeout: 15000 });
  await sinScrollHorizontal(pag, 'lista de cuentas 390');
  await pag.screenshot({ path: `${capt}cuentas-lista-390.png` });

  // Abrir cuenta para el cliente existente (búsqueda por cédula)
  await pag.getByTestId('abrir-cuenta').click();
  await pag.getByTestId('sel-cliente').fill(identTaller);
  await pag.getByRole('option').filter({ hasText: nombreTaller }).click();
  await pag.getByTestId('nota-cuenta').fill('Taller de prueba e2e');
  await pag.screenshot({ path: `${capt}cuentas-abrir-390.png` });
  await pag.getByTestId('confirmar-abrir').click();
  await pag.waitForURL(/\/cuentas\/\d+$/);
  cuentaId = Number(pag.url().split('/').pop());
  await pag.getByRole('heading', { name: nombreTaller }).waitFor();
  console.log('Cuenta abierta N.º', cuentaId);

  // Agregar al estilo caja: código exacto + Enter
  const buscar = pag.getByTestId('buscar-articulo');
  const aviso = pag.getByTestId('aviso-agregar');
  const stock0 = { A: await stockDe(A.id), B: await stockDe(B.id), C: await stockDe(C.id) };
  const agregarCodigo = async (p, previo) => {
    await buscar.fill(p.codigo);
    await pag.locator(`[data-codigo="${p.codigo}"]`).first().waitFor();
    await buscar.press('Enter');
    await aviso.filter({ hasText: 'Agregado' }).waitFor();
    await pag.locator(`[data-item-codigo="${p.codigo}"]`).first().waitFor();
    // el stock bajó en el acto
    const ahora = await stockDe(p.id);
    assert.equal(ahora, previo - 1, `stock de ${p.codigo} bajó 1`);
    return ahora;
  };
  let sA = await agregarCodigo(A, stock0.A);
  const sB = await agregarCodigo(B, stock0.B);
  const sC = await agregarCodigo(C, stock0.C);
  sA = await agregarCodigo(A, sA); // A dos veces
  await pag.waitForFunction((c) => document.querySelectorAll(`[data-item-codigo="${c}"]`).length === 2, A.codigo);
  assert.ok(await pag.getByRole('heading', { name: /^Hoy/ }).count() >= 1, 'artículos agrupados bajo "Hoy"');
  await pag.screenshot({ path: `${capt}cuentas-detalle-390.png` });
  await sinScrollHorizontal(pag, 'detalle de cuenta 390');
  // La barra de totales queda pegada justo debajo del encabezado al bajar
  await pag.evaluate(() => window.scrollTo(0, 400));
  await pag.waitForTimeout(300);
  const [bajoEnc, topBarra] = await pag.evaluate(() => [document.querySelector('header').getBoundingClientRect().bottom, document.querySelector('[data-testid=barra-totales]').getBoundingClientRect().top]);
  assert.ok(Math.abs(bajoEnc - topBarra) <= 2, `barra de totales pegada al encabezado (${bajoEnc} vs ${topBarra})`);
  await pag.screenshot({ path: `${capt}cuentas-detalle-390-bajando.png` });
  await pag.evaluate(() => window.scrollTo(0, 0));

  // Cajero: cobrar por debajo del piso → mensaje de la base, sin mover stock
  await pag.getByTestId('mas-opciones').click();
  await buscar.fill(B.codigo);
  await pag.locator(`[data-codigo="${B.codigo}"]`).first().waitFor();
  const campoPrecio = pag.getByLabel(/^Precio con IVA de/);
  tolerar = 'rpc/cuenta_agregar';
  await campoPrecio.fill('0.10');
  await campoPrecio.press('Enter');
  await aviso.filter({ hasText: 'Precio por debajo' }).waitFor();
  tolerar = null;
  assert.equal(await stockDe(B.id), sB, 'un rechazo no mueve el stock');
  await pag.getByTestId('mas-opciones').click();
  await buscar.fill('');
  await sinCostos(pag, 'detalle de cuenta (cajero)');

  // Quitar C con confirmación explícita → el stock vuelve
  await pag.getByTestId(`quitar-${C.codigo}`).click();
  await pag.getByRole('button', { name: 'Quitar artículo' }).waitFor();
  await pag.getByRole('button', { name: 'Quitar artículo' }).click();
  await pag.waitForFunction((c) => !document.querySelector(`[data-item-codigo="${c}"]`), C.codigo);
  assert.equal(await stockDe(C.id), sC + 1, 'el stock de C volvió');

  // Abono de $1.00 en efectivo
  const antes = (await apiC(`v_cuentas?select=total,abonado,saldo&id=eq.${cuentaId}`))[0];
  await pag.getByTestId('registrar-abono').click();
  await pag.getByLabel('Monto del abono').fill('1.00');
  await pag.getByTestId('guardar-abono').click();
  await pag.getByTestId('lista-abonos').waitFor();
  const desp = (await apiC(`v_cuentas?select=total,abonado,saldo&id=eq.${cuentaId}`))[0];
  assert.equal(r2(Number(desp.abonado)), 1, 'abonado = 1.00');
  assert.equal(r2(Number(desp.saldo)), r2(Number(antes.total) - 1), 'saldo = total - abono');
  await pag.getByTestId('saldo').filter({ hasText: dinero(desp.saldo) }).waitFor();
  console.log('Saldo en pantalla', await pag.getByTestId('saldo').innerText(), '· total', dinero(desp.total));
  assert.equal((await apiC(`cuenta_abonos?select=id&cuenta_id=eq.${cuentaId}`)).length, 1, 'un solo abono');
  // Recibo imprimible
  await pag.getByRole('button', { name: 'Imprimir recibo' }).click();
  await pag.getByTestId('recibo-abono').waitFor({ state: 'attached' });
  await pag.waitForFunction(() => window.__imprimio >= 1);
  assert.match(await pag.getByTestId('zona-impresion').innerText(), /RECIBO DE ABONO/i);

  // WhatsApp (con teléfono): abre wa.me con el texto y no afirma que se envió
  await pag.evaluate(() => { window.open = (u) => { window.__abierto = u; return null; }; });
  await pag.getByTestId('whatsapp').click();
  const wa = await pag.evaluate(() => window.__abierto);
  assert.match(wa, /^https:\/\/wa\.me\/593987654321\?text=/);
  const texto = decodeURIComponent(wa.split('?text=')[1]);
  assert.match(texto, /Saldo: \$/); assert.match(texto, /Abonado: \$1\.00/); assert.ok(!/costo|margen|ganancia/i.test(texto));
  await pag.getByText('Falta que usted lo envíe').waitFor();
  await sinCostos(pag, 'detalle tras abono (cajero)');
  assert.match(await textoPagina(pag), /como máximo una vez al mes/);

  // Una segunda cuenta para el mismo cliente lleva a la existente
  await pag.goto(base + '/cuentas');
  await pag.getByTestId('totales-abiertas').waitFor();
  await pag.getByTestId('abrir-cuenta').click();
  await pag.getByTestId('sel-cliente').fill(identTaller);
  await pag.getByRole('option').filter({ hasText: nombreTaller }).click();
  await pag.getByText(`ya tiene la cuenta N.º ${cuentaId}`).waitFor();
  await pag.getByTestId('confirmar-abrir').click();
  await pag.waitForURL(new RegExp(`/cuentas/${cuentaId}$`));
  assert.equal((await apiC(`cuentas?select=id&cliente_id=eq.${clienteTaller}&estado=eq.abierta`)).length, 1, 'una sola cuenta abierta');

  // Lista de abiertas con esta cuenta
  await pag.goto(base + '/cuentas');
  await pag.getByText(nombreTaller).first().waitFor();
  await sinScrollHorizontal(pag, 'lista con datos 390');
  await sinCostos(pag, 'lista de cuentas (cajero)');
  await pag.screenshot({ path: `${capt}cuentas-lista-390.png` });
  await pag.setViewportSize({ width: 1366, height: 768 });
  await pag.screenshot({ path: `${capt}cuentas-lista-1366.png` });
  await pag.goto(base + `/cuentas/${cuentaId}`);
  await pag.getByTestId('items-cuenta').waitFor();
  await pag.screenshot({ path: `${capt}cuentas-detalle-1366.png`, fullPage: false });
  await ctx.close();
}

// ================================================================ PROPIETARIO
let ventaId, numeroFactura;
{
  const { ctx, pag } = await sesion('propietario');
  await pag.goto(base + `/cuentas/${cuentaId}`);
  await pag.getByTestId('items-cuenta').waitFor();
  const buscar = pag.getByTestId('buscar-articulo');

  // Cambiar el precio de un artículo (D): +$1.00 sobre el PVP vigente
  const pvpD = r2((D.precio_oferta ?? D.precio) * (1 + (D.iva_pct ?? 15) / 100));
  const nuevoPvp = r2(pvpD + 1);
  await pag.getByTestId('mas-opciones').click();
  await buscar.fill(D.codigo);
  await pag.locator(`[data-codigo="${D.codigo}"]`).first().waitFor();
  await pag.getByTestId('info-costo').waitFor(); // el propietario sí ve costo y margen
  const campoPrecio = pag.getByLabel(/^Precio con IVA de/);
  await campoPrecio.fill(String(nuevoPvp));
  const stockD0 = await stockDe(D.id, apiP);
  await campoPrecio.press('Enter');
  await pag.getByTestId('aviso-agregar').filter({ hasText: 'Agregado' }).waitFor();
  assert.equal(await stockDe(D.id, apiP), stockD0 - 1, 'D bajó 1');
  await pag.locator(`[data-item-codigo="${D.codigo}"]`).first().waitFor();
  const itemD = (await apiP(`cuenta_items?select=precio_unit,iva_pct&cuenta_id=eq.${cuentaId}&producto_id=eq.${D.id}`))[0];
  assert.equal(r2(Number(itemD.precio_unit) * (1 + Number(itemD.iva_pct) / 100)), nuevoPvp, 'el precio cambiado quedó guardado');
  console.log('Precio de', D.codigo, 'cambiado de', dinero(pvpD), 'a', dinero(nuevoPvp));

  // Cerrar y facturar con el saldo en efectivo
  const stocks = {};
  for (const p of [A, B, C, D]) stocks[p.id] = await stockDe(p.id, apiP);
  const cuentaAntes = (await apiP(`v_cuentas?select=*&id=eq.${cuentaId}`))[0];
  const itemsAntes = await apiP(`cuenta_items?select=producto_id,cantidad,precio_unit&cuenta_id=eq.${cuentaId}&quitado=eq.false`);
  await pag.getByTestId('cerrar-y-facturar').click();
  await pag.getByTestId('aviso-cierre').filter({ hasText: 'Se emite una sola factura por todo. El stock ya se descontó cuando se entregó cada repuesto.' }).waitFor();
  await pag.getByTestId('pagos-cierre').waitFor();
  await pag.getByLabel(/^Efectivo recibido/).fill(String(Math.ceil(Number(cuentaAntes.saldo) + 5)));
  await pag.getByTestId('vuelto').waitFor({ timeout: 8000 }).catch(async (e) => { await pag.screenshot({ path: `${capt}_fallo-vuelto.png` }); throw e; });
  await pag.screenshot({ path: `${capt}cuentas-cierre-1366.png` });
  await pag.setViewportSize({ width: 390, height: 844 });
  await pag.screenshot({ path: `${capt}cuentas-cierre-390.png` });
  await sinScrollHorizontal(pag, 'cierre 390');
  await pag.setViewportSize({ width: 1366, height: 768 });
  await pag.getByTestId('confirmar-cierre').click();
  await pag.getByRole('dialog', { name: /^Factura \d{3}-\d{3}-\d{9}$/ }).waitFor({ timeout: 90000 });
  numeroFactura = (await pag.getByRole('dialog').getByRole('heading').first().innerText()).replace('FACTURA ', '').trim();
  await pag.getByTestId('ticket').waitFor();
  await pag.screenshot({ path: `${capt}cuentas-ticket-1366.png` });
  await pag.getByTestId('imprimir-ticket').click();
  await pag.waitForFunction(() => window.__imprimio >= 1);
  await pag.getByRole('button', { name: 'Cerrar' }).first().click();

  // Verificación contra la base
  const cuenta = (await apiP(`cuentas?select=*&id=eq.${cuentaId}`))[0];
  assert.equal(cuenta.estado, 'cerrada'); ventaId = cuenta.venta_id; assert.ok(ventaId);
  const ventas = await apiP(`ventas?select=*&cuenta_id=eq.${cuentaId}`);
  assert.equal(ventas.length, 1, 'una sola venta por cuenta');
  const venta = ventas[0];
  assert.ok(numeroFactura.endsWith(venta.numero.slice(-9)) || venta.numero === numeroFactura, `número en pantalla ${numeroFactura} = ${venta.numero}`);
  const vItems = await apiP(`venta_items?select=producto_id,cantidad,precio_unit&venta_id=eq.${ventaId}`);
  const resumir = (l) => Object.fromEntries(Object.entries(l.reduce((m, x) => { m[x.producto_id] = r2((m[x.producto_id] || 0) + Number(x.cantidad)); return m; }, {})));
  assert.deepEqual(resumir(vItems), resumir(itemsAntes), 'la venta tiene los ítems de la cuenta');
  for (const p of [A, B, C, D]) assert.equal(await stockDe(p.id, apiP), stocks[p.id], `el cierre no volvió a mover el stock de ${p.codigo}`);
  const sumaPagos = r2(venta.pagos.reduce((s, x) => s + Number(x.monto), 0));
  assert.equal(sumaPagos, r2(Number(venta.total)), 'los pagos suman el total');
  assert.ok(venta.pagos.some((x) => x.abono_id), 'el abono figura como pago');
  assert.equal(r2(Number(venta.total)), r2(Number(cuentaAntes.total)), 'total de la venta = total de la cuenta');
  console.log('Factura', venta.numero, 'total', dinero(venta.total), 'SRI:', venta.sri_estado, '· pagos', JSON.stringify(venta.pagos.map((x) => [x.metodo, x.monto])));

  // La cuenta cerrada aparece en "Cerradas" con su factura, y su detalle es de solo lectura
  await pag.goto(base + '/cuentas');
  await pag.getByRole('radio', { name: 'Cerradas' }).click();
  await pag.getByText(venta.numero).first().waitFor();
  await pag.goto(base + `/cuentas/${cuentaId}`);
  await pag.getByText(/Cuenta cerrada el/).waitFor();
  assert.equal(await pag.getByTestId('buscar-articulo').count(), 0, 'cerrada: sin buscador');
  await ctx.close();
  var ventaNumero = venta.numero;
}

// ================================================================ CLIENTES
const identNuevo = cedulaGenerada();
let idNuevo;
{
  const { ctx, pag } = await sesion('cajero', { width: 390, height: 844 });
  await pag.goto(base + '/clientes');
  await pag.getByTestId('buscar-cliente').waitFor();
  await pag.waitForFunction(() => /\d[\d,]* clientes guardados/.test(document.body.innerText));
  await sinScrollHorizontal(pag, 'lista de clientes 390');
  await pag.screenshot({ path: `${capt}clientes-lista-390.png` });
  // Búsqueda instantánea por identificación y por nombre
  await pag.getByTestId('buscar-cliente').fill(identTaller);
  await pag.getByText(nombreTaller).first().waitFor();
  await pag.getByTestId('buscar-cliente').fill(nombreTaller.toLowerCase().replace('prueba', 'prue'));
  await pag.getByText(nombreTaller).first().waitFor();
  await pag.getByTestId('buscar-cliente').fill(identTaller);
  await pag.getByText(nombreTaller).first().click();
  await pag.waitForURL(new RegExp(`/clientes/${clienteTaller}$`));
  await pag.getByRole('heading', { name: nombreTaller }).waitFor();
  // Compras recientes: la factura recién hecha
  await pag.getByTestId('compras-cliente').getByText(ventaNumero).first().waitFor();
  assert.match(await pag.getByText('Comprado este año').locator('..').locator('..').innerText(), /\$[1-9]/, 'total del año > 0');
  await pag.screenshot({ path: `${capt}clientes-detalle-390.png` });
  await sinScrollHorizontal(pag, 'detalle de cliente 390');
  // Editar: el cajero no cambia datos ya cargados (revisión H6), solo completa los vacíos
  await pag.getByTestId('editar-cliente').click();
  assert.ok(await pag.getByTestId('cli-telefono').isDisabled(), 'el cajero no cambia un teléfono ya cargado');
  assert.ok(await pag.getByTestId('cli-nombre').isDisabled() && await pag.getByTestId('cli-ident').isDisabled(), 'ni el nombre ni la cédula');
  await pag.getByTestId('cli-email').fill('taller.e2e@correo.ec');
  await pag.getByRole('button', { name: 'Guardar cliente' }).click();
  await pag.getByTestId('datos-cliente').getByText('taller.e2e@correo.ec').waitFor();
  assert.equal((await apiC(`clientes?select=email&id=eq.${clienteTaller}`))[0].email, 'taller.e2e@correo.ec');
  await sinCostos(pag, 'clientes (cajero)');

  // Nuevo cliente: cédula inválida → mensaje; válida → se crea
  await pag.goto(base + '/clientes');
  await pag.getByTestId('nuevo-cliente').click();
  await pag.getByTestId('cli-ident').fill('1234567890');
  await pag.getByTestId('cli-nombre').fill('CLIENTE NUEVO PRUEBA');
  await pag.getByRole('button', { name: 'Guardar cliente' }).click();
  await pag.getByText('La cédula no es válida').waitFor().catch(async (e) => { await pag.screenshot({ path: `${capt}depuracion-cedula.png` }); throw e; });
  await pag.getByTestId('cli-ident').fill(identNuevo);
  await pag.getByRole('button', { name: 'Guardar cliente' }).click();
  await pag.waitForURL(/\/clientes\/\d+$/);
  idNuevo = Number(pag.url().split('/').pop());
  await pag.getByRole('heading', { name: 'CLIENTE NUEVO PRUEBA' }).waitFor();
  await pag.getByText('Todavía no tiene compras').waitFor();
  await ctx.close();
}
{
  // Propietario: desactivar con confirmación; escritorio
  const { ctx, pag } = await sesion('propietario');
  await pag.goto(base + `/clientes/${idNuevo}`);
  await pag.getByTestId('desactivar-cliente').click();
  await pag.getByRole('button', { name: 'Desactivar cliente' }).last().click();
  await pag.getByText('Reactivar cliente').waitFor();
  assert.equal((await apiP(`clientes?select=activo&id=eq.${idNuevo}`))[0].activo, false);
  await pag.goto(base + '/clientes');
  await pag.getByTestId('buscar-cliente').fill('a');
  await pag.screenshot({ path: `${capt}clientes-lista-1366.png` });
  await pag.goto(base + `/clientes/${clienteTaller}`);
  await pag.getByTestId('compras-cliente').getByText(ventaNumero).first().waitFor();
  await pag.screenshot({ path: `${capt}clientes-detalle-1366.png` });
  await ctx.close();
}
{
  // Contadora: solo lectura
  const { ctx, pag } = await sesion('contadora');
  await pag.goto(base + `/clientes/${clienteTaller}`);
  await pag.getByRole('heading', { name: nombreTaller }).waitFor();
  await pag.getByTestId('compras-cliente').getByText(ventaNumero).first().waitFor();
  assert.equal(await pag.getByTestId('editar-cliente').count(), 0, 'contadora no edita');
  assert.equal(await pag.getByTestId('desactivar-cliente').count(), 0, 'contadora no desactiva');
  await pag.goto(base + '/clientes');
  await pag.getByTestId('buscar-cliente').waitFor();
  assert.equal(await pag.getByTestId('nuevo-cliente').count(), 0, 'contadora no crea');
  // y la base también lo impide
  await assert.rejects(rpc(api(tkConta), 'cliente_guardar', { p: { id: clienteTaller, identificacion: identTaller, nombre: 'X' } }));
  await ctx.close();
}

await nav.close();
assert.deepEqual(errores, [], 'sin errores de consola ni de página');
console.log('TODO OK');
