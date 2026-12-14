// E2E de la caja (/vender) y de /vender/historial contra la pila local.
// Uso: node tests/e2e/vender.mjs [http://127.0.0.1:3100]
// No supone números de factura ni stock absolutos: otros procesos venden a la vez en la misma base.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const base = process.argv[2] || 'http://127.0.0.1:3100';
const capt = new URL('./capturas/', import.meta.url).pathname;
mkdirSync(capt, { recursive: true });
const env = Object.fromEntries(readFileSync(new URL('../../dev/claves.env', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const API = env.NEXT_PUBLIC_SUPABASE_URL; const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

let checks = 0;
const ok = (c, m) => { checks++; assert.ok(c, m); };
const igual = (a, b, m) => { checks++; assert.deepEqual(a, b, m); };
const log = (...a) => console.log(...a);

// ---------------------------------------------------------------- REST
async function token(rol) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: `${rol}@facturador.test`, password: 'facturador1234' }) });
  return (await r.json()).access_token;
}
const rest = (tok) => async (ruta, opciones = {}) => {
  const r = await fetch(`${API}/rest/v1/${ruta}`, { ...opciones, headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json', ...(opciones.headers || {}) } });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  return { estado: r.status, cuerpo: j };
};

// ---------------------------------------------------------------- utilidades de cálculo (independientes de la app)
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const pvp = (p, iva) => r2(Math.round(p * (1 + iva / 100) * 1e6) / 1e6);
const redPvp = (v) => { const paso = v < 5 ? 0.05 : v < 20 ? 0.25 : 0.5; return r2(Math.round(v / paso + 1e-9) * paso); };
function cedulaValida(prov = '17') {
  const base9 = prov + String(Math.floor(Math.random() * 6)) + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
  let s = 0; for (let i = 0; i < 9; i++) { let p = Number(base9[i]) * (i % 2 === 0 ? 2 : 1); if (p > 9) p -= 9; s += p; }
  return base9 + ((10 - (s % 10)) % 10);
}
const dineroANum = (t) => Number(String(t).replace(/[^0-9.\-]/g, ''));

// ---------------------------------------------------------------- navegador
const nav = await pw.chromium.launch();
const errores = [];
async function sesion(rol, ancho = 1366, alto = 768, ruta = '/vender') {
  const ctx = await nav.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: 1, locale: 'es-EC' });
  const pag = await ctx.newPage();
  pag.on('pageerror', (e) => errores.push(`[${rol}] pageerror ${e.message}`));
  pag.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = m.location()?.url || '';
    if (/\/rest\/v1\/rpc\//.test(url) && /status of 4\d\d/.test(m.text())) return; // rechazos esperados de la base (se prueban a propósito)
    if (url.includes('/api/sri/emitir')) return; // la ruta del SRI la construye otro módulo: 404 esperado mientras no exista
    errores.push(`[${rol}] console ${m.text()} ${url}`);
  });
  await pag.goto(base + ruta);
  await pag.waitForURL(/\/login/);
  await pag.getByLabel('Correo').fill(`${rol}@facturador.test`);
  await pag.locator('#clave').fill('facturador1234');
  await pag.getByRole('button', { name: 'Ingresar' }).click();
  await pag.waitForURL((u) => u.pathname === ruta, { timeout: 20000 });
  if (ruta === '/vender') await pag.getByTestId('resultado-producto').first().waitFor({ timeout: 60000 }); // catálogo cargado (los más vendidos)
  else await pag.waitForFunction(() => document.body.innerText.includes('Catálogo al día'), null, { timeout: 60000 });
  return { ctx, pag };
}
const lineas = (pag) => pag.getByTestId('fila-venta');
const buscarProd = (pag) => pag.getByTestId('buscar-producto');

async function escribirYEnter(pag, texto) {
  const b = buscarProd(pag);
  await b.fill(texto);
  await pag.waitForTimeout(80);
  await b.press('Enter');
}
async function nuevaVentaVacia(pag) {
  // Deja la caja vacía sin facturar (usa "Vaciar venta" con su confirmación).
  if (await lineas(pag).count() === 0 && await pag.getByTestId('cliente-elegido').count() === 0) return;
  await pag.getByTestId('vaciar').click();
  await pag.getByRole('button', { name: 'Vaciar venta' }).last().click();
  await pag.getByTestId('venta-vacia').waitFor();
}
async function elegirCliente(pag, texto, filtro) {
  const c = pag.getByTestId('buscar-cliente');
  await c.fill(texto);
  const fila = filtro ? pag.getByTestId('resultado-cliente').filter({ hasText: filtro }).first() : pag.getByTestId('resultado-cliente').first();
  await fila.waitFor({ timeout: 5000 });
  await fila.click();
  await pag.getByTestId('cliente-elegido').waitFor();
}
async function facturarEfectivo(pag) {
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('facturar').waitFor();
}
async function esperarResultado(pag) {
  await pag.getByTestId('resultado').waitFor({ timeout: 60000 });
  const numero = (await pag.getByTestId('numero-venta').innerText()).trim();
  const total = dineroANum(await pag.getByTestId('total-servidor').innerText());
  return { numero, total };
}

// ================================================================ datos de prueba desde la base
const tokP = await token('propietario'); const tokC = await token('cajero');
const P = rest(tokP); const C = rest(tokC);
const { cuerpo: cfg } = await P('config?select=*&id=eq.1');
const config = cfg[0];
const { cuerpo: candidatos } = await P('productos?select=id,codigo,nombre,unidad,precio,precio_oferta,iva_pct,stock,vendido_anio,producto_costos(costo_ultimo,costo_promedio,confiable)&activo=eq.true&unidad=eq.UND&precio_oferta=is.null&stock=gt.12&precio=gte.1&precio=lte.6&order=vendido_anio.desc&limit=40');
const conCosto = candidatos.filter((p) => p.producto_costos && (p.producto_costos.costo_ultimo ?? p.producto_costos.costo_promedio) != null);
ok(conCosto.length >= 2, 'hay al menos dos productos de prueba con costo');
const [A, B] = conCosto;
const refCosto = (p) => Number(p.producto_costos.costo_ultimo ?? p.producto_costos.costo_promedio);
const { cuerpo: oferta } = await P('productos?select=id,codigo,nombre&activo=eq.true&precio_oferta=not.is.null&limit=1');
const { cuerpo: clientes } = await P('clientes?select=id,identificacion,nombre,telefono&activo=eq.true&order=id&limit=40');
const conNombre = clientes.filter((c) => c.nombre.trim().split(/\s+/).length >= 2 && /^[A-ZÁÉÍÓÚÑ ]+$/i.test(c.nombre.trim()) && /^\d{10}$/.test(c.identificacion));
ok(conNombre.length >= 2, 'hay al menos dos clientes de prueba con cédula');
const [K1, K2] = conNombre;
log('Productos de prueba:', A.codigo, B.codigo, '· clientes:', K1.nombre, '/', K2.nombre);

