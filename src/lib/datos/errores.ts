// Error de negocio: lleva el mensaje en español que escribió la base de datos
// (o uno de conexión). Las pantallas lo muestran tal cual: `toast.error(e)`.

export class ErrorNegocio extends Error {
  readonly codigo?: string;
  readonly detalle?: string;
  /** true si el problema es de red/sesión y no de una regla de negocio. */
  readonly tecnico: boolean;

  constructor(mensaje: string, opciones: { codigo?: string; detalle?: string; tecnico?: boolean } = {}) {
    super(mensaje);
    this.name = 'ErrorNegocio';
    this.codigo = opciones.codigo;
    this.detalle = opciones.detalle;
    this.tecnico = opciones.tecnico ?? false;
  }
}

interface ErrorPostgrest {
  message?: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

/** Convierte el error de supabase-js en ErrorNegocio con texto apto para el usuario. */
export function aErrorNegocio(e: ErrorPostgrest | Error | unknown): ErrorNegocio {
  if (e instanceof ErrorNegocio) return e;
  const err = (e ?? {}) as ErrorPostgrest;
  const msg = String(err.message ?? e ?? '').trim();
  if (/failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(msg)) {
    return new ErrorNegocio('No hay conexión con el servidor. Revise el internet e intente de nuevo.', { tecnico: true });
  }
  if (/jwt expired|invalid jwt|jwt/i.test(msg) || err.code === 'PGRST301') {
    return new ErrorNegocio('Su sesión venció. Ingrese de nuevo.', { codigo: err.code, tecnico: true });
  }
  if (err.code === '42501' || /permission denied|row-level security/i.test(msg)) {
    return new ErrorNegocio('No tiene permiso para hacer esto.', { codigo: err.code, detalle: msg, tecnico: true });
  }
  if (err.code === 'PGRST202' || /could not find the function/i.test(msg)) {
    return new ErrorNegocio('Esta función aún no está disponible en el servidor.', { codigo: err.code, detalle: msg, tecnico: true });
  }
  return new ErrorNegocio(msg || 'Ocurrió un error inesperado.', {
    codigo: err.code,
    detalle: err.details ?? undefined,
    tecnico: false,
  });
}

/** Texto de cualquier error para mostrar al usuario. */
export function mensajeDe(e: unknown): string {
  if (e instanceof ErrorNegocio) return e.message;
  if (e instanceof Error) return aErrorNegocio(e).message;
  return typeof e === 'string' ? e : 'Ocurrió un error inesperado.';
}
