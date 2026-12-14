'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Boton, Confirmacion, Dinero, EncabezadoPagina, Modal, Pildora, SoloRol, Tabla, Tarjeta, Vacio, useToast, type Columna } from '@/components/ui';
import { aErrorNegocio, clienteGuardar, cuentaAbrir, mensajeDe, sincronizar, useClientes } from '@/lib/datos';
import { dinero, fechaCorta, hoyGuayaquil } from '@/lib/formato';
import { useSesion } from '@/lib/sesion';
import { supabase } from '@/lib/supabase';
import type { EstadoSri, EstadoVenta } from '@/lib/tipos';
import { FormularioCliente } from './FormularioCliente';

interface FilaVenta { id: number; numero: string; fecha: string; total: number; estado: EstadoVenta; sri_estado: EstadoSri }
interface CuentaAbierta { id: number; saldo: number; total: number; dias_abierta: number }
const TAM = 10;

export function DetalleCliente({ id }: { id: number }) {
  const router = useRouter();
  const toast = useToast();
  const { rol } = useSesion();
  const { obtener, listo } = useClientes();
  const cliente = obtener(id);
  const puedeEscribir = rol === 'propietario' || rol === 'cajero';

  const [editando, setEditando] = useState(false);
  const [desactivando, setDesactivando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [cuenta, setCuenta] = useState<CuentaAbierta | null>(null);
  const [ventas, setVentas] = useState<FilaVenta[]>([]);
  const [totalVentas, setTotalVentas] = useState(0);
  const [pagina, setPagina] = useState(0);
  const [cargandoV, setCargandoV] = useState(true);
  const [errorV, setErrorV] = useState<string | null>(null);
  const [totalAnio, setTotalAnio] = useState<number | null>(null);

  // Cuenta abierta y total del año: una vez por cliente.
  useEffect(() => {
    let vivo = true;
    (async () => {
      const anio = hoyGuayaquil().slice(0, 4);
      const [c, t] = await Promise.all([
        supabase.from('v_cuentas').select('id, saldo, total, dias_abierta').eq('cliente_id', id).eq('estado', 'abierta').maybeSingle(),
        supabase.from('ventas').select('total').eq('cliente_id', id).eq('estado', 'emitida').gte('fecha', `${anio}-01-01T00:00:00-05:00`).limit(5000),
      ]);
      if (!vivo) return;
      if (!c.error && c.data) setCuenta({ id: Number(c.data.id), saldo: Number(c.data.saldo), total: Number(c.data.total), dias_abierta: Number(c.data.dias_abierta) });
      else setCuenta(null);
      if (!t.error) setTotalAnio(((t.data ?? []) as { total: number }[]).reduce((s, v) => s + Number(v.total), 0));
    })();
    return () => { vivo = false; };
  }, [id]);

  // Últimas compras: una consulta paginada.
  const cargarVentas = useCallback(async () => {
    setCargandoV(true);
    const r = await supabase.from('ventas').select('id, numero, fecha, total, estado, sri_estado', { count: 'exact' })
      .eq('cliente_id', id).order('fecha', { ascending: false }).range(pagina * TAM, pagina * TAM + TAM - 1);
    if (r.error) setErrorV(aErrorNegocio(r.error).message);
    else {
      setErrorV(null);
      setVentas(((r.data ?? []) as FilaVenta[]).map((v) => ({ ...v, id: Number(v.id), total: Number(v.total) })));
      setTotalVentas(r.count ?? 0);
    }
    setCargandoV(false);
  }, [id, pagina]);
  useEffect(() => { void cargarVentas(); }, [cargarVentas]);

  if (!cliente) {
    if (!listo) return <Vacio icono="clientes" titulo="Cargando cliente…" />;
    return <Vacio icono="clientes" titulo="No se encontró ese cliente" accion={<Boton href="/clientes">Volver a Clientes</Boton>} />;
  }

  const cambiarActivo = async (activo: boolean) => {
    setTrabajando(true);
    try {
      await clienteGuardar({ id: cliente.id, identificacion: cliente.identificacion, nombre: cliente.nombre, activo });
      await sincronizar().catch(() => undefined);
      toast.ok(activo ? 'Cliente reactivado' : 'Cliente desactivado');
      setDesactivando(false);
    } catch (e) { toast.error(e); } finally { setTrabajando(false); }
  };

  const abrirCuenta = async () => {
    setTrabajando(true);
    try {
      const r = await cuentaAbrir(cliente.id, null);
      toast.ok('Cuenta abierta');
      router.push(`/cuentas/${r.cuenta_id}`);
    } catch (e) {
      const m = /cuenta abierta \(N\.º (\d+)\)/.exec(mensajeDe(e));
      if (m) router.push(`/cuentas/${m[1]}`); else toast.error(e);
    } finally { setTrabajando(false); }
  };

  const columnas: Columna<FilaVenta>[] = [
    { clave: 'numero', titulo: 'Factura', principal: true },
    { clave: 'fecha', titulo: 'Fecha', render: (v) => fechaCorta(v.fecha) },
    { clave: 'total', titulo: 'Total', numerica: true, render: (v) => dinero(v.total) },
    {
      clave: 'estado', titulo: 'Estado', alinear: 'der',
      render: (v) => (v.estado === 'anulada' ? <Pildora estado="neutro">Anulada</Pildora>
        : v.sri_estado === 'autorizada' ? <Pildora estado="ok">Autorizada</Pildora>
        : v.sri_estado === 'rechazada' ? <Pildora estado="peligro">Rechazada</Pildora>
        : <Pildora estado="aviso">{v.sri_estado === 'enviada' ? 'Enviada al SRI' : 'Pendiente SRI'}</Pildora>),
    },
  ];
  const paginas = Math.max(1, Math.ceil(totalVentas / TAM));
  const dato = (etiqueta: string, valor: string | null) => (
    <div><dt className="text-sm font-semibold uppercase text-suave">{etiqueta}</dt><dd className="text-lg">{valor || '—'}</dd></div>
  );

  return (
    <>
      <EncabezadoPagina
        atras={{ href: '/clientes', texto: 'Clientes' }}
        titulo={cliente.nombre}
        subtitulo={<>{cliente.identificacion}{cliente.activo === false ? ' · Inactivo' : ''}</>}
        acciones={puedeEscribir ? <Boton variante="secundario" tamano="lg" onClick={() => setEditando(true)} data-testid="editar-cliente">Editar datos</Boton> : undefined}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Tarjeta titulo="Datos" className="lg:col-span-2">
          <dl className="grid gap-4 sm:grid-cols-2" data-testid="datos-cliente">
            {dato('Cédula o RUC', cliente.identificacion)}
            {dato('Tipo', cliente.tipo_id === 'cedula' ? 'Cédula' : cliente.tipo_id === 'ruc' ? 'RUC' : cliente.tipo_id === 'pasaporte' ? 'Pasaporte' : null)}
            {dato('Teléfono', cliente.telefono)}
            {dato('Correo', cliente.email)}
            <div className="sm:col-span-2">{dato('Dirección', cliente.direccion)}</div>
          </dl>
          <SoloRol roles={['propietario']}>
            <div className="mt-4 border-t border-borde pt-4">
              {desactivando ? (
                <Confirmacion
                  peligro verbo="Desactivar cliente" cargando={trabajando} titulo={`¿Desactivar a ${cliente.nombre}?`}
                  mensaje="Ya no aparecerá al buscar clientes para vender. Sus facturas y cuentas anteriores se conservan."
                  onConfirmar={() => void cambiarActivo(false)} onCancelar={() => setDesactivando(false)}
                />
              ) : cliente.activo === false ? (
                <Boton variante="secundario" cargando={trabajando} onClick={() => void cambiarActivo(true)}>Reactivar cliente</Boton>
              ) : (
                <Boton variante="peligro" onClick={() => setDesactivando(true)} data-testid="desactivar-cliente">Desactivar cliente</Boton>
              )}
            </div>
          </SoloRol>
        </Tarjeta>

        <div className="space-y-4">
          <Tarjeta titulo="Comprado este año">
            <Dinero valor={totalAnio} grande className="text-3xl" />
            <p className="mt-1 text-base text-suave">Facturas emitidas desde el 1 de enero (sin descontar notas de crédito).</p>
          </Tarjeta>
          <Tarjeta titulo="Cuenta abierta" realce={cuenta ? (cuenta.dias_abierta > 30 ? 'peligro' : cuenta.dias_abierta > 15 ? 'aviso' : undefined) : undefined}>
            {cuenta ? (
              <div className="space-y-2" data-testid="cuenta-abierta">
                <p className="text-base text-suave">Debe</p>
                <Dinero valor={cuenta.saldo} grande className="text-3xl" />
                {rol === 'contadora'
                  ? <p className="text-base text-suave">Cuenta N.º {cuenta.id}, abierta hace {cuenta.dias_abierta} días.</p>
                  : <Link href={`/cuentas/${cuenta.id}`} className="inline-flex min-h-control items-center font-semibold text-marca underline" data-testid="ir-cuenta">Ver la cuenta N.º {cuenta.id}</Link>}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-base text-suave">No tiene cuenta abierta.</p>
                {puedeEscribir && cliente.activo !== false ? <Boton variante="secundario" cargando={trabajando} onClick={() => void abrirCuenta()}>Abrir cuenta</Boton> : null}
              </div>
            )}
          </Tarjeta>
        </div>
      </div>

      <div className="mt-4">
        <Tarjeta titulo="Últimas compras" relleno="ninguno">
          <div className="p-3 sm:p-4" data-testid="compras-cliente">
            {errorV ? <p role="alert" className="mb-3 text-base font-medium text-peligro">{errorV}</p> : null}
            <Tabla columnas={columnas} filas={ventas} idFila={(v) => v.id} cargando={cargandoV && ventas.length === 0} vacio={<Vacio icono="compras" titulo="Todavía no tiene compras" />} />
            {totalVentas > TAM ? (
              <div className="mt-3 flex items-center justify-between gap-3">
                <Boton variante="secundario" disabled={pagina === 0 || cargandoV} onClick={() => setPagina((p) => p - 1)}>Anteriores</Boton>
                <span className="text-base text-suave">Página {pagina + 1} de {paginas}</span>
                <Boton variante="secundario" disabled={pagina + 1 >= paginas || cargandoV} onClick={() => setPagina((p) => p + 1)}>Siguientes</Boton>
              </div>
            ) : null}
          </div>
        </Tarjeta>
      </div>

      <Modal abierto={editando} onCerrar={() => setEditando(false)} titulo="Editar cliente" ancho="md">
        <FormularioCliente inicial={cliente} onCancelar={() => setEditando(false)} onGuardado={() => setEditando(false)} />
      </Modal>
    </>
  );
}
