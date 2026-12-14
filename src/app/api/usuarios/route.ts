// Usuarios del sistema (solo propietario). Crea/edita el usuario de autenticación y su perfil.
import { autenticar } from '@/lib/servidor/autenticar';
import { error, json, leerJson } from '@/lib/servidor/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROLES = ['propietario', 'cajero', 'contadora'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BAN_LARGO = '876000h'; // ~100 años: usuario desactivado no puede ni renovar sesión
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  const a = await autenticar(req, ['propietario']);
  if (!a.ok) return a.respuesta;
  const { data: perfiles, error: e } = await a.servicio.from('perfiles').select('id,nombre,rol,activo,creado_en').order('creado_en');
  if (e) return error('No se pudo leer la lista de usuarios.', 500);
  const por = new Map<string, { email: string | null; ultimo_ingreso: string | null }>();
  for (let pagina = 1; pagina <= 10; pagina++) {
    const { data, error: ea } = await a.servicio.auth.admin.listUsers({ page: pagina, perPage: 1000 });
    if (ea) break;
    for (const u of data.users) por.set(u.id, { email: u.email ?? null, ultimo_ingreso: u.last_sign_in_at ?? null });
    if (data.users.length < 1000) break;
  }
  return json({
    usuarios: (perfiles ?? []).map((p) => ({
      id: p.id, nombre: p.nombre, rol: p.rol, activo: p.activo, creado_en: p.creado_en,
      email: por.get(p.id)?.email ?? null, ultimo_ingreso: por.get(p.id)?.ultimo_ingreso ?? null,
      es_usted: p.id === a.usuario.id,
    })),
  });
}

export async function POST(req: Request) {
  const a = await autenticar(req, ['propietario']);
  if (!a.ok) return a.respuesta;
  const b = await leerJson(req);
  if (!b) return error('Datos inválidos.');
  const email = String(b.email ?? '').trim().toLowerCase();
  const nombre = String(b.nombre ?? '').trim();
  const rol = String(b.rol ?? '');
  const clave = typeof b.clave === 'string' ? b.clave : '';
  if (!EMAIL.test(email)) return error('Escriba un correo válido.');
  if (nombre.length < 2) return error('Escriba el nombre de la persona.');
  if (!ROLES.includes(rol)) return error('El rol no es válido.');
  if (clave.length < 8) return error('La clave debe tener al menos 8 caracteres.');

  const { data, error: ec } = await a.servicio.auth.admin.createUser({ email, password: clave, email_confirm: true });
  if (ec || !data?.user) {
    if (/already|registered|exists/i.test(ec?.message ?? '') || (ec as { code?: string } | null)?.code === 'email_exists') return error('Ya existe un usuario con ese correo.', 409);
    return error('No se pudo crear el usuario. Revise los datos e intente de nuevo.', 400);
  }
  const { error: ep } = await a.servicio.from('perfiles').insert({ id: data.user.id, nombre, rol, activo: true });
  if (ep) {
    await a.servicio.auth.admin.deleteUser(data.user.id); // deshacer: no dejar usuarios sin perfil
    return error('No se pudo guardar el perfil del usuario. No se creó nada.', 500);
  }
  return json({ ok: true, id: data.user.id, email, nombre, rol, activo: true }, 201);
}

export async function PATCH(req: Request) {
  const a = await autenticar(req, ['propietario']);
  if (!a.ok) return a.respuesta;
  const b = await leerJson(req);
  if (!b) return error('Datos inválidos.');
  const id = String(b.id ?? '');
  if (!UUID.test(id)) return error('Falta indicar el usuario.');
  const cambios: Record<string, unknown> = {};
  if (b.nombre !== undefined) {
    const n = String(b.nombre).trim();
    if (n.length < 2) return error('Escriba el nombre de la persona.');
    cambios.nombre = n;
  }
  if (b.rol !== undefined) {
    if (!ROLES.includes(String(b.rol))) return error('El rol no es válido.');
    cambios.rol = String(b.rol);
  }
  if (b.activo !== undefined) {
    if (typeof b.activo !== 'boolean') return error('El estado no es válido.');
    cambios.activo = b.activo;
  }
  const clave = b.clave;
  if (clave !== undefined && (typeof clave !== 'string' || clave.length < 8)) return error('La clave debe tener al menos 8 caracteres.');
  if (!Object.keys(cambios).length && clave === undefined) return error('No hay nada que cambiar.');

  const { data: objetivo, error: eo } = await a.servicio.from('perfiles').select('id,rol,activo').eq('id', id).maybeSingle();
  if (eo) return error('No se pudo leer el usuario.', 500);
  if (!objetivo) return error('Ese usuario no existe.', 404);

  const esUsted = id === a.usuario.id;
  if (esUsted && cambios.activo === false) return error('No puede desactivarse a usted mismo.', 409);
  if (esUsted && cambios.rol !== undefined && cambios.rol !== 'propietario') return error('No puede quitarse a usted mismo el rol de propietario.', 409);

  const dejaDeSerDueno = objetivo.rol === 'propietario' && objetivo.activo &&
    ((cambios.rol !== undefined && cambios.rol !== 'propietario') || cambios.activo === false);
  if (dejaDeSerDueno) {
    const { count, error: ecnt } = await a.servicio.from('perfiles').select('id', { count: 'exact', head: true })
      .eq('rol', 'propietario').eq('activo', true).neq('id', id);
    if (ecnt) return error('No se pudo verificar los propietarios.', 500);
    if (!count) return error('Debe quedar al menos un propietario activo.', 409);
  }

  if (typeof clave === 'string') {
    const { error: eu } = await a.servicio.auth.admin.updateUserById(id, { password: clave });
    if (eu) return error('No se pudo cambiar la clave.', 400);
  }
  if (cambios.activo !== undefined) {
    const { error: eb } = await a.servicio.auth.admin.updateUserById(id, { ban_duration: cambios.activo ? 'none' : BAN_LARGO });
    if (eb) return error('No se pudo cambiar el estado del usuario.', 500);
  }
  if (Object.keys(cambios).length) {
    const { error: ep } = await a.servicio.from('perfiles').update(cambios).eq('id', id);
    if (ep) return error('No se pudo guardar el cambio.', 500);
  }
  return json({ ok: true });
}
