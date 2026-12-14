'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { PantallaCarga } from '../../components/shell/PantallaCarga';
import { Boton, Campo, Icono, Logo } from '../../components/ui';
import { CLASE_CONTROL, EnvoltorioCampo, claseBorde } from '../../components/ui/Campo';
import { destinoSeguro, inicioPara } from '../../lib/navegacion';
import { useSesion } from '../../lib/sesion';
import { obtenerSupabase } from '../../lib/supabase';

function mensajeLogin(msg: string): string {
  if (/invalid login credentials/i.test(msg)) return 'Correo o contraseña incorrectos. Revise e intente de nuevo.';
  if (/email not confirmed/i.test(msg)) return 'Falta confirmar el correo de este usuario.';
  if (/rate limit|too many/i.test(msg)) return 'Demasiados intentos. Espere unos minutos e intente de nuevo.';
  if (/failed to fetch|network|load failed/i.test(msg)) return 'No hay conexión con el servidor. Revise el internet.';
  return 'No se pudo ingresar. Intente de nuevo.';
}

export default function Login() {
  const { cargando, usuario, rol, estadoPerfil, error: errorEntorno } = useSesion();
  const router = useRouter();
  const [correo, setCorreo] = useState('');
  const [clave, setClave] = useState('');
  const [ver, setVer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // Ya hay sesión: ir a donde iba o a la pantalla del rol.
  useEffect(() => {
    if (cargando || !usuario) return;
    if (estadoPerfil === 'cargando') return;
    const destino = destinoSeguro(new URLSearchParams(window.location.search).get('volver'), rol) ?? inicioPara(rol);
    router.replace(estadoPerfil === 'ok' ? destino : '/');
  }, [cargando, usuario, rol, estadoPerfil, router]);

  // Sistema recién publicado con la instalación fácil y todavía sin instalar: al asistente.
  useEffect(() => {
    let vivo = true;
    fetch('/api/instalar', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { activada?: boolean; estado?: string } | null) => {
        if (vivo && j?.activada && (j.estado === 'sin_instalar' || j.estado === 'falta_dueno')) router.replace('/instalar');
      })
      .catch(() => { /* sin red: se queda en el ingreso */ });
    return () => { vivo = false; };
  }, [router]);

  const entrar = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!correo.trim() || !clave) { setError('Escriba su correo y su contraseña.'); return; }
    setEnviando(true);
    try {
      const { error: err } = await obtenerSupabase().auth.signInWithPassword({ email: correo.trim(), password: clave });
      if (err) setError(mensajeLogin(err.message));
    } catch (ex) {
      setError(mensajeLogin((ex as Error).message));
    } finally {
      setEnviando(false);
    }
  };

  if (cargando || usuario) return <PantallaCarga texto={usuario ? 'Ingresando…' : 'Cargando…'} />;

  return (
    <main className="flex min-h-dvh flex-col">
      <div className="h-2 bg-marca" aria-hidden="true" />
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-8 px-5 py-10">
        <Logo className="self-center" altura={96} />
        <form onSubmit={entrar} noValidate className="flex flex-col gap-5 rounded-2xl border border-borde bg-white p-6 shadow-tarjeta">
          <h1 className="font-display text-3xl font-extrabold uppercase tracking-wide">Ingresar</h1>
          <Campo
            label="Correo" type="email" name="correo" autoComplete="username" inputMode="email"
            autoCapitalize="none" value={correo} onChange={(e) => setCorreo(e.target.value)} autoFocus
          />
          <EnvoltorioCampo id="clave" label="Contraseña">
            <div className="relative">
              <input
                id="clave" name="clave" type={ver ? 'text' : 'password'} autoComplete="current-password"
                value={clave} onChange={(e) => setClave(e.target.value)}
                className={`${CLASE_CONTROL} ${claseBorde(false)} pr-14`}
              />
              <button
                type="button" onClick={() => setVer((v) => !v)} aria-label={ver ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={ver}
                className="absolute right-1 top-1/2 flex h-11 w-12 -translate-y-1/2 items-center justify-center rounded-lg text-suave hover:bg-fondo-hundido hover:text-tinta"
              >
                <Icono nombre={ver ? 'ojoCerrado' : 'ojo'} />
              </button>
            </div>
          </EnvoltorioCampo>
          {error || errorEntorno ? (
            <p role="alert" className="rounded-lg border-2 border-peligro bg-peligro-claro px-4 py-3 text-base font-semibold text-peligro-oscuro">
              {error ?? errorEntorno}
            </p>
          ) : null}
          <Boton type="submit" tamano="lg" bloque cargando={enviando}>Ingresar</Boton>
        </form>
        <p className="text-center text-base text-suave">Facturador SRI · punto de venta y facturación electrónica<br /><span className="text-sm">Proyecto independiente, no afiliado al SRI.</span></p>
      </div>
    </main>
  );
}
