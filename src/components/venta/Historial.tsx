'use client';
// Ventas: lista paginada (25 por página, una consulta por página) con filtro de fechas y búsqueda.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Boton, Buscador, Campo, Chips, Dinero, EncabezadoPagina, Pildora, Tabla, Vacio, type Columna } from '../ui';
import { fechaHora, hora, hoyGuayaquil, inicioMes } from '../../lib/formato';
import { supabase } from '../../lib/supabase';
import { aErrorNegocio } from '../../lib/datos';
import type { EstadoSri, PagoVenta } from '../../lib/tipos';
import { DetalleVenta } from './DetalleVenta';
import { PildoraSri } from './PildoraSri';
import { ETIQUETA_METODO } from './Ticket';

const POR_PAGINA = 25;

interface Fila {
  id: number; numero: string; fecha: string; cliente_nombre: string | null; cliente_identificacion: string | null;
  total: number; pagos: PagoVenta[] | null; sri_estado: EstadoSri; sri_ambiente?: number | null; estado: 'emitida' | 'anulada';
}

function sumarDias(fecha: string, dias: number): string {
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(Date.UTC(a, m - 1, d + dias));
  return f.toISOString().slice(0, 10);
}

type Rango = 'hoy' | 'ayer' | 'semana' | 'mes' | 'otro';

