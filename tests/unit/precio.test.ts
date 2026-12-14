import assert from 'node:assert/strict';
import { test } from 'node:test';
import { margen, precioDesdePvp, precioMinimoCajero, precioParaMargen, precioVigente, pvp, pvpVigente, redondearPvp } from '../../src/lib/datos/precio';

test('pvp: precio sin IVA a 2 decimales', () => {
  assert.equal(pvp(10, 15), 11.5);
  assert.equal(pvp(8.7, 15), 10.01); // 10.005 -> 10.01 (mitad hacia arriba, como Postgres)
  assert.equal(pvp(1.0505, 15), 1.21);
  assert.equal(pvp(100, 0), 100);
  assert.equal(pvp(0, 15), 0);
});

test('precioDesdePvp es la inversa de pvp', () => {
  assert.equal(precioDesdePvp(11.5, 15), 10);
  assert.equal(pvp(precioDesdePvp(12.75, 15), 15), 12.75);
});

test('margen sobre el precio', () => {
  assert.equal(margen(10, 6.5), 35);
  assert.equal(margen(10, 10), 0);
  assert.ok((margen(10, 12) as number) < 0);
  assert.equal(margen(0, 5), null);
  assert.equal(margen(10, null), null);
  assert.equal(margen(null, 5), null);
});

test('precioParaMargen deja el margen pedido', () => {
  assert.equal(precioParaMargen(6.5, 35), 10);
  const p = precioParaMargen(7.3, 40) as number;
  assert.ok(Math.abs((margen(p, 7.3) as number) - 40) < 0.01);
  assert.equal(precioParaMargen(5, 100), null);
  assert.equal(precioParaMargen(5, 0), 5);
});

test('redondearPvp por tramos', () => {
  assert.equal(redondearPvp(1.23), 1.25);
  assert.equal(redondearPvp(1.22), 1.2);
  assert.equal(redondearPvp(4.98), 5);
  assert.equal(redondearPvp(5.1), 5); // bajo $20: múltiplos de 0.25
  assert.equal(redondearPvp(5.13), 5.25);
  assert.equal(redondearPvp(19.9), 20);
  assert.equal(redondearPvp(20.1), 20);
  assert.equal(redondearPvp(20.3), 20.5);
  assert.equal(redondearPvp(137.76), 138);
  assert.equal(redondearPvp(137.74), 137.5);
});

test('redondearPvp en centímetros solo a 0.01', () => {
  assert.equal(redondearPvp(0.2349, 'cm'), 0.23);
  assert.equal(redondearPvp(0.235, 'CM'), 0.24);
  assert.equal(redondearPvp(12.3456, 'cm'), 12.35);
});

test('precioVigente usa la oferta si existe', () => {
  assert.equal(precioVigente({ precio: 10, precio_oferta: null }), 10);
  assert.equal(precioVigente({ precio: 10 }), 10);
  assert.equal(precioVigente({ precio: 10, precio_oferta: 7 }), 7);
  assert.equal(precioVigente({ precio: 10, precio_oferta: 0 }), 0); // oferta en cero es una oferta
  assert.equal(pvpVigente({ precio: 10, precio_oferta: 8, iva_pct: 15 }), 9.2);
  assert.equal(pvpVigente({ precio: 10 }), 11.5);
});

test('precioMinimoCajero aplica el descuento máximo al precio vigente', () => {
  assert.equal(precioMinimoCajero({ precio: 10, precio_oferta: null }, 5), 9.5);
  assert.equal(precioMinimoCajero({ precio: 10, precio_oferta: 8 }, 0), 8);
});
