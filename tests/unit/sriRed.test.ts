// `_urls_prueba` (redirigir el SRI a un servidor local) no hace nada en producción; solo valen
// SRI_URL_* del entorno (revisión de seguridad: "sound, keep it that way").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlsDePrueba } from '../../src/lib/servidor/sriRed';

const cuerpo = { recepcion: 'http://127.0.0.1:9/recepcion', autorizacion: 'http://localhost:9/autorizacion' };

test('en producción se ignora _urls_prueba', () => {
  const antes = { ...process.env };
  try {
    (process.env as Record<string, string>).NODE_ENV = 'production';
    delete process.env.SRI_URL_RECEPCION; delete process.env.SRI_URL_AUTORIZACION;
    assert.deepEqual(urlsDePrueba(cuerpo), { recepcion: undefined, autorizacion: undefined });
    (process.env as Record<string, string>).NODE_ENV = 'development';
    assert.deepEqual(urlsDePrueba(cuerpo), { recepcion: 'http://127.0.0.1:9/recepcion', autorizacion: 'http://localhost:9/autorizacion' });
    assert.deepEqual(urlsDePrueba({ recepcion: 'http://evil.example/x' }), { recepcion: undefined, autorizacion: undefined }, 'solo localhost');
  } finally {
    process.env = antes;
  }
});
