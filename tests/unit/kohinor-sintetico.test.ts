/**
 * Pruebas de la librería de importación de Kohinor con libros sintéticos en memoria
 * (no necesitan la carpeta datos-kohinor). Los datos son inventados.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  leerLibro, identificarReporte, parsearReporte, parsearArticulos, parsearGenerico, parsearClientes,
  consolidar, decidirCosto, clasificarLineas, compararProductos, compararClientes, payloadDeDiff,
  dividirEnLotes, lotesProductos, lotesCompras, categoriaDe, PRESETS, margenBruto,
} from '../../src/lib/kohinor';
import type { Matriz, Reporte, ProductoImportar, ClienteImportar, Celda } from '../../src/lib/kohinor';

// ---------------------------------------------------------------- ayudas

/** Fila con celdas en columnas concretas (como las deja un reporte impreso). */
function fila(celdas: Record<number, Celda>, ancho = 0): Celda[] {
  const max = Math.max(ancho - 1, ...Object.keys(celdas).map(Number));
  const f: Celda[] = Array(max + 1).fill('');
  for (const [c, v] of Object.entries(celdas)) f[Number(c)] = v;
  return f;
}
const pad = (s: string) => s.padEnd(20, ' '); // Kohinor rellena los códigos con espacios

function aLibro(m: Matriz): ArrayBuffer {
  const ws = XLSX.utils.aoa_to_sheet(m);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}
/** Pasa la matriz por un .xlsx real (escribir y volver a leer) para probar leerLibro. */
const viaXlsx = (m: Matriz) => leerLibro(aLibro(m));

const SERIAL_2026_01_10 = 46032; // 2026-01-10

function matrizPrecios(desplazo = 0): Matriz {
  const datos = (codigo: string, nombre: string, stock: number, p1: number): Celda[] =>
    fila({ 0: pad(codigo), 4: nombre, [6 + desplazo]: stock, [8 + desplazo]: p1, [10 + desplazo]: p1 * 0.9, [12 + desplazo]: 0, [17 + desplazo]: 0 });
  const relleno = Array.from({ length: 40 }, (_, i) => datos('R-' + i, 'BANDAS', i, 1 + i));
  return [
    fila({ 3: 'PRECIOS ARTICULOS', 14: 'Página:', 17: '1 de 2' }),
    fila({ 14: 'Fecha:', 17: SERIAL_2026_01_10 }),
    fila({ 3: 'PRECIOS ARTICULOS' }),
    [],
    [],
    fila({ 1: 'CODIGO', 4: 'NOMBRE', 6: 'EXISTENCIA', 9: 'PRECIO 01', 11: 'PRECIO 02', 13: 'PRECIO 03', 18: 'PRECIO 04' }),
    // datos: el valor cae desplazado respecto de la etiqueta (como en el reporte real)
    datos(' A-1', 'RULIMANES', 5, 12.75),
    datos('B-2', 'PASTILLAS DE FRENO', -3, 20),
    ...relleno.slice(0, 20),
    // encabezado de página repetido
    fila({ 3: 'PRECIOS ARTICULOS', 14: 'Página:', 17: '2 de 2' }),
    fila({ 1: 'CODIGO', 4: 'NOMBRE', 6: 'EXISTENCIA', 9: 'PRECIO 01', 11: 'PRECIO 02', 13: 'PRECIO 03', 18: 'PRECIO 04' }),
    datos('C-3', 'BANDAS', 0, 4.5),
    ...relleno.slice(20),
    datos('B-2', 'PASTILLAS DE FRENO', 1, 20), // repetido
    fila({ 5: 'TOTAL:', 6: 3 }),
  ];
}

// ---------------------------------------------------------------- lectura e identificación

describe('leerLibro e identificarReporte (libros sintéticos)', () => {
  it('lee un .xlsx y lo identifica como precios por su contenido', () => {
    const m = viaXlsx(matrizPrecios());
    const id = identificarReporte(m);
    assert.equal(id.tipo, 'precios');
    assert.ok(id.razones.length > 0 && id.razones.join(' ').includes('PRECIO'));
  });

  it('un archivo vacío es desconocido y explica por qué', () => {
    const id = identificarReporte(viaXlsx([[''], ['']]));
    assert.equal(id.tipo, 'desconocido');
    assert.match(id.razones.join(' '), /vac/i);
  });

  it('reconoce los demás reportes por título y encabezado', () => {
    const casos: [string, Matriz][] = [
      ['articulos', [fila({ 3: 'AUTOREPUESTOS X' }), fila({ 4: 'ARTICULOS' }), fila({ 0: 'N°', 2: 'CODIGO', 4: 'NOMBRE', 5: 'CLASE', 7: 'FAMILIA', 10: 'MARCA', 17: 'UND' })]],
      ['costos', [fila({ 2: 'COSTOS DE ARTICULOS' }), fila({ 0: 'CODIGO', 3: 'NOMBRE', 7: 'EXISTENCIA', 9: 'COSTO PROMEDIO', 12: 'COSTO TOTAL' })]],
      ['existencias', [fila({ 2: 'RESUMEN DE EXISTENCIAS' }), fila({ 0: 'CODIGO', 4: 'NOMBRE', 12: 'ALTERNO', 23: 'EXISTENCIA' })]],
      ['clientes', [fila({ 3: 'LISTA DE CLIENTES' }), fila({ 0: 'CODIGO', 3: 'NOMBRE', 5: 'TELEFONO', 11: 'Dirección', 16: 'E-Mail' })]],
      ['facturas', [fila({ 3: 'LISTA DE FACTURAS' }), fila({ 1: 'Nº', 10: 'FECHA', 15: 'CLIENTE', 23: 'NETO', 25: 'Base 0', 27: 'BASE IMP.', 37: 'TOTAL' })]],
      ['movimientos', [fila({ 4: 'MOVIMIENTOS DE ARTICULOS' }), fila({ 1: 'FECHA', 6: 'TIPO', 12: 'ORIGEN', 15: 'CODIGO', 31: 'CANTIDAD', 38: 'VENTA TOTAL' })]],
      ['compras', [fila({ 4: 'LISTA DE FACTURAS DE COMPRAS' }), fila({ 3: 'Nº:', 6: '001101-06005841' })]],
      ['proveedores_saldo', [fila({ 4: 'ESTADO DE CUENTA' }), fila({ 1: 'Código:', 3: '09906465' })]],
    ];
    for (const [esperado, m] of casos) assert.equal(identificarReporte(viaXlsx(m)).tipo, esperado, esperado);
  });

  it('reportes de Kohinor que no se usan quedan como desconocido con el motivo', () => {
    const id = identificarReporte([fila({ 3: 'GANANCIAS BRUTAS' }), fila({ 0: 'CODIGO', 7: 'NOMBRE', 15: 'EXISTENCIA', 20: 'CANTIDAD' })]);
    assert.equal(id.tipo, 'desconocido');
    assert.match(id.razones.join(' '), /GANANCIAS BRUTAS/);
  });

  it('una hoja libre con "código" y otras columnas es genérica', () => {
    assert.equal(identificarReporte(viaXlsx([['Código', 'Observaciones'], ['A-1', 'KIA PREGIO']])).tipo, 'generico');
    assert.equal(identificarReporte(viaXlsx([['Cliente', 'Monto'], ['Juan', 3]])).tipo, 'desconocido');
  });

  it('el nombre del archivo no importa: solo el contenido', () => {
    const m = viaXlsx(matrizPrecios());
    // la API ni siquiera recibe el nombre
    assert.equal(identificarReporte(m).tipo, 'precios');
  });
});

