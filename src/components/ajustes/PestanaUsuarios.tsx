'use client';
import { useCallback, useEffect, useState } from 'react';
import { Boton, Campo, Cargando, Confirmacion, Pildora, Selector, Tabla, Tarjeta, useToast, type Columna } from '@/components/ui';
import { etiquetaRol, hace } from '@/lib/formato';
import type { Rol } from '@/lib/tipos';
import { llamarApi } from './api';

interface Usuario {
  id: string; nombre: string; rol: Rol; activo: boolean; email: string | null; ultimo_ingreso: string | null; es_usted: boolean;
}

const ROLES: { valor: Rol; etiqueta: string; que: string }[] = [
  { valor: 'cajero', etiqueta: 'Cajero', que: 'Vende, abre y cobra cuentas, atiende clientes y cuenta inventario. No ve costos ni cambia precios.' },
  { valor: 'contadora', etiqueta: 'Contadora', que: 'Solo mira: ventas, compras, costos y reportes. No puede cambiar nada.' },
  { valor: 'propietario', etiqueta: 'Propietario', que: 'Todo: precios, compras, anulaciones, usuarios y ajustes.' },
];

type Accion =
  | { tipo: 'desactivar' | 'reactivar'; u: Usuario }
  | { tipo: 'rol'; u: Usuario; rol: Rol }
  | { tipo: 'clave'; u: Usuario };

