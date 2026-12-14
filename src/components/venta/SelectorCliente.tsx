'use client';
// Cliente de la venta: un solo campo (nombre o cédula/RUC), alta en línea y botón de consumidor final.
import Link from 'next/link';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Boton, Buscador, Campo, cx, Dinero, useNavegacionLista, useToast } from '../ui';
import { clienteGuardar, sincronizar, useClientes } from '../../lib/datos';
import { formatearIdentificacion, limpiarIdentificacion, validarIdentificacion } from '../../lib/formato';
import { supabase } from '../../lib/supabase';
import type { Cliente } from '../../lib/tipos';
import type { ClienteSel } from './calculo';

export interface SelectorClienteApi { enfocar: () => void }

export const LIMITE_CONSUMIDOR_FINAL = 50;
export const REGLA_CONSUMIDOR_FINAL = 'Hasta $50. Una factura a consumidor final no se puede anular ni corregir después.';

export const aClienteSel = (c: Cliente): ClienteSel => ({
  id: c.id, identificacion: c.identificacion, nombre: c.nombre, telefono: c.telefono, email: c.email, direccion: c.direccion,
});

/** Aviso de cuenta abierta: se consulta una sola vez al elegir el cliente. */
export function AvisoCuenta({ clienteId }: { clienteId: number }) {
  const [saldo, setSaldo] = useState<number | null>(null);
  useEffect(() => {
    let vivo = true;
    setSaldo(null);
    supabase.from('v_cuentas').select('saldo,total,estado').eq('cliente_id', clienteId).eq('estado', 'abierta').limit(1)
      .then(({ data, error }) => {
        if (!vivo || error || !data || data.length === 0) return;
        setSaldo(Number((data[0] as { saldo?: number; total?: number }).saldo ?? (data[0] as { total?: number }).total ?? 0));
      }, () => undefined);
    return () => { vivo = false; };
  }, [clienteId]);
  if (saldo === null) return null;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 rounded-lg bg-aviso-claro px-3 py-2 text-base font-medium text-aviso-oscuro" data-testid="aviso-cuenta">
      <span>Tiene una cuenta abierta: <Dinero valor={saldo} /></span>
      <Link href="/cuentas" className="font-semibold underline underline-offset-2">Ver cuenta</Link>
    </p>
  );
}

