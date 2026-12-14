// Mapa de rutas por rol (ESPEC §2). Es la única fuente de verdad: la barra lateral, la barra
// inferior del teléfono y el guardia de rutas del layout `(app)` leen de aquí.
import type { NombreIcono } from '../components/ui/Icono';
import type { Rol } from './tipos';

export interface ItemNav {
  id: string;
  ruta: string;
  titulo: string;
  icono: NombreIcono;
  roles: Rol[];
}

export const ITEMS_NAV: ItemNav[] = [
  { id: 'vender', ruta: '/vender', titulo: 'Vender', icono: 'vender', roles: ['propietario', 'cajero'] },
  { id: 'cuentas', ruta: '/cuentas', titulo: 'Cuentas', icono: 'cuentas', roles: ['propietario', 'cajero'] },
  { id: 'inventario', ruta: '/inventario', titulo: 'Inventario', icono: 'inventario', roles: ['propietario', 'cajero', 'contadora'] },
  { id: 'compras', ruta: '/compras', titulo: 'Compras', icono: 'compras', roles: ['propietario', 'contadora'] },
  { id: 'precios', ruta: '/precios', titulo: 'Precios', icono: 'precios', roles: ['propietario'] },
  { id: 'clientes', ruta: '/clientes', titulo: 'Clientes', icono: 'clientes', roles: ['propietario', 'cajero', 'contadora'] },
  // Cierre de caja: el cajero solo puede abrir esta subruta de /reportes (el resto de reportes no).
  { id: 'caja', ruta: '/reportes/caja', titulo: 'Cierre de caja', icono: 'caja', roles: ['cajero'] },
  { id: 'reportes', ruta: '/reportes', titulo: 'Reportes', icono: 'reportes', roles: ['propietario', 'contadora'] },
  { id: 'ajustes', ruta: '/ajustes', titulo: 'Ajustes', icono: 'ajustes', roles: ['propietario'] },
];

/** Pestañas fijas de la barra inferior del teléfono (el resto va en "Más"). */
export const MOVIL_PRINCIPALES: Record<Rol, string[]> = {
  propietario: ['vender', 'cuentas', 'inventario', 'clientes'],
  cajero: ['vender', 'cuentas', 'inventario', 'clientes'],
  contadora: ['reportes', 'compras', 'inventario', 'clientes'],
};

export const itemsPara = (rol: Rol | null | undefined): ItemNav[] =>
  rol ? ITEMS_NAV.filter((i) => i.roles.includes(rol)) : [];

/** Ítem al que pertenece una ruta (por prefijo: /inventario/conteo → inventario). */
export function itemDeRuta(pathname: string): ItemNav | undefined {
  return ITEMS_NAV.find((i) => pathname === i.ruta || pathname.startsWith(`${i.ruta}/`));
}

/** true si el rol puede ver la ruta. Las rutas que no están en el mapa se dejan pasar. */
export function rutaPermitida(ruta: string, rol: Rol | null | undefined): boolean {
  const pathname = ruta.split(/[?#]/)[0];
  const coinciden = ITEMS_NAV.filter((i) => pathname === i.ruta || pathname.startsWith(`${i.ruta}/`));
  if (coinciden.length === 0) return true;
  // Basta con que un ítem que coincide (p. ej. /reportes/caja o su padre /reportes) admita el rol.
  return Boolean(rol && coinciden.some((i) => i.roles.includes(rol)));
}

/** Pantalla de inicio de cada rol. */
export function inicioPara(rol: Rol | null | undefined): string {
  if (rol === 'contadora') return '/reportes';
  return '/vender';
}

/**
 * Ruta interna a la que volver después del login, o null. Solo rutas del mismo sitio: se rechazan
 * barras invertidas (`/\\evil.example`, que el navegador trata como `//`), `//otro`, esquemas y
 * cualquier cosa que al resolverse cambie de origen.
 */
export function destinoSeguro(volver: string | null | undefined, rol: Rol | null | undefined, origen = 'https://app.local'): string | null {
  if (!volver || volver.length > 500) return null;
  let v = volver;
  try { v = decodeURIComponent(volver); } catch { return null; }
  if (!v.startsWith('/') || v.startsWith('//') || v.includes('\\') || /[\\\s]/.test(volver)) return null;
  let u: URL;
  try { u = new URL(volver, origen); } catch { return null; }
  if (u.origin !== new URL(origen).origin) return null;
  const ruta = u.pathname + u.search + u.hash;
  return rutaPermitida(ruta, rol) ? ruta : null;
}
