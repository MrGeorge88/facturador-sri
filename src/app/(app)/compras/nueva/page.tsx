'use client';
import { IngresarCompra } from '../../../../components/compras/IngresarCompra';
import { usePermiso } from '../../../../lib/sesion';

export default function Pagina() {
  const sinAcceso = usePermiso(['propietario']);
  if (sinAcceso) return sinAcceso;
  return <IngresarCompra />;
}
