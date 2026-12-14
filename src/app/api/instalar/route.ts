// Instalación fácil (docs/INSTALACION-FACIL.md). Pública a propósito (no hay usuarios todavía), pero:
//   - sin la variable CLAVE_INSTALACION no hace nada;
//   - con clave incorrecta no toca la base y responde lento;
//   - sobre una base ya instalada responde 409 y no hace nada.
// La lógica está en src/lib/servidor/instalacion.ts. Nunca registre el cuerpo de la petición.
import { error, json, leerJson } from '@/lib/servidor/http';
import {
  ErrorInstalacion, claveCoincide, claveInstalacion, esperaPorFallo, estadoParaPantalla, instalar, olvidarFallos, validarDatos,
} from '@/lib/servidor/instalacion';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_ACTIVADA = 'La instalación fácil no está activada en este servidor (falta la variable CLAVE_INSTALACION). '
  + 'Siga la instalación manual de docs/PUESTA-EN-MARCHA.md.';

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

function origenDe(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'desconocido';
}

/** Estado para la pantalla /instalar. No pide clave y no devuelve ningún dato de la base. */
export async function GET() {
  const activada = !!claveInstalacion();
  const estado = await estadoParaPantalla();
  return json({ activada, estado });
}

export async function POST(req: Request) {
  const esperada = claveInstalacion();
  if (!esperada) return error(NO_ACTIVADA, 503);

  const b = await leerJson(req);
  if (!b) return error('Datos inválidos.');
  const escrita = typeof b.clave === 'string' ? b.clave.trim() : '';
  const origen = origenDe(req);
  if (!escrita || !claveCoincide(escrita, esperada)) {
    await dormir(esperaPorFallo(origen));
    return error('La clave de instalación no es correcta. Escriba la misma que puso en Vercel al publicar.', 401);
  }
  olvidarFallos(origen);

  const datos = {
    correo: String(b.correo ?? '').trim().toLowerCase(),
    nombre: String(b.nombre ?? '').trim(),
    contrasena: typeof b.contrasena === 'string' ? b.contrasena : '',
  };
  const invalido = validarDatos(datos);
  if (invalido) return error(invalido);

  try {
    const r = await instalar(datos);
    return json({
      ok: true,
      reanudada: r.reanudada,
      mensaje: 'Listo. El sistema quedó instalado y usted es el propietario. Ingrese con su correo y contraseña.',
    });
  } catch (e) {
    if (e instanceof ErrorInstalacion) return error(e.message, e.status);
    console.error('[instalar] error inesperado');
    return error('Ocurrió un error inesperado al instalar. Intente de nuevo.', 500);
  }
}
