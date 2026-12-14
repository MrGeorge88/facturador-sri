'use client';
import { Hub } from '../../../components/reportes/Hub';
import { usePermiso } from '../../../lib/sesion';

export default function Pagina() {
  const sinAcceso = usePermiso(['propietario', 'contadora']);
  if (sinAcceso) return sinAcceso;
  return <Hub />;
}