// ---------------------------------------------------------------- parsers

describe('parsers (columnas desplazadas, encabezados repetidos, totales)', () => {
  for (const desplazo of [0, 1, -1]) {
    it(`precios: ubica las columnas por la etiqueta aunque los datos estén desplazados (${desplazo})`, () => {
      const r = parsearReporte(matrizPrecios(desplazo));
      assert.equal(r.tipo, 'precios');
      const rep = r.reporte as Extract<Reporte, { tipo: 'precios' }>;
      assert.equal(rep.filas.length, 43, 'A-1, B-2, C-3 y 40 de relleno; el repetido B-2 se omite');
      const a = rep.filas.find((f) => f.codigo === 'A-1')!;
      assert.equal(a.stock, 5);
      assert.equal(a.precio1, 12.75);
      assert.ok(Math.abs(a.precio2 - 11.475) < 1e-9);
      assert.equal(rep.filas.find((f) => f.codigo === 'B-2')!.stock, -3, 'se conserva la primera aparición');
      assert.ok(rep.avisos.some((x) => x.tipo === 'omitida' && /repetido/.test(x.mensaje) && x.clave === 'B-2'));
      assert.equal(rep.saltadas.encabezados, 1);
    });
  }

  it('los códigos conservan su texto (solo se recorta el relleno) y los nombres se leen legibles', () => {
    const m: Matriz = [
      fila({ 4: 'ARTICULOS' }),
      fila({ 0: 'N°', 2: 'CODIGO', 4: 'NOMBRE', 5: 'CLASE', 7: 'FAMILIA', 10: 'MARCA', 17: 'UND' }),
      fila({ 1: 1, 2: pad('PH-2825/X'), 4: 'PASTILLAS   DE FRENO', 5: '01', 7: '01.', 9: 'FRENOS', 10: 'REPUESTOS', 17: 'UND' }),
      fila({ 1: 2, 2: pad('4PK-1050'), 4: 'BUJIAS NGK', 5: '01', 7: '01.', 9: 'MERCADERIAS', 10: 'REPUESTOS', 17: 'cms' }),
    ];
    const r = parsearArticulos(m);
    assert.deepEqual(r.filas.map((f) => f.codigo), ['PH-2825/X', '4PK-1050']);
    assert.equal(r.filas[0].nombre, 'PASTILLAS DE FRENO'); // el parser solo limpia espacios
    assert.equal(r.filas[1].unidad, 'CMS');
    const c = consolidar([{ tipo: 'articulos', ...r }]);
    assert.equal(c.productos[0].nombre, 'Pastillas de freno');
    assert.equal(c.productos[1].nombre, 'Bujias NGK');
    assert.equal(c.productos[0].categoria, 'Pastillas de freno');
  });

  it('articulos con columna Observaciones llena `aplicacion`; sin ella no aparece', () => {
    const base = (obs: boolean): Matriz => [
      fila({ 4: 'ARTICULOS' }),
      fila({ 0: 'N°', 2: 'CODIGO', 4: 'NOMBRE', 5: 'CLASE', 7: 'FAMILIA', 10: 'MARCA', 17: 'UND', ...(obs ? { 19: 'Observaciones' } : {}) } as Record<number, string>),
      fila({ 1: 1, 2: pad('A-1'), 4: 'FILTROS', 5: '01', 7: '01.', 9: 'FILTROS', 10: 'X', 17: 'UND', ...(obs ? { 19: 'KIA PREGIO - BUSETAS' } : {}) } as Record<number, string | number>),
    ];
    assert.equal(parsearArticulos(base(true)).filas[0].aplicacion, 'KIA PREGIO - BUSETAS');
    assert.equal(parsearArticulos(base(false)).filas[0].aplicacion, undefined);
    const c = consolidar([{ tipo: 'articulos', ...parsearArticulos(base(true)) }]);
    assert.equal(c.productos[0].aplicacion, 'KIA PREGIO - BUSETAS');
  });

  it('sin encabezado reconocible el parser devuelve el error en español, sin lanzar', () => {
    const r = parsearReporte([fila({ 0: 'hola' }), fila({ 0: 'mundo' })], 'precios');
    assert.equal(r.reporte, null);
    assert.match(r.error ?? '', /No se encontró el encabezado/);
  });

  it('compras: bloques por factura, líneas, totales y control contra la fila TOTALES', () => {
    const m: Matriz = [
      fila({ 4: 'X' }),
      fila({ 4: 'LISTA DE FACTURAS DE COMPRAS' }),
      fila({ 3: 'Nº:', 6: '001101-06000001', 14: 'FECHA:', 18: SERIAL_2026_01_10, 29: 'Nº Fac.:', 34: '000123' }),
      fila({ 0: 'PROVEEDOR:', 6: '09900060   ', 12: 'NOMBRE:', 18: 'FRENO SEGURO' }),
      fila({ 2: 'CODIGO', 8: 'ARTICULO', 21: 'UNIDAD', 26: 'CANTIDAD', 32: 'PRECIO UNIT.', 39: 'DESCTO.', 47: 'TOTAL' }),
      fila({ 2: pad('PH-1'), 8: 'FILTROS DE ACEITE', 22: 'UND', 26: 6, 31: 2, 38: 0, 45: 12, 49: 15 }),
      fila({ 2: pad('PH-2'), 8: 'FILTROS DE AIRE', 22: 'UND', 26: 2, 31: 3, 38: 0, 45: 6, 49: 15 }),
      fila({ 2: 'TOTAL  NETO:', 8: 18, 16: 'DESCUENTO:', 19: 0, 28: 'I.V.A.:', 30: 2.7, 39: 'TOTAL:', 43: 20.7 }),
      fila({ 3: 'Nº:', 6: '001101-06000002', 14: 'FECHA:', 18: SERIAL_2026_01_10 + 5, 29: 'Nº Fac.:', 34: '000124' }),
      fila({ 0: 'PROVEEDOR:', 6: '1790000028001', 12: 'NOMBRE:', 18: 'IMPORTADORA EJEMPLO S.A.S.' }),
      fila({ 2: 'CODIGO', 8: 'ARTICULO', 21: 'UNIDAD', 26: 'CANTIDAD', 32: 'PRECIO UNIT.', 39: 'DESCTO.', 47: 'TOTAL' }),
      fila({ 2: pad('PH-1'), 8: 'FILTROS DE ACEITE', 22: 'UND', 26: 10, 31: 2.2, 38: 0, 45: 22, 49: 15 }),
      fila({ 2: 'TOTAL  NETO:', 8: 22, 16: 'DESCUENTO:', 19: 0, 28: 'I.V.A.:', 30: 3.3, 39: 'TOTAL:', 43: 25.3 }),
      fila({ 1: 'TOTALES:', 9: 18, 18: 40, 24: 0, 35: 6, 43: 46 }),
    ];
    const r = parsearReporte(m);
    assert.equal(r.tipo, 'compras');
    const rep = r.reporte as Extract<Reporte, { tipo: 'compras' }>;
    assert.equal(rep.filas.length, 2);
    assert.equal(rep.filas[0].fecha, '2026-01-10');
    assert.equal(rep.filas[0].proveedor_id, '09900060');
    assert.equal(rep.filas[0].factura, '000123');
    assert.equal(rep.filas[0].lineas.length, 2);
    assert.equal(rep.filas[0].lineas[0].codigo, 'PH-1');
    assert.equal(rep.filas[1].fecha, '2026-01-15');
    assert.equal(rep.filas[1].total, 25.3);
    const c = rep.controles.find((x) => x.nombre === 'Compras: total')!;
    assert.equal(c.declarado, 46);
    assert.equal(c.calculado, 46);
    assert.ok(c.ok);
  });

  it('compras: si las líneas no suman el neto impreso lo avisa', () => {
    const m: Matriz = [
      fila({ 4: 'LISTA DE FACTURAS DE COMPRAS' }),
      fila({ 3: 'Nº:', 6: '001101-06000001', 14: 'FECHA:', 18: SERIAL_2026_01_10, 29: 'Nº Fac.:', 34: '1' }),
      fila({ 0: 'PROVEEDOR:', 6: 'P1', 12: 'NOMBRE:', 18: 'P' }),
      fila({ 2: 'CODIGO', 8: 'ARTICULO', 21: 'UNIDAD', 26: 'CANTIDAD', 32: 'PRECIO UNIT.', 39: 'DESCTO.', 47: 'TOTAL' }),
      fila({ 2: pad('PH-1'), 8: 'F', 22: 'UND', 26: 6, 31: 2, 38: 0, 45: 12, 49: 15 }),
      fila({ 2: 'TOTAL  NETO:', 8: 99, 16: 'DESCUENTO:', 19: 0, 28: 'I.V.A.:', 30: 0, 39: 'TOTAL:', 43: 99 }),
    ];
    const rep = (parsearReporte(m).reporte as Extract<Reporte, { tipo: 'compras' }>);
    assert.ok(rep.avisos.some((a) => a.tipo === 'control' && /suman 12/.test(a.mensaje)));
  });

  it('estado de cuenta: saldo por proveedor y documentos', () => {
    const m: Matriz = [
      fila({ 4: 'ESTADO DE CUENTA' }),
      fila({ 1: 'Código:', 3: '09906465   ', 9: 'Cuenta Contable:', 14: '2.21' }),
      fila({ 0: 'Nombre:', 3: 'CASA DEL RULIMAN ', 25: 'Saldo Anterior :', 29: -100 }),
      fila({ 0: 'Nº DOC.', 5: 'TP', 6: 'COMP.', 8: 'EMISION', 11: 'VENCE', 14: 'FACTURA', 18: 'CONCEPTO', 23: 'DEBITO', 26: 'CREDITO', 31: 'SALDO' }),
      fila({ 0: '001101-06005907', 5: 'FC', 6: '04-001', 8: SERIAL_2026_01_10, 11: SERIAL_2026_01_10, 14: '0005', 18: 'FAC. Nº 0005', 26: '345.70', 31: -445.7 }),
      fila({ 0: 'Saldo Actual :', 23: 0, 26: 345.7, 30: -445.7 }),
      fila({ 19: 'Totales :', 21: 0, 25: 345.7, 30: -445.7 }),
    ];
    const rep = parsearReporte(m).reporte as Extract<Reporte, { tipo: 'proveedores_saldo' }>;
    assert.equal(rep.filas.length, 1);
    assert.equal(rep.filas[0].id, '09906465');
    assert.equal(rep.filas[0].nombre, 'CASA DEL RULIMAN');
    assert.equal(rep.filas[0].saldo_anterior, -100);
    assert.equal(rep.filas[0].saldo_actual, -445.7);
    assert.equal(rep.filas[0].documentos[0].credito, 345.7);
    assert.equal(rep.filas[0].documentos[0].emision, '2026-01-10');
    assert.ok(rep.controles.every((c) => c.ok));
  });

  it('movimientos: separa PVE y EGR y compara con la fila TOTALES', () => {
    const m: Matriz = [
      fila({ 4: 'MOVIMIENTOS DE ARTICULOS' }),
      fila({ 1: 'FECHA', 3: 'ALM.', 6: 'TIPO', 9: 'NUMERO', 12: 'ORIGEN', 15: 'CODIGO', 19: 'NOMBRE DEL ARTICULO', 21: 'VENDEDOR', 26: 'PROV/CTE', 29: 'UND', 31: 'CANTIDAD', 34: 'COSTO TOTAL', 38: 'VENTA TOTAL' }),
      fila({ 0: SERIAL_2026_01_10, 3: '01', 6: 'SA', 8: '001101-00000001', 14: 'PVE', 15: pad('A-1'), 19: 'X', 23: '01.02', 25: '9999999999', 29: 'UND', 30: 2, 35: 3, 38: 10 }),
      fila({ 0: SERIAL_2026_01_10, 3: '01', 6: 'SA', 8: '001101-00000002', 14: 'EGR', 15: pad('A-1'), 19: 'X', 23: '01.01', 25: '1711111110001', 29: 'UND', 30: 1, 35: 0, 38: 5 }),
      fila({ 27: 'TOTALES:', 30: 3, 33: 3, 37: 15 }),
    ];
    const rep = parsearReporte(m).reporte as Extract<Reporte, { tipo: 'movimientos' }>;
    assert.equal(rep.filas.length, 2);
    assert.deepEqual(rep.filas.map((f) => f.origen), ['PVE', 'EGR']);
    assert.equal(rep.filas[0].fecha, '2026-01-10');
    assert.equal(rep.filas[0].cantidad, 2);
    assert.equal(rep.filas[0].venta_total, 10);
    assert.ok(rep.controles.length === 3 && rep.controles.every((c) => c.ok));
  });

  it('facturas: salta el total y usa números de factura con formato 001101-0000', () => {
    const m: Matriz = [
      fila({ 3: 'LISTA DE FACTURAS' }),
      fila({ 1: 'Nº', 4: 'Nº CONTABLE', 10: 'FECHA', 15: 'CLIENTE', 23: 'NETO', 25: 'Base 0', 27: 'BASE IMP.', 29: 'Dsto.', 34: 'I.V.A.', 37: 'TOTAL' }),
      fila({ 0: '001101-00003455', 5: '01', 10: 46025, 14: '9999999999  ', 18: 'CONSUMIDOR FINAL', 22: 4, 24: 4, 27: 0, 28: 0, 32: 0, 35: 4 }),
      fila({ 0: '001101-00003456', 5: '01', 10: 46027, 14: '1700000043001', 18: 'GUAMAN ROSA', 22: 10, 24: 0, 27: 10, 28: 0, 32: 1.5, 35: 11.5 }),
      fila({ 8: 'TOTAL:', 20: 2, 22: 14, 24: 4, 27: 10, 28: 0, 32: 1.5, 35: 15.5 }),
    ];
    const rep = parsearReporte(m).reporte as Extract<Reporte, { tipo: 'facturas' }>;
    assert.equal(rep.filas.length, 2);
    assert.equal(rep.filas[1].iva, 1.5);
    assert.equal(rep.filas[1].total, 11.5);
    assert.equal(rep.filas[0].cliente_id, '9999999999');
    assert.ok(rep.controles.every((c) => c.ok), JSON.stringify(rep.controles));
    assert.equal(rep.saltadas.totales, 1);
  });

  it('existencias: el alterno y el stock salen de sus columnas aunque la etiqueta esté desplazada', () => {
    const m: Matriz = [
      fila({ 2: 'RESUMEN DE EXISTENCIAS' }),
      fila({ 0: 'CODIGO', 4: 'NOMBRE', 12: 'ALTERNO', 23: 'EXISTENCIA' }),
      fila({ 0: pad('A-1'), 4: 'BUJIAS', 11: '11674=PROMESA', 21: 4 }),
      fila({ 14: 'TOTALES:', 18: 4 }),
    ];
    const rep = parsearReporte(m).reporte as Extract<Reporte, { tipo: 'existencias' }>;
    assert.equal(rep.filas[0].alterno, '11674=PROMESA');
    assert.equal(rep.filas[0].stock, 4);
    assert.ok(rep.controles[0].ok);
  });
});

