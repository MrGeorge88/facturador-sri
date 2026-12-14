'use client';
import { useParams } from 'next/navigation';
import { DetalleProducto } from '../../../../components/inventario/DetalleProducto';

export default function Pagina() {
  const { id } = useParams<{ id: string }>();
  return <DetalleProducto id={Number(id)} />;
}
