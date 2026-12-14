/**
 * XML de factura y nota de crédito: estructura, formatos, totales, escape y
 * validación contra los XSD oficiales (si hay xmllint).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { DOMParser } from '@xmldom/xmldom';
import { C14nCanonicalization } from 'xml-crypto';
import {
  calcularFactura,
  construirFacturaXml,
  construirNotaCreditoXml,
  validarClaveAcceso,
} from '../../src/lib/sri';
import { canonicalizarDocumento } from '../../src/lib/sri/c14n';
import { fijo, d6, limpiarTexto } from '../../src/lib/sri/comun';
import { consumidorFinal, facturaMixta, notaCredito } from './fixtures/sri/datos';

const XSD = join(__dirname, 'fixtures', 'sri', 'xsd');
const hayXmllint = spawnSync('xmllint', ['--version']).status === 0;

/** Valida con xmllint (libxml2) contra un XSD. Devuelve '' si valida, el error si no. */
function validarXsd(xml: string, xsd: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'sri-xsd-'));
  const f = join(dir, 'c.xml');
  writeFileSync(f, xml);
  const r = spawnSync('xmllint', ['--noout', '--nonet', '--schema', xsd, f], { encoding: 'utf8' });
  return r.status === 0 ? '' : r.stderr;
}

const p = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false });

test('decimales: redondeo exacto mitad hacia arriba, sin errores de binario', () => {
  assert.equal(fijo(1.005, 2), '1.01'); // toFixed daría 1.00
  assert.equal(fijo(2.675, 2), '2.68');
  assert.equal(fijo(0.125, 2), '0.13');
  assert.equal(fijo(4.251, 2), '4.25');
  assert.equal(fijo(-1.005, 2), '-1.01');
  assert.equal(fijo(0, 2), '0.00');
  assert.equal(d6(12.5), '12.50');
  assert.equal(d6(3.1234), '3.1234');
  assert.equal(d6(1.1234567), '1.123457');
  assert.equal(d6(2), '2.00');
});

test('limpieza de texto: control, saltos, emojis fuera; ñ y tildes quedan; corta a 300', () => {
  assert.equal(limpiarTexto('Filtro\naceite\t\u0007 🚗 ñandú '), 'Filtro aceite ñandú');
  assert.equal(limpiarTexto('ñ'), 'ñ'); // NFC
  assert.equal(limpiarTexto('x'.repeat(400), 300).length, 300);
});

