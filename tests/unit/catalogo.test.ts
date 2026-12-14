import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buscarEnClientes, buscarEnIndice, crearIndiceClientes, crearIndiceProductos, normalizar,
} from '../../src/lib/datos/indice';
import type { Cliente, Producto } from '../../src/lib/tipos';

let n = 0;
function prod(p: Partial<Producto> & { codigo: string; nombre: string }): Producto {
  n++;
  return {
    id: n, alterno: null, aplicacion: null, categoria: null, unidad: 'UND', ubicacion: null, precio: 10,
    precio_oferta: null, iva_pct: 15, stock: 5, stock_min: 0, ultima_venta: null, vendido_anio: 0,
    activo: true, updated_at: '2026-01-01T00:00:00Z', ...p,
  };
}
const codigos = (r: Producto[]) => r.map((p) => p.codigo);

test('normalizar quita tildes y mayúsculas', () => {
  assert.equal(normalizar('  PIÑÓN Árbol/Leva-2 '), 'pinon arbol leva 2');
  assert.equal(normalizar(null), '');
});

test('ranking: código exacto > prefijo de código > prefijo de nombre > resto', () => {
  const idx = crearIndiceProductos([
    prod({ codigo: 'X-1', nombre: 'FILTRO ACEITE', aplicacion: 'compatible con 123', vendido_anio: 900 }),
    prod({ codigo: '1234', nombre: 'BUJIA', vendido_anio: 1 }),
    prod({ codigo: '123', nombre: 'TUERCA', vendido_anio: 2 }),
    prod({ codigo: '12345', nombre: 'PERNO', vendido_anio: 50 }),
    prod({ codigo: 'Z9', nombre: '123 ESPECIAL', vendido_anio: 3 }),
  ]);
  assert.deepEqual(codigos(buscarEnIndice(idx, '123')), ['123', '12345', '1234', 'Z9', 'X-1']);
});

test('desempate por vendido_anio descendente', () => {
  const idx = crearIndiceProductos([
    prod({ codigo: 'A1', nombre: 'PASTILLA FRENO CHICA', vendido_anio: 5 }),
    prod({ codigo: 'A2', nombre: 'PASTILLA FRENO GRANDE', vendido_anio: 40 }),
    prod({ codigo: 'A3', nombre: 'PASTILLA FRENO MEDIA', vendido_anio: 12 }),
  ]);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'pastilla')), ['A2', 'A3', 'A1']);
});

test('sin tildes ni mayúsculas, varias palabras con AND y prefijo por palabra', () => {
  const idx = crearIndiceProductos([
    prod({ codigo: 'P1', nombre: 'Pastilla de freno delantera', aplicacion: 'KIA PREGIO - BUSETAS' }),
    prod({ codigo: 'P2', nombre: 'Pastilla de freno trasera', aplicacion: 'CHEVROLET LUV' }),
    prod({ codigo: 'P3', nombre: 'Piñón de arranque', categoria: 'Motor' }),
  ]);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'PASTILLA freno')).sort(), ['P1', 'P2']);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'past fre kia')), ['P1']);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'pinon')), ['P3']);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'PIÑÓN')), ['P3']);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'busetas pregio')), ['P1']);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'motor')), ['P3']);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'pastilla kia luv')), []);
  assert.deepEqual(buscarEnIndice(idx, '   '), []);
});

test('busca en alterno y en código sin separadores', () => {
  const idx = crearIndiceProductos([
    prod({ codigo: 'AB-123/4', nombre: 'BOMBA', alterno: '11674=PROMESA' }),
    prod({ codigo: 'ZZ', nombre: 'OTRO' }),
  ]);
  assert.deepEqual(codigos(buscarEnIndice(idx, '11674')), ['AB-123/4']);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'promesa')), ['AB-123/4']);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'ab1234')), ['AB-123/4']);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'ab-123')), ['AB-123/4']);
});

