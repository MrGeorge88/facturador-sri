// Destino después del login: conserva la consulta y nunca sale del sitio (revisión de seguridad H12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destinoSeguro, rutaPermitida } from '../../src/lib/navegacion';

test('conserva la ruta con su consulta', () => {
  assert.equal(destinoSeguro('/precios?producto=12', 'propietario'), '/precios?producto=12');
  assert.equal(destinoSeguro('/inventario/conteo/3', 'cajero'), '/inventario/conteo/3');
});

test('rechaza redirecciones a otro sitio', () => {
  for (const malo of ['//evil.example', '/\\evil.example', '/%5Cevil.example', 'https://evil.example', 'javascript:alert(1)',
    '/\t/evil.example', ' /x', '/%2F%2Fevil.example', '']) {
    const r = destinoSeguro(malo, 'propietario');
    assert.ok(r === null || (r.startsWith('/') && !r.startsWith('//')), `${JSON.stringify(malo)} → ${r}`);
    if (malo.includes('evil')) assert.equal(r === null || !r.includes('evil.example') || r.startsWith('/%2F'), true);
  }
  assert.equal(destinoSeguro('/\\evil.example', 'propietario'), null);
  assert.equal(destinoSeguro('//evil.example', 'propietario'), null);
});

test('respeta el rol (también con consulta)', () => {
  assert.equal(destinoSeguro('/precios?producto=12', 'cajero'), null);
  assert.equal(rutaPermitida('/precios?producto=1', 'cajero'), false);
  assert.equal(rutaPermitida('/reportes/caja?fecha=2026-11-14', 'cajero'), true);
});
