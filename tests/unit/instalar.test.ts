// supabase/instalar.sql debe ser exactamente lo que arma scripts/armar-instalar.mjs con las migraciones actuales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('supabase/instalar.sql está al día con supabase/migrations', async () => {
  const { armar, MARCA_CORREO } = await import('../../scripts/armar-instalar.mjs');
  const raiz = join(__dirname, '..', '..');
  const actual = readFileSync(join(raiz, 'supabase', 'instalar.sql'), 'utf8');
  assert.equal(actual, armar(), 'Corra: node scripts/armar-instalar.mjs');
  assert.ok(actual.includes(MARCA_CORREO), 'trae la línea del correo del dueño');
  assert.match(actual, /^begin;$/m);
  assert.match(actual, /^commit;$/m);
});
