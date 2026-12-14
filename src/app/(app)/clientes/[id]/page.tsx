'use client';
import { useParams } from 'next/navigation';
import { DetalleCliente } from '@/components/clientes/DetalleCliente';
import { Vacio } from '@/components/ui';

export default function Pagina() {
  const { id } = useParams<{ id: string }>();
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return <Vacio titulo="Cliente no encontrado" />;
  return <DetalleCliente id={n} />;
}
