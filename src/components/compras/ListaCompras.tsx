'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dinero, fechaCorta, hoyGuayaquil } from '../../lib/formato';
import { aErrorNegocio } from '../../lib/datos';
import { supabase } from '../../lib/supabase';
import type { OrigenCompra } from '../../lib/tipos';
import { Boton, Buscador, EncabezadoPagina, Pildora, Selector, SoloRol, Tabla, Vacio, type Columna } from '../ui';
import { DetalleCompra } from './DetalleCompra';

const POR_PAGINA = 25;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export interface FilaCompra {
  id: number; fecha: string; numero_factura: string | null; clave_acceso: string | null; origen: OrigenCompra;
  subtotal: number; iva: number; total: number; proveedores: { nombre: string; ruc: string | null } | null;
}

const ORIGEN: Record<string, string> = { manual: 'A mano', xml: 'XML', sri: 'SRI', kohinor: 'Historial Kohinor' };

function opcionesMes() {
  const hoy = hoyGuayaquil();
  let a = Number(hoy.slice(0, 4));
  let m = Number(hoy.slice(5, 7));
  const r = [{ valor: '', etiqueta: 'Todos los meses' }];
  for (let k = 0; k < 24; k++) {
    r.push({ valor: `${a}-${String(m).padStart(2, '0')}`, etiqueta: `${MESES[m - 1]} ${a}` });
    m -= 1;
    if (m === 0) { m = 12; a -= 1; }
  }
  return r;
}

/** Aplica búsqueda y mes. La búsqueda mira número de factura y nombre del proveedor. */
function filtrar<T extends { or: (f: string) => T; gte: (c: string, v: string) => T; lt: (c: string, v: string) => T }>(q: T, orBusqueda: string, mes: string): T {
  let r = q;
  if (orBusqueda) r = r.or(orBusqueda);
  if (mes) {
    const [a, m] = mes.split('-').map(Number);
    const sig = m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
    r = r.gte('fecha', `${mes}-01`).lt('fecha', sig);
  }
  return r;
}

