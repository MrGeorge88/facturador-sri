'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { PantallaCarga } from '../components/shell/PantallaCarga';
import { inicioPara } from '../lib/navegacion';
import { useSesion } from '../lib/sesion';

/** Raíz: manda a cada rol a su pantalla (cajero → /vender, contadora → /reportes). */
export default function Raiz() {
  const { cargando, usuario, rol } = useSesion();
  const router = useRouter();
  useEffect(() => {
    if (cargando) return;
    if (!usuario) router.replace('/login');
    else router.replace(inicioPara(rol));
  }, [cargando, usuario, rol, router]);
  return <PantallaCarga />;
}