test('factura mixta 15 %/0 % con descuentos: estructura, formatos y totales', () => {
  const datos = facturaMixta();
  const xml = construirFacturaXml(datos);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><factura id="comprobante" version="1.1.0">'));
  assert.ok(!/\/>/.test(xml), 'sin etiquetas autocerradas (forma canónica)');
  assert.ok(!/>\s+</.test(xml), 'sin espacios entre etiquetas');

  const f = p.parse(xml).factura;
  const it = f.infoTributaria;
  assert.equal(it.ambiente, '1');
  assert.equal(it.tipoEmision, '1');
  assert.equal(it.codDoc, '01');
  assert.equal(it.estab, '001');
  assert.equal(it.ptoEmi, '102');
  assert.equal(it.secuencial, '000000123');
  assert.equal(it.contribuyenteRimpe, 'CONTRIBUYENTE RÉGIMEN RIMPE');
  assert.ok(validarClaveAcceso(it.claveAcceso));
  assert.equal(it.claveAcceso.slice(0, 8), '14112026');

  const inf = f.infoFactura;
  assert.equal(inf.fechaEmision, '14/11/2026');
  assert.equal(inf.obligadoContabilidad, 'NO');
  assert.equal(inf.tipoIdentificacionComprador, '05');
  assert.equal(inf.razonSocialComprador, 'PEÑA & HIJOS <TALLER> "EL ÑAÑO"');
  assert.equal(inf.totalSinImpuestos, '35.34');
  assert.equal(inf.totalDescuento, '1.50');
  assert.equal(inf.propina, '0.00');
  assert.equal(inf.moneda, 'DOLAR');
  assert.equal(inf.importeTotal, '39.59');
  const ti = inf.totalConImpuestos.totalImpuesto;
  assert.deepEqual(
    ti.map((t: any) => [t.codigo, t.codigoPorcentaje, t.baseImponible, t.valor]),
    [
      ['2', '0', '7.00', '0.00'],
      ['2', '4', '28.34', '4.25'],
    ]
  );
  assert.deepEqual(inf.pagos.pago, [
    { formaPago: '01', total: '20.00' },
    { formaPago: '20', total: '19.59' },
  ]);

  const det = f.detalles.detalle;
  assert.equal(det.length, 3);
  assert.equal(det[0].codigoPrincipal, 'FIL-001');
  assert.equal(det[0].codigoAuxiliar, '11674=PROMESA');
  assert.equal(det[0].cantidad, '2.00');
  assert.equal(det[0].precioUnitario, '12.3456');
  assert.equal(det[0].descuento, '1.00');
  assert.equal(det[0].precioTotalSinImpuesto, '23.69');
  assert.deepEqual(det[0].impuestos.impuesto, { codigo: '2', codigoPorcentaje: '4', tarifa: '15.00', baseImponible: '23.69', valor: '3.55' });
  assert.equal(det[1].cantidad, '1.50');
  assert.equal(det[1].impuestos.impuesto.valor, '0.70');
  assert.equal(det[2].impuestos.impuesto.codigoPorcentaje, '0');

  // Consistencia interna: bases por tarifa = suma de líneas; total = bases + IVA.
  const sumaBases = det.reduce((s: number, d: any) => s + Number(d.precioTotalSinImpuesto), 0);
  assert.equal(sumaBases.toFixed(2), inf.totalSinImpuestos);
  const iva = ti.reduce((s: number, t: any) => s + Number(t.valor), 0);
  assert.equal((Number(inf.totalSinImpuestos) + iva).toFixed(2), inf.importeTotal);
  const pagos = inf.pagos.pago.reduce((s: number, x: any) => s + Number(x.total), 0);
  assert.equal(pagos.toFixed(2), inf.importeTotal);

  // Escape: &, <, > escapados; comillas y ñ literales (C14N).
  assert.ok(xml.includes('<razonSocialComprador>PEÑA &amp; HIJOS &lt;TALLER&gt; "EL ÑAÑO"</razonSocialComprador>'));
  assert.ok(xml.includes('<descripcion>Aceite 20W50 &lt;granel&gt;</descripcion>'));

  // infoAdicional con RUC Proveedor
  const ca = f.infoAdicional.campoAdicional;
  assert.deepEqual(
    ca.map((c: any) => [c['@_nombre'], c['#text']]),
    [
      ['Email', 'taller@ejemplo.ec'],
      ['Teléfono', '0991234567'],
      ['RUC Proveedor', '1792222222001'],
    ]
  );
});

test('sin rucProveedorSistema no va el campo "RUC Proveedor"', () => {
  const d = facturaMixta();
  d.rucProveedorSistema = null;
  assert.ok(!construirFacturaXml(d).includes('RUC Proveedor'));
  d.rucProveedorSistema = '   ';
  assert.ok(!construirFacturaXml(d).includes('RUC Proveedor'));
  d.rucProveedorSistema = '123';
  assert.throws(() => construirFacturaXml(d), /RUC Proveedor.*no es un RUC válido/);
});

test('consumidor final: 9999999999999, CONSUMIDOR FINAL, vuelto descontado, tope de $50', () => {
  const xml = construirFacturaXml(consumidorFinal());
  const inf = p.parse(xml).factura.infoFactura;
  assert.equal(inf.tipoIdentificacionComprador, '07');
  assert.equal(inf.identificacionComprador, '9999999999999');
  assert.equal(inf.razonSocialComprador, 'CONSUMIDOR FINAL');
  assert.equal(inf.importeTotal, '10.35');
  assert.deepEqual(inf.pagos.pago, { formaPago: '01', total: '10.35' }); // pagó 20, vuelto 9.65
  assert.ok(!xml.includes('<infoAdicional>'), 'sin campos vacíos');
  assert.ok(!xml.includes('contribuyenteRimpe'));

  const caro = consumidorFinal();
  caro.items[0].cantidad = 40; // 90.00 + IVA
  caro.pagos = [{ metodo: 'efectivo', total: 200 }];
  assert.throws(() => construirFacturaXml(caro), /CONSUMIDOR FINAL no puede pasar de \$50\.00/);
});

