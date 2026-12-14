'use client';
import { useParams } from 'next/navigation';
import { DetalleCuenta } from '@/components/cuentas/DetalleCuenta';
import { Vacio } from '@/components/ui';

export default function Pagina() {
  const { id } = useParams<{ id: string }>();
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return <Vacio titulo="Cuenta no encontrada" />;
  return <DetalleCuenta id={n} />;
}
