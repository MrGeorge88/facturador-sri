'use client';
// Alta y edición de un cliente. Valida en pantalla igual que la base (validarIdentificacion) y muestra
// tal cual el mensaje de la base si ella rechaza algo. Escribe solo con clienteGuardar.
import { useState, type FormEvent } from 'react';
import { Boton, Campo, useToast } from '@/components/ui';
import { clienteGuardar, mensajeDe, obtenerCliente, sincronizar } from '@/lib/datos';
import { limpiarIdentificacion, validarIdentificacion } from '@/lib/formato';
import type { Cliente } from '@/lib/tipos';
import { useSesion } from '@/lib/sesion';

export interface ClienteBasico {
  id: number;
  identificacion: string;
  nombre: string;
  telefono: string | null;
}

export function FormularioCliente({
  inicial, identInicial = '', nombreInicial = '', textoGuardar = 'Guardar cliente', onGuardado, onCancelar,
}: {
  inicial?: Cliente | null;
  identInicial?: string;
  nombreInicial?: string;
  textoGuardar?: string;
  onGuardado: (c: ClienteBasico) => void;
  onCancelar: () => void;
}) {
  const toast = useToast();
  const { rol } = useSesion();
  // Revisión H6: en un cliente existente, solo el propietario cambia lo ya cargado. El cajero completa lo vacío.
  const bloqueado = (valor: string | null | undefined) => Boolean(inicial) && rol !== 'propietario' && Boolean(valor && valor.trim());
  const ayudaBloqueo = 'Solo el propietario cambia este dato.';
  const [ident, setIdent] = useState(inicial?.identificacion ?? identInicial);
  const [nombre, setNombre] = useState(inicial?.nombre ?? nombreInicial);
  const [telefono, setTelefono] = useState(inicial?.telefono ?? '');
  const [email, setEmail] = useState(inicial?.email ?? '');
  const [direccion, setDireccion] = useState(inicial?.direccion ?? '');
  const [tocado, setTocado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [errorBase, setErrorBase] = useState<string | null>(null);

  const identLimpia = limpiarIdentificacion(ident);
  // Al editar, solo se exige cédula/RUC válidos si cambió la identificación (datos viejos pueden no cumplir).
  const cambioIdent = !inicial || identLimpia !== limpiarIdentificacion(inicial.identificacion);
  const v = validarIdentificacion(ident);
  const errIdent = tocado && cambioIdent && !v.valido ? v.mensaje : undefined;
  const errNombre = tocado && !nombre.trim() ? 'Escriba el nombre del cliente.' : undefined;
  const errEmail = tocado && email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim()) ? 'El correo no parece válido.' : undefined;

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setTocado(true);
    setErrorBase(null);
    if ((cambioIdent && !v.valido) || !nombre.trim() || (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim()))) return;
    setGuardando(true);
    try {
      const r = await clienteGuardar({
        ...(inicial ? { id: inicial.id } : {}),
        identificacion: identLimpia,
        nombre: nombre.trim(),
        telefono: telefono.trim() || null,
        email: email.trim() || null,
        direccion: direccion.trim() || null,
      });
      await sincronizar().catch(() => undefined);
      const local = obtenerCliente(r.cliente_id);
      toast.ok(inicial ? 'Cliente guardado' : `Cliente creado: ${nombre.trim()}`);
      onGuardado(local
        ? { id: local.id, identificacion: local.identificacion, nombre: local.nombre, telefono: local.telefono }
        : { id: r.cliente_id, identificacion: identLimpia, nombre: nombre.trim(), telefono: telefono.trim() || null });
    } catch (err) {
      setErrorBase(mensajeDe(err));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <form onSubmit={enviar} className="space-y-4" noValidate>
      <Campo
        label="Cédula o RUC" requerido value={ident} onChange={(e) => setIdent(e.target.value)} onBlur={() => setTocado(true)}
        inputMode="text" autoComplete="off" error={errIdent}
        ayuda={!errIdent && tocado && cambioIdent && v.valido && v.aviso ? v.aviso : 'Cédula de 10 dígitos o RUC de 13 dígitos.'}
        data-testid="cli-ident" data-foco-inicial disabled={bloqueado(inicial?.identificacion)}
      />
      <Campo label="Nombre completo o razón social" requerido value={nombre} onChange={(e) => setNombre(e.target.value)} error={errNombre} autoComplete="off" data-testid="cli-nombre"
        disabled={bloqueado(inicial?.nombre)} ayuda={bloqueado(inicial?.nombre) ? ayudaBloqueo : undefined} />
      <Campo label="Teléfono (para WhatsApp)" value={telefono} onChange={(e) => setTelefono(e.target.value)} type="tel" inputMode="tel" autoComplete="off" data-testid="cli-telefono" ayuda={bloqueado(inicial?.telefono) ? ayudaBloqueo : 'Ejemplo: 0991234567'} disabled={bloqueado(inicial?.telefono)} />
      <Campo label="Correo" value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="off" error={errEmail} data-testid="cli-email" ayuda={bloqueado(inicial?.email) ? ayudaBloqueo : 'Aquí llega la factura electrónica.'} disabled={bloqueado(inicial?.email)} />
      <Campo label="Dirección" value={direccion} onChange={(e) => setDireccion(e.target.value)} autoComplete="off" data-testid="cli-direccion" disabled={bloqueado(inicial?.direccion)} ayuda={bloqueado(inicial?.direccion) ? ayudaBloqueo : undefined} />
      {errorBase ? <p role="alert" className="rounded-lg bg-peligro-claro px-4 py-3 text-base font-medium text-peligro-oscuro">{errorBase}</p> : null}
      <div className="flex flex-wrap justify-end gap-3 pt-1">
        <Boton variante="secundario" onClick={onCancelar} disabled={guardando}>Cancelar</Boton>
        <Boton type="submit" tamano="lg" cargando={guardando}>{textoGuardar}</Boton>
      </div>
    </form>
  );
}