test('totales que no cuadran lanzan un error claro en español', () => {
  const d = facturaMixta();
  d.totalesEsperados = { subtotalIva: 28.34, subtotal0: 7, descuento: 1.5, iva: 4.25, total: 39.59 };
  assert.doesNotThrow(() => construirFacturaXml(d));
  d.totalesEsperados = { iva: 4.26, total: 39.6 };
  assert.throws(() => construirFacturaXml(d), /no cuadran.*IVA: guardado \$4\.26, calculado \$4\.25.*total/);

  const l = facturaMixta();
  l.items[0].totalEsperado = 23.7;
  assert.throws(() => construirFacturaXml(l), /Línea 1 \(FIL-001\).*no coincide/);

  const pg = facturaMixta();
  pg.pagos = [{ metodo: 'transferencia', total: 10 }];
  assert.throws(() => construirFacturaXml(pg), /Los pagos \(\$10\.00\) no suman el total de la factura \(\$39\.59\)/);

  const ds = facturaMixta();
  ds.items[2].descuento = 100;
  assert.throws(() => construirFacturaXml(ds), /descuento .* es mayor que el valor de la línea/);

  const iv = facturaMixta();
  iv.items[0].ivaPct = 16;
  assert.throws(() => construirFacturaXml(iv), /Tarifa de IVA no soportada: 16%/);
});

test('validaciones del comprador y del emisor', () => {
  const ced = facturaMixta();
  ced.comprador.identificacion = '1712345676'; // dígito verificador malo
  assert.throws(() => construirFacturaXml(ced), /cédula del comprador .* no es válida/);
  const ruc = facturaMixta();
  ruc.comprador = { ...ruc.comprador, tipoIdentificacion: '04', identificacion: '1712345675' };
  assert.throws(() => construirFacturaXml(ruc), /RUC del comprador/);
  const rimpe = facturaMixta();
  rimpe.emisor.leyendaRimpe = 'microempresa';
  assert.throws(() => construirFacturaXml(rimpe), /Leyenda de régimen no reconocida/);
  const clave = facturaMixta();
  clave.claveAcceso = calcularFactura(facturaMixta()).claveAcceso;
  assert.doesNotThrow(() => construirFacturaXml(clave));
  clave.secuencial = 999;
  assert.throws(() => construirFacturaXml(clave), /no corresponde a los datos del comprobante/);
});

test('crédito: forma de pago 01 con plazo y unidad de tiempo', () => {
  const d = facturaMixta();
  d.pagos = [{ metodo: 'credito', total: 39.59, plazo: 30 }];
  const pago = p.parse(construirFacturaXml(d)).factura.infoFactura.pagos.pago;
  assert.deepEqual(pago, { formaPago: '01', total: '39.59', plazo: '30.00', unidadTiempo: 'dias' });
});

test('el XML generado ya es canónico: C14N propio y el de xml-crypto lo dejan igual', () => {
  const xml = construirFacturaXml(facturaMixta());
  const sinDecl = xml.replace(/^<\?xml[^>]*\?>/, '');
  assert.equal(canonicalizarDocumento(xml).canonico, sinDecl);
  const dom = new DOMParser().parseFromString(xml, 'text/xml');
  const ext = new C14nCanonicalization().process(dom.documentElement as any, {}) as string;
  assert.equal(ext, sinDecl);
});

test('C14N propio normaliza XML "a mano" igual que xml-crypto', () => {
  const crudo =
    '<?xml version="1.0"?>\r\n<!-- hola --><factura version=\'1.1.0\' id="comprobante">\r\n  <a x="1&#9;2" b=\'q"\'/>' +
    '<t><![CDATA[a<b & c]]> &#241; &quot;x&quot; &gt;</t>\r\n</factura>';
  const propio = canonicalizarDocumento(crudo).canonico;
  const dom = new DOMParser().parseFromString(crudo, 'text/xml');
  const ext = new C14nCanonicalization().process(dom.documentElement as any, {}) as string;
  assert.equal(propio, ext);
  assert.throws(() => canonicalizarDocumento('<!DOCTYPE x [<!ENTITY e "y">]><factura>&e;</factura>'), /DOCTYPE/);
  assert.throws(() => canonicalizarDocumento('<factura xmlns="urn:x"></factura>'), /espacios de nombres/);
});

