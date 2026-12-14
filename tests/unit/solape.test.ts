// Delta de sincronización con solape de 60 s (ESPEC §8): cursor, desde-cuándo y fusión por id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compararCursor, desdeConSolape, filtrarCambiados, partesMarca } from '../../src/lib/datos/solape';

test('partesMarca conserva los microsegundos de PostgREST', () => {
  assert.deepEqual(partesMarca('2026-11-15T01:26:04.539123+00:00'), [Date.parse('2026-11-15T01:26:04Z'), 539123]);
  assert.deepEqual(partesMarca('2026-11-15T01:26:04+00:00'), [Date.parse('2026-11-15T01:26:04Z'), 0]);
  assert.deepEqual(partesMarca('2026-11-15T01:26:04.5Z'), [Date.parse('2026-11-15T01:26:04Z'), 500000]);
});

test('compararCursor ordena por instante (con µs) y luego por id', () => {
  const a = { t: '2026-11-15T01:26:04.5391+00:00', id: 9 };
  const b = { t: '2026-11-15T01:26:04.539123+00:00', id: 1 };
  assert.ok(compararCursor(a, b) < 0, '.5391 < .539123');
  assert.ok(compararCursor({ ...b, id: 2 }, b) > 0);
  assert.equal(compararCursor(b, { ...b }), 0);
});

test('desdeConSolape resta 60 s sin perder los microsegundos', () => {
  assert.equal(desdeConSolape({ t: '2026-11-15T01:26:04.539123+00:00', id: 1 }), '2026-11-15T01:25:04.539123Z');
  assert.equal(desdeConSolape({ t: '2026-11-15T00:00:30+00:00', id: 1 }), '2026-11-14T23:59:30.000000Z');
});

test('fusión por id: lo que llega por el solape con el mismo updated_at se ignora; lo nuevo o cambiado entra', () => {
  const guardado = new Map<number, string>([[1, 't1'], [2, 't2']]);
  const llegadas = [
    { id: 1, updated_at: 't1', nombre: 'igual (solape)' },
    { id: 2, updated_at: 't2b', nombre: 'cambió' },
    { id: 3, updated_at: 't3', nombre: 'nuevo' },
  ];
  const r = filtrarCambiados(llegadas, (id) => guardado.get(id), 'id');
  assert.deepEqual(r.map((x) => x.id), [2, 3]);
  // la fila que confirmó tarde (updated_at viejo pero distinto del guardado) también entra
  const tarde = filtrarCambiados([{ producto_id: 7, updated_at: 'viejo-pero-nuevo' }], () => undefined, 'producto_id');
  assert.equal(tarde.length, 1);
});
