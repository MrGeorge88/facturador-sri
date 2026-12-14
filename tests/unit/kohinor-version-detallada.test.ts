import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identificarReporte } from '../../src/lib/kohinor/leer';

// LISTA DE FACTURAS "con detalle" (bloques por factura con CODIGO / ARTICULO / CANTIDAD): antes se
// tomaba como hoja libre y su CANTIDAD vendida se leía como stock.
test('LISTA DE FACTURAS con detalle no se toma como hoja libre', () => {
  const m = [
    ['', 'FERRETERIA EJEMPLO'],
    ['', 'LISTA DE FACTURAS'],
    ['', 'Desde:', '01/01/2026', 'Hasta:', '27/11/2026'],
    ['', 'Nº:', '001101-00003455', 'FECHA:', 46025],
    ['', 'CODIGO', 'ARTICULO', 'UNIDAD', 'CANTIDAD', 'PRECIO UNIT.', 'TOTAL'],
    ['', 'FREEZETONE', 'ADITIVO PARA RADIADORES', 'UND', 1, 4, 4],
    ['', 'TOTAL  NETO:', '', '', 4],
  ];
  const id = identificarReporte(m as never);
  assert.equal(id.tipo, 'desconocido');
  assert.match(id.razones.join(' '), /otra versión o con detalle/);
});

test('una hoja libre sin título de Kohinor sigue funcionando', () => {
  const m = [
    ['CODIGO', 'NOMBRE', 'PRECIO'],
    ['A-40', 'Bandas', 3.8],
  ];
  assert.equal(identificarReporte(m as never).tipo, 'generico');
});
