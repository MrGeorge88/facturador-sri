'use client';
import { Boton } from '../ui/Boton';
import { Vacio } from '../ui/Vacio';

/** Página amable cuando el rol no puede ver la pantalla. */
export function SinAcceso() {
  return (
    <Vacio
      icono="candado"
      titulo="No tiene acceso"
      texto="Esta pantalla no está disponible para su usuario. Si cree que es un error, pida al propietario que revise su rol."
      accion={<Boton href="/" variante="secundario">Ir al inicio</Boton>}
    />
  );
}
