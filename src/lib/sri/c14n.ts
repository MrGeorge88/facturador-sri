/**
 * Canonicalización XML (C14N 1.0 inclusiva, sin comentarios) para el caso que
 * nos toca: un comprobante del SRI, que NO usa espacios de nombres.
 *
 * No es un C14N general: rechaza (con error claro) lo que no sabe tratar
 * —DOCTYPE, instrucciones de proceso dentro del documento, prefijos o xmlns—
 * en vez de canonicalizarlo mal en silencio. Para un comprobante armado por
 * xmlFactura/xmlNotaCredito es la identidad (ya sale canónico); para un XML
 * escrito a mano o con sangrías produce la forma canónica correcta.
 *
 * Verificado en tests contra el C14N de xml-crypto y (si está disponible)
 * contra libxml2 vía lxml: implementaciones independientes.
 */

import { ErrorSri } from './comun';

const NOMBRE = /^[A-Za-z_][A-Za-z0-9._-]*$/;

function decodificarEntidades(s: string, donde: string): string {
  return s.replace(/&(#x[0-9A-Fa-f]+|#\d+|[A-Za-z]+);|&/g, (m, ent: string | undefined) => {
    if (!ent) throw new ErrorSri(`XML inválido: "&" suelto en ${donde}`);
    if (ent[0] === '#') {
      const cp = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) throw new ErrorSri(`XML inválido: referencia ${m} en ${donde}`);
      return String.fromCodePoint(cp);
    }
    switch (ent) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'amp':
        return '&';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        throw new ErrorSri(`XML inválido: entidad desconocida ${m} en ${donde}`);
    }
  });
}

const escTextoC14n = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');

const escAtrC14n = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');

export interface DocumentoCanonico {
  /** Nombre del elemento raíz (factura, notaCredito…). */
  raiz: string;
  /** Valor del atributo id de la raíz. */
  id: string | null;
  /** Elemento raíz en forma canónica (sin declaración XML). */
  canonico: string;
}

