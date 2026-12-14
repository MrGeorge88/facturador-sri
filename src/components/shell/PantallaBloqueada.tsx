'use client';
import { useState } from 'react';
import { mensajeDe } from '../../lib/datos/errores';
import { useSesion } from '../../lib/sesion';
import { Boton } from '../ui/Boton';
import { Campo } from '../ui/Campo';
import { Logo } from '../ui/Logo';
import { Tarjeta } from '../ui/Tarjeta';

/** Usuario sin perfil, desactivado o con error al leer el perfil. Incluye el flujo del primer propietario. */
export function PantallaBloqueada() {
  const { estadoPerfil, error, usuario, salir, recargarPerfil, reclamarPropietario, hayPropietario, puedeReclamar } = useSesion();
  const [nombre, setNombre] = useState('');
  const [trabajando, setTrabajando] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);

  const reclamar = async () => {
    if (nombre.trim().length < 2) { setFallo('Escriba su nombre.'); return; }
    setTrabajando(true); setFallo(null);
    try { await reclamarPropietario(nombre); }
    catch (e) { setFallo(mensajeDe(e)); }
    finally { setTrabajando(false); }
  };

  const titulo = estadoPerfil === 'error' ? 'No se pudo cargar su usuario'
    : estadoPerfil === 'inactivo' ? 'Su usuario está desactivado'
    : 'Su usuario aún no tiene acceso';
  const texto = estadoPerfil === 'error' ? (error ?? 'Revise el internet e intente de nuevo.')
    : estadoPerfil === 'inactivo' ? 'Pida al propietario que lo active para poder ingresar.'
    : 'Pida al propietario que le asigne un rol (cajero, contadora o propietario).';

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-6 px-4 py-10">
      <Logo className="self-center" />
      <Tarjeta realce="aviso" className="!p-0">
        <div role="alert" className="flex flex-col gap-3">
          <h1 className="font-display text-3xl font-extrabold uppercase leading-tight tracking-wide">{titulo}</h1>
          <p className="text-lg text-suave">{texto}</p>
          {usuario?.email ? <p className="text-base text-suave">Sesión iniciada como <strong className="text-tinta">{usuario.email}</strong></p> : null}
          <div className="mt-1 flex flex-wrap gap-3">
            {estadoPerfil === 'error' ? <Boton onClick={() => void recargarPerfil()}>Reintentar</Boton> : null}
            <Boton variante="secundario" onClick={() => void salir()}>Salir</Boton>
          </div>
        </div>
      </Tarjeta>
      {estadoPerfil === 'sin_perfil' && hayPropietario === false && !puedeReclamar ? (
        <Tarjeta titulo="Primera vez en el sistema">
          <p className="text-base text-suave" data-testid="no-es-propietario">
            El sistema todavía no tiene propietario, pero este correo no es el que se indicó al instalarlo.
            Ingrese con el correo del propietario.
          </p>
        </Tarjeta>
      ) : null}
      {estadoPerfil === 'sin_perfil' && puedeReclamar ? (
        <Tarjeta titulo="Primera vez en el sistema">
          <div className="flex flex-col gap-4">
            <p className="text-base text-suave">
              Si usted es quien está instalando el sistema, escriba su nombre y quedará como <strong className="text-tinta">propietario</strong>.
              Solo funciona una vez, con el correo indicado al instalar.
            </p>
            <Campo label="Su nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} error={fallo} autoComplete="name" />
            <Boton cargando={trabajando} onClick={() => void reclamar()}>Configurar como propietario</Boton>
          </div>
        </Tarjeta>
      ) : null}
    </main>
  );
}
