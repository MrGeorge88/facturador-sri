import { normalizar } from './util';

/**
 * Categoría del producto. Kohinor mete ~1.060 artículos en la familia genérica "MERCADERIAS",
 * así que la categoría se deduce del NOMBRE (que es el tipo genérico: "RULIMANES",
 * "PASTILLAS DE FRENO") con un mapa de palabras clave. Se prueba en este orden: el primero
 * que aparezca gana. Si el nombre no dice nada se usa la familia de Kohinor (salvo las
 * familias genéricas) y, al final, "Otros".
 */
export const CATEGORIAS = [
  'Pastillas de freno', 'Zapatas y frenos', 'Filtros', 'Aceites y lubricantes', 'Baterías', 'Rulimanes', 'Bandas',
  'Bujías y encendido', 'Eléctrico', 'Mangueras', 'Retenedores y empaques', 'Cauchos y bujes', 'Suspensión y dirección',
  'Limpieza y plumas', 'Bombas', 'Embrague', 'Otros',
] as const;
export type Categoria = (typeof CATEGORIAS)[number];

const PALABRAS: [string, Categoria][] = [
  ['PASTILLA', 'Pastillas de freno'],
  ['ZAPATA', 'Zapatas y frenos'],
  ['FRENO', 'Zapatas y frenos'],
  ['FILTRO', 'Filtros'],
  ['ACEITE', 'Aceites y lubricantes'],
  ['GRASA', 'Aceites y lubricantes'],
  ['LIQUIDO', 'Aceites y lubricantes'],
  ['REFRIGERANTE', 'Aceites y lubricantes'],
  ['ADITIVO', 'Aceites y lubricantes'],
  ['LUBRICANTE', 'Aceites y lubricantes'],
  ['BUJIA', 'Bujías y encendido'],
  ['BOBINA', 'Bujías y encendido'],
  ['CABLES PARA BATERIA', 'Eléctrico'], // antes que BATERIA
  ['BATERIA', 'Baterías'],
  ['RULIMAN', 'Rulimanes'],
  ['RODAMIENTO', 'Rulimanes'],
  ['BANDA', 'Bandas'],
  ['CORREA', 'Bandas'],
  ['CABLE', 'Eléctrico'],
  ['FOCO', 'Eléctrico'],
  ['FUSIBLE', 'Eléctrico'],
  ['ALAMBRE', 'Eléctrico'],
  ['MANGUERA', 'Mangueras'],
  ['RETENEDOR', 'Retenedores y empaques'],
  ['EMPAQUE', 'Retenedores y empaques'],
  ['CAUCHO', 'Cauchos y bujes'],
  ['BUJE', 'Cauchos y bujes'],
  ['AMORTIGUADOR', 'Suspensión y dirección'],
  ['TERMINAL', 'Suspensión y dirección'],
  ['ROTULA', 'Suspensión y dirección'],
  ['LIMPIA', 'Limpieza y plumas'],
  ['PLUMA', 'Limpieza y plumas'],
  ['BOMBA', 'Bombas'],
  ['EMBRAGUE', 'Embrague'],
  ['DISCO', 'Embrague'],
  ['PLATO', 'Embrague'],
  // abreviaturas y tipos que Kohinor deja truncados o con otro nombre
  ['FREN', 'Zapatas y frenos'],
  ['EMBRAGU', 'Embrague'],
  ['LUNAS', 'Eléctrico'],
  ['ALTERNADOR', 'Eléctrico'],
  ['ARRANQUE', 'Eléctrico'],
  ['SILVIN', 'Eléctrico'],
  ['HALOGENO', 'Eléctrico'],
  ['EMP.', 'Retenedores y empaques'],
  ['CRUCETA', 'Suspensión y dirección'],
  ['SUSPENSION', 'Suspensión y dirección'],
  ['DIRECCION', 'Suspensión y dirección'],
];

/** Familias de Kohinor que sí dicen algo (las demás —MERCADERIAS, VARIOS— no). */
const FAMILIAS: [string, Categoria][] = [
  ['FRENO', 'Zapatas y frenos'],
  ['FILTRO', 'Filtros'],
  ['LUBRICANTE', 'Aceites y lubricantes'],
  ['BATERIA', 'Baterías'],
  ['RULIMAN', 'Rulimanes'],
  ['BANDA', 'Bandas'],
  ['ELECTRIC', 'Eléctrico'],
  ['MANGUERA', 'Mangueras'],
  ['RETENEDOR', 'Retenedores y empaques'],
  ['CAUCHO', 'Cauchos y bujes'],
  ['SUSPENSION', 'Suspensión y dirección'],
  ['EMBRAGUE', 'Embrague'],
  ['BOMBA', 'Bombas'],
];

export function categoriaDe(nombre: string, familia = ''): Categoria {
  const n = normalizar(nombre);
  for (const [k, cat] of PALABRAS) if (n.includes(k)) return cat;
  const f = normalizar(familia);
  if (f) for (const [k, cat] of FAMILIAS) if (f.includes(k)) return cat;
  return 'Otros';
}