export function Historial() {
  const hoy = hoyGuayaquil();
  const [desde, setDesde] = useState(hoy);
  const [hasta, setHasta] = useState(hoy);
  const [rango, setRango] = useState<Rango>('hoy');
  const [texto, setTexto] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [pagina, setPagina] = useState(0);
  const [filas, setFilas] = useState<Fila[]>([]);
  const [total, setTotal] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [abierta, setAbierta] = useState<number | null>(null);
  const pedido = useRef(0);

  const elegirRango = (r: Rango) => {
    const h = hoyGuayaquil();
    setRango(r); setPagina(0);
    if (r === 'hoy') { setDesde(h); setHasta(h); }
    else if (r === 'ayer') { const a = sumarDias(h, -1); setDesde(a); setHasta(a); }
    else if (r === 'semana') { setDesde(sumarDias(h, -6)); setHasta(h); }
    else if (r === 'mes') { setDesde(inicioMes()); setHasta(h); }
  };

  const cargar = useCallback(async () => {
    const mio = ++pedido.current;
    setCargando(true); setError(null);
    let q = supabase
      .from('ventas')
      .select('id,numero,fecha,cliente_nombre,cliente_identificacion,total,pagos,sri_estado,sri_ambiente,estado', { count: 'exact' })
      .gte('fecha', `${desde}T00:00:00-05:00`)
      .lt('fecha', `${sumarDias(hasta, 1)}T00:00:00-05:00`)
      .order('fecha', { ascending: false })
      .order('id', { ascending: false })
      .range(pagina * POR_PAGINA, pagina * POR_PAGINA + POR_PAGINA - 1);
    const t = busqueda.replace(/[,()%*\\"]/g, ' ').trim();
    if (t) q = q.or(`numero.ilike.%${t}%,cliente_nombre.ilike.%${t}%,cliente_identificacion.ilike.%${t}%`);
    const { data, error: e, count } = await q;
    if (mio !== pedido.current) return;
    if (e) { setError(aErrorNegocio(e).message); setFilas([]); setTotal(0); }
    else { setFilas((data ?? []) as Fila[]); setTotal(count ?? 0); }
    setCargando(false);
  }, [desde, hasta, busqueda, pagina]);

  useEffect(() => { void cargar(); }, [cargar, recarga]);

  const buscar = () => { setPagina(0); setBusqueda(texto); };
  const unDia = desde === hasta;
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));

  const columnas: Columna<Fila>[] = [
    { clave: 'numero', titulo: 'Número', principal: true, render: (f) => <span className="font-bold tabular-nums">{f.numero}</span> },
    { clave: 'hora', titulo: unDia ? 'Hora' : 'Fecha', render: (f) => <span className="tabular-nums">{unDia ? hora(f.fecha) : fechaHora(f.fecha)}</span> },
    { clave: 'cliente', titulo: 'Cliente', render: (f) => <span className="line-clamp-2">{f.cliente_nombre || 'CONSUMIDOR FINAL'}</span> },
    { clave: 'total', titulo: 'Total', numerica: true, render: (f) => <Dinero valor={f.total} /> },
    { clave: 'pago', titulo: 'Pago', render: (f) => (f.pagos ?? []).map((p) => ETIQUETA_METODO[p.metodo] ?? p.metodo).join(' + ') || '—' },
    { clave: 'sri', titulo: 'SRI', render: (f) => <PildoraSri estado={f.sri_estado} ambiente={f.sri_ambiente} /> },
    { clave: 'estado', titulo: 'Estado', render: (f) => (f.estado === 'anulada' ? <Pildora estado="peligro">Anulada</Pildora> : <Pildora estado="neutro">Emitida</Pildora>) },
  ];

  return (
    <>
      <EncabezadoPagina titulo="Ventas" subtitulo="Facturas emitidas. Toque una para verla, imprimirla o corregirla." atras={{ href: '/vender', texto: 'Volver a Vender' }} />

      <div className="mb-4 flex flex-col gap-3">
        <Chips
          etiqueta="Período" valor={rango} onCambio={elegirRango}
          opciones={[
            { valor: 'hoy', etiqueta: 'Hoy' }, { valor: 'ayer', etiqueta: 'Ayer' },
            { valor: 'semana', etiqueta: 'Últimos 7 días' }, { valor: 'mes', etiqueta: 'Este mes' },
          ]}
        />
        <div className="flex flex-wrap items-end gap-3">
          <Campo label="Desde" type="date" value={desde} max={hasta} claseContenedor="w-44"
            onChange={(e) => { if (e.target.value) { setDesde(e.target.value); setRango('otro'); setPagina(0); } }} data-testid="desde" />
          <Campo label="Hasta" type="date" value={hasta} min={desde} max={hoy} claseContenedor="w-44"
            onChange={(e) => { if (e.target.value) { setHasta(e.target.value); setRango('otro'); setPagina(0); } }} data-testid="hasta" />
          <form className="flex min-w-[16rem] flex-1 items-end gap-2" onSubmit={(e) => { e.preventDefault(); buscar(); }} role="search">
            <Buscador valor={texto} onCambio={(t) => { setTexto(t); if (!t) { setBusqueda(''); setPagina(0); } }} placeholder="Número o cliente" className="flex-1" aria-label="Buscar venta por número o cliente" data-testid="buscar-venta" />
            <Boton type="submit" tamano="lg" data-testid="buscar-venta-boton">Buscar</Boton>
          </form>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border-2 border-peligro bg-peligro-claro/50 p-4" role="alert">
          <p className="text-lg font-semibold">No se pudo cargar la lista.</p>
          <p className="text-base">{error}</p>
          <Boton className="mt-3" variante="secundario" onClick={() => setRecarga((n) => n + 1)}>Reintentar</Boton>
        </div>
      ) : (
        <Tabla
          columnas={columnas} filas={filas} idFila={(f) => f.id} cargando={cargando && filas.length === 0}
          onFila={(f) => setAbierta(f.id)} filaResaltada={(f) => f.estado === 'anulada'}
          vacio={(
            <Vacio
              icono="vender" titulo="No hay ventas"
              texto={busqueda ? 'No encontramos ventas con esa búsqueda en esas fechas.' : unDia && desde === hoy ? 'Todavía no se ha vendido nada hoy.' : 'No hay ventas en esas fechas.'}
              accion={<Boton href="/vender">Ir a Vender</Boton>}
            />
          )}
        />
      )}

      {total > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3" data-testid="paginacion">
          <p className="text-base text-suave">
            Mostrando {pagina * POR_PAGINA + 1}–{Math.min(total, pagina * POR_PAGINA + filas.length)} de {total}
          </p>
          <div className="flex items-center gap-2">
            <Boton variante="secundario" disabled={pagina === 0 || cargando} onClick={() => setPagina((p) => p - 1)}>Anterior</Boton>
            <span className="px-2 text-base tabular-nums text-suave">Página {pagina + 1} de {paginas}</span>
            <Boton variante="secundario" disabled={pagina + 1 >= paginas || cargando} onClick={() => setPagina((p) => p + 1)}>Siguiente</Boton>
          </div>
        </div>
      ) : null}

      {abierta !== null ? (
        <DetalleVenta id={abierta} onCerrar={() => setAbierta(null)} onCambio={() => setRecarga((n) => n + 1)} />
      ) : null}
    </>
  );
}