// ---------------------------------------------------------------- hoja libre

describe('importador genérico (código + columnas con nombre)', () => {
  it('código + observaciones: solo trae aplicación', () => {
    const m = viaXlsx([['Código', 'Observaciones'], ['A-1', 'KIA PREGIO - BUSETAS'], ['B-2', ''], ['C-3', 'UNIVERSAL']]);
    const r = parsearGenerico(m);
    assert.deepEqual(r.columnas, { 'Código': 'codigo', Observaciones: 'aplicacion' });
    assert.equal(r.filas.length, 3);
    assert.equal(r.filas[0].aplicacion, 'KIA PREGIO - BUSETAS');
    assert.equal(r.filas[1].aplicacion, undefined, 'celda vacía = no tocar');
    const c = consolidar([{ tipo: 'generico', ...r }]);
    assert.equal(c.productos[0].aplicacion, 'KIA PREGIO - BUSETAS');
    assert.equal(c.productos[0].precio, undefined);
    assert.equal(c.productos[0].stock, undefined);
    assert.equal(c.productos[0].costo_fuente, undefined);
  });

  it('código + precio con comas decimales y columnas desconocidas', () => {
    const m = viaXlsx([['SKU', 'Precio', 'Color'], ['A-1', '12,50', 'rojo'], ['B-2', 3.4, 'azul'], ['C-3', 'abc', 'x']]);
    const r = parsearGenerico(m);
    assert.deepEqual(r.ignoradas, ['Color']);
    assert.equal(r.filas[0].precio, 12.5);
    assert.equal(r.filas[1].precio, 3.4);
    assert.equal(r.filas[2].precio, undefined);
    assert.ok(r.avisos.some((a) => /no es un número válido/.test(a.mensaje) && a.clave === 'C-3'));
  });

  it('el encabezado puede no estar en la primera fila y los códigos repetidos se avisan', () => {
    const m = viaXlsx([['Lista de precios nueva'], [''], ['Código', 'Existencia'], ['A-1', 3], ['A-1', 4]]);
    const r = parsearGenerico(m);
    assert.equal(r.filas.length, 1);
    assert.equal(r.filas[0].stock, 3);
    assert.ok(r.avisos.some((a) => /repetido/.test(a.mensaje)));
  });
});

