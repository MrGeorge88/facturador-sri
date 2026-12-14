import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compararConAutorizado, mensajeOtroComprobante } from '../../src/lib/sri/coincide';

const factura = (total: string, id: string) =>
  `<autorizacion><estado>AUTORIZADO</estado><comprobante><![CDATA[<factura><infoFactura><identificacionComprador>${id}</identificacionComprador><importeTotal>${total}</importeTotal></infoFactura></factura>]]></comprobante></autorizacion>`;

test('mismo total y comprador: coincide', () => {
  assert.equal(compararConAutorizado(factura('3.80', '1722222229'), { total: 3.8, identificacion: '1722222229' }).coincide, true);
});

test('otro total: no coincide y lo dice', () => {
  const c = compararConAutorizado(factura('3.80', '1722222229'), { total: '0.86', identificacion: null });
  assert.equal(c.coincide, false);
  assert.match(mensajeOtroComprobante(c), /OTRO comprobante \(total \$3\.80, comprador 1722222229\)/);
});

test('consumidor final local contra consumidor final del SRI: coincide', () => {
  assert.equal(compararConAutorizado(factura('7.00', '9999999999999'), { total: 7, identificacion: '' }).coincide, true);
});

test('mismo total pero otro comprador: no coincide', () => {
  assert.equal(compararConAutorizado(factura('7.00', '1722222229'), { total: 7, identificacion: null }).coincide, false);
});

test('nota de crédito: usa valorModificacion', () => {
  const nc = '<notaCredito><infoNotaCredito><identificacionComprador>1722222229</identificacionComprador><valorModificacion>3.80</valorModificacion></infoNotaCredito></notaCredito>';
  assert.equal(compararConAutorizado(nc, { total: 3.8, identificacion: '1722222229' }).coincide, true);
  assert.equal(compararConAutorizado(nc, { total: 1, identificacion: '1722222229' }).coincide, false);
});

test('XML escapado o ilegible: lo ilegible no cuenta en contra', () => {
  const esc = factura('3.80', '1722222229').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<factura>.*<\/factura>/, (m) => m.replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  assert.equal(compararConAutorizado(esc, { total: 0.86, identificacion: null }).coincide, false);
  assert.equal(compararConAutorizado('<algo/>', { total: 5, identificacion: null }).coincide, true);
  assert.equal(compararConAutorizado(null, { total: 5, identificacion: null }).coincide, true);
});