/** Canonicaliza el elemento raíz de un documento sin espacios de nombres. */
export function canonicalizarDocumento(xmlEntrada: string): DocumentoCanonico {
  // Fin de línea como lo normaliza cualquier procesador XML (sección 2.11).
  const xml = xmlEntrada.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let i = 0;
  const n = xml.length;
  const salida: string[] = [];
  const pila: string[] = [];
  let raiz = '';
  let idRaiz: string | null = null;
  let terminado = false;

  const error = (msg: string): never => {
    throw new ErrorSri(`XML inválido (posición ${i}): ${msg}`);
  };

  while (i < n) {
    if (xml.startsWith('<!--', i)) {
      const fin = xml.indexOf('-->', i + 4);
      if (fin < 0) error('comentario sin cerrar');
      i = fin + 3; // C14N sin comentarios: se descartan
      continue;
    }
    if (xml.startsWith('<?', i)) {
      const fin = xml.indexOf('?>', i + 2);
      if (fin < 0) error('instrucción de proceso sin cerrar');
      if (pila.length > 0) error('instrucciones de proceso dentro del comprobante no soportadas');
      i = fin + 2; // declaración XML u otras del prólogo: fuera del elemento firmado
      continue;
    }
    if (xml.startsWith('<!DOCTYPE', i) || xml.startsWith('<!ENTITY', i)) {
      error('DOCTYPE no permitido en un comprobante');
    }
    if (xml.startsWith('<![CDATA[', i)) {
      if (pila.length === 0) error('CDATA fuera del elemento raíz');
      const fin = xml.indexOf(']]>', i + 9);
      if (fin < 0) error('CDATA sin cerrar');
      salida.push(escTextoC14n(xml.slice(i + 9, fin)));
      i = fin + 3;
      continue;
    }
    if (xml[i] === '<' && xml[i + 1] === '/') {
      const fin = xml.indexOf('>', i);
      if (fin < 0) error('etiqueta de cierre sin ">"');
      const nombre = xml.slice(i + 2, fin).trim();
      const abierto = pila.pop();
      if (nombre !== abierto) error(`se esperaba </${abierto ?? '?'}> y vino </${nombre}>`);
      salida.push(`</${nombre}>`);
      i = fin + 1;
      if (pila.length === 0) terminado = true;
      continue;
    }
    if (xml[i] === '<') {
      if (terminado) error('hay contenido después del elemento raíz');
      // Etiqueta de apertura: nombre, atributos, ">" o "/>".
      let j = i + 1;
      const mNombre = /^[^\s/>]+/.exec(xml.slice(j, j + 200));
      if (!mNombre) error('etiqueta sin nombre');
      const nombre = mNombre![0];
      if (!NOMBRE.test(nombre)) error(`nombre de elemento no soportado "${nombre}" (sin prefijos)`);
      j += nombre.length;
      const atributos: [string, string][] = [];
      let autocerrada = false;
      for (;;) {
        while (j < n && /\s/.test(xml[j])) j++;
        if (j >= n) error(`etiqueta <${nombre}> sin cerrar`);
        if (xml[j] === '>') {
          j++;
          break;
        }
        if (xml[j] === '/' && xml[j + 1] === '>') {
          autocerrada = true;
          j += 2;
          break;
        }
        const mAtr = /^([^\s=/>]+)\s*=\s*(["'])/.exec(xml.slice(j, j + 300));
        if (!mAtr) error(`atributo mal formado en <${nombre}>`);
        const an = mAtr![1];
        if (an === 'xmlns' || an.startsWith('xmlns:') || an.includes(':')) {
          error(`atributo "${an}" no soportado: el comprobante no debe declarar espacios de nombres`);
        }
        if (!NOMBRE.test(an)) error(`nombre de atributo inválido "${an}"`);
        j += mAtr![0].length;
        const cierre = xml.indexOf(mAtr![2], j);
        if (cierre < 0) error(`valor del atributo "${an}" sin cerrar`);
        const crudo = xml.slice(j, cierre);
        if (crudo.includes('<')) error(`"<" dentro del atributo "${an}"`);
        // Normalización de valor de atributo (CDATA): blancos literales → espacio, luego referencias.
        const valor = decodificarEntidades(crudo.replace(/[\t\n]/g, ' '), `atributo ${an}`);
        if (atributos.some(([k]) => k === an)) error(`atributo "${an}" repetido en <${nombre}>`);
        atributos.push([an, valor]);
        j = cierre + 1;
      }
      atributos.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      if (pila.length === 0) {
        raiz = nombre;
        idRaiz = atributos.find(([k]) => k === 'id')?.[1] ?? null;
      }
      salida.push(`<${nombre}${atributos.map(([k, v]) => ` ${k}="${escAtrC14n(v)}"`).join('')}>`);
      if (autocerrada) {
        salida.push(`</${nombre}>`);
        if (pila.length === 0) terminado = true;
      } else {
        pila.push(nombre);
      }
      i = j;
      continue;
    }
    // Texto
    const sig = xml.indexOf('<', i);
    const fin = sig < 0 ? n : sig;
    const texto = xml.slice(i, fin);
    if (pila.length === 0) {
      if (texto.trim()) error('texto fuera del elemento raíz');
    } else {
      if (texto.includes(']]>')) error('"]]>" no permitido en texto');
      salida.push(escTextoC14n(decodificarEntidades(texto, `<${pila[pila.length - 1]}>`)));
    }
    i = fin;
  }
  if (pila.length) throw new ErrorSri(`XML inválido: falta cerrar <${pila[pila.length - 1]}>`);
  if (!raiz) throw new ErrorSri('XML inválido: no hay elemento raíz');
  return { raiz, id: idRaiz, canonico: salida.join('') };
}