// ---------------------------------------------------------------- clientes

describe('clientes: identificación, correo de relleno, teléfonos', () => {
  const cab = [fila({ 3: 'LISTA DE CLIENTES' }), fila({ 0: 'CODIGO', 3: 'NOMBRE', 5: 'TELEFONO', 11: 'Dirección', 16: 'E-Mail' }), fila({ 0: '01    - CLIENTES NACIONALES' })];
  const cli = (id: string, nombre: string, email = '', tel = '0987654321', dir = 'TUMBACO'): Celda[] => fila({ 0: id, 3: nombre, 5: tel, 11: dir, 16: email });
  const m: Matriz = [
    ...cab,
    cli('0100000017', 'PEREZ JUAN', 'secre@x.com'),
    cli('0100000025001', 'MUÑOZ PEDRO', 'secre@x.com'),
    cli('0100000033', 'ARGUDO JULIO', 'SECRE@X.COM'),
    cli('0100000041', 'SAMANIEGO JORGE', 'dos@x.com'),
    cli('0100000058', 'IDROVO CARLOS', 'dos@x.com'),
    cli('9999999999', 'CONSUMIDOR FINAL'),
    cli('9999999999999', 'CONSUMIDOR FINAL 13'),
    cli('', 'SIN ID'),
    cli('500', 'ID CORTO'),
    cli('CARRERA-CARRERA', 'NOMBRE COMO ID'),
    cli('17000000019', 'ONCE DIGITOS'),
    cli('AB1234567', 'PASAPORTE UNO', 'pas@x.com', '2'),
    cli('0100999999', 'MAL CORREO', 'no-es-correo'),
    cli('0100999999', 'REPETIDO'),
  ];

  it('aplica las reglas y las explica', () => {
    const rep = parsearClientes(m);
    assert.equal(rep.filas.length, 12 + 2); // 14 filas de cliente
    const c = consolidar([{ tipo: 'clientes', ...rep }]);
    const ids = c.clientes.map((x) => x.identificacion);
    assert.deepEqual(ids, ['0100000017', '0100000025001', '0100000033', '0100000041', '0100000058', 'AB1234567', '0100999999']);
    assert.equal(c.clientes.find((x) => x.identificacion === 'AB1234567')!.tipo_id, 'pasaporte');
    assert.equal(c.clientes[1].tipo_id, 'ruc');
    assert.equal(c.clientes[0].tipo_id, 'cedula');
    // correo usado por 3 clientes (sin importar mayúsculas) = vacío; usado por 2 = se queda
    assert.equal(c.clientes[0].email, undefined);
    assert.equal(c.clientes[2].email, undefined);
    assert.equal(c.clientes[3].email, 'dos@x.com');
    assert.equal(c.clientes[4].email, 'dos@x.com');
    // correo inválido y teléfono basura
    assert.equal(c.clientes[6].email, undefined);
    assert.equal(c.clientes.find((x) => x.identificacion === 'AB1234567')!.telefono, undefined);
    // nombres legibles
    assert.equal(c.clientes[1].nombre, 'Muñoz Pedro');
    assert.equal(c.clientes[0].direccion, 'Tumbaco');
    const s = c.resumen.clientes;
    assert.deepEqual(
      { leidos: s.leidos, validos: s.validos, sin: s.sin_identificacion, cf: s.consumidor_final, inv: s.invalidos, dup: s.duplicados, repetidos: s.correos_repetidos },
      { leidos: 14, validos: 7, sin: 1, cf: 2, inv: 3, dup: 1, repetidos: 3 },
    );
    assert.ok(c.avisos.some((a) => /secre@x\.com.*3 clientes/.test(a.mensaje)));
    assert.ok(c.avisos.some((a) => a.clave === '500' && /no es cédula/.test(a.mensaje)));
  });
});

// ---------------------------------------------------------------- reglas de costo

