// Respuestas JSON uniformes. Los errores salen como { error: 'mensaje en español' }.
export const SIN_CACHE = { 'Cache-Control': 'no-store' } as const;

export function json(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...SIN_CACHE } });
}

export function error(mensaje: string, status = 400): Response {
  return json({ error: mensaje }, status);
}

/** Lee el cuerpo JSON; devuelve null si no es JSON válido o no es un objeto. */
export async function leerJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const v = await req.json();
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Mensaje seguro para el usuario a partir de cualquier excepción (nunca incluye secretos). */
export function mensajeSeguro(e: unknown, defecto = 'Ocurrió un error inesperado. Intente de nuevo.'): string {
  const m = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return m && m.length < 300 ? m : defecto;
}
