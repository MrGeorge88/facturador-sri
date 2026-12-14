'use client';
// Asistente de primera instalación (docs/INSTALACION-FACIL.md). Fuera del grupo (app): no pide sesión.
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Boton, Campo, Cargando, Casilla, Logo, Tarjeta } from '../../components/ui';

type Estado = 'instalado' | 'falta_dueno' | 'sin_instalar' | 'desconocido';
type Respuesta = { activada: boolean; estado: Estado };

export default function Instalar() {
  const router = useRouter();
  const [info, setInfo] = useState<Respuesta | null>(null);
  const [fallaLectura, setFallaLectura] = useState(false);
  const [clave, setClave] = useState('');
  const [correo, setCorreo] = useState('');
  const [nombre, setNombre] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [ver, setVer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState(false);

  useEffect(() => {
    let vivo = true;
    fetch('/api/instalar', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Respuesta) => { if (vivo) setInfo(j); })
      .catch(() => { if (vivo) setFallaLectura(true); });
    return () => { vivo = false; };
  }, []);

  // Ya instalado: a ingresar.
  useEffect(() => {
    if (info?.estado !== 'instalado' || listo) return;
    const t = setTimeout(() => router.replace('/login'), 2500);
    return () => clearTimeout(t);
  }, [info, listo, router]);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!clave.trim()) { setError('Escriba la clave de instalación.'); return; }
    if (!correo.trim()) { setError('Escriba el correo del dueño.'); return; }
    if (nombre.trim().length < 2) { setError('Escriba el nombre del dueño.'); return; }
    if (contrasena.length < 8) { setError('La contraseña debe tener al menos 8 caracteres.'); return; }
    setEnviando(true);
    try {
      const r = await fetch('/api/instalar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clave, correo, nombre, contrasena }),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (r.ok && j.ok) { setListo(true); setContrasena(''); setClave(''); return; }
      if (r.status === 409) { setInfo({ activada: true, estado: 'instalado' }); return; }
      setError(j.error ?? 'No se pudo instalar. Intente de nuevo.');
    } catch {
      setError('No hay conexión con el servidor. Revise el internet e intente de nuevo.');
    } finally {
      setEnviando(false);
    }
  };

  let contenido;
  if (listo) {
    contenido = (
      <Tarjeta titulo="Sistema instalado" realce="ok">
        <div className="flex flex-col gap-4">
          <p className="text-lg">
            Listo. Usted quedó como <strong>propietario</strong>. Ingrese con el correo <strong>{correo.trim().toLowerCase()}</strong> y
            la contraseña que acaba de escribir.
          </p>
          <p className="text-base text-suave">
            Siguiente paso: en Ajustes, escriba los datos del negocio y suba su firma electrónica. Haga las primeras
            facturas en el ambiente de pruebas del SRI.
          </p>
          <Boton href="/login" tamano="xl" bloque>Ir a ingresar</Boton>
        </div>
      </Tarjeta>
    );
  } else if (fallaLectura) {
    contenido = (
      <Tarjeta titulo="No se pudo revisar el sistema" realce="aviso">
        <div className="flex flex-col gap-4">
          <p className="text-lg">Revise el internet y vuelva a cargar esta página.</p>
          <Boton tamano="lg" onClick={() => window.location.reload()}>Volver a cargar</Boton>
        </div>
      </Tarjeta>
    );
  } else if (!info) {
    contenido = <Cargando texto="Revisando el sistema…" />;
  } else if (info.estado === 'instalado') {
    contenido = (
      <Tarjeta titulo="El sistema ya está instalado">
        <div className="flex flex-col gap-4">
          <p className="text-lg">Ingrese con su correo y su contraseña.</p>
          <Boton href="/login" tamano="xl" bloque>Ir a ingresar</Boton>
        </div>
      </Tarjeta>
    );
  } else if (!info.activada) {
    contenido = (
      <Tarjeta titulo="Instalación fácil no activada" realce="aviso">
        <p className="text-lg">
          Este servidor no tiene la clave de instalación (variable <code>CLAVE_INSTALACION</code>). La persona que lo instala
          debe seguir la guía manual: <code>docs/PUESTA-EN-MARCHA.md</code>.
        </p>
      </Tarjeta>
    );
  } else {
    contenido = (
      <form onSubmit={enviar} noValidate className="flex flex-col gap-5 rounded-2xl border border-borde bg-white p-6 shadow-tarjeta">
        <h1 className="font-display text-3xl font-extrabold uppercase tracking-wide">Instalar el sistema</h1>
        <p className="text-lg text-suave">
          {info.estado === 'falta_dueno'
            ? 'La base de datos ya está lista; falta crear al dueño. Use el mismo correo de la primera vez.'
            : 'Se hace una sola vez. Al terminar, usted queda como dueño (propietario) del sistema.'}
        </p>
        <Campo
          label="Clave de instalación" type={ver ? 'text' : 'password'} name="clave" autoComplete="off"
          autoCapitalize="none" value={clave} onChange={(e) => setClave(e.target.value)} autoFocus
          ayuda="La palabra o frase secreta que escribió en Vercel al publicar."
        />
        <Campo
          label="Correo del dueño" type="email" name="correo" autoComplete="username" inputMode="email"
          autoCapitalize="none" value={correo} onChange={(e) => setCorreo(e.target.value)}
          ayuda="Con este correo va a ingresar al sistema."
        />
        <Campo
          label="Nombre del dueño" name="nombre" autoComplete="name" value={nombre} onChange={(e) => setNombre(e.target.value)}
        />
        <Campo
          label="Contraseña" type={ver ? 'text' : 'password'} name="contrasena" autoComplete="new-password"
          value={contrasena} onChange={(e) => setContrasena(e.target.value)}
          ayuda="Mínimo 8 caracteres. Guárdela: con ella va a ingresar."
        />
        <Casilla marcada={ver} onCambio={setVer} etiqueta="Mostrar lo que escribo" />
        {error ? (
          <p role="alert" className="rounded-lg border-2 border-peligro bg-peligro-claro px-4 py-3 text-base font-semibold text-peligro-oscuro">
            {error}
          </p>
        ) : null}
        <Boton type="submit" tamano="xl" bloque cargando={enviando}>Instalar</Boton>
        {enviando ? <p className="text-center text-base text-suave">Esto puede tardar hasta un minuto. No cierre esta pantalla.</p> : null}
      </form>
    );
  }

  return (
    <main className="flex min-h-dvh flex-col">
      <div className="h-2 bg-marca" aria-hidden="true" />
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-8 px-5 py-10">
        <Logo className="self-center" altura={96} />
        {contenido}
        <p className="text-center text-base text-suave">Facturador SRI · punto de venta y facturación electrónica<br /><span className="text-sm">Proyecto independiente, no afiliado al SRI.</span></p>
      </div>
    </main>
  );
}
