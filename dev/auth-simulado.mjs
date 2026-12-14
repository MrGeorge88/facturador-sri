// Puerta de entrada local (127.0.0.1:54321) que imita a Supabase:
//   /rest/v1/*  -> PostgREST (127.0.0.1:54323), quitando el prefijo
//   /auth/v1/*  -> GoTrue simulado (este mismo proceso)
// Solo para desarrollo. No usar en producción.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import jwt from 'jsonwebtoken';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SECRETO = fs.readFileSync(path.join(DIR, 'secreto-jwt.txt'), 'utf8').trim();
const PUERTO = Number(process.env.PUERTO_GATEWAY || 54321);
const PGRST = { host: '127.0.0.1', port: Number(process.env.PUERTO_POSTGREST || 54323) };
const pool = new pg.Pool({
  host: '127.0.0.1', port: Number(process.env.PUERTO_PG || 54322),
  // BD_GATEWAY: otra base del mismo Postgres (lo usan las pruebas de la instalación fácil).
  user: 'postgres', database: process.env.BD_GATEWAY || 'postgres', max: 5,
});
const DURACION = 3600;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD',
  'Access-Control-Allow-Headers':
    'apikey, authorization, content-type, prefer, x-client-info, accept-profile, content-profile, range, x-upsert, accept, x-supabase-api-version',
  'Access-Control-Expose-Headers': 'content-range, content-location, x-total-count, link, preference-applied, location',
  'Access-Control-Max-Age': '86400',
};

function enviar(res, estado, cuerpo, extra = {}) {
  const datos = cuerpo === undefined ? '' : JSON.stringify(cuerpo);
  res.writeHead(estado, { ...CORS, 'Content-Type': 'application/json', ...extra });
  res.end(datos);
}
function error(res, estado, codigo, mensaje) {
  // Forma de GoTrue reciente + campos viejos (supabase-js entiende ambos)
  enviar(res, estado, { code: estado, error_code: codigo, msg: mensaje, error: codigo, error_description: mensaje });
}
async function leerCuerpo(req) {
  const partes = [];
  for await (const p of req) partes.push(p);
  const txt = Buffer.concat(partes).toString('utf8');
  if (!txt) return {};
  try { return JSON.parse(txt); } catch { return Object.fromEntries(new URLSearchParams(txt)); }
}
function tokenDe(req) {
  const a = req.headers.authorization || '';
  return a.toLowerCase().startsWith('bearer ') ? a.slice(7).trim() : null;
}
function verificar(token) {
  try { return jwt.verify(token, SECRETO, { algorithms: ['HS256'] }); } catch { return null; }
}

function usuarioJson(u) {
  if (!u) return null;
  const fecha = (d) => (d ? new Date(d).toISOString() : null);
  return {
    id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, phone: '',
    email_confirmed_at: fecha(u.email_confirmed_at), confirmed_at: fecha(u.email_confirmed_at),
    last_sign_in_at: fecha(u.last_sign_in_at),
    app_metadata: u.raw_app_meta_data || { provider: 'email', providers: ['email'] },
    user_metadata: u.raw_user_meta_data || {},
    identities: [], created_at: fecha(u.created_at), updated_at: fecha(u.updated_at),
    banned_until: fecha(u.banned_until), is_anonymous: false,
  };
}

async function emitirSesion(u) {
  const ahora = Math.floor(Date.now() / 1000);
  const sessionId = crypto.randomUUID();
  const access_token = jwt.sign({
    sub: u.id, role: 'authenticated', aud: 'authenticated', email: u.email,
    app_metadata: u.raw_app_meta_data || {}, user_metadata: u.raw_user_meta_data || {},
    session_id: sessionId, aal: 'aal1', is_anonymous: false, iat: ahora, exp: ahora + DURACION,
  }, SECRETO, { algorithm: 'HS256' });
  const refresh_token = crypto.randomBytes(24).toString('base64url');
  await pool.query('insert into auth.refresh_tokens (token, user_id) values ($1, $2)', [refresh_token, u.id]);
  await pool.query('update auth.users set last_sign_in_at = now() where id = $1', [u.id]);
  return {
    access_token, token_type: 'bearer', expires_in: DURACION, expires_at: ahora + DURACION,
    refresh_token, user: usuarioJson({ ...u, last_sign_in_at: new Date() }),
  };
}

const baneado = (u) => u.banned_until && new Date(u.banned_until) > new Date();