const hechas = {}; // numero de cada venta de la prueba

// ================================================================ PROPIETARIO · escritorio 1366×768
{
  const { ctx, pag } = await sesion('propietario');
  await pag.evaluate(() => { window.__imp = 0; window.print = () => { window.__imp++; }; window.__wa = []; window.open = (u) => { window.__wa.push(u); return null; }; });
  await buscarProd(pag).waitFor();
  ok(await buscarProd(pag).evaluate((el) => document.activeElement === el), 'el buscador arranca enfocado');
  await pag.screenshot({ path: `${capt}vender-1366-vacia.png` });

  // --- Sin texto: más vendidos
  const { cuerpo: top } = await P('productos?select=codigo&activo=eq.true&order=vendido_anio.desc&limit=3');
  const primero = await pag.getByTestId('resultado-producto').first().getAttribute('data-codigo');
  ok(top.map((t) => t.codigo).includes(primero), `con búsqueda vacía se ven los más vendidos (${primero})`);

  // --- Código exacto (lector de barras) agrega directo
  await escribirYEnter(pag, A.codigo);
  await lineas(pag).first().waitFor();
  igual(await lineas(pag).count(), 1, 'código exacto + Enter agrega una línea');
  ok((await lineas(pag).first().innerText()).includes(A.codigo), 'la línea es el producto del código');
  const foco = await buscarProd(pag).evaluate((el) => ({ activo: document.activeElement === el, s: el.selectionStart, e: el.selectionEnd, n: el.value.length }));
  ok(foco.activo && foco.s === 0 && foco.e === foco.n && foco.n > 0, 'tras agregar, el foco vuelve al buscador con el texto seleccionado');
  // Agregar el mismo producto suma cantidad
  await buscarProd(pag).press('Enter');
  await pag.waitForTimeout(100);
  igual(await lineas(pag).count(), 1, 'el mismo producto no duplica la línea');
  igual(await lineas(pag).first().getByTestId('cantidad').inputValue(), '2', 'el mismo producto suma cantidad');

  // --- Nombre completo: Enter con un resultado agrega el primero
  await buscarProd(pag).fill(B.nombre);
  await pag.getByTestId('resultado-producto').first().waitFor();
  const codB = await pag.getByTestId('resultado-producto').first().getAttribute('data-codigo');
  await buscarProd(pag).press('Enter');
  await pag.waitForTimeout(100);
  igual(await lineas(pag).count(), 2, 'Enter agrega el resultado resaltado');
  // Flechas: escribir una palabra, bajar una fila y Enter
  await buscarProd(pag).fill('');
  await buscarProd(pag).fill(B.nombre.split(' ')[0]);
  await pag.getByTestId('resultado-producto').nth(1).waitFor().catch(() => null);
  const antes = await lineas(pag).count();
  const segundo = await pag.getByTestId('resultado-producto').nth(1).getAttribute('data-codigo').catch(() => null);
  if (segundo) {
    await buscarProd(pag).press('ArrowDown');
    await buscarProd(pag).press('Enter');
    await pag.waitForTimeout(100);
    ok((await lineas(pag).count() >= antes), 'flecha abajo + Enter elige otra fila');
    const hay = await pag.locator(`[data-testid="fila-venta"][data-codigo="${segundo}"]`).count();
    igual(hay, 1, 'la fila elegida con flechas es la segunda');
    // quitar esa línea extra para dejar solo A y B
    if (segundo !== A.codigo && segundo !== codB) await pag.locator(`[data-testid="fila-venta"][data-codigo="${segundo}"]`).getByTestId('quitar-linea').click();
  }
  // Sin resultados
  await buscarProd(pag).fill('zzzzqqqq');
  await pag.getByTestId('sin-resultados').waitFor();
  ok((await pag.getByTestId('sin-resultados').innerText()).includes('No encontramos'), 'mensaje claro sin resultados');
  await buscarProd(pag).fill('');
  // Oferta: se resalta el precio de oferta con el de lista tachado
  if (oferta[0]) {
    await buscarProd(pag).fill(oferta[0].codigo);
    await pag.getByLabel('Precio de oferta').first().waitFor({ timeout: 3000 });
    ok(await pag.getByLabel('Precio de lista').count() > 0, 'oferta: precio de lista tachado visible');
    await buscarProd(pag).fill('');
  }

  // --- Cantidades
  const filaA = pag.locator(`[data-testid="fila-venta"][data-codigo="${A.codigo}"]`);
  const filaB = pag.locator(`[data-testid="fila-venta"][data-codigo="${codB}"]`);
  await filaA.getByTestId('cantidad').fill('3');
  await filaA.getByTestId('cantidad').blur();
  await filaB.getByTestId('mas').click();
  igual(await filaA.getByTestId('cantidad').inputValue(), '3', 'cantidad tipeada');
  igual(await filaB.getByTestId('cantidad').inputValue(), '2', 'cantidad con +');
  const ivaA = 15;
  const totA = dineroANum(await filaA.getByTestId('total-linea').innerText());
  ok(Math.abs(totA - 3 * pvp(A.precio, ivaA)) < 0.06, `total de línea ≈ 3 × PVP (${totA})`);

  // --- Panel de precio (propietario)
  await filaA.getByTestId('abrir-precio').click();
  const panel = pag.getByTestId('panel-precio');
  await panel.waitFor();
  const textoPanel = await panel.innerText();
  ok(/Costo último/.test(textoPanel) && /Costo promedio/.test(textoPanel), 'el panel muestra costo último y promedio');
  ok(/Margen/.test(textoPanel) && /Ganancia de la línea/.test(textoPanel), 'el panel muestra margen y ganancia de la línea');
  ok(await panel.getByTestId('atajo-lista').count() === 1, 'chip "Precio de lista"');
  for (const m of config.margenes) ok(await panel.getByTestId(`atajo-m${m}`).count() === 1, `chip de margen ${m}%`);
  const chip35 = panel.getByTestId('atajo-m35');
  const pvpChip = dineroANum((await chip35.innerText()).split('\n').pop());
  const esperado35 = redPvp(pvp(refCosto(A) / (1 - 0.35), 15));
  ok(Math.abs(pvpChip - esperado35) < 0.011, `PVP del chip 35 % = ${esperado35} (obtuvo ${pvpChip})`);
  await chip35.click();
  const precioLinea = dineroANum(await filaA.getByTestId('abrir-precio').innerText());
  ok(Math.abs(precioLinea - pvpChip) < 0.011, `al elegir 35 %, el precio de la línea queda en ${pvpChip}`);
  const margenTxt = await panel.getByTestId('margen-panel').innerText();
  const margenNum = Number(margenTxt.match(/Margen\s+([\d.]+)%/)[1]);
  ok(Math.abs(margenNum - 35) < 1.6, `el margen mostrado es ≈ 35 % (${margenNum})`);
  await pag.screenshot({ path: `${capt}vender-1366-precio.png` });
  // bajo el costo
  await panel.getByLabel('Otro precio con IVA').fill('0.01');
  await panel.getByLabel('Otro precio con IVA').blur();
  await panel.getByTestId('bajo-costo').waitFor();
  ok((await panel.getByTestId('bajo-costo').innerText()).includes('Está vendiendo por debajo del costo'), 'aviso rojo bajo el costo (el propietario puede seguir)');
  await chip35.click();
  ok(await panel.getByTestId('bajo-costo').count() === 0, 'el aviso desaparece al volver a un precio sano');
  await pag.getByTestId('cerrar-precio').click();
  await panel.waitFor({ state: 'detached' });
  ok(/Ganancia de esta venta: \$/.test(await pag.getByTestId('ganancia-venta').innerText()), 'línea discreta "Ganancia de esta venta" (propietario)');

  // --- Cliente existente por parte del nombre
  const parte = K1.nombre.trim().split(/\s+/).slice(0, 2).join(' ').toLowerCase();
  await elegirCliente(pag, parte, K1.nombre.trim());
  ok((await pag.getByTestId('cliente-nombre').innerText()).includes(K1.nombre.trim()), 'cliente elegido por nombre aparece como chip');
  // Cambiar y elegir otro por cédula (dígitos)
  await pag.getByTestId('cambiar-cliente').click();
  await pag.getByTestId('buscar-cliente').waitFor();
  await elegirCliente(pag, K2.identificacion.slice(0, 8), K2.nombre.trim());
  ok((await pag.getByTestId('cliente-elegido').innerText()).includes(K2.nombre.trim()), 'cliente elegido por dígitos de la cédula');
  // F4 = cambiar cliente
  await pag.keyboard.press('F4');
  await pag.getByTestId('buscar-cliente').waitFor();
  ok(await pag.getByTestId('buscar-cliente').evaluate((el) => document.activeElement === el), 'F4 lleva el foco al campo de cliente');
  await elegirCliente(pag, parte, K1.nombre.trim());
  await pag.screenshot({ path: `${capt}vender-1366-venta.png` });

  // --- Cobrar en efectivo con vuelto
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('facturar').waitFor();
  const totalPrevio = dineroANum(await pag.getByTestId('total-cobro').innerText());
  const sub15 = dineroANum(await pag.getByTestId('sub15').innerText());
  ok(totalPrevio > sub15, 'el cobro muestra subtotal 15 % e IVA');
  const rapidos = pag.getByTestId('efectivo').locator('button');
  await rapidos.nth(1).click(); // primer billete que alcanza
  await pag.getByTestId('cambio').waitFor();
  // el campo "Recibido" se repinta un instante después del vuelto: esperar a que muestre el monto
  await pag.waitForFunction(() => Number((document.querySelector('#recibido')?.value ?? '').replace(/[^\d.]/g, '')) > 0);
  const vuelto = dineroANum(await pag.getByTestId('cambio').innerText());
  const recibido = dineroANum(await pag.locator('#recibido').inputValue());
  ok(Math.abs(vuelto - r2(recibido - totalPrevio)) < 0.006 && vuelto > 0, `vuelto = recibido − total (${recibido} − ${totalPrevio} = ${vuelto})`);
  await pag.screenshot({ path: `${capt}vender-1366-cobrar.png` });
  await pag.getByTestId('facturar').click();
  const r1 = await esperarResultado(pag);
  hechas.s1 = r1.numero;
  ok(/^\d{3}-\d{3}-\d{9}$/.test(r1.numero), `número del servidor ${r1.numero}`);
  ok(Math.abs(r1.total - totalPrevio) < 0.006, `el total del servidor (${r1.total}) coincide con la vista previa (${totalPrevio})`);
  const tk = await pag.getByTestId('ticket').innerText();
  ok(tk.includes(r1.numero) && tk.includes(K1.nombre.trim().toUpperCase().slice(0, 4)) || tk.toUpperCase().includes(K1.nombre.trim().toUpperCase()), 'el ticket muestra número y cliente');
  ok(tk.includes(A.codigo) && tk.includes(codB), 'el ticket lista los artículos');
  const estado1 = await pag.getByTestId('estado-sri').getAttribute('data-estado');
  if (estado1 === 'autorizada') ok(/\d{4} \d{4}/.test(tk), 'autorizada: clave de acceso en grupos de 4 en el ticket');
  else ok(tk.includes('NO ES UNA FACTURA VÁLIDA TODAVÍA') && tk.includes('FALTA LA AUTORIZACIÓN DEL SRI'), `no autorizada (${estado1}): el ticket dice que no es válido`);
  ok((await pag.getByTestId('estado-sri').innerText()).length > 10, 'se muestra el resultado del SRI');
  await pag.screenshot({ path: `${capt}vender-1366-ticket.png` });
  // Imprimir / WhatsApp
  await pag.getByTestId('imprimir').click();
  igual(await pag.evaluate(() => window.__imp), 1, 'Imprimir llama a window.print()');
  await pag.emulateMedia({ media: 'print' });
  const imp = await pag.evaluate(() => ({
    ticket: document.querySelector('[data-testid="ticket-impresion"]').checkVisibility(),
    ancho: document.querySelector('[data-testid="ticket-impresion"]').getBoundingClientRect().width,
    caja: document.querySelector('[data-testid="caja"]').checkVisibility(),
    menu: document.querySelector('aside').checkVisibility(),
    ventana: document.querySelector('[role="dialog"]').checkVisibility(),
    copiaEnPantalla: document.querySelector('[data-testid="ticket"]').checkVisibility(),
  }));
  ok(imp.ticket && !imp.caja && !imp.menu && !imp.ventana && !imp.copiaEnPantalla, `al imprimir solo queda el ticket (${JSON.stringify(imp)})`);
  ok(Math.abs(imp.ancho - 302) < 4, `el ticket impreso mide 80 mm (${imp.ancho}px)`);
  await pag.emulateMedia({ media: null });
  if (K1.telefono) {
    await pag.getByTestId('whatsapp').click();
    const url = (await pag.evaluate(() => window.__wa)).pop();
    ok(url?.startsWith('https://wa.me/593') && url.includes('text='), `WhatsApp con el teléfono del cliente (${url?.slice(0, 40)})`);
  } else {
    await pag.getByTestId('whatsapp').click();
    await pag.getByTestId('pedir-telefono').waitFor();
    await pag.getByLabel('Número de WhatsApp del cliente').fill('0991234567');
    await pag.getByRole('button', { name: 'Abrir WhatsApp' }).click();
    const url = (await pag.evaluate(() => window.__wa)).pop();
    ok(url?.startsWith('https://wa.me/593991234567?text='), `WhatsApp pide el número y arma el enlace (${url?.slice(0, 50)})`);
  }
  // Base de datos
  {
    const { cuerpo: v } = await P(`ventas?select=id,numero,total,estado,cliente_id,pagos,venta_items(producto_id,cantidad,precio_unit,descuento)&numero=eq.${r1.numero}`);
    ok(v.length === 1 && v[0].estado === 'emitida' && Math.abs(v[0].total - r1.total) < 0.001, 'la venta existe en la base con el total del servidor');
    igual(v[0].cliente_id, K1.id, 'la venta quedó con el cliente elegido');
    const cantA = v[0].venta_items.find((i) => i.producto_id === A.id)?.cantidad;
    igual(Number(cantA), 3, 'cantidad vendida de A en la base');
    const { cuerpo: mov } = await P(`movimientos?select=producto_id,tipo,cantidad,stock_despues&ref_tabla=eq.ventas&ref_id=eq.${v[0].id}`);
    const movA = mov.find((m) => m.producto_id === A.id); const movB = mov.find((m) => m.producto_id === B.id || m.cantidad === -2);
    ok(movA && Number(movA.cantidad) === -3 && movA.tipo === 'venta', 'el stock de A bajó 3 (movimiento en el kardex)');
    ok(movB && Number(movB.cantidad) === -2, 'el stock del otro artículo bajó 2');
    igual(v[0].pagos[0].metodo, 'efectivo', 'pago en efectivo registrado');
    hechas.v1 = v[0].id;
  }
  ok(await pag.evaluate(() => sessionStorage.getItem('facturador-venta-borrador')) === null, 'el borrador se borró al facturar');
  // Nueva venta con Enter/F2
  await pag.waitForTimeout(700);
  await pag.keyboard.press('F2');
  await pag.getByTestId('venta-vacia').waitFor();
  igual(await lineas(pag).count(), 0, 'F2 en el resultado deja la caja vacía');
  await pag.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'buscar-producto', null, { timeout: 3000 });
  ok(true, 'tras una venta nueva el foco vuelve al buscador');

  // --- Cliente por cédula + pago dividido (efectivo + tarjeta)
  await escribirYEnter(pag, A.codigo);
  await escribirYEnter(pag, codB);
  await lineas(pag).nth(1).waitFor();
  await elegirCliente(pag, K2.identificacion, K2.nombre.trim());
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('facturar').waitFor();
  await pag.getByTestId('dividir-pago').click();
  const filasPago = pag.getByTestId('fila-pago');
  igual(await filasPago.count(), 2, 'se dividió el pago en dos formas');
  await filasPago.nth(1).getByRole('radio', { name: 'Tarjeta' }).click();
  const estadoPagos = await pag.getByTestId('estado-pagos').innerText();
  ok(/cuadran/.test(estadoPagos), `los pagos cuadran: ${estadoPagos}`);
  const totalS2 = dineroANum(await pag.getByTestId('total-cobro').innerText());
  await pag.getByTestId('facturar').click();
  const r2v = await esperarResultado(pag);
  hechas.s2 = r2v.numero;
  ok(Math.abs(r2v.total - totalS2) < 0.006, 'total del servidor = vista previa (venta 2)');
  {
    const { cuerpo: v } = await P(`ventas?select=id,total,pagos,cliente_id&numero=eq.${r2v.numero}`);
    igual(v[0].pagos.map((p) => p.metodo).sort(), ['efectivo', 'tarjeta'], 'pago dividido guardado');
    ok(Math.abs(v[0].pagos.reduce((s, p) => s + Number(p.monto), 0) - v[0].total) < 0.011, 'los pagos suman el total');
    igual(v[0].cliente_id, K2.id, 'venta 2 con el cliente elegido por cédula');
    hechas.v2 = v[0].id;
  }
  await pag.waitForTimeout(700);
  await pag.getByTestId('nueva-venta').click();
  await pag.getByTestId('venta-vacia').waitFor();

  // --- Cliente nuevo en línea + crédito
  const cedulaNueva = cedulaValida('17');
  await escribirYEnter(pag, A.codigo);
  await pag.getByTestId('buscar-cliente').fill(cedulaNueva.slice(0, 9) + ((Number(cedulaNueva[9]) + 1) % 10));
  await pag.getByText('no es válida').waitFor({ timeout: 4000 });
  ok(true, 'una cédula inválida se explica y no ofrece crearla');
  ok(await pag.getByTestId('crear-cliente').count() === 0, 'sin botón de crear con cédula inválida');
  await pag.getByTestId('buscar-cliente').fill(cedulaNueva);
  await pag.getByTestId('crear-cliente').waitFor();
  ok((await pag.getByTestId('crear-cliente').innerText()).includes('Crear cliente con esta cédula'), 'ofrece "Crear cliente con esta cédula"');
  await pag.getByTestId('crear-cliente').click();
  await pag.getByTestId('guardar-cliente').click();
  await pag.getByText('Escriba el nombre del cliente').waitFor();
  ok(true, 'el nombre es obligatorio');
  const nombreNuevo = `Cliente Prueba E2E ${Date.now().toString().slice(-6)}`;
  await pag.getByTestId('cliente-nuevo-nombre').fill(nombreNuevo);
  await pag.getByTestId('cliente-nuevo-telefono').fill('0991234567');
  await pag.getByTestId('guardar-cliente').click();
  await pag.getByTestId('cliente-elegido').waitFor();
  ok((await pag.getByTestId('cliente-nombre').innerText()) === nombreNuevo, 'el cliente nuevo queda elegido');
  {
    const { cuerpo: c } = await P(`clientes?select=id,nombre,telefono,identificacion&identificacion=eq.${cedulaNueva}`);
    ok(c.length === 1 && c[0].nombre === nombreNuevo && c[0].telefono === '0991234567', 'el cliente existe en la base');
    hechas.clienteNuevo = c[0];
  }
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('facturar').waitFor();
  await pag.getByTestId('dividir-pago').click();
  await pag.getByTestId('fila-pago').nth(1).getByRole('radio', { name: 'Crédito' }).click();
  await pag.getByTestId('monto-credito').waitFor();
  ok(/cuadran/.test(await pag.getByTestId('estado-pagos').innerText()), 'efectivo + crédito cuadran');
  await pag.getByTestId('facturar').click();
  const r3 = await esperarResultado(pag);
  hechas.s3 = r3.numero;
  {
    const { cuerpo: v } = await P(`ventas?select=id,total,pagos,cliente_identificacion&numero=eq.${r3.numero}`);
    ok(v[0].pagos.some((p) => p.metodo === 'credito'), 'la venta guarda la parte a crédito');
    ok(Math.abs(v[0].pagos.reduce((s, p) => s + Number(p.monto), 0) - v[0].total) < 0.011, 'efectivo + crédito suman el total');
    igual(v[0].cliente_identificacion, cedulaNueva, 'la venta lleva la cédula del cliente nuevo');
    hechas.v3 = v[0].id;
  }
  // WhatsApp con el teléfono del cliente nuevo
  await pag.getByTestId('whatsapp').click();
  {
    const url = (await pag.evaluate(() => window.__wa)).pop();
    ok(url?.startsWith('https://wa.me/593991234567?text='), 'WhatsApp usa el teléfono del cliente nuevo');
  }
  await pag.waitForTimeout(700);
  await pag.getByTestId('nueva-venta').click();
  await pag.getByTestId('venta-vacia').waitFor();

  // --- Aviso de cuenta abierta
  {
    let { cuerpo: cu } = await P('v_cuentas?select=cliente_id,saldo,cliente_identificacion&estado=eq.abierta&limit=1');
    let ident;
    if (cu.length) ident = cu[0].cliente_identificacion;
    else {
      const ab = await P('rpc/cuenta_abrir', { method: 'POST', body: JSON.stringify({ p_cliente_id: hechas.clienteNuevo.id, p_nota: 'Prueba E2E de la caja' }) });
      ok(ab.estado === 200, 'se abrió una cuenta de prueba');
      ident = cedulaNueva;
      hechas.cuentaAbiertaPorLaPrueba = true;
    }
    await escribirYEnter(pag, A.codigo);
    await pag.getByTestId('buscar-cliente').fill(ident);
    await pag.getByTestId('resultado-cliente').first().click();
    await pag.getByTestId('aviso-cuenta').waitFor({ timeout: 8000 });
    const t = await pag.getByTestId('aviso-cuenta').innerText();
    ok(/Tiene una cuenta abierta: \$/.test(t), `aviso de cuenta abierta: ${t.replace(/\n/g, ' ')}`);
    ok((await pag.getByTestId('aviso-cuenta').locator('a').getAttribute('href')) === '/cuentas', 'el aviso enlaza a /cuentas');
    await pag.getByTestId('cambiar-cliente').click();
  }

  // --- Consumidor final
  await pag.getByTestId('consumidor-final').waitFor();
  ok((await pag.getByTestId('selector-cliente').innerText()).includes('Hasta $50. Una factura a consumidor final no se puede anular ni corregir después.'), 'la regla de consumidor final se muestra tal cual');
  await pag.getByTestId('consumidor-final').click();
  ok((await pag.getByTestId('cliente-nombre').innerText()) === 'Consumidor final', 'consumidor final elegido');
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('confirmar-cf').waitFor();
  ok(await pag.getByTestId('facturar').isDisabled(), 'consumidor final: Facturar espera la confirmación');
  ok(await pag.getByRole('radio', { name: 'Crédito' }).isDisabled(), 'sin cliente identificado no hay crédito');
  await pag.getByRole('checkbox', { name: /no se podrá anular/ }).check();
  ok(!(await pag.getByTestId('facturar').isDisabled()), 'confirmado, se puede facturar');
  await pag.keyboard.press('Escape');
  await pag.getByTestId('facturar').waitFor({ state: 'detached' });
  ok(true, 'Esc cierra el diálogo de cobro');
  // F8 abre el cobro con el cliente ya elegido
  await pag.keyboard.press('F8');
  await pag.getByTestId('facturar').waitFor();
  await pag.getByRole('checkbox', { name: /no se podrá anular/ }).check();
  await pag.getByTestId('facturar').click();
  const r4 = await esperarResultado(pag);
  hechas.s4 = r4.numero;
  {
    const { cuerpo: v } = await P(`ventas?select=id,cliente_id,cliente_nombre,total&numero=eq.${r4.numero}`);
    ok(v[0].cliente_id === null && v[0].cliente_nombre === 'CONSUMIDOR FINAL' && v[0].total <= 50, 'venta a consumidor final guardada (≤ $50)');
    hechas.v4 = v[0].id;
  }
  await pag.waitForTimeout(700);
  await pag.getByTestId('nueva-venta').click();
  await pag.getByTestId('venta-vacia').waitFor();

  // --- Más de $50 a consumidor final: bloqueado con mensaje claro
  await escribirYEnter(pag, A.codigo);
  await lineas(pag).first().getByTestId('cantidad').fill('60');
  await lineas(pag).first().getByTestId('cantidad').blur();
  ok(dineroANum(await pag.getByTestId('total-venta').innerText()) > 50, 'total superior a $50');
  ok(await pag.getByTestId('consumidor-final').isDisabled(), 'con más de $50 el botón Consumidor final está desactivado');
  ok((await pag.getByTestId('selector-cliente').innerText()).includes('Pasa de $50'), 'se explica que pasa de $50');
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('mensaje-cobro').waitFor();
  ok((await pag.getByTestId('mensaje-cobro').innerText()).includes('Pasa de $50'), 'Cobrar sin cliente pide el cliente cuando pasa de $50');
  // La base lo rechaza igual si se fuerza (propietario, REST)
  {
    const forzado = await P('rpc/venta_crear', { method: 'POST', body: JSON.stringify({ p: { consumidor_final: true, items: [{ producto_id: A.id, cantidad: 60, precio_unit: A.precio }], pagos: [{ metodo: 'efectivo', monto: 60 * pvp(A.precio, 15) }] } }) });
    ok(forzado.estado >= 400 && /consumidor final/i.test(JSON.stringify(forzado.cuerpo)), 'la base rechaza consumidor final con más de $50');
  }
  // Pasar a consumidor final primero y luego subir el total
  await lineas(pag).first().getByTestId('cantidad').fill('1');
  await lineas(pag).first().getByTestId('cantidad').blur();
  await pag.getByTestId('consumidor-final').click();
  await lineas(pag).first().getByTestId('cantidad').fill('60');
  await lineas(pag).first().getByTestId('cantidad').blur();
  ok((await pag.getByTestId('cliente-elegido').innerText()).includes('Ya pasa de $50'), 'consumidor final elegido y total > $50: aviso en el chip');
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('confirmar-cf').waitFor();
  await pag.waitForTimeout(200);
  ok(await pag.getByTestId('facturar').isDisabled(), 'no se puede facturar a consumidor final con más de $50');
  ok((await pag.getByTestId('razon-bloqueo').innerText()).includes('$50'), 'el diálogo explica por qué');
  await pag.keyboard.press('Escape');

  // --- Atajo F2 con venta en curso pide confirmación; Esc la cancela
  await pag.keyboard.press('F2');
  await pag.getByTestId('confirmar-nueva').waitFor();
  await pag.waitForTimeout(200); // el foco entra a la ventana a los ~30 ms
  await pag.keyboard.press('Escape');
  await pag.getByTestId('confirmar-nueva').waitFor({ state: 'detached' });
  igual(await lineas(pag).count(), 1, 'F2 con venta en curso no la borra sin confirmar');

  // --- Borrador: sobrevive a un recargo
  await lineas(pag).first().getByTestId('cantidad').fill('2');
  await lineas(pag).first().getByTestId('cantidad').blur();
  await pag.reload();
  await lineas(pag).first().waitFor({ timeout: 20000 });
  igual(await lineas(pag).count(), 1, 'borrador: la línea sobrevive a recargar la página');
  igual(await lineas(pag).first().getByTestId('cantidad').inputValue(), '2', 'borrador: conserva la cantidad');
  ok((await pag.getByTestId('cliente-elegido').innerText()).includes('Consumidor final'), 'borrador: conserva el cliente');
  await pag.evaluate(() => { window.print = () => undefined; });
  await nuevaVentaVacia(pag);
  await pag.reload();
  await pag.getByTestId('venta-vacia').waitFor({ timeout: 20000 });
  ok(true, 'borrador: vaciar la venta lo borra');
  await ctx.close();
}

