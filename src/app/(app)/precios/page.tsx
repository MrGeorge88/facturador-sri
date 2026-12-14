'use client';
import { Suspense } from 'react';
import { PreciosPantalla } from '../../../components/precios/PreciosPantalla';
import { Cargando } from '../../../components/ui';
import { usePermiso } from '../../../lib/sesion';

export default function Pagina() {
  const sinAcceso = usePermiso(['propietario']);
  if (sinAcceso) return sinAcceso;
  return (
    <Suspense fallback={<Cargando />}>
      <PreciosPantalla />
    </Suspense>
  );
}
