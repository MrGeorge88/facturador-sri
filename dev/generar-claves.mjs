// Escribe dev/claves.env (solo si no existe) con claves firmadas por dev/secreto-jwt.txt.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const destino = path.join(DIR, 'claves.env');
if (fs.existsSync(destino) && !process.argv.includes('--forzar')) process.exit(0);

// El secreto local se crea al azar la primera vez (no va en el repositorio).
const archivoSecreto = path.join(DIR, 'secreto-jwt.txt');
if (!fs.existsSync(archivoSecreto)) fs.writeFileSync(archivoSecreto, crypto.randomBytes(36).toString('base64url') + '\n');
const secreto = fs.readFileSync(archivoSecreto, 'utf8').trim();
const ahora = Math.floor(Date.now() / 1000);
const firmar = (role) => jwt.sign({ iss: 'supabase-demo', role, iat: ahora, exp: ahora + 10 * 365 * 24 * 3600 },
  secreto, { algorithm: 'HS256' });

fs.writeFileSync(destino, [
  '# Generado por dev/generar-claves.mjs — SOLO desarrollo local',
  'NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321',
  `NEXT_PUBLIC_SUPABASE_ANON_KEY=${firmar('anon')}`,
  `SUPABASE_SERVICE_ROLE_KEY=${firmar('service_role')}`,
  `SRI_FIRMA_SECRETO=${crypto.randomBytes(32).toString('hex')}`,
  '',
].join('\n'));
console.log('claves.env escrito');
