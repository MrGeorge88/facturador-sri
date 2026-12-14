// Comprueba la pila con llamadas HTTP reales (supabase-js por la puerta) y, si todo
// responde, escribe dev/LISTO con las URLs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  fs.readFileSync(path.join(DIR, 'claves.env'), 'utf8').split('\n')
    .filter((l) => l && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const fallar = (m) => { console.error(`[verificar] FALLA: ${m}`); process.exit(1); };

const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } });

// anon no ve nada
const anon = await sb.from('productos').select('id').limit(1);
if (!anon.error && anon.data.length) fallar('anon puede leer productos');

const login = await sb.auth.signInWithPassword({ email: 'propietario@facturador.test', password: 'facturador1234' });
if (login.error) fallar(`login: ${login.error.message}`);
const perfil = await sb.rpc('mi_perfil');
if (perfil.error || perfil.data?.rol !== 'propietario') fallar(`mi_perfil: ${perfil.error?.message || JSON.stringify(perfil.data)}`);
const prods = await sb.from('productos').select('id, codigo, precio, stock').order('updated_at').limit(5);
if (prods.error || !prods.data.length) fallar(`productos: ${prods.error?.message || 'vacío'}`);
const cfg = await sb.from('config').select('ruc, establecimiento, punto_emision').single();
if (cfg.error) fallar(`config: ${cfg.error.message}`);
const ref = await sb.auth.refreshSession();
if (ref.error) fallar(`refresh: ${ref.error.message}`);
const yo = await sb.auth.getUser();
if (yo.error) fallar(`getUser: ${yo.error.message}`);
await sb.auth.signOut();

const texto = [
  `NEXT_PUBLIC_SUPABASE_URL=${env.NEXT_PUBLIC_SUPABASE_URL}`,
  'POSTGREST_URL=http://127.0.0.1:54323',
  'POSTGRES_URL=postgres://postgres@127.0.0.1:54322/postgres',
  'CLAVES=dev/claves.env',
  `VERIFICADO_EN=${new Date().toISOString()}`,
  '',
].join('\n');
fs.writeFileSync(path.join(DIR, 'LISTO'), texto);
console.log(`[verificar] ok: login, mi_perfil (${perfil.data.rol}), ${prods.data.length} productos, config ${cfg.data.ruc}`);
