/**
 * Comprobantes recibidos (compras) y datos del RIDE.
 * No hay XML reales de proveedores en facturador/ para reusar, así que la
 * factura de proveedor es un fixture armado con la forma exacta del SRI
 * (envoltorio <autorizacion> con CDATA, sangrías, versión 2.1.0).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  calcularFactura,
  construirFacturaXml,
  construirNotaCreditoXml,
  datosRide,
  decodificarReporte,
  parsearComprobanteXml,
  parsearReporteRecibidos,
} from '../../src/lib/sri';
import { consumidorFinal, facturaMixta, notaCredito } from './fixtures/sri/datos';

const FIX = join(__dirname, 'fixtures', 'sri');
const AUTORIZADO = readFileSync(join(FIX, 'proveedor-autorizado.xml'), 'utf8');

const escapar = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function comprobarProveedor(c: ReturnType<typeof parsearComprobanteXml>) {
  assert.equal(c.tipo, 'factura');
  assert.equal(c.claveAcceso, '0311202601179123456700120010030000458711234567813');
  assert.equal(c.numero, '001-003-000045871');
  assert.equal(c.fecha, '2026-11-03');
  assert.deepEqual(c.emisor, {
    ruc: '1791234567001',
    razonSocial: 'DISTRIBUIDORA DE REPUESTOS ANDINA S.A.',
    nombreComercial: 'REPUESTOS ANDINA',
    direccion: 'AV. GALO PLAZA LASSO N45-120 Y LOS CEDROS',
  });
  assert.equal(c.comprador.identificacion, '1711111110001');
  assert.deepEqual(c.totales, { subtotal: 182.4, subtotal0: 10, subtotalIva: 172.4, descuento: 9.6, iva: 25.86, total: 208.26 });
  assert.equal(c.lineas.length, 3);
  assert.deepEqual(c.lineas[0], {
    codigoPrincipal: '11674',
    codigoAuxiliar: '7861234500012',
    descripcion: 'FILTRO ACEITE KIA PREGIO 2.7 & 3.0 PROMESA',
    cantidad: 12,
    precioUnitario: 8,
    descuento: 9.6,
    totalSinImpuesto: 86.4,
    ivaPct: 15,
    valorIva: 12.96,
  });
  assert.equal(c.lineas[2].ivaPct, 0);
  assert.equal(c.lineas[2].descripcion, 'CATÁLOGO IMPRESO DE APLICACIONES');
}

test('factura de proveedor: envoltorio <autorizacion> con CDATA', () => {
  const c = parsearComprobanteXml(AUTORIZADO);
  comprobarProveedor(c);
  assert.deepEqual(c.autorizacion, {
    estado: 'AUTORIZADO',
    numero: '0311202601179123456700120010030000458711234567813',
    fecha: '2026-11-03T10:15:42-05:00',
  });
});

test('factura de proveedor: envoltorio con el comprobante ESCAPADO (como lo baja el web service)', () => {
  const interno = AUTORIZADO.match(/<!\[CDATA\[([\s\S]*)\]\]>/)![1];
  const escapado = AUTORIZADO.replace(/<!\[CDATA\[[\s\S]*\]\]>/, escapar(interno));
  comprobarProveedor(parsearComprobanteXml(escapado));
});

test('factura de proveedor: <factura> suelta', () => {
  const interno = AUTORIZADO.match(/<!\[CDATA\[([\s\S]*)\]\]>/)![1];
  const c = parsearComprobanteXml(interno);
  comprobarProveedor(c);
  assert.equal(c.autorizacion, undefined);
});

test('nota de crédito propia: codigoInterno y documento modificado', () => {
  const c = parsearComprobanteXml(construirNotaCreditoXml(notaCredito()));
  assert.equal(c.tipo, 'notaCredito');
  assert.equal(c.lineas[0].codigoPrincipal, 'ACE-20W50');
  assert.equal(c.totales.total, 5.35);
  assert.deepEqual(c.docModificado, { codDoc: '01', numero: '001-102-000000123', fecha: '2026-11-14' });
});

test('XML que no es comprobante: error claro', () => {
  assert.throws(() => parsearComprobanteXml('<html><body>hola</body></html>'), /no es una factura/);
  assert.throws(() => parsearComprobanteXml('<factura><detalles/></factura>'), /infoTributaria/);
});

test('reporte TXT de recibidos (latin-1, CRLF, montos con coma decimal, una clave rota)', () => {
  const txt = decodificarReporte(readFileSync(join(FIX, 'reporte-recibidos-latin1.txt')));
  assert.ok(txt.includes('PACÍFICO'), 'latin-1 decodificado');
  const r = parsearReporteRecibidos(txt);
  assert.equal(r.totalLineas, 4);
  assert.equal(r.filas.length, 3);
  assert.equal(r.descartadas.length, 1);
  assert.match(r.descartadas[0].motivo, /módulo 11/);
  const [a, b, nc] = r.filas;
  assert.equal(a.claveAcceso, '0311202601179123456700120010030000458711234567813');
  assert.equal(a.rucEmisor, '1791234567001');
  assert.equal(a.codDoc, '01');
  assert.equal(a.serie, '001-003-000045871');
  assert.equal(a.fechaEmision, '2026-11-03');
  assert.equal(a.fechaAutorizacion, '2026-11-03');
  assert.equal(a.total, 208.26);
  assert.equal(b.razonSocialEmisor, 'LUBRICANTES DEL PACÍFICO CÍA. LTDA.');
  assert.equal(b.valorSinImpuestos, 1234.5);
  assert.equal(b.iva, 185.18);
  assert.equal(b.total, 1419.68);
  assert.equal(nc.codDoc, '04');
  assert.equal(nc.tipoComprobante, 'Notas de Crédito');
  assert.equal(nc.numeroDocumentoModificado, '001-003-000045871');
  assert.throws(() => parsearReporteRecibidos('A\tB\n1\t2'), /columna de clave de acceso/);
});

test('RIDE de factura sin autorizar: leyendas de pruebas y de "no válida todavía"', () => {
  const d = facturaMixta();
  const r = datosRide({ xml: construirFacturaXml(d) });
  assert.equal(r.titulo, 'FACTURA');
  assert.equal(r.numero, '001-102-000000123');
  assert.equal(r.ambienteTexto, 'PRUEBAS');
  assert.equal(r.claveAcceso, calcularFactura(d).claveAcceso);
  assert.equal(r.claveAccesoGrupos.replace(/ /g, ''), r.claveAcceso);
  assert.equal(r.claveAccesoGrupos.split(' ')[0].length, 4);
  assert.equal(r.autorizado, false);
  assert.ok(r.leyendas.includes('AMBIENTE DE PRUEBAS - SIN VALIDEZ TRIBUTARIA'));
  assert.ok(r.leyendas.includes('CONTRIBUYENTE RÉGIMEN RIMPE'));
  assert.ok(r.leyendas.includes('OBLIGADO A LLEVAR CONTABILIDAD: NO'));
  assert.ok(r.leyendas.some((l) => /NO AUTORIZADO/.test(l)));
  assert.deepEqual(r.comprador, {
    etiquetaId: 'Cédula',
    identificacion: '1712345675',
    razonSocial: 'PEÑA & HIJOS <TALLER> "EL ÑAÑO"',
    direccion: 'Av. 10 de Agosto N25-12',
  });
  assert.deepEqual(r.lineas[0], { codigo: 'FIL-001', descripcion: 'Filtro de aceite Kia Pregio & Hyundai', cantidad: '2', precioUnitario: '12.3456', descuento: '1.00', total: '23.69', iva: '15%' });
  assert.equal(r.lineas[1].cantidad, '1.5');
  assert.equal(r.lineas[1].precioUnitario, '3.10');
  assert.deepEqual(r.totales, [
    { etiqueta: 'SUBTOTAL 0%', valor: '7.00' },
    { etiqueta: 'SUBTOTAL 15%', valor: '28.34' },
    { etiqueta: 'SUBTOTAL SIN IMPUESTOS', valor: '35.34' },
    { etiqueta: 'DESCUENTO', valor: '1.50' },
    { etiqueta: 'IVA 15%', valor: '4.25' },
    { etiqueta: 'TOTAL', valor: '39.59' },
  ]);
  assert.deepEqual(r.pagos, [
    { etiqueta: 'Efectivo / sin sistema financiero', valor: '20.00' },
    { etiqueta: 'Transferencia / sistema financiero', valor: '19.59' },
  ]);
  assert.deepEqual(r.infoAdicional.map((x) => x.etiqueta), ['Email', 'Teléfono', 'RUC Proveedor']);
});

test('RIDE autorizado (desde el envoltorio) y de nota de crédito', () => {
  const r = datosRide({ xml: AUTORIZADO });
  assert.equal(r.ambienteTexto, 'PRODUCCIÓN');
  assert.equal(r.autorizado, true);
  assert.equal(r.numeroAutorizacion, '0311202601179123456700120010030000458711234567813');
  assert.equal(r.fechaAutorizacion, '03/11/2026 10:15:42');
  assert.ok(!r.leyendas.some((l) => /PRUEBAS|NO AUTORIZADO/.test(l)));
  assert.ok(r.leyendas.includes('Contribuyente Especial Nro. 5368'));
  assert.deepEqual(r.pagos, [{ etiqueta: 'Transferencia / sistema financiero (30 dias)', valor: '208.26' }]);

  const n = datosRide({ xml: construirNotaCreditoXml(notaCredito()), numeroAutorizacion: 'X', fechaAutorizacion: '2026-11-20T15:00:00Z' });
  assert.equal(n.titulo, 'NOTA DE CRÉDITO');
  assert.equal(n.fechaAutorizacion, '20/11/2026 10:00:00');
  assert.deepEqual(n.docModificado, { etiqueta: 'FACTURA', numero: '001-102-000000123', fecha: '14/11/2026', motivo: 'Devolución: aceite equivocado' });
  assert.equal(n.totales.at(-1)!.etiqueta, 'VALOR TOTAL');

  const cf = datosRide({ xml: construirFacturaXml(consumidorFinal()) });
  assert.equal(cf.comprador.etiquetaId, 'Consumidor final');
  assert.ok(!cf.leyendas.some((l) => /RIMPE/.test(l)));
});
