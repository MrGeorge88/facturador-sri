import type { ReactNode } from 'react';
import Link from 'next/link';
import { Icono } from './Icono';

/** Título de pantalla con acciones a la derecha. `<EncabezadoPagina titulo="Clientes" acciones={<Boton>Nuevo</Boton>} />` */
export function EncabezadoPagina({
  titulo, subtitulo, acciones, atras,
}: { titulo: ReactNode; subtitulo?: ReactNode; acciones?: ReactNode; atras?: { href: string; texto: string } }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        {atras ? (
          <Link href={atras.href} className="mb-1 inline-flex min-h-[44px] items-center gap-1 text-base font-semibold text-suave hover:text-tinta">
            <Icono nombre="atras" tam={20} />{atras.texto}
          </Link>
        ) : null}
        <h1 className="font-display text-3xl font-extrabold uppercase leading-none tracking-wide text-tinta sm:text-[2.5rem]">{titulo}</h1>
        {subtitulo ? <p className="mt-1.5 text-lg text-suave">{subtitulo}</p> : null}
      </div>
      {acciones ? <div className="flex flex-wrap items-center gap-2">{acciones}</div> : null}
    </div>
  );
}