test('soloConStock, límite y productos inactivos', () => {
  const idx = crearIndiceProductos([
    prod({ codigo: 'S1', nombre: 'FILTRO UNO', stock: 0 }),
    prod({ codigo: 'S2', nombre: 'FILTRO DOS', stock: 3 }),
    prod({ codigo: 'S3', nombre: 'FILTRO TRES', stock: -1 }),
    prod({ codigo: 'S4', nombre: 'FILTRO CUATRO', stock: 9, activo: false }),
  ]);
  assert.deepEqual(codigos(buscarEnIndice(idx, 'filtro', { soloConStock: true })), ['S2']);
  assert.equal(buscarEnIndice(idx, 'filtro').length, 3);
  assert.equal(buscarEnIndice(idx, 'filtro', { limite: 2 }).length, 2);
});

test('6.000 productos: cada búsqueda responde en menos de 15 ms', () => {
  const nombres = ['PASTILLA FRENO', 'FILTRO ACEITE', 'FILTRO AIRE', 'BUJIA', 'AMORTIGUADOR DELANTERO', 'RODAMIENTO RUEDA', 'BOMBA AGUA', 'CORREA DISTRIBUCION', 'EMPAQUE CULATA', 'TERMINAL DIRECCION'];
  const autos = ['CHEVROLET LUV', 'KIA PREGIO', 'HYUNDAI ACCENT', 'TOYOTA HILUX', 'MAZDA BT50', 'NISSAN FRONTIER', 'UNIVERSAL'];
  const lista: Producto[] = [];
  for (let i = 0; i < 6000; i++) {
    lista.push(prod({
      codigo: `${['AB', 'CD', 'EF', 'GH'][i % 4]}-${1000 + i}`,
      nombre: `${nombres[i % nombres.length]} ${autos[(i * 7) % autos.length]} ${i}`,
      alterno: i % 3 === 0 ? `${20000 + i}=PROMESA ${30000 + i}=GATES` : null,
      aplicacion: autos[(i * 3) % autos.length],
      categoria: ['FRENOS', 'MOTOR', 'SUSPENSION'][i % 3],
      vendido_anio: i % 50,
    }));
  }
  const t0 = performance.now();
  const idx = crearIndiceProductos(lista);
  const construir = performance.now() - t0;
  const consultas = ['p', 'pas', 'filtro', 'pastilla freno', 'ab-1500', 'ab1500', 'chevrolet luv freno', 'zzzz', '2000', 'universal', 'bomba agua toyota', 'pro'];
  for (const q of consultas) buscarEnIndice(idx, q); // calentar
  let peor = 0;
  for (const q of consultas) {
    const veces: number[] = [];
    for (let k = 0; k < 7; k++) {
      const t = performance.now();
      const r = buscarEnIndice(idx, q);
      veces.push(performance.now() - t);
      assert.ok(r.length <= 50);
    }
    veces.sort((a, b) => a - b);
    peor = Math.max(peor, veces[3]); // mediana
  }
  console.log(`  índice de 6.000 en ${construir.toFixed(1)} ms; peor mediana de consulta ${peor.toFixed(2)} ms`);
  assert.ok(peor < 15, `la búsqueda tardó ${peor.toFixed(2)} ms`);
});

test('clientes: dígitos buscan por identificación; letras por nombre', () => {
  const cl = (id: number, identificacion: string, nombre: string, activo = true): Cliente => ({
    id, identificacion, nombre, tipo_id: 'cedula', telefono: null, email: null, direccion: null, activo, updated_at: '',
  });
  const idx = crearIndiceClientes([
    cl(1, '1711111110', 'ROMERO VEGA JUAN'),
    cl(2, '1792222222001', 'LOGISTICA EJEMPLO S.A.S.'),
    cl(3, '1712345678', 'JUAN PÉREZ TALLER'),
    cl(4, '1700000001', 'JUAN INACTIVO', false),
  ]);
  assert.deepEqual(buscarEnClientes(idx, '17').map((c) => c.id), [3, 2, 1]);
  assert.deepEqual(buscarEnClientes(idx, '1711').map((c) => c.id), [1]);
  assert.deepEqual(buscarEnClientes(idx, '1711111110').map((c) => c.id), [1]);
  assert.deepEqual(buscarEnClientes(idx, 'juan').map((c) => c.id), [3, 1]);
  assert.deepEqual(buscarEnClientes(idx, 'perez juan').map((c) => c.id), [3]);
  assert.deepEqual(buscarEnClientes(idx, 'PEREZ').map((c) => c.id), [3]);
  assert.deepEqual(buscarEnClientes(idx, ''), []);
});