describe('reglas de costo (casos armados a mano)', () => {
  const lin = (fecha: string, cantidad: number, costo: number, proveedor = 'PROMESA', numero = fecha) => ({
    numero, fecha, proveedor, cantidad, costo_unit: costo, total: Math.round(cantidad * costo * 100) / 100,
  });

  it('el "correa de $100": Kohinor 100, precio 3,50, sin compras → estimado con motivo', () => {
    const d = decidirCosto({ precio: 3.5, costo_kohinor: 100, lineas: [] });
    assert.equal(d.costo_fuente, 'estimado');
    assert.equal(d.costo_confiable, false);
    assert.ok(Math.abs(d.costo_ultimo! - 3.5 * 0.63) < 1e-9);
    assert.equal(d.costo_promedio, d.costo_ultimo);
    assert.match(d.motivo_costo, /^Estimado: Kohinor tenía \$100\.00 y el precio es \$3\.50/);
  });

  it('la misma correa con una compra real de $2 → costo de la compra, promedio ponderado, confiable', () => {
    const d = decidirCosto({ precio: 3.5, costo_kohinor: 100, lineas: [lin('2026-03-01', 4, 2), lin('2026-05-20', 6, 2.2, 'REMICA')] });
    assert.equal(d.costo_fuente, 'compra');
    assert.equal(d.costo_confiable, true);
    assert.equal(d.costo_ultimo, 2.2);
    assert.ok(Math.abs(d.costo_promedio! - (4 * 2 + 6 * 2.2) / 10) < 1e-9, 'el 100 de Kohinor no entra');
    assert.match(d.motivo_costo, /^Última compra a REMICA el 20\/05\/2026/);
    assert.match(d.motivo_costo, /no es creíble/);
  });

  it('promedio de Kohinor plausible (0,35–1,05) se respeta, sin compras', () => {
    const d = decidirCosto({ precio: 10, costo_kohinor: 6.1, lineas: [] });
    assert.equal(d.costo_fuente, 'kohinor');
    assert.equal(d.costo_confiable, true);
    assert.equal(d.costo_promedio, 6.1);
    assert.equal(d.costo_ultimo, 6.1);
    assert.equal(d.motivo_costo, 'Promedio de Kohinor');
    // límites incluidos
    assert.equal(decidirCosto({ precio: 10, costo_kohinor: 3.5, lineas: [] }).costo_fuente, 'kohinor');
    assert.equal(decidirCosto({ precio: 10, costo_kohinor: 10.5, lineas: [] }).costo_fuente, 'kohinor');
    assert.equal(decidirCosto({ precio: 10, costo_kohinor: 3.49, lineas: [] }).costo_fuente, 'estimado');
    assert.equal(decidirCosto({ precio: 10, costo_kohinor: 10.51, lineas: [] }).costo_fuente, 'estimado');
  });

  it('costo 0 en Kohinor y sin compras → estimado; sin precio ni costo → sin estimación', () => {
    const d = decidirCosto({ precio: 20, costo_kohinor: 0, lineas: [] });
    assert.equal(d.costo_fuente, 'estimado');
    assert.equal(d.costo_ultimo, 12.6);
    assert.match(d.motivo_costo, /sin compras ni costo/);
    const s = decidirCosto({ precio: 0, costo_kohinor: 0, lineas: [] });
    assert.equal(s.costo_ultimo, undefined);
    assert.equal(s.costo_confiable, false);
  });

  it('costo_ultimo es de la compra más reciente que no sea atípica', () => {
    const lineas = [lin('2026-02-01', 5, 2), lin('2026-04-01', 5, 2.1), lin('2026-06-01', 5, 2.05), lin('2026-09-01', 1, 90, 'X')];
    const d = decidirCosto({ precio: 3.5, costo_kohinor: 0, lineas });
    assert.equal(d.costo_ultimo, 2.05);
    assert.equal(d.descartadas, 1);
    assert.equal(d.evaluacion[3].atipico, true);
    assert.match(d.evaluacion[3].motivo!, /mediana/);
    assert.match(d.motivo_costo, /1 compra descartada/);
  });

  it('atípica por mediana: > 3× y < 1/3', () => {
    const lineas = [lin('2026-01-01', 1, 10), lin('2026-02-01', 1, 11), lin('2026-03-01', 1, 9), lin('2026-04-01', 1, 31), lin('2026-05-01', 1, 3.2)];
    const ev = clasificarLineas(lineas, { precio: 16 });
    assert.deepEqual(ev.map((e) => e.atipico), [false, false, false, true, true]);
  });

  it('dos compras muy distintas: se descarta la que se aleja del precio', () => {
    const ev = clasificarLineas([lin('2026-01-01', 1, 2), lin('2026-02-01', 1, 60)], { precio: 3.5 });
    assert.deepEqual(ev.map((e) => e.atipico), [false, true]);
    const ev2 = clasificarLineas([lin('2026-01-01', 1, 2), lin('2026-02-01', 1, 60)], {});
    assert.deepEqual(ev2.map((e) => e.atipico), [false, true], 'sin precio se descarta la más cara');
  });

  it('cantidad × costo que no cuadra con el total (> 2 %) es atípica; hasta 2 % o un centavo no', () => {
    const malo = { numero: '1', fecha: '2026-01-01', proveedor: 'P', cantidad: 10, costo_unit: 2, total: 30 };
    assert.equal(clasificarLineas([malo], { precio: 3 })[0].atipico, true);
    assert.match(clasificarLineas([malo], { precio: 3 })[0].motivo!, /no cuadra/);
    assert.equal(clasificarLineas([{ ...malo, total: 20.3 }], { precio: 3 })[0].atipico, false); // 1,5 %
    assert.equal(clasificarLineas([{ ...malo, total: 20.45 }], { precio: 3 })[0].atipico, true); // 2,25 %
    assert.equal(clasificarLineas([{ ...malo, cantidad: 1, costo_unit: 0.333, total: 0.34 }], { precio: 1 })[0].atipico, false, 'redondeo de centavos');
  });

  it('costo > 1,05 × precio es atípico si nada indica que el precio quedó viejo', () => {
    const d = decidirCosto({ precio: 3.5, costo_kohinor: 0, lineas: [lin('2026-03-01', 1, 100)] });
    assert.equal(d.evaluacion[0].atipico, true);
    assert.equal(d.costo_fuente, 'estimado');
    assert.match(d.motivo_costo, /todas las compras eran atípicas/);
    // aunque se repita la compra a 100 (error de caja repetido: 28× el precio)
    const rep = decidirCosto({ precio: 3.5, costo_kohinor: 0, lineas: [lin('2026-03-01', 1, 100), lin('2026-04-01', 1, 100)] });
    assert.deepEqual(rep.evaluacion.map((e) => e.atipico), [true, true]);
  });

  it('precio desactualizado: costo un poco sobre el precio, repetido en otra factura → se acepta y se avisa', () => {
    const d = decidirCosto({ precio: 10, costo_kohinor: 0, lineas: [lin('2026-03-01', 3, 12), lin('2026-06-01', 3, 12.4)] });
    assert.deepEqual(d.evaluacion.map((e) => e.atipico), [false, false]);
    assert.equal(d.precio_desactualizado, true);
    assert.equal(d.costo_ultimo, 12.4);
    assert.equal(d.costo_confiable, true);
    assert.match(d.motivo_costo, /revisar el precio/);
  });

  it('precio desactualizado: lo respalda una venta real a un precio mayor al costo', () => {
    const d = decidirCosto({ precio: 10, lineas: [lin('2026-03-01', 3, 12)], precio_venta_real: 15 });
    assert.equal(d.evaluacion[0].atipico, false);
    assert.equal(d.evaluacion[0].precio_desactualizado, true);
    const sinVenta = decidirCosto({ precio: 10, lineas: [lin('2026-03-01', 3, 12)] });
    assert.equal(sinVenta.evaluacion[0].atipico, true, 'una sola compra sin otra evidencia no basta');
  });

  it('descuento: el costo es neto (porcentaje o monto) cuando cuadra con el total', async () => {
    const { costoNetoLinea } = await import('../../src/lib/kohinor');
    assert.equal(costoNetoLinea(10, 2, 0, 20), 10);
    assert.equal(costoNetoLinea(10, 2, 10, 18), 9); // 10 %
    assert.equal(costoNetoLinea(10, 2, 2, 18), 9); // $2 de descuento en total
  });
});

// ---------------------------------------------------------------- consolidar