// Duración estilo Go ("24h", "1h30m", "none")
function duracionGo(txt) {
  if (!txt || txt === 'none') return null;
  let ms = 0;
  const re = /(\d+(?:\.\d+)?)(h|ms|m|s)/g;
  let m;
  while ((m = re.exec(txt))) {
    const n = Number(m[1]);
    ms += m[2] === 'h' ? n * 3600e3 : m[2] === 'm' ? n * 60e3 : m[2] === 's' ? n * 1e3 : n;
  }
  return ms;
}

async function auth(req, res, ruta, url) {
  const metodo = req.method;
  if (metodo === 'GET' && ruta === '/health') return enviar(res, 200, { name: 'GoTrue simulado', version: 'dev' });
  if (metodo === 'GET' && ruta === '/settings') {
    return enviar(res, 200, { external: { email: true }, disable_signup: true, mailer_autoconfirm: true });
  }

  if (metodo === 'POST' && ruta === '/token') {
    const cuerpo = await leerCuerpo(req);
    const tipo = url.searchParams.get('grant_type');
    if (tipo === 'password') {
      const { rows } = await pool.query(
        `select * from auth.users where lower(email) = lower($1)
           and encrypted_password = extensions.crypt($2, encrypted_password)`,
        [cuerpo.email || '', cuerpo.password || '']);
      if (!rows[0]) return error(res, 400, 'invalid_credentials', 'Invalid login credentials');
      if (baneado(rows[0])) return error(res, 400, 'user_banned', 'User is banned');
      return enviar(res, 200, await emitirSesion(rows[0]));
    }
    if (tipo === 'refresh_token') {
      const { rows } = await pool.query(
        `update auth.refresh_tokens set revoked = true where token = $1 and not revoked returning user_id`,
        [cuerpo.refresh_token || '']);
      if (!rows[0]) return error(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
      const u = (await pool.query('select * from auth.users where id = $1', [rows[0].user_id])).rows[0];
      if (!u || baneado(u)) return error(res, 400, 'user_banned', 'User is banned');
      return enviar(res, 200, await emitirSesion(u));
    }
    return error(res, 400, 'unsupported_grant_type', 'Unsupported grant type');
  }

  if (ruta === '/user' && (metodo === 'GET' || metodo === 'PUT')) {
    const c = verificar(tokenDe(req));
    if (!c || !c.sub) return error(res, 401, 'bad_jwt', 'invalid JWT: unable to parse or verify signature');
    if (metodo === 'PUT') {
      const cuerpo = await leerCuerpo(req);
      if (cuerpo.password) {
        await pool.query(`update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')),
                          updated_at = now() where id = $1`, [c.sub, cuerpo.password]);
      }
      if (cuerpo.data) {
        await pool.query(`update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data,'{}') || $2::jsonb,
                          updated_at = now() where id = $1`, [c.sub, JSON.stringify(cuerpo.data)]);
      }
    }
    const u = (await pool.query('select * from auth.users where id = $1', [c.sub])).rows[0];
    if (!u) return error(res, 404, 'user_not_found', 'User not found');
    return enviar(res, 200, usuarioJson(u));
  }

  if (metodo === 'POST' && ruta === '/logout') {
    const c = verificar(tokenDe(req));
    if (c && c.sub) await pool.query('update auth.refresh_tokens set revoked = true where user_id = $1', [c.sub]);
    res.writeHead(204, CORS);
    return res.end();
  }

  if (ruta.startsWith('/admin/')) {
    const c = verificar(tokenDe(req));
    if (!c || c.role !== 'service_role') return error(res, 403, 'not_admin', 'User not allowed');
    const m = ruta.match(/^\/admin\/users(?:\/([0-9a-f-]{36}))?$/);
    if (!m) return error(res, 404, 'not_found', 'Not found');
    const id = m[1];

    if (metodo === 'GET' && !id) {
      const pagina = Math.max(1, Number(url.searchParams.get('page') || 1));
      const porPagina = Math.min(1000, Math.max(1, Number(url.searchParams.get('per_page') || 50)));
      const total = (await pool.query('select count(*)::int n from auth.users')).rows[0].n;
      const { rows } = await pool.query('select * from auth.users order by created_at limit $1 offset $2',
        [porPagina, (pagina - 1) * porPagina]);
      return enviar(res, 200, { users: rows.map(usuarioJson), aud: 'authenticated' }, { 'x-total-count': String(total) });
    }
    if (metodo === 'GET' && id) {
      const u = (await pool.query('select * from auth.users where id = $1', [id])).rows[0];
      return u ? enviar(res, 200, usuarioJson(u)) : error(res, 404, 'user_not_found', 'User not found');
    }
    if (metodo === 'POST' && !id) {
      const b = await leerCuerpo(req);
      if (!b.email) return error(res, 400, 'validation_failed', 'Email is required');
      const ya = await pool.query('select 1 from auth.users where lower(email) = lower($1)', [b.email]);
      if (ya.rows[0]) return error(res, 422, 'email_exists', 'A user with this email address has already been registered');
      if (b.password && String(b.password).length < 6) {
        return error(res, 422, 'weak_password', 'Password should be at least 6 characters.');
      }
      const { rows } = await pool.query(
        `insert into auth.users (email, encrypted_password, raw_user_meta_data, email_confirmed_at)
         values (lower($1), case when $2::text is null then null else extensions.crypt($2, extensions.gen_salt('bf')) end,
                 $3::jsonb, case when $4 then now() end) returning *`,
        [b.email, b.password ?? null, JSON.stringify(b.user_metadata || b.data || {}), b.email_confirm !== false]);
      return enviar(res, 200, usuarioJson(rows[0]));
    }
    if (metodo === 'PUT' && id) {
      const b = await leerCuerpo(req);
      const sets = [];
      const vals = [id];
      if (b.password) { vals.push(b.password); sets.push(`encrypted_password = extensions.crypt($${vals.length}, extensions.gen_salt('bf'))`); }
      if (b.email) { vals.push(String(b.email).toLowerCase()); sets.push(`email = $${vals.length}`); }
      if (b.user_metadata) { vals.push(JSON.stringify(b.user_metadata)); sets.push(`raw_user_meta_data = coalesce(raw_user_meta_data,'{}') || $${vals.length}::jsonb`); }
      if (b.email_confirm === true) sets.push('email_confirmed_at = coalesce(email_confirmed_at, now())');
      if (b.ban_duration !== undefined) {
        const ms = duracionGo(b.ban_duration);
        if (ms === null) sets.push('banned_until = null');
        else { vals.push(new Date(Date.now() + ms).toISOString()); sets.push(`banned_until = $${vals.length}`); }
      }
      sets.push('updated_at = now()');
      const { rows } = await pool.query(`update auth.users set ${sets.join(', ')} where id = $1 returning *`, vals);
      if (!rows[0]) return error(res, 404, 'user_not_found', 'User not found');
      if (b.ban_duration && b.ban_duration !== 'none') {
        await pool.query('update auth.refresh_tokens set revoked = true where user_id = $1', [id]);
      }
      return enviar(res, 200, usuarioJson(rows[0]));
    }
    if (metodo === 'DELETE' && id) {
      const { rows } = await pool.query('delete from auth.users where id = $1 returning *', [id]);
      if (!rows[0]) return error(res, 404, 'user_not_found', 'User not found');
      return enviar(res, 200, usuarioJson(rows[0]));
    }
  }
  return error(res, 404, 'not_found', 'Not found');
}

function proxyRest(req, res, ruta, url) {
  const headers = { ...req.headers };
  delete headers.host;
  // Igual que Kong en Supabase: sin Authorization, se usa la apikey como JWT
  if (!headers.authorization && headers.apikey) headers.authorization = `Bearer ${headers.apikey}`;
  const p = http.request({ ...PGRST, method: req.method, path: (ruta || '/') + url.search, headers }, (r) => {
    const limpias = Object.fromEntries(Object.entries(r.headers).filter(([k]) => !k.toLowerCase().startsWith('access-control-')));
    res.writeHead(r.statusCode, { ...limpias, ...CORS });
    r.pipe(res);
  });
  p.on('error', (e) => error(res, 502, 'bad_gateway', `PostgREST no responde: ${e.message}`));
  req.pipe(p);
}

const servidor = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/' || url.pathname === '/salud') return enviar(res, 200, { ok: true });
    if (url.pathname.startsWith('/rest/v1')) return proxyRest(req, res, url.pathname.slice('/rest/v1'.length), url);
    if (url.pathname.startsWith('/auth/v1')) return await auth(req, res, url.pathname.slice('/auth/v1'.length) || '/', url);
    return error(res, 404, 'not_found', 'Ruta no encontrada');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) error(res, 500, 'unexpected_failure', e.message);
    else res.end();
  }
});

servidor.listen(PUERTO, '127.0.0.1', () => {
  console.log(`Puerta local en http://127.0.0.1:${PUERTO} (rest -> :${PGRST.port}, auth simulado)`);
});