export function PestanaUsuarios() {
  const toast = useToast();
  const [lista, setLista] = useState<Usuario[] | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [accion, setAccion] = useState<Accion | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const [claveNueva, setClaveNueva] = useState('');
  // alta
  const [creando, setCreando] = useState(false);
  const [nuevo, setNuevo] = useState({ nombre: '', email: '', rol: 'cajero' as Rol, clave: '' });
  const [verClave, setVerClave] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await llamarApi<{ usuarios: Usuario[] }>('/api/usuarios');
      setLista(r.usuarios);
      setErrorCarga(null);
    } catch (e) { setErrorCarga(e instanceof Error ? e.message : 'No se pudo cargar.'); }
  }, []);
  useEffect(() => { void cargar(); }, [cargar]);

  const ejecutar = async (cuerpo: Record<string, unknown>, ok: string) => {
    setTrabajando(true);
    try {
      await llamarApi('/api/usuarios', { metodo: 'PATCH', cuerpo });
      toast.ok(ok);
      setAccion(null);
      setClaveNueva('');
      await cargar();
    } catch (e) { toast.error(e instanceof Error ? e.message : e); } finally { setTrabajando(false); }
  };

  const crear = async () => {
    setTrabajando(true);
    try {
      await llamarApi('/api/usuarios', { metodo: 'POST', cuerpo: nuevo });
      toast.ok(`Usuario ${nuevo.nombre} creado. Entréguele su correo y su clave inicial.`);
      setNuevo({ nombre: '', email: '', rol: 'cajero', clave: '' });
      setCreando(false);
      await cargar();
    } catch (e) { toast.error(e instanceof Error ? e.message : e); } finally { setTrabajando(false); }
  };

  const columnas: Columna<Usuario>[] = [
    { clave: 'nombre', titulo: 'Nombre', principal: true, render: (u) => <span className="font-semibold">{u.nombre}{u.es_usted ? ' (usted)' : ''}</span> },
    { clave: 'email', titulo: 'Correo', render: (u) => u.email ?? '—' },
    { clave: 'rol', titulo: 'Rol', render: (u) => <span>{etiquetaRol(u.rol)}</span> },
    { clave: 'activo', titulo: 'Estado', render: (u) => <Pildora estado={u.activo ? 'ok' : 'peligro'}>{u.activo ? 'Activo' : 'Desactivado'}</Pildora> },
    { clave: 'ingreso', titulo: 'Último ingreso', ocultarMovil: true, render: (u) => (u.ultimo_ingreso ? hace(u.ultimo_ingreso) : 'Nunca') },
    {
      clave: 'acc', titulo: 'Acciones', render: (u) => (
        <div className="flex flex-wrap gap-2">
          {!u.es_usted && (
            <Selector aria-label={`Rol de ${u.nombre}`} opciones={ROLES.map((r) => ({ valor: r.valor, etiqueta: r.etiqueta }))} valor={u.rol}
              onCambio={(rol) => rol !== u.rol && setAccion({ tipo: 'rol', u, rol })} claseContenedor="w-40" />
          )}
          <Boton variante="secundario" onClick={() => { setClaveNueva(''); setAccion({ tipo: 'clave', u }); }}>Nueva clave</Boton>
          {!u.es_usted && (u.activo
            ? <Boton variante="peligro" onClick={() => setAccion({ tipo: 'desactivar', u })}>Desactivar</Boton>
            : <Boton variante="secundario" onClick={() => setAccion({ tipo: 'reactivar', u })}>Reactivar</Boton>)}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <Tarjeta titulo="Quién puede qué">
        <ul className="grid gap-2 md:grid-cols-3">
          {[...ROLES].reverse().map((r) => (
            <li key={r.valor} className="rounded-lg bg-fondo-suave p-3">
              <p className="font-semibold text-tinta">{r.etiqueta}</p>
              <p className="text-[0.95rem] text-suave">{r.que}</p>
            </li>
          ))}
        </ul>
      </Tarjeta>

      {accion && (
        <div>
          {accion.tipo === 'desactivar' && (
            <Confirmacion peligro verbo="Desactivar usuario" titulo={`¿Desactivar a ${accion.u.nombre}?`} cargando={trabajando}
              mensaje="No podrá ingresar al sistema ni seguir con la sesión abierta. Sus ventas y registros se conservan. Puede reactivarlo cuando quiera."
              onConfirmar={() => ejecutar({ id: accion.u.id, activo: false }, `${accion.u.nombre} fue desactivado.`)} onCancelar={() => setAccion(null)} />
          )}
          {accion.tipo === 'reactivar' && (
            <Confirmacion verbo="Reactivar usuario" titulo={`¿Reactivar a ${accion.u.nombre}?`} cargando={trabajando}
              mensaje="Podrá volver a ingresar con su clave."
              onConfirmar={() => ejecutar({ id: accion.u.id, activo: true }, `${accion.u.nombre} fue reactivado.`)} onCancelar={() => setAccion(null)} />
          )}
          {accion.tipo === 'rol' && (
            <Confirmacion verbo="Cambiar rol" titulo={`¿Cambiar a ${accion.u.nombre} de ${etiquetaRol(accion.u.rol)} a ${etiquetaRol(accion.rol)}?`} cargando={trabajando}
              mensaje={ROLES.find((r) => r.valor === accion.rol)?.que}
              onConfirmar={() => ejecutar({ id: accion.u.id, rol: accion.rol }, 'Rol cambiado.')} onCancelar={() => setAccion(null)} />
          )}
          {accion.tipo === 'clave' && (
            <div className="rounded-xl border-2 border-aviso bg-aviso-claro/50 p-4">
              <p className="mb-2 font-display text-xl font-bold uppercase tracking-wide">Nueva clave para {accion.u.nombre}</p>
              <Campo label="Clave nueva" type={verClave ? 'text' : 'password'} autoComplete="new-password" value={claveNueva} onChange={(e) => setClaveNueva(e.target.value)}
                ayuda="Mínimo 8 caracteres. Entréguesela a la persona; la clave anterior deja de servir." claseContenedor="max-w-md" />
              <div className="mt-3 flex flex-wrap gap-3">
                <Boton cargando={trabajando} disabled={claveNueva.length < 8} onClick={() => ejecutar({ id: accion.u.id, clave: claveNueva }, 'Clave cambiada.')}>Cambiar clave</Boton>
                <Boton variante="fantasma" onClick={() => setVerClave((v) => !v)}>{verClave ? 'Ocultar clave' : 'Ver clave'}</Boton>
                <Boton variante="secundario" onClick={() => setAccion(null)}>No, volver</Boton>
              </div>
            </div>
          )}
        </div>
      )}

      <Tarjeta titulo="Usuarios" acciones={!creando && <Boton icono="agregar" onClick={() => setCreando(true)}>Nuevo usuario</Boton>}>
        {creando && (
          <div className="mb-5 rounded-xl border border-borde bg-fondo-suave p-4" role="group" aria-label="Nuevo usuario">
            <div className="grid gap-4 md:grid-cols-2">
              <Campo label="Nombre" requerido value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} />
              <Campo label="Correo" requerido type="email" autoComplete="off" value={nuevo.email} onChange={(e) => setNuevo({ ...nuevo, email: e.target.value })} />
              <Selector label="Rol" opciones={ROLES.map((r) => ({ valor: r.valor, etiqueta: r.etiqueta }))} valor={nuevo.rol} onCambio={(rol) => setNuevo({ ...nuevo, rol })}
                ayuda={ROLES.find((r) => r.valor === nuevo.rol)?.que} />
              <Campo label="Clave inicial" requerido type={verClave ? 'text' : 'password'} autoComplete="new-password" value={nuevo.clave} onChange={(e) => setNuevo({ ...nuevo, clave: e.target.value })}
                ayuda="Mínimo 8 caracteres. La persona podrá usarla para ingresar." />
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <Boton cargando={trabajando} disabled={!nuevo.nombre.trim() || !nuevo.email.trim() || nuevo.clave.length < 8} onClick={crear}>Crear usuario</Boton>
              <Boton variante="fantasma" onClick={() => setVerClave((v) => !v)}>{verClave ? 'Ocultar clave' : 'Ver clave'}</Boton>
              <Boton variante="secundario" onClick={() => setCreando(false)}>Cancelar</Boton>
            </div>
          </div>
        )}
        {errorCarga ? (
          <div className="rounded-lg bg-peligro-claro p-4 text-peligro-oscuro" role="alert">{errorCarga} <Boton variante="secundario" onClick={cargar}>Reintentar</Boton></div>
        ) : !lista ? <Cargando texto="Cargando usuarios…" /> : (
          <Tabla columnas={columnas} filas={lista} idFila={(u) => u.id} />
        )}
      </Tarjeta>
    </div>
  );
}