// ================================================================ HISTORIAL (propietario)
{
  const { ctx, pag } = await sesion('propietario', 1366, 768, '/vender/historial');
  await pag.evaluate(() => { window.print = () => undefined; });
  const filasTabla = pag.locator('tbody tr');
  await filasTabla.first().waitFor({ timeout: 15000 });
  const textos = await filasTabla.allInnerTexts();
  for (const n of [hechas.s1, hechas.s2, hechas.s3, hechas.s4]) ok(textos.some((t) => t.includes(n)) || (await pag.getByTestId('paginacion').count()) > 0, `la venta ${n} aparece en la lista de hoy (o en otra página)`);
  const hdr = (await pag.locator('thead').innerText()).replace(/\s+/g, ' ');
  for (const c of ['NÚMERO', 'HORA', 'CLIENTE', 'TOTAL', 'PAGO', 'SRI', 'ESTADO']) ok(hdr.toUpperCase().includes(c), `columna ${c}`);
  await pag.screenshot({ path: `${capt}vender-1366-historial.png` });
  // Búsqueda por número
  const frag = hechas.s2.slice(-9);
  await pag.getByTestId('buscar-venta').fill(frag);
  await pag.getByTestId('buscar-venta-boton').click();
  await pag.waitForFunction((n) => document.querySelectorAll('tbody tr').length === 1 && document.querySelector('tbody').innerText.includes(n), hechas.s2, { timeout: 8000 });
  ok(true, 'búsqueda por número encuentra una sola venta');
  await pag.getByTestId('buscar-venta').fill(K2.nombre.trim().split(/\s+/)[0].toLowerCase());
  await pag.getByTestId('buscar-venta-boton').click();
  await pag.waitForFunction((n) => document.querySelector('tbody')?.innerText.includes(n), hechas.s2, { timeout: 8000 });
  ok(true, 'búsqueda por nombre del cliente');
  await pag.getByTestId('buscar-venta').fill('');
  await pag.getByRole('radio', { name: 'Ayer' }).click();
  await pag.waitForTimeout(600);
  ok(!(await pag.locator('main').innerText()).includes(hechas.s2), 'el filtro "Ayer" no muestra las ventas de hoy');
  await pag.getByRole('radio', { name: 'Hoy' }).click();
  await pag.waitForFunction((n) => document.body.innerText.includes(n), hechas.s2, { timeout: 8000 });
  ok(true, 'el filtro "Hoy" las muestra otra vez');

  // Detalle y reimpresión
  const abrir = async (numero) => {
    await pag.getByTestId('buscar-venta').fill(numero.slice(-9));
    await pag.getByTestId('buscar-venta-boton').click();
    await pag.waitForFunction((n) => document.querySelectorAll('tbody tr').length === 1 && document.querySelector('tbody').innerText.includes(n), numero, { timeout: 8000 });
    await pag.locator('tbody tr').first().click();
    await pag.getByTestId('detalle-venta').waitFor();
  };
  const cerrar = async () => { await pag.keyboard.press('Escape'); await pag.getByTestId('detalle-venta').waitFor({ state: 'detached' }); };

  await abrir(hechas.s2);
  ok((await pag.getByTestId('ticket').innerText()).includes(hechas.s2), 'el detalle muestra el ticket de la venta');
  igual(await pag.getByTestId('detalle-item').count(), 2, 'el detalle lista las 2 líneas');
  ok((await pag.getByTestId('detalle-pagos').innerText()).includes('Tarjeta'), 'el detalle muestra los pagos');
  await pag.getByTestId('imprimir-detalle').click();
  await pag.screenshot({ path: `${capt}vender-1366-detalle.png` });

  // Sin autorización del SRI no hay nota de crédito (revisión H10): se ofrece anular.
  ok(await pag.getByTestId('nota-credito').count() === 0, 'una factura no autorizada no ofrece nota de crédito');
  await cerrar();
  // Para probar la nota de crédito, la venta 2 se marca autorizada (como lo haría el SRI; ver integracion.mjs
  // para el camino real con el SRI falso).
  {
    const pg = require('pg');
    const db = new pg.Client({ host: '127.0.0.1', port: 54322, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(`update ventas set sri_estado = 'autorizada', sri_enviado = true,
                    sri_ambiente = (select ambiente_sri from config where id = 1) where id = $1`, [hechas.v2]);
    await db.end();
  }
  await abrir(hechas.s2);
  // Nota de crédito de una línea (venta 2: tiene cliente)
  await pag.getByTestId('nota-credito').click();
  await pag.getByTestId('form-nc').waitFor();
  await pag.getByTestId('pedir-nc').click();
  await pag.getByText('Elija qué artículos se devuelven').waitFor();
  ok(true, 'la nota de crédito exige elegir artículos');
  const lineaNc = pag.getByTestId('nc-linea').first();
  const codNc = (await lineaNc.locator('p').first().innerText()).trim();
  await lineaNc.getByLabel('Devolver').fill('1');
  await pag.getByTestId('pedir-nc').click();
  await pag.getByText('Escriba el motivo de la nota de crédito').waitFor();
  ok(true, 'la nota de crédito exige motivo');
  await pag.getByTestId('form-nc').getByLabel(/Motivo de la nota/).fill('Prueba E2E: devolución de una unidad');
  await pag.getByTestId('pedir-nc').click();
  await pag.getByRole('button', { name: 'Emitir nota de crédito' }).last().click();
  await pag.getByTestId('aviso-detalle').waitFor({ timeout: 60000 });
  ok(/Nota de crédito \d{3}-\d{3}-\d{9}/.test(await pag.getByTestId('aviso-detalle').innerText()), 'nota de crédito emitida con número del servidor');
  {
    const { cuerpo: nc } = await P(`notas_credito?select=id,numero,total,nc_items(cantidad,codigo,devuelve_stock)&venta_id=eq.${hechas.v2}`);
    ok(nc.length === 1 && nc[0].nc_items.length === 1 && Number(nc[0].nc_items[0].cantidad) === 1 && nc[0].nc_items[0].codigo === codNc, 'la nota de crédito existe con una línea de 1 unidad');
    const { cuerpo: mv } = await P(`movimientos?select=cantidad,tipo&ref_tabla=eq.notas_credito&ref_id=eq.${nc[0].id}`);
    ok(mv.length === 1 && mv[0].tipo === 'devolucion' && Number(mv[0].cantidad) === 1, 'el stock volvió (movimiento de devolución +1)');
  }
  ok(await pag.getByTestId('detalle-nc').count() === 1, 'el detalle lista la nota de crédito');
  ok(await pag.getByTestId('anular').count() === 0, 'con nota de crédito ya no se ofrece anular');
  await cerrar();

  // Anular la venta 1 (con cliente) y comprobar que el stock vuelve
  await abrir(hechas.s1);
  ok((await pag.getByTestId('acciones-propietario').innerText()).includes('Anular venta'), 'el propietario ve "Anular venta"');
  await pag.getByTestId('anular').click();
  ok((await pag.getByTestId('form-anular').innerText()).includes('hasta el día 7 del mes siguiente'), 'se explica la regla del SRI en una línea');
  await pag.getByTestId('pedir-anular').click();
  await pag.getByText('Escriba el motivo de la anulación').waitFor();
  ok(true, 'anular exige motivo');
  await pag.getByTestId('form-anular').getByLabel(/Motivo de la anulación/).fill('Prueba E2E: venta de prueba');
  await pag.getByTestId('pedir-anular').click();
  await pag.getByRole('alertdialog').waitFor();
  await pag.getByRole('button', { name: 'Anular venta' }).last().click();
  await pag.getByTestId('aviso-detalle').waitFor({ timeout: 20000 });
  ok((await pag.getByTestId('aviso-detalle').innerText()).includes('anulada'), 'aviso de venta anulada');
  ok((await pag.getByTestId('anulada-motivo').innerText()).includes('Prueba E2E'), 'el detalle muestra el motivo');
  {
    const { cuerpo: v } = await P(`ventas?select=estado,anulada_motivo&id=eq.${hechas.v1}`);
    igual(v[0].estado, 'anulada', 'la venta quedó anulada en la base');
    const { cuerpo: mv } = await P(`movimientos?select=producto_id,cantidad,tipo&ref_tabla=eq.ventas&ref_id=eq.${hechas.v1}&tipo=eq.anulacion`);
    ok(mv.some((m) => m.producto_id === A.id && Number(m.cantidad) === 3), 'el stock de A volvió (+3 por la anulación)');
  }
  ok(await pag.getByTestId('anular').count() === 0 && await pag.getByTestId('nota-credito').count() === 0, 'una venta anulada no ofrece más acciones');
  await cerrar();

  // Consumidor final: sin nota de crédito
  await abrir(hechas.s4);
  ok(await pag.getByTestId('nota-credito').count() === 0, 'consumidor final: sin nota de crédito');
  const cfTxt = (await pag.getByTestId('acciones-propietario').innerText());
  ok(/no se hacen notas de crédito|no se puede anular ni hacerle nota de crédito/.test(cfTxt), `consumidor final: se explica por qué (${cfTxt.replace(/\n/g, ' ').slice(0, 80)})`);
  await cerrar();

  // Mensaje de la base mostrado tal cual: anular una venta que otra pantalla ya anuló
  await abrir(hechas.s3);
  const anuloOtro = await P('rpc/venta_anular', { method: 'POST', body: JSON.stringify({ p_venta_id: hechas.v3, p_motivo: 'Prueba E2E: anulada desde otro lado' }) });
  ok(anuloOtro.estado === 200, 'la venta 3 se anuló por otra vía');
  await pag.getByTestId('anular').click();
  await pag.getByTestId('form-anular').getByLabel(/Motivo de la anulación/).fill('Prueba E2E: segundo intento');
  await pag.getByTestId('pedir-anular').click();
  await pag.getByRole('button', { name: 'Anular venta' }).last().click();
  await pag.getByTestId('error-accion').waitFor();
  ok(/ya está anulada/.test(await pag.getByTestId('error-accion').innerText()), `se muestra el rechazo de la base tal cual: "${(await pag.getByTestId('error-accion').innerText()).trim()}"`);
  await cerrar();
  ok(await pag.getByTestId('paginacion').count() === 1, 'hay paginación con el total de ventas');
  await ctx.close();
}

// ================================================================ CAJERO
{
  const { ctx, pag } = await sesion('cajero');
  await pag.evaluate(() => { window.print = () => undefined; });
  await escribirYEnter(pag, A.codigo);
  await lineas(pag).first().waitFor();
  const textoCaja = await pag.locator('body').innerText();
  ok(!/costo|margen|ganancia/i.test(textoCaja), 'cajero: ni "Costo", "Margen" ni "Ganancia" en /vender');
  ok(!/costo|margen|ganancia/i.test(await pag.locator('body').innerHTML()), 'cajero: ni en el HTML (atributos, etiquetas)');
  igual(await pag.getByTestId('abrir-precio').count(), 0, 'cajero: no existe el control de precio del propietario');
  igual(await pag.getByTestId('panel-precio').count(), 0, 'cajero: no hay panel de precio');
  igual(await pag.getByTestId('ganancia-venta').count(), 0, 'cajero: no hay línea de ganancia');
  // Piso del precio
  const limite = Number(config.descuento_max_cajero);
  if (limite > 0) {
    const campo = lineas(pag).first().getByTestId('precio-cajero');
    const lista = pvp(A.precio, 15);
    const piso = r2(Math.round(A.precio * (1 - limite / 100) * 1e4) / 1e4 * 1.15);
    ok((await lineas(pag).first().getByTestId('piso-precio').innerText()).includes('Mínimo'), 'cajero: se indica el precio mínimo');
    await campo.fill('0.01'); await campo.blur();
    const tras = Number(await campo.inputValue());
    ok(Math.abs(tras - piso) < 0.011, `cajero: un precio menor al piso se sube al mínimo (${tras} ≈ ${piso})`);
    ok((await lineas(pag).first().getByTestId('piso-precio').innerText()).includes('precio mínimo'), 'cajero: aviso de precio mínimo');
    await campo.fill(String(lista)); await campo.blur();
    ok(Math.abs(Number(await campo.inputValue()) - lista) < 0.011, 'cajero: puede volver al precio de lista');
    // La base lo rechaza igual si se fuerza
    const forzado = await C('rpc/venta_crear', { method: 'POST', body: JSON.stringify({ p: { consumidor_final: true, items: [{ producto_id: A.id, cantidad: 1, precio_unit: Math.round(A.precio * 0.5 * 1e4) / 1e4 }], pagos: [{ metodo: 'efectivo', monto: 1 }] } }) });
    ok(forzado.estado >= 400 && /Precio por debajo de lo permitido/.test(JSON.stringify(forzado.cuerpo)), 'cajero: la base rechaza un precio bajo el piso aunque se fuerce');
  } else {
    ok(await pag.getByTestId('precio-fijo').count() === 1, 'cajero: precio de solo lectura (límite 0)');
  }
  // Venta del cajero a consumidor final
  await pag.getByTestId('consumidor-final').click();
  await pag.getByTestId('cobrar').click();
  await pag.getByRole('checkbox', { name: /no se podrá anular/ }).check();
  const txtCobro = await pag.locator('[role="dialog"]').innerText();
  ok(!/costo|margen|ganancia/i.test(txtCobro), 'cajero: el diálogo de cobro tampoco muestra costos');
  await pag.getByTestId('facturar').click();
  const rc = await esperarResultado(pag);
  ok(!/costo|margen|ganancia/i.test(await pag.locator('body').innerText()), 'cajero: el resultado tampoco muestra costos ni ganancia');
  {
    const { cuerpo: v } = await C(`ventas?select=numero,total&numero=eq.${rc.numero}`);
    ok(v.length === 1, 'el cajero puede vender');
    const { cuerpo: cos } = await C('producto_costos?select=*&limit=1');
    ok(Array.isArray(cos) && cos.length === 0, 'el cajero no lee costos por la API');
  }
  await pag.waitForTimeout(700);
  await pag.getByTestId('nueva-venta').click();
  await pag.getByTestId('venta-vacia').waitFor();
  // Historial del cajero
  await pag.goto(base + '/vender/historial');
  await pag.locator('tbody tr').first().waitFor({ timeout: 15000 });
  await pag.locator('tbody tr').first().click();
  await pag.getByTestId('detalle-venta').waitFor();
  igual(await pag.getByTestId('acciones-propietario').count(), 0, 'cajero: el detalle no trae acciones de propietario');
  for (const t of ['anular', 'nota-credito', 'reintentar-sri', 'pedir-anular']) igual(await pag.getByTestId(t).count(), 0, `cajero: sin botón ${t}`);
  ok(!/Anular venta|Nota de crédito|Reintentar/.test(await pag.getByTestId('detalle-venta').innerText().then((t) => t.replace(/Notas de crédito/g, ''))), 'cajero: ningún texto de acciones de propietario');
  ok(await pag.getByTestId('imprimir-detalle').count() === 1, 'cajero: puede reimprimir');
  ok(!/costo|margen|ganancia/i.test(await pag.locator('body').innerText()), 'cajero: el historial no muestra costos');
  await ctx.close();
}

// ================================================================ TELÉFONO 390×844
{
  const { ctx, pag } = await sesion('propietario', 390, 844);
  await pag.evaluate(() => { window.print = () => undefined; });
  await buscarProd(pag).waitFor();
  await pag.screenshot({ path: `${capt}vender-390-vacia.png` });
  await buscarProd(pag).fill(A.codigo);
  await pag.getByTestId('resultado-producto').first().click(); // un toque agrega
  await pag.waitForTimeout(150);
  ok((await pag.getByTestId('total-barra').innerText()).startsWith('$') && dineroANum(await pag.getByTestId('total-barra').innerText()) > 0, 'teléfono: la barra inferior muestra el total');
  await pag.screenshot({ path: `${capt}vender-390-barra.png` });
  await pag.getByTestId('abrir-venta').click();
  await pag.getByTestId('lineas-venta').waitFor();
  igual(await lineas(pag).count(), 1, 'teléfono: tocar un producto lo agrega (y la hoja muestra la venta)');
  await pag.getByTestId('consumidor-final').click();
  await pag.screenshot({ path: `${capt}vender-390-venta.png` });
  await pag.getByTestId('cobrar').click();
  await pag.getByTestId('facturar').waitFor();
  await pag.screenshot({ path: `${capt}vender-390-cobrar.png` });
  await pag.getByRole('checkbox', { name: /no se podrá anular/ }).check();
  await pag.getByTestId('facturar').click();
  await esperarResultado(pag);
  await pag.screenshot({ path: `${capt}vender-390-resultado.png`, fullPage: false });
  const desborde = await pag.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(desborde <= 1, `teléfono: sin scroll horizontal (${desborde}px)`);
  await pag.waitForTimeout(700);
  await pag.getByTestId('nueva-venta').click();
  await pag.getByText('Venta vacía').first().waitFor();
  ok(dineroANum(await pag.getByTestId('total-barra').innerText()) === 0, 'teléfono: tras la venta nueva la barra queda en $0.00');
  await pag.goto(base + '/vender/historial');
  await pag.locator('tbody tr').first().waitFor({ timeout: 15000 });
  await pag.screenshot({ path: `${capt}vender-390-historial.png` });
  ok((await pag.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1, 'teléfono: el historial no desborda');
  await pag.locator('tbody tr').first().click();
  await pag.getByTestId('detalle-venta').waitFor();
  await pag.waitForTimeout(500);
  await pag.screenshot({ path: `${capt}vender-390-detalle.png` });
  await ctx.close();
}
{
  const { ctx, pag } = await sesion('cajero', 390, 844);
  await buscarProd(pag).fill(A.codigo);
  await pag.getByTestId('resultado-producto').first().click();
  await pag.getByTestId('abrir-venta').click();
  await pag.getByTestId('lineas-venta').waitFor();
  ok(!/costo|margen|ganancia/i.test(await pag.locator('body').innerText()), 'cajero en teléfono: sin costos en la hoja de venta');
  await ctx.close();
}

await nav.close();
if (errores.length) { console.log('ERRORES DE CONSOLA/PÁGINA:\n' + errores.join('\n')); }
ok(errores.length === 0, `sin errores de consola ni de página (${errores.length})`);
log(`\nTODO OK · ${checks} verificaciones · ventas de la prueba: ${Object.entries(hechas).filter(([k]) => k.startsWith('s')).map(([, v]) => v).join(', ')}${hechas.cuentaAbiertaPorLaPrueba ? ' · (se dejó una cuenta abierta de prueba para el cliente nuevo)' : ''}`);
