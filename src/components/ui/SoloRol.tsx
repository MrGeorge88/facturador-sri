'use client';
import type { ReactNode } from 'react';
import { useSesion } from '../../lib/sesion';
import type { Rol } from '../../lib/tipos';

/** Muestra el contenido solo a esos roles. `<SoloRol roles={['propietario']}><Boton>Anular</Boton></SoloRol>` */
export function SoloRol({ roles, children, fallback = null }: { roles: Rol[]; children: ReactNode; fallback?: ReactNode }) {
  const { rol } = useSesion();
  return <>{rol && roles.includes(rol) ? children : fallback}</>;
}
