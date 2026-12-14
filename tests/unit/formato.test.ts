import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cantidad, cedulaValida, dinero, fechaCorta, fechaHora, formatearIdentificacion, hace, hoyGuayaquil,
  leerNumero, numero, rucValido, validarIdentificacion,
} from '../../src/lib/formato';

test('dinero con separadores estilo US', () => {
  assert.equal(dinero(1234.5), '$1,234.50');
  assert.equal(dinero(0), '$0.00');
  assert.equal(dinero(-12), '-$12.00');
  assert.equal(dinero(1234567.891), '$1,234,567.89');
  assert.equal(dinero(null), '—');
  assert.equal(numero(0.005), '0.01');
  assert.equal(cantidad(3), '3');
  assert.equal(cantidad(2.5), '2.5');
});

test('leerNumero acepta coma o punto', () => {
  assert.equal(leerNumero('12,50'), 12.5);
  assert.equal(leerNumero('12.50'), 12.5);
  assert.equal(leerNumero('$ 1,234.56'), 1234.56);
  assert.equal(leerNumero('1.234,56'), 1234.56);
  assert.equal(leerNumero('1.234.567'), 1234567);
  assert.equal(leerNumero('12,'), 12);
  assert.equal(leerNumero(''), null);
  assert.equal(leerNumero('abc'), null);
  assert.equal(leerNumero('-3,5'), -3.5);
});

test('fechas en America/Guayaquil', () => {
  assert.equal(fechaCorta('2026-11-14'), '14/11/2026');
  // 03:00 UTC del 15 = 22:00 del 14 en Guayaquil (UTC-5)
  assert.equal(fechaCorta('2026-11-15T03:00:00Z'), '14/11/2026');
  assert.equal(fechaHora('2026-11-15T03:05:00Z'), '14/11/2026 22:05');
  assert.equal(hoyGuayaquil(new Date('2026-11-15T03:00:00Z')), '2026-11-14');
  assert.equal(fechaCorta(null), '—');
});

test('hace', () => {
  const ahora = new Date('2026-11-14T12:00:00Z');
  assert.equal(hace('2026-11-14T11:59:50Z', ahora), 'hace un momento');
  assert.equal(hace('2026-11-14T11:58:00Z', ahora), 'hace 2 min');
  assert.equal(hace('2026-11-14T09:00:00Z', ahora), 'hace 3 h');
  assert.equal(hace('2026-11-11T12:00:00Z', ahora), 'hace 3 días');
  assert.equal(hace('2026-11-13T12:00:00Z', ahora), 'hace 1 día');
  assert.equal(hace(null, ahora), 'nunca');
});

test('cédula módulo 10 y RUC', () => {
  assert.equal(cedulaValida('1711111110'), true); // cédula del titular del RUC de ejemplo
  assert.equal(cedulaValida('1711111111'), false);
  assert.equal(cedulaValida('0000000000'), false);
  assert.equal(cedulaValida('171111111'), false);
  assert.equal(rucValido('1711111110001'), true);
  assert.equal(rucValido('1711111110002'), false);
  assert.equal(rucValido('171111111000'), false);
  assert.equal(validarIdentificacion('1711111110').tipo, 'cedula');
  assert.equal(validarIdentificacion('1792222222001').valido, true);
  assert.equal(rucValido('1711111111001'), false); // persona natural: la cédula base no es válida
  assert.equal(validarIdentificacion('1711111110003').valido, false);
  assert.equal(validarIdentificacion('9999999999999').valido, false);
  assert.equal(validarIdentificacion('12').valido, false);
  assert.equal(validarIdentificacion('12345').tipo, 'pasaporte');
  assert.ok(validarIdentificacion('12345').aviso);
  assert.equal(validarIdentificacion('A1234567').tipo, 'pasaporte');
  assert.equal(formatearIdentificacion('1711111110'), '171111111-0');
  assert.equal(formatearIdentificacion('1711111110001'), '1711111110-001');
});

test('cantidadConUnidad: una unidad con números no se confunde con una fracción', async () => {
  const { cantidadConUnidad } = await import('../../src/lib/formato');
  assert.equal(cantidadConUnidad(31, '1/4'), '31 × 1/4');
  assert.equal(cantidadConUnidad(250, 'cm'), '250 cm');
  assert.equal(cantidadConUnidad(2.5, 'UND'), '2.5 UND');
  assert.equal(cantidadConUnidad(3, ''), '3');
});