export function ListaCompras() {
  const [texto, setTexto] = useState('');
  const [busca, setBusca] = useState('');
  // Filtro "o" ya resuelto (número de factura o proveedores cuyo nombre coincide); '' = sin búsqueda.
  const [orBusqueda, setOrBusqueda] = useState('');
  const [listoBusqueda, setListoBusqueda] = useState(true);
  const [mes, setMes] = useState('');
  const [pagina, setPagina] = useState(0);
  const [filas, setFilas] = useState<FilaCompra[]>([]);
  const [totales, setTotales] = useState<{ n: number; subtotal: number; iva: number; total: number } | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [abierta, setAbierta] = useState<FilaCompra | null>(null);
  const meses = useMemo(opcionesMes, []);
  const espera = useRef<ReturnType<typeof setTimeout>>();

  // La búsqueda se aplica al dejar de escribir (sin consulta por tecla).
  useEffect(() => {
    clearTimeout(espera.current);
    espera.current = setTimeout(() => { setBusca(texto); setPagina(0); }, 450);
    return () => clearTimeout(espera.current);
  }, [texto]);

  // Se buscan primero los proveedores por nombre (una consulta) y se arma el filtro sobre compras.
  useEffect(() => {
    const t = busca.trim().replace(/[,()*%]/g, ' ');
    if (!t) { setOrBusqueda(''); setListoBusqueda(true); return; }
    let vivo = true;
    setListoBusqueda(false);
    (async () => {
      const { data } = await supabase.from('proveedores').select('id').ilike('nombre', `%${t}%`).limit(200);
      if (!vivo) return;
      const ids = ((data ?? []) as { id: number }[]).map((x) => x.id);
      setOrBusqueda(`numero_factura.ilike.*${t}*${ids.length ? `,proveedor_id.in.(${ids.join(',')})` : ''}`);
      setListoBusqueda(true);
    })();
    return () => { vivo = false; };
  }, [busca]);

  // Totales del período: una consulta liviana cuando cambia el filtro.
  useEffect(() => {
    if (!listoBusqueda) return;
    let vivo = true;
    (async () => {
      const q = filtrar(supabase.from('compras').select('subtotal,iva,total').limit(5000), orBusqueda, mes);
      const { data, error: e } = await q;
      if (!vivo) return;
      if (e) { setError(aErrorNegocio(e).message); return; }
      const f = (data ?? []) as unknown as { subtotal: number; iva: number; total: number }[];
      setTotales({ n: f.length, subtotal: f.reduce((s, x) => s + Number(x.subtotal), 0), iva: f.reduce((s, x) => s + Number(x.iva), 0), total: f.reduce((s, x) => s + Number(x.total), 0) });
    })();
    return () => { vivo = false; };
  }, [orBusqueda, listoBusqueda, mes]);

  const cargar = useCallback(async () => {
    if (!listoBusqueda) return;
    setCargando(true); setError(null);
    const q = filtrar(
      supabase.from('compras')
        .select('id,fecha,numero_factura,clave_acceso,origen,subtotal,iva,total,proveedores!inner(nombre,ruc)')
        .order('fecha', { ascending: false }).order('id', { ascending: false })
        .range(pagina * POR_PAGINA, pagina * POR_PAGINA + POR_PAGINA - 1),
      orBusqueda, mes,
    );
    const { data, error: e } = await q;
    if (e) { setError(aErrorNegocio(e).message); setFilas([]); } else setFilas((data ?? []) as unknown as FilaCompra[]);
    setCargando(false);
  }, [orBusqueda, listoBusqueda, mes, pagina]);
  useEffect(() => { void cargar(); }, [cargar]);

  const paginas = totales ? Math.max(1, Math.ceil(totales.n / POR_PAGINA)) : 1;
  const columnas: Columna<FilaCompra>[] = [
    { clave: 'fecha', titulo: 'Fecha', render: (f) => fechaCorta(f.fecha) },
    { clave: 'prov', titulo: 'Proveedor', principal: true, render: (f) => <span className="font-semibold">{f.proveedores?.nombre ?? '—'}</span> },
    { clave: 'num', titulo: 'Factura', render: (f) => <span className="tabular-nums">{f.numero_factura ?? '—'}</span> },
    { clave: 'origen', titulo: 'Cómo entró', render: (f) => <Pildora estado={f.origen === 'manual' ? 'neutro' : 'ok'}>{ORIGEN[f.origen] ?? f.origen}</Pildora> },
    { clave: 'total', titulo: 'Total', numerica: true, render: (f) => <b>{dinero(Number(f.total))}</b> },
  ];

  return (
    <>
      <EncabezadoPagina
        titulo="Compras" subtitulo="Facturas de proveedores ingresadas a bodega."
        acciones={<SoloRol roles={['propietario']}><Boton tamano="lg" icono="agregar" href="/compras/nueva">Ingresar compra</Boton></SoloRol>}
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_16rem]">
        <Buscador valor={texto} onCambio={setTexto} placeholder="Buscar por proveedor o número de factura" aria-label="Buscar compras" />
        <Selector label="" aria-label="Mes" opciones={meses} valor={mes} onCambio={(v) => { setMes(v); setPagina(0); }} />
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="totales-periodo">
        <Dato t="Facturas" v={totales ? String(totales.n) : '…'} />
        <Dato t="Subtotal" v={totales ? dinero(totales.subtotal) : '…'} />
        <Dato t="IVA" v={totales ? dinero(totales.iva) : '…'} />
        <Dato t="Total comprado" v={totales ? dinero(totales.total) : '…'} fuerte />
      </div>

      {error ? <p role="alert" className="mb-3 rounded-lg bg-peligro-claro p-3 text-base font-medium text-peligro-oscuro">{error}</p> : null}
      <div data-testid="lista-compras">
        <Tabla
          columnas={columnas} filas={filas} idFila={(f) => f.id} onFila={setAbierta} cargando={cargando && filas.length === 0}
          vacio={<Vacio icono="compras" titulo="No hay compras" texto={busca || mes ? 'Pruebe con otra búsqueda u otro mes.' : 'Cuando ingrese una factura de proveedor aparecerá aquí.'} />}
        />
      </div>
      {paginas > 1 ? (
        <div className="mt-4 flex items-center justify-between gap-3">
          <Boton variante="secundario" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>Anterior</Boton>
          <span className="text-base text-suave">Página {pagina + 1} de {paginas}</span>
          <Boton variante="secundario" disabled={pagina + 1 >= paginas} onClick={() => setPagina((p) => p + 1)}>Siguiente</Boton>
        </div>
      ) : null}
      <DetalleCompra compra={abierta} onCerrar={() => setAbierta(null)} />
    </>
  );
}

function Dato({ t, v, fuerte }: { t: string; v: string; fuerte?: boolean }) {
  return (
    <div className="min-w-0 rounded-xl border border-borde bg-white p-3 shadow-tarjeta">
      <p className="text-sm font-semibold uppercase tracking-wide text-suave">{t}</p>
      <p className={(fuerte ? 'text-2xl font-bold' : 'text-xl font-semibold') + ' break-all tabular-nums'}>{v}</p>
    </div>
  );
}