describe('consolidar con reportes armados', () => {
  const resultado = <T>(filas: T[]) => ({ filas, avisos: [], controles: [], saltadas: { encabezados: 0, totales: 0, otras: 0 } });
  const art = (codigo: string, nombre: string, unidad = 'UND', familia = 'MERCADERIAS') => ({ fila: 0, codigo, nombre, clase: '01', familia_cod: '01.', familia, marca: '', modelo: '', unidad });
  const pre = (codigo: string, stock: number, p1: number) => ({ fila: 0, codigo, nombre: codigo, stock, precio1: p1, precio2: 0, precio3: 0, precio4: 0 });
  const cos = (codigo: string, prom: number, stock = 1) => ({ fila: 0, codigo, nombre: codigo, stock, costo_promedio: prom, costo_total: prom * stock });
  const exi = (codigo: string, stock: number, alterno = '') => ({ fila: 0, codigo, nombre: codigo, alterno, stock });

  it('catálogo + precios + costos: CMS pasa a cm, stock negativo a 0, alterno inútil se descarta', () => {
    const reportes: Reporte[] = [
      { tipo: 'articulos', ...resultado([art('CAB-1', 'CABLES PARA BATERIAS', 'CMS'), art('GAS-1', 'MANGUERAS PARA GASOLINA', 'CMS'), art('A-1', 'FILTROS DE ACEITE'), art('B-1', 'RULIMANES')]) },
      { tipo: 'precios', ...resultado([pre('CAB-1', 625, 7.5), pre('GAS-1', 100, 6), pre('A-1', -3, 10), pre('B-1', 4, 5)]) },
      // CAB-1: costo promedio ya por cm; GAS-1: costo por metro
      { tipo: 'costos', ...resultado([cos('CAB-1', 0.04356), cos('GAS-1', 3.5), cos('A-1', 6), cos('B-1', 100)]) },
      { tipo: 'existencias', ...resultado([exi('CAB-1', 625, 'CAB-1'), exi('GAS-1', 100, '11674=PROMESA'), exi('A-1', -3), exi('B-1', 4, 'b-1  ')]) },
    ];
    const c = consolidar(reportes);
    const por = Object.fromEntries(c.productos.map((p) => [p.codigo, p]));
    assert.equal(por['CAB-1'].unidad, 'cm');
    assert.equal(por['CAB-1'].precio, 0.075);
    assert.equal(por['CAB-1'].costo_promedio, 0.04356, 'ya estaba por cm: no se divide otra vez');
    assert.equal(por['CAB-1'].costo_confiable, true);
    assert.equal(por['GAS-1'].precio, 0.06);
    assert.equal(por['GAS-1'].costo_promedio, 0.035, 'venía por metro: se divide entre 100');
    assert.equal(por['GAS-1'].stock, 100);
    assert.equal(c.resumen.cms_convertidos, 2);
    assert.equal(por['A-1'].stock, 0);
    assert.ok(c.avisos.some((a) => a.clave === 'A-1' && /negativo/.test(a.mensaje)));
    assert.equal(por['GAS-1'].alterno, '11674=PROMESA');
    assert.equal(por['CAB-1'].alterno, undefined, 'alterno igual al código no sirve');
    assert.equal(por['B-1'].alterno, undefined, 'igual al código sin importar mayúsculas ni espacios');
    // el de $100
    assert.equal(por['B-1'].costo_fuente, 'estimado');
    assert.equal(por['B-1'].costo_confiable, false);
    assert.equal(por['B-1'].costo_ultimo, 3.15);
    assert.match(por['B-1'].motivo_costo!, /^Estimado: Kohinor tenía \$100\.00 y el precio es \$5\.00/);
    assert.equal(c.resumen.costos.estimado, 1);
    assert.equal(c.resumen.costos.no_confiables, 1);
    assert.equal(c.resumen.costos.no_confiables_con_stock, 1);
    // categorías
    assert.equal(por['A-1'].categoria, 'Filtros');
    assert.equal(por['B-1'].categoria, 'Rulimanes');
    assert.equal(por['CAB-1'].categoria, 'Eléctrico');
  });

  it('solo existencias (día del cambio): trae stock y alterno, ningún precio ni costo', () => {
    const c = consolidar([{ tipo: 'existencias', ...resultado([exi('A-1', 4, '1=X'), exi('B-1', 0)]) }]);
    assert.deepEqual(Object.keys(c.productos[0]).sort(), ['alterno', 'categoria', 'codigo', 'nombre', 'stock']);
    assert.equal(c.productos[0].precio, undefined);
    assert.equal(c.productos[0].costo_ultimo, undefined);
    assert.equal(c.alcance.catalogo_completo, false);
  });

  it('con catálogo, lo que no aparece en existencias queda en stock 0 (si se pide)', () => {
    const reportes: Reporte[] = [
      { tipo: 'articulos', ...resultado([art('A-1', 'X'), art('B-1', 'Y')]) },
      { tipo: 'existencias', ...resultado([exi('A-1', 4)]) },
    ];
    assert.equal(consolidar(reportes).productos[1].stock, 0);
    assert.equal(consolidar(reportes, { ausentesExistenciasCero: false }).productos[1].stock, undefined);
  });

  it('ventas del año y última venta salen solo de las líneas PVE', () => {
    const mov = (origen: string, fecha: string, cant: number, venta: number) => ({
      fila: 0, fecha, tipo: 'SA', numero: '1', origen, codigo: 'A-1', nombre: 'X', vendedor: '', cliente_id: '', unidad: 'UND', cantidad: cant, costo_total: 0, venta_total: venta,
    });
    const reportes: Reporte[] = [
      { tipo: 'articulos', ...resultado([art('A-1', 'X'), art('B-1', 'Y')]) },
      { tipo: 'movimientos', ...resultado([mov('PVE', '2026-03-01', 2, 20), mov('PVE', '2026-08-10', 3, 30), mov('EGR', '2026-11-01', 9, 90), mov('PVE', '2025-12-31', 5, 50)]) },
    ];
    const c = consolidar(reportes);
    assert.equal(c.productos[0].vendido_anio, 5);
    assert.equal(c.productos[0].ultima_venta, '2026-08-10');
    assert.equal(c.productos[1].vendido_anio, 0);
    assert.equal(c.productos[1].ultima_venta, undefined);
  });

  it('margen bruto con costos sanos; con el costo dañado daría pérdida', () => {
    const mov = { fila: 0, fecha: '2026-03-01', tipo: 'SA', numero: '1', origen: 'PVE', codigo: 'B-1', nombre: 'X', vendedor: '', cliente_id: '', unidad: 'UND', cantidad: 2, costo_total: 0, venta_total: 10 };
    const reportes: Reporte[] = [
      { tipo: 'articulos', ...resultado([art('B-1', 'CORREA')]) },
      { tipo: 'precios', ...resultado([pre('B-1', 4, 5)]) },
      { tipo: 'costos', ...resultado([cos('B-1', 100)]) },
      { tipo: 'movimientos', ...resultado([mov]) },
    ];
    const c = consolidar(reportes);
    const m = margenBruto([mov], c.productos);
    assert.ok(Math.abs(m.margen - 0.37) < 1e-9, `margen ${m.margen}`); // 1 - 0.63
    assert.ok(2 * 100 > 10, 'con el costo de Kohinor el costo supera la venta');
  });

  it('compras: líneas con atipico y proveedores con saldo', () => {
    const compra = (numero: string, fecha: string, prov: string, lineas: [string, number, number][]) => ({
      fila: 1, numero, fecha, factura: 'F' + numero, proveedor_id: '09900060', proveedor: prov, neto: lineas.reduce((a, l) => a + l[1] * l[2], 0), descuento: 0, iva: 0, total: 0,
      lineas: lineas.map(([codigo, cantidad, precio_unit], i) => ({ fila: 10 + i, codigo, descripcion: 'FILTROS', unidad: 'UND', cantidad, precio_unit, descuento: 0, total: cantidad * precio_unit, iva_pct: 15 })),
    });
    const reportes: Reporte[] = [
      { tipo: 'articulos', ...resultado([art('A-1', 'FILTROS')]) },
      { tipo: 'precios', ...resultado([pre('A-1', 1, 3.5)]) },
      { tipo: 'compras', ...resultado([compra('001', '2026-02-01', 'FRENO SEGURO', [['A-1', 4, 2]]), compra('002', '2026-04-01', 'FRENO SEGURO', [['A-1', 1, 100]])]) },
      { tipo: 'proveedores_saldo', ...resultado([{ fila: 1, id: '09900060', nombre: 'FRENO SEGURO', saldo_anterior: 0, debitos: 0, creditos: 10, saldo_actual: -10, documentos: [] }]) },
    ];
    const c = consolidar(reportes);
    assert.equal(c.compras.length, 2);
    assert.equal(c.compras[0].items[0].atipico, false);
    assert.equal(c.compras[1].items[0].atipico, true);
    assert.match(c.compras[1].items[0].motivo_atipico!, /difiere más de 3×|supera el precio/);
    // La carga para importar_compras_historial lleva NUESTRO código (para ligar con el producto), atípico, total y motivo.
    const [lote] = lotesCompras(c.compras);
    const it = JSON.parse(JSON.stringify(lote))[1].items[0];
    assert.deepEqual([it.codigo, it.atipico, it.total, typeof it.motivo_atipico], ['A-1', true, 100, 'string']);
    assert.equal(it.codigo_proveedor, undefined, 'no es un código de proveedor');
    assert.equal(c.productos[0].costo_ultimo, 2);
    assert.equal(c.productos[0].costo_fuente, 'compra');
    assert.equal(c.proveedores.length, 1);
    assert.equal(c.proveedores[0].saldo_kohinor, -10);
    assert.equal(c.proveedores[0].ruc_valido, false);
    assert.equal(c.compras[0].proveedor.nombre, 'Freno Seguro');
    assert.equal(c.resumen.compras.lineas_atipicas, 1);
  });
});

