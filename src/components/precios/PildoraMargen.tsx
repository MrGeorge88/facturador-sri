import { porcentaje } from '../../lib/formato';
import { Pildora } from '../ui';

/** Margen con color y texto: rojo < 20 %, ámbar 20–30 %, verde ≥ 30 %. */
export function PildoraMargen({ valor, prefijo = '' }: { valor: number | null | undefined; prefijo?: string }) {
  if (valor === null || valor === undefined || !Number.isFinite(valor)) return <Pildora estado="neutro">{prefijo}sin margen</Pildora>;
  const estado = valor < 20 ? 'peligro' : valor < 30 ? 'aviso' : 'ok';
  return <Pildora estado={estado}>{prefijo}{porcentaje(valor)}</Pildora>;
}

export const claseMargen = (m: number | null | undefined) =>
  m === null || m === undefined ? 'text-suave' : m < 20 ? 'text-peligro' : m < 30 ? 'text-aviso-oscuro' : 'text-ok-oscuro';