test('nota de crédito: estructura propia del XSD de NC', () => {
  const xml = construirNotaCreditoXml(notaCredito());
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><notaCredito id="comprobante" version="1.1.0">'));
  const nc = p.parse(xml).notaCredito;
  assert.equal(nc.infoTributaria.codDoc, '04');
  assert.equal(nc.infoTributaria.secuencial, '000000007');
  assert.equal(nc.infoTributaria.claveAcceso.slice(8, 10), '04');
  const i = nc.infoNotaCredito;
  assert.equal(i.fechaEmision, '20/11/2026');
  assert.equal(i.codDocModificado, '01');
  assert.equal(i.numDocModificado, '001-102-000000123');
  assert.equal(i.fechaEmisionDocSustento, '14/11/2026');
  assert.equal(i.totalSinImpuestos, '4.65');
  assert.equal(i.valorModificacion, '5.35'); // 4.65 + 0.70
  assert.equal(i.motivo, 'Devolución: aceite equivocado');
  assert.deepEqual(i.totalConImpuestos.totalImpuesto, { codigo: '2', codigoPorcentaje: '4', baseImponible: '4.65', valor: '0.70' });
  assert.equal(nc.detalles.detalle.codigoInterno, 'ACE-20W50');
  assert.ok(!('codigoPrincipal' in nc.detalles.detalle));
  // Orden: identificación antes de obligadoContabilidad, motivo al final
  assert.ok(xml.indexOf('<identificacionComprador>') < xml.indexOf('<obligadoContabilidad>'));
  assert.ok(xml.indexOf('</totalConImpuestos>') < xml.indexOf('<motivo>'));

  const cf = notaCredito();
  cf.comprador = { tipoIdentificacion: '07' };
  assert.throws(() => construirNotaCreditoXml(cf), /CONSUMIDOR FINAL no se puede modificar/);
  const mal = notaCredito();
  mal.docModificado.numero = '1-102-123';
  assert.throws(() => construirNotaCreditoXml(mal), /Número de factura modificada inválido/);
  const fecha = notaCredito();
  fecha.docModificado.fechaEmision = '2026-12-01';
  assert.throws(() => construirNotaCreditoXml(fecha), /no puede tener fecha posterior/);
});

test('XSD oficiales (factura_V1.1.0, NotaCredito_V1.1.0) vía xmllint', { skip: !hayXmllint && 'xmllint no instalado' }, () => {
  const casos: [string, string][] = [
    ['factura mixta', construirFacturaXml(facturaMixta())],
    ['consumidor final', construirFacturaXml(consumidorFinal())],
    ['factura a crédito', construirFacturaXml({ ...facturaMixta(), pagos: [{ metodo: 'credito', total: 39.59 }] })],
  ];
  for (const [nombre, xml] of casos) {
    assert.equal(validarXsd(xml, join(XSD, 'factura_V1.1.0.xsd')), '', `${nombre} (XSD con ds:Signature)`);
    assert.equal(validarXsd(xml, join(XSD, 'oca', 'factura_V1.1.0.xsd')), '', `${nombre} (XSD de OCA)`);
  }
  const nc = construirNotaCreditoXml(notaCredito());
  assert.equal(validarXsd(nc, join(XSD, 'NotaCredito_V1.1.0.xsd')), '');
  assert.equal(validarXsd(nc, join(XSD, 'oca', 'NotaCredito_V1.1.0.xsd')), '');
  // Control: el validador sí rechaza algo malo (si no, el test no prueba nada).
  const roto = construirFacturaXml(facturaMixta()).replace('<moneda>DOLAR</moneda>', '<moneda>DOLAR</moneda><moneda>X</moneda>');
  assert.notEqual(validarXsd(roto, join(XSD, 'factura_V1.1.0.xsd')), '');
});