describe('categorías', () => {
  it('deduce la categoría del nombre y, si no dice nada, de la familia', () => {
    assert.equal(categoriaDe('PASTILLAS DE FRENO'), 'Pastillas de freno');
    assert.equal(categoriaDe('BUJIAS NGK'), 'Bujías y encendido');
    assert.equal(categoriaDe('BATERIAS BOSCH'), 'Baterías');
    assert.equal(categoriaDe('CABLES PARA BATERIAS'), 'Eléctrico');
    assert.equal(categoriaDe('RULIMANES RUEDA POSTERIOR'), 'Rulimanes');
    assert.equal(categoriaDe('Aceites GP semisintetico'), 'Aceites y lubricantes');
    assert.equal(categoriaDe('COSA RARA', 'MERCADERIAS'), 'Otros');
    assert.equal(categoriaDe('COSA RARA', 'SUSPENSION Y DIRECCION'), 'Suspensión y dirección');
  });
});

// ---------------------------------------------------------------- diferencias

describe('compararProductos', () => {
  const p = (codigo: string, extra: Partial<ProductoImportar> = {}): ProductoImportar => ({ codigo, nombre: 'Algo', precio: 10, stock: 5, ...extra });
  const actuales = {
    A: { nombre: 'Algo', precio: 10, stock: 5, costo_ultimo: 6 },
    B: { nombre: 'Algo', precio: 10, stock: 5 },
    C: { nombre: 'Algo', precio: 10, stock: 5 },
    D: { nombre: 'Solo en el sistema', precio: 1, stock: 0 },
  };

  it('clasifica nuevos / cambian / iguales / desaparecen', () => {
    const d = compararProductos([p('A', { costo_ultimo: 6 }), p('B', { stock: 8 }), p('C', { precio: 11 }), p('N')], actuales);
    assert.equal(d.iguales, 1);
    assert.deepEqual(d.nuevos.map((x) => x.codigo), ['N']);
    assert.deepEqual(d.cambian.map((x) => x.codigo), ['B', 'C']);
    assert.deepEqual(d.cambian[0].campos, [{ campo: 'stock', antes: 5, despues: 8 }]);
    assert.deepEqual(d.desaparecen.map((x) => x.clave), ['D']);
    assert.deepEqual(d.resumen.porCampo, { stock: 1, precio: 1 });
    assert.equal(d.resumen.cambian, 2);
  });

  it('tolerancias: precio/costo 0,0001 y stock 0,01', () => {
    const iguales = compararProductos(
      [p('A', { precio: 10.00009, stock: 5.009, costo_ultimo: 6.00005 })],
      { A: { nombre: 'Algo', precio: '10.0000', stock: '5.00', costo_ultimo: 6 } },
    );
    assert.equal(iguales.iguales, 1);
    const cambian = compararProductos([p('A', { precio: 10.0002, stock: 5.02 })], { A: { nombre: 'Algo', precio: 10, stock: 5 } });
    assert.deepEqual(cambian.cambian[0].campos.map((c) => c.campo), ['precio', 'stock']);
  });

  it('un campo que el archivo no trae no se toca; uno vacío en el sistema sí cuenta', () => {
    const d = compararProductos([{ codigo: 'A', aplicacion: 'KIA' }], { A: { nombre: 'Algo', precio: 10, stock: 5, aplicacion: null } });
    assert.deepEqual(d.cambian[0].campos, [{ campo: 'aplicacion', antes: null, despues: 'KIA' }]);
    assert.equal(compararProductos([{ codigo: 'A' }], actuales).iguales, 1);
  });

  it('alertas: precio > 50 %, stock > 100 o cambio de signo, costo que pasa a no confiable', () => {
    const d = compararProductos(
      [p('A', { precio: 16 }), p('B', { stock: 120 }), p('C', { stock: -2 }), p('E', { costo_confiable: false }), p('F', { precio: 14, stock: 50 })],
      {
        A: { nombre: 'Algo', precio: 10, stock: 5 },
        B: { nombre: 'Algo', precio: 10, stock: 5 },
        C: { nombre: 'Algo', precio: 10, stock: 3 },
        E: { nombre: 'Algo', precio: 10, stock: 5, costo_confiable: true },
        F: { nombre: 'Algo', precio: 10, stock: 5 },
      },
    );
    const tipos = (k: string) => d.alertas.filter((a) => a.clave === k).map((a) => a.tipo);
    assert.deepEqual(tipos('A'), ['precio']);
    assert.deepEqual(tipos('B'), ['stock']);
    assert.deepEqual(tipos('C'), ['stock']);
    assert.match(d.alertas.find((a) => a.clave === 'C')!.mensaje, /signo/);
    assert.deepEqual(tipos('E'), ['costo']);
    assert.deepEqual(tipos('F'), [], 'precio +40 % y stock +45 no alertan');
    // exactamente 50 % y 100 unidades no alertan (el umbral es "más de")
    const limite = compararProductos([p('A', { precio: 15, stock: 105 })], { A: { nombre: 'Algo', precio: 10, stock: 5 } });
    assert.deepEqual(limite.alertas, []);
  });

  it('alerta si el archivo trae menos de la mitad de los productos actuales', () => {
    const muchos: Record<string, { nombre: string }> = {};
    for (let i = 0; i < 10; i++) muchos['P' + i] = { nombre: 'Algo' };
    const d = compararProductos([p('P0'), p('P1')], muchos);
    assert.equal(d.alertas[0].tipo, 'archivo_parcial');
    assert.match(d.alertas[0].mensaje, /menos de la mitad/);
    const ok = compararProductos(Array.from({ length: 5 }, (_, i) => p('P' + i)), muchos);
    assert.ok(!ok.alertas.some((a) => a.tipo === 'archivo_parcial'), 'justo la mitad no alerta');
  });

  it('presets y selección de campos: solo stock / todo menos precios', () => {
    const nuevos = [p('B', { stock: 8, precio: 12, costo_ultimo: 3 }), p('C', { precio: 11 })];
    const todo = compararProductos(nuevos, actuales, { preset: 'todo' });
    assert.deepEqual(todo.cambian.map((c) => c.campos.map((x) => x.campo)), [['precio', 'stock', 'costo_ultimo'], ['precio']]);
    const soloStock = compararProductos(nuevos, actuales, { preset: 'solo_stock' });
    assert.deepEqual(soloStock.cambian.map((c) => [c.codigo, c.campos.map((x) => x.campo)]), [['B', ['stock']]]);
    assert.equal(soloStock.iguales, 1, 'C no cambia en los campos elegidos');
    const sinPrecios = compararProductos(nuevos, actuales, { preset: 'todo_menos_precios' });
    assert.deepEqual(sinPrecios.cambian.map((c) => c.campos.map((x) => x.campo)), [['stock', 'costo_ultimo']]);
    const excluir = compararProductos(nuevos, actuales, { excluir: ['precio'] });
    assert.deepEqual(excluir.resumen.porCampo, { stock: 1, costo_ultimo: 1 });
    const campos = compararProductos(nuevos, actuales, { campos: ['costo_ultimo'] });
    assert.deepEqual(campos.campos, ['costo_ultimo']);
    assert.ok(Object.keys(PRESETS).includes('solo_stock'));
  });

  it('día del cambio: stock fresco sin pisar precios, y los ausentes pasan a stock 0', () => {
    const act = { A: { nombre: 'Algo', precio: 99, stock: 5 }, Z: { nombre: 'Se agotó', precio: 5, stock: 7 }, Y: { nombre: 'Ya estaba en 0', precio: 5, stock: 0 } };
    const d = compararProductos([p('A', { precio: 10, stock: 9 })], act, { preset: 'solo_stock', ausentesStockCero: true });
    assert.deepEqual(d.cambian.map((c) => [c.codigo, c.campos[0].campo, c.campos[0].despues, c.ausente ?? false]), [['A', 'stock', 9, false], ['Z', 'stock', 0, true]]);
    assert.deepEqual(d.desaparecen.map((x) => x.clave), ['Y']);
    const payload = payloadDeDiff(d);
    assert.deepEqual(payload, [{ codigo: 'A', stock: 9 }, { codigo: 'Z', stock: 0 }], 'solo el código y los campos que cambian');
  });

  it('nuevos se envían completos (sin campos solo-de-pantalla) y se pueden excluir', () => {
    const nuevo = p('N', { motivo_costo: 'x', precio_desactualizado: true });
    const d = compararProductos([nuevo], {}, {});
    assert.deepEqual(payloadDeDiff(d), [{ codigo: 'N', nombre: 'Algo', precio: 10, stock: 5 }]);
    assert.equal(compararProductos([nuevo], {}, { nuevos: 'ninguno' }).nuevos.length, 0);
  });

  it('acepta los actuales como Map o como arreglo', () => {
    const arr = compararProductos([p('A')], [{ codigo: 'A', nombre: 'Algo', precio: 10, stock: 5 }]);
    assert.equal(arr.iguales, 1);
    const map = compararProductos([p('A')], new Map([['A', { nombre: 'Algo', precio: 10, stock: 6 }]]));
    assert.equal(map.cambian.length, 1);
  });
});

