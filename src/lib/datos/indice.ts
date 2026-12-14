// Motor de búsqueda en memoria (puro, sin React ni IndexedDB: se prueba en tests/unit).
// Sin tildes ni mayúsculas, varias palabras = todas deben aparecer, cada palabra por prefijo.
import type { Cliente, Producto } from '../tipos';

/** minúsculas, sin tildes, solo letras y números separados por un espacio. */
export function normalizar(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const compacto = (s: string) => s.replace(/ /g, '');

interface EntradaProducto {
  p: Producto;
  /** código sin separadores, normalizado (AB-123/4 → ab1234) */
  codC: string;
  /** nombre normalizado */
  nom: string;
  palabras: string[];
  venta: number;
}

export interface IndiceProductos {
  entradas: EntradaProducto[];
}

export interface OpcionesBusqueda {
  /** Máximo de resultados (50 por defecto). */
  limite?: number;
  /** Solo productos con stock > 0. */
  soloConStock?: boolean;
}

export function crearIndiceProductos(productos: Producto[]): IndiceProductos {
  const entradas: EntradaProducto[] = [];
  for (const p of productos) {
    if (p.activo === false) continue;
    const cod = normalizar(p.codigo);
    const nom = normalizar(p.nombre);
    const set = new Set<string>();
    const agregar = (txt: string) => {
      if (!txt) return;
      for (const w of txt.split(' ')) if (w) set.add(w);
    };
    agregar(cod);
    set.add(compacto(cod));
    agregar(nom);
    agregar(normalizar(p.alterno));
    agregar(normalizar(p.aplicacion));
    agregar(normalizar(p.categoria));
    entradas.push({ p, codC: compacto(cod), nom, palabras: [...set], venta: p.vendido_anio ?? 0 });
  }
  return { entradas };
}

/**
 * Busca en código, nombre, alterno, aplicación y categoría.
 * Orden: código exacto > código que empieza con lo escrito > nombre que empieza con lo escrito > resto;
 * desempata por unidades vendidas en el año (más vendido primero).
 */
export function buscarEnIndice(indice: IndiceProductos, texto: string, opciones: OpcionesBusqueda = {}): Producto[] {
  const limite = opciones.limite ?? 50;
  const q = normalizar(texto);
  if (!q) return [];
  const tokens = q.split(' ');
  const qC = compacto(q);
  const qEsp = tokens.join(' ');
  const hallados: { e: EntradaProducto; rango: number }[] = [];

  for (const e of indice.entradas) {
    if (opciones.soloConStock && !(e.p.stock > 0)) continue;
    let ok = true;
    for (const t of tokens) {
      let hay = false;
      const ws = e.palabras;
      for (let i = 0; i < ws.length; i++) {
        if (ws[i].startsWith(t)) { hay = true; break; }
      }
      if (!hay) { ok = false; break; }
    }
    if (!ok) continue;
    const rango = e.codC === qC ? 0 : e.codC.startsWith(qC) ? 1 : e.nom.startsWith(qEsp) ? 2 : 3;
    hallados.push({ e, rango });
  }

  hallados.sort((a, b) => a.rango - b.rango || b.e.venta - a.e.venta || (a.e.nom < b.e.nom ? -1 : a.e.nom > b.e.nom ? 1 : 0));
  const salida: Producto[] = [];
  for (let i = 0; i < hallados.length && i < limite; i++) salida.push(hallados[i].e.p);
  return salida;
}

// ---------------------------------------------------------------- Clientes

interface EntradaCliente {
  c: Cliente;
  nom: string;
  palabras: string[];
  id: string;
}
export interface IndiceClientes {
  entradas: EntradaCliente[];
}

export function crearIndiceClientes(clientes: Cliente[]): IndiceClientes {
  const entradas: EntradaCliente[] = [];
  for (const c of clientes) {
    if (c.activo === false) continue;
    const nom = normalizar(c.nombre);
    entradas.push({ c, nom, palabras: nom ? nom.split(' ') : [], id: (c.identificacion ?? '').replace(/\W/g, '').toLowerCase() });
  }
  return { entradas };
}

/** Si lo escrito son solo dígitos busca por prefijo de identificación; si no, por palabras del nombre. */
export function buscarEnClientes(indice: IndiceClientes, texto: string, limite = 30): Cliente[] {
  const bruto = texto.trim();
  if (!bruto) return [];
  const soloNumeros = /^[\d\s-]+$/.test(bruto);
  const hallados: { e: EntradaCliente; rango: number }[] = [];
  if (soloNumeros) {
    const d = bruto.replace(/\D/g, '');
    if (!d) return [];
    for (const e of indice.entradas) if (e.id.startsWith(d)) hallados.push({ e, rango: e.id === d ? 0 : 1 });
  } else {
    const q = normalizar(bruto);
    if (!q) return [];
    const tokens = q.split(' ');
    for (const e of indice.entradas) {
      let ok = true;
      for (const t of tokens) {
        if (!e.palabras.some((w) => w.startsWith(t))) { ok = false; break; }
      }
      if (ok) hallados.push({ e, rango: e.nom.startsWith(q) ? 0 : 1 });
    }
  }
  hallados.sort((a, b) => a.rango - b.rango || (a.e.nom < b.e.nom ? -1 : a.e.nom > b.e.nom ? 1 : 0));
  return hallados.slice(0, limite).map((h) => h.e.c);
}
