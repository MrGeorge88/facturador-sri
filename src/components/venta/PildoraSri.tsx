import { Pildora } from '../ui';
import { estadoSri } from '../../lib/sriEstado';
import type { EstadoSri } from '../../lib/tipos';

/** Estado SRI con el mismo color y texto en todas las pantallas (ver `lib/sriEstado`). */
export function PildoraSri({ estado, ambiente, largo = false }: { estado: EstadoSri | string; ambiente?: number | null; largo?: boolean }) {
  const e = estadoSri(estado, ambiente);
  return <Pildora estado={e.tono}>{largo ? e.largo : e.corto}</Pildora>;
}