describe('compararClientes', () => {
  const c = (identificacion: string, nombre: string, extra: Partial<ClienteImportar> = {}): ClienteImportar => ({ identificacion, tipo_id: 'cedula', nombre, ...extra });
  it('por identificación, con alerta si el nombre cambia por completo', () => {
    const d = compararClientes(
      [c('1', 'Juan Perez', { telefono: '098' }), c('2', 'Maria Lopez Ruiz'), c('3', 'Nuevo Cliente'), c('4', 'Pedro Gomez')],
      { 1: { nombre: 'Juan Perez', tipo_id: 'cedula', telefono: '099' }, 2: { nombre: 'Carlos Andrade', tipo_id: 'cedula' }, 4: { nombre: 'Pedro Gomez', tipo_id: 'cedula' }, 5: { nombre: 'Falta' } },
    );
    assert.deepEqual(d.nuevos.map((x) => x.identificacion), ['3']);
    assert.deepEqual(d.cambian.map((x) => x.identificacion), ['1', '2']);
    assert.equal(d.iguales, 1);
    assert.deepEqual(d.desaparecen.map((x) => x.clave), ['5']);
    assert.ok(d.alertas.some((a) => a.tipo === 'nombre' && a.clave === '2'));
    assert.ok(!d.alertas.some((a) => a.clave === '1'));
    const soloTel = compararClientes([c('1', 'Otro Nombre', { telefono: '098' })], { 1: { nombre: 'Juan Perez', tipo_id: 'cedula', telefono: '099' } }, { campos: ['telefono'] });
    assert.deepEqual(soloTel.cambian[0].campos, [{ campo: 'telefono', antes: '099', despues: '098' }]);
  });
});

// ---------------------------------------------------------------- lotes

describe('lotes', () => {
  it('parte en tandas de ≤ 1.000 conservando el orden', () => {
    const filas = Array.from({ length: 2500 }, (_, i) => ({ codigo: 'P' + i }));
    const lotes = dividirEnLotes(filas);
    assert.deepEqual(lotes.map((l) => l.length), [1000, 1000, 500]);
    assert.equal(lotes[1][0].codigo, 'P1000');
    assert.deepEqual(dividirEnLotes([], 1000), []);
    assert.deepEqual(dividirEnLotes([1, 2, 3], 2), [[1, 2], [3]]);
    assert.equal(dividirEnLotes(filas.slice(0, 1000)).length, 1);
    assert.equal(dividirEnLotes(filas.slice(0, 1001)).length, 2);
    assert.throws(() => dividirEnLotes([1], 0), /lote/);
  });

  it('lotesProductos quita los campos solo-de-pantalla', () => {
    const [l] = lotesProductos([{ codigo: 'A', precio: 1, motivo_costo: 'x', precio_desactualizado: true }]);
    assert.deepEqual(l, [{ codigo: 'A', precio: 1 }]);
  });

  it('lotesCompras no parte una compra y respeta el tope de filas', () => {
    const compra = (n: number): import('../../src/lib/kohinor').CompraImportar => ({
      proveedor: { ruc: '1', nombre: 'P' }, numero_factura: 'F', numero_kohinor: 'K', fecha: '2026-01-01', subtotal: 0, descuento: 0, iva: 0, total: 0,
      items: Array.from({ length: n }, () => ({ codigo: 'A', descripcion: 'x', cantidad: 1, costo_unit: 1, iva_pct: 15, total: 1, atipico: false })),
    });
    const lotes = lotesCompras([compra(400), compra(400), compra(400)]);
    assert.deepEqual(lotes.map((l) => l.length), [2, 1]);
  });
});
