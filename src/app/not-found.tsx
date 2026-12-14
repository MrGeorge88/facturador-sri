import { Boton, Vacio } from '../components/ui';

export default function NoEncontrada() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl items-center px-4">
      <Vacio icono="alerta" titulo="Página no encontrada" texto="La dirección no existe o fue movida." accion={<Boton href="/">Ir al inicio</Boton>} />
    </main>
  );
}