export const SelectorCliente = forwardRef<SelectorClienteApi, {
  cliente: ClienteSel | null;
  consumidorFinal: boolean;
  totalConIva: number;
  /** Resalta el campo (falta elegir cliente). */
  falta?: boolean;
  onElegir: (c: ClienteSel) => void;
  onConsumidorFinal: () => void;
  onLimpiar: () => void;
}>(function SelectorCliente({ cliente, consumidorFinal, totalConIva, falta, onElegir, onConsumidorFinal, onLimpiar }, ref) {
  const toast = useToast();
  const clientes = useClientes();
  const [q, setQ] = useState('');
  const [abierto, setAbierto] = useState(false);
  const [creando, setCreando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [form, setForm] = useState({ nombre: '', telefono: '', email: '', direccion: '' });
  const [errorForm, setErrorForm] = useState<string | null>(null);
  const [pedirFoco, setPedirFoco] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const nombreRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);

  useImperativeHandle(ref, () => ({ enfocar: () => setPedirFoco((n) => n + 1) }), []);
  useEffect(() => { if (pedirFoco > 0) input.current?.focus(); }, [pedirFoco, cliente, consumidorFinal]);

  const resultados = useMemo(
    () => (q.trim() ? clientes.buscar(q, 8) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, clientes.version],
  );
  const digitos = q.replace(/\D/g, '');
  const soloNumeros = /^[\d\s-]+$/.test(q.trim()) && digitos.length > 0;
  const completa = soloNumeros && (digitos.length === 10 || digitos.length === 13);
  const yaExiste = completa && resultados.some((c) => limpiarIdentificacion(c.identificacion) === digitos);
  const validacion = completa ? validarIdentificacion(digitos) : null;
  const puedeCrear = Boolean(validacion?.valido) && !yaExiste;

  const elegir = (c: Cliente) => { setQ(''); setCreando(false); setAbierto(false); onElegir(aClienteSel(c)); };
  const lista = useNavegacionLista(resultados.length, (i) => elegir(resultados[i]), q);

  const abrirCrear = () => {
    setForm({ nombre: '', telefono: '', email: '', direccion: '' });
    setErrorForm(null); setCreando(true);
    setTimeout(() => nombreRef.current?.focus(), 30);
  };

  const guardarNuevo = async () => {
    const nombre = form.nombre.trim();
    if (nombre.length < 3) { setErrorForm('Escriba el nombre del cliente.'); return; }
    setGuardando(true); setErrorForm(null);
    try {
      const r = await clienteGuardar({
        identificacion: digitos, nombre,
        telefono: form.telefono.trim() || undefined, email: form.email.trim() || undefined, direccion: form.direccion.trim() || undefined,
      });
      void sincronizar();
      toast.ok(`Cliente ${nombre} guardado`);
      setQ(''); setCreando(false); setAbierto(false);
      onElegir({
        id: r.cliente_id, identificacion: digitos, nombre,
        telefono: form.telefono.trim() || null, email: form.email.trim() || null, direccion: form.direccion.trim() || null,
      });
    } catch (e) {
      setErrorForm((e as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  // ------------------------------------------------------------ ya hay cliente
  if (cliente || consumidorFinal) {
    return (
      <div data-testid="cliente-elegido">
        <div className="flex items-center gap-3 rounded-xl border-2 border-borde-fuerte bg-fondo-suave px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold uppercase tracking-wide text-suave">Cliente</p>
            {cliente ? (
              <>
                <p className="truncate text-xl font-bold leading-tight text-tinta" data-testid="cliente-nombre">{cliente.nombre}</p>
                <p className="truncate text-[0.95rem] tabular-nums text-suave">
                  {formatearIdentificacion(cliente.identificacion)}{cliente.telefono ? ` · ${cliente.telefono}` : ''}
                </p>
              </>
            ) : (
              <>
                <p className="text-xl font-bold leading-tight text-tinta" data-testid="cliente-nombre">Consumidor final</p>
                <p className={cx('text-[0.95rem]', totalConIva > LIMITE_CONSUMIDOR_FINAL ? 'font-semibold text-peligro' : 'text-suave')}>
                  {totalConIva > LIMITE_CONSUMIDOR_FINAL ? 'Ya pasa de $50: pida la cédula o el RUC.' : REGLA_CONSUMIDOR_FINAL}
                </p>
              </>
            )}
          </div>
          <Boton variante="secundario" onClick={() => { onLimpiar(); setPedirFoco((n) => n + 1); }} data-testid="cambiar-cliente">Cambiar</Boton>
        </div>
        {cliente ? <AvisoCuenta clienteId={cliente.id} /> : null}
      </div>
    );
  }

  // ------------------------------------------------------------ elegir cliente
  const cfPermitido = totalConIva <= LIMITE_CONSUMIDOR_FINAL;
  return (
    <div
      className="relative" data-testid="selector-cliente"
      onFocus={() => setAbierto(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAbierto(false); }}
    >
      <Buscador
        ref={input} valor={q} onCambio={(t) => { setQ(t); setCreando(false); }}
        placeholder="Cliente: nombre o cédula/RUC" aria-label="Cliente: nombre o cédula o RUC" data-testid="buscar-cliente"
        className={cx('rounded-xl', falta && 'ring-4 ring-aviso/60')}
        onFlecha={lista.props.onFlecha} onEnter={lista.props.onEnter}
        inputMode="text" enterKeyHint="done"
      />
      <div className="mt-2 flex items-center gap-3">
        <Boton
          variante="secundario" onClick={onConsumidorFinal} disabled={!cfPermitido} data-testid="consumidor-final" className="flex-none"
          title={cfPermitido ? undefined : 'Con este total hay que pedir la cédula o el RUC'}
        >
          Consumidor final
        </Boton>
        <p className={cx('min-w-0 flex-1 text-[0.9rem] leading-snug', cfPermitido ? 'text-suave' : 'font-semibold text-aviso-oscuro')}>
          {cfPermitido ? REGLA_CONSUMIDOR_FINAL : 'Pasa de $50: pida la cédula o el RUC del cliente.'}
        </p>
      </div>

      {abierto && q.trim() ? (
        <div className="absolute inset-x-0 top-[62px] z-20 max-h-[22rem] overflow-y-auto rounded-xl border-2 border-borde-fuerte bg-white shadow-elevada" data-testid="lista-clientes">
          {resultados.length > 0 ? (
            <ul role="listbox" aria-label="Clientes">
              {resultados.map((c, i) => (
                <li key={c.id} role="option" aria-selected={i === lista.indice}>
                  <button
                    type="button" tabIndex={-1} onClick={() => elegir(c)} onMouseMove={() => lista.indice !== i && lista.setIndice(i)}
                    data-testid="resultado-cliente"
                    className={cx('flex min-h-[60px] w-full flex-col justify-center border-l-[6px] px-3 py-2 text-left', i === lista.indice ? 'border-marca bg-marca-claro/60' : 'border-transparent hover:bg-fondo-suave')}
                  >
                    <span className="truncate text-lg font-bold text-tinta">{c.nombre}</span>
                    <span className="truncate text-[0.95rem] tabular-nums text-suave">
                      {formatearIdentificacion(c.identificacion)}{c.telefono ? ` · ${c.telefono}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {resultados.length === 0 && !creando ? (
            <div className="px-4 py-4">
              {puedeCrear ? (
                <>
                  <p className="text-lg text-tinta">No hay un cliente con {validacion?.tipo === 'ruc' ? 'ese RUC' : 'esa cédula'}.</p>
                  <Boton className="mt-3" bloque tamano="lg" icono="agregar" onClick={abrirCrear} data-testid="crear-cliente">
                    Crear cliente con {validacion?.tipo === 'ruc' ? 'este RUC' : 'esta cédula'}
                  </Boton>
                </>
              ) : soloNumeros && completa && validacion && !validacion.valido ? (
                <p className="text-lg font-medium text-peligro" role="alert">{validacion.mensaje}</p>
              ) : soloNumeros ? (
                <p className="text-lg text-suave">No hay clientes con esos números. Para crear uno, escriba la cédula (10 dígitos) o el RUC (13 dígitos) completos.</p>
              ) : (
                <p className="text-lg text-suave">No hay clientes con ese nombre. Para crear uno nuevo escriba su cédula o RUC.</p>
              )}
            </div>
          ) : null}

          {creando ? (
            <form
              className="flex flex-col gap-3 px-4 py-4" data-testid="form-cliente"
              onSubmit={(e) => { e.preventDefault(); void guardarNuevo(); }}
            >
              <p className="text-lg font-semibold text-tinta">
                Nuevo cliente · <span className="tabular-nums">{formatearIdentificacion(digitos)}</span>
              </p>
              <Campo ref={nombreRef} label="Nombre completo" requerido value={form.nombre} autoComplete="off"
                onChange={(e) => setForm({ ...form, nombre: e.target.value })} data-testid="cliente-nuevo-nombre" />
              <div className="grid gap-3 sm:grid-cols-2">
                <Campo label="Teléfono (opcional)" inputMode="tel" value={form.telefono} autoComplete="off"
                  onChange={(e) => setForm({ ...form, telefono: e.target.value })} data-testid="cliente-nuevo-telefono" />
                <Campo label="Correo (opcional)" type="email" value={form.email} autoComplete="off"
                  onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <Campo label="Dirección (opcional)" value={form.direccion} autoComplete="off"
                onChange={(e) => setForm({ ...form, direccion: e.target.value })} />
              {errorForm ? <p role="alert" className="text-base font-medium text-peligro">{errorForm}</p> : null}
              <div className="flex gap-3">
                <Boton type="submit" tamano="lg" cargando={guardando} data-testid="guardar-cliente">Guardar cliente</Boton>
                <Boton variante="secundario" tamano="lg" onClick={() => setCreando(false)} disabled={guardando}>Cancelar</Boton>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
