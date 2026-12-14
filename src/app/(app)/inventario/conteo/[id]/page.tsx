'use client';
import { useParams } from 'next/navigation';
import { ConteoPantalla } from '../../../../../components/inventario/ConteoPantalla';

export default function Pagina() {
  const { id } = useParams<{ id: string }>();
  return <ConteoPantalla id={Number(id)} />;
}
