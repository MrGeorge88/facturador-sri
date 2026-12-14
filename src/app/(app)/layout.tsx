'use client';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { PantallaBloqueada } from '../../components/shell/PantallaBloqueada';
import { PantallaCarga } from '../../components/shell/PantallaCarga';
import { Shell } from '../../components/shell/Shell';
import { SinAcceso } from '../../components/shell/SinAcceso';
import { rutaPermitida } from '../../lib/navegacion';
import { useSesion } from '../../lib/sesion';

/** Guardia de sesión + rol y marco de la aplicación. Las pantallas solo reemplazan su contenido. */
export default function LayoutApp({ children }: { children: ReactNode }) {
  const { cargando, usuario, estadoPerfil, rol } = useSesion();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    // Se conserva la consulta (/precios?producto=12) para volver exactamente a donde iba.
    if (!cargando && !usuario) router.replace(`/login?volver=${encodeURIComponent(pathname + window.location.search)}`);
  }, [cargando, usuario, pathname, router]);

  if (cargando || !usuario) return <PantallaCarga />;
  if (estadoPerfil !== 'ok') return <PantallaBloqueada />;
  return <Shell>{rutaPermitida(pathname, rol) ? children : <SinAcceso />}</Shell>;
}
