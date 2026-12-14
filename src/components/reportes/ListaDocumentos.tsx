'use client';
// Detalle de facturas o de notas de crédito del período: lista de 50 en 50, filtros y exportación a CSV.
import { useEffect, useState } from 'react';
import { Boton, Cargando, Chips, Selector, Tabla, Tarjeta, Vacio, useToast, type Columna } from '../ui';
import { dinero, fechaHora } from '../../lib/formato';
import { reporteVentas } from '../../lib/datos';
import { aCsv, comoTexto, descargarCsv, monto } from './csv';
import { paginaDocs, todosLosDocs, type DocFila, type TipoDoc } from './consultas';
import { etiquetaPeriodo, type Periodo } from './periodo';
import { Cifra, ErrorCarga, EtiquetaPeriodo, Paginador, PildoraEstado, PildoraSri, etiquetaMetodo, textoSri } from './piezas';
import { useCarga } from './useCarga';
import type { ReporteVentasCompleto } from './Resumen';


const TAM = 50;

const porMetodo = (f: DocFila, m: string) => (f.pagos ?? []).filter((p) => p.metodo === m).reduce((s, p) => s + Number(p.monto), 0);

export function filaCsvVenta(f: DocFila) {
  return [
    f.numero, fechaHora(f.fecha), f.cliente_nombre ?? '', comoTexto(f.cliente_identificacion),
    monto(f.subtotal_iva), monto(f.subtotal_0), monto(f.descuento), monto(f.iva), monto(f.total),
    monto(porMetodo(f, 'efectivo')), monto(porMetodo(f, 'transferencia')), monto(porMetodo(f, 'tarjeta')), monto(porMetodo(f, 'credito')),
    f.estado === 'emitida' ? 'Emitida' : 'Anulada', textoSri(f.sri_estado, (f as { sri_ambiente?: number | null }).sri_ambiente), comoTexto(f.clave_acceso),
  ];
}
export const ENCABEZADO_VENTAS = ['Número', 'Fecha', 'Cliente', 'Identificación', 'Subtotal 15%', 'Subtotal 0%', 'Descuento', 'IVA', 'Total',
  'Efectivo', 'Transferencia', 'Tarjeta', 'Crédito', 'Estado', 'Estado SRI', 'Clave de acceso'];
export function filaCsvNc(f: DocFila) {
  return [
    f.numero, fechaHora(f.fecha), f.cliente_nombre ?? '', comoTexto(f.cliente_identificacion), f.ventas?.numero ?? '', f.motivo ?? '',
    monto(f.subtotal_iva), monto(f.subtotal_0), monto(f.descuento), monto(f.iva), monto(f.total),
    f.estado === 'emitida' ? 'Emitida' : 'Anulada', textoSri(f.sri_estado, (f as { sri_ambiente?: number | null }).sri_ambiente), comoTexto(f.clave_acceso),
  ];
}
export const ENCABEZADO_NC = ['Número', 'Fecha', 'Cliente', 'Identificación', 'Factura que corrige', 'Motivo', 'Subtotal 15%', 'Subtotal 0%', 'Descuento', 'IVA', 'Total', 'Estado', 'Estado SRI', 'Clave de acceso'];

const claveCorta = (c: string | null) => (c ? <span title={c} className="font-mono text-sm">{c.slice(0, 8)}…{c.slice(-6)}</span> : '—');

export function ListaDocumentos({ tipo, periodo }: { tipo: TipoDoc; periodo: Periodo }) {
  const toast = useToast();
  const esVenta = tipo === 'ventas';
  const [pagina, setPagina] = useState(0);
  const [estado, setEstado] = useState<'todas' | 'emitida' | 'anulada'>('todas');
  const [sri, setSri] = useState('todos');
  const [exportando, setExportando] = useState<{ leidas: number; total: number } | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);

  useEffect(() => { setPagina(0); setResultado(null); }, [periodo.desde, periodo.hasta, estado, sri]);

  const lista = useCarga(() => paginaDocs(tipo, periodo.desde, periodo.hasta, { estado, sri }, pagina, TAM),
    [tipo, periodo.desde, periodo.hasta, estado, sri, pagina]);
  // Totales oficiales del período (una llamada por vista); los de las facturas emitidas vienen de la base.
  const tot = useCarga(() => reporteVentas(periodo.desde, periodo.hasta) as unknown as Promise<ReporteVentasCompleto>, [periodo.desde, periodo.hasta]);

  const exportar = async () => {
    setResultado(null); setExportando({ leidas: 0, total: 0 });
    try {
      const todas = await todosLosDocs(tipo, periodo.desde, periodo.hasta, (leidas, total) => setExportando({ leidas, total }));
      const csv = esVenta
        ? aCsv(ENCABEZADO_VENTAS, todas.map(filaCsvVenta))
        : aCsv(ENCABEZADO_NC, todas.map(filaCsvNc));
      descargarCsv(`${esVenta ? 'ventas' : 'notas-de-credito'}_${periodo.desde}_${periodo.hasta}.csv`, csv);
      const emitidas = todas.filter((f) => f.estado === 'emitida');
      const suma = Math.round(emitidas.reduce((s, f) => s + Number(f.total), 0) * 100) / 100;
      const base = esVenta ? tot.datos?.totales : tot.datos?.notas_credito;
      const coincide = base ? Math.abs(Number(base.total) - suma) < 0.005 : null;
      setResultado(`Archivo listo: ${todas.length} ${esVenta ? 'facturas' : 'notas'} (${emitidas.length} emitidas por ${dinero(suma)})${coincide === null ? '' : coincide ? ' — coincide con el total de arriba.' : ` — ¡no coincide con el total de arriba (${dinero(base?.total)})! Vuelva a exportar.`}`);
      toast.ok('Archivo descargado');
    } catch (e) { toast.error(e); setResultado(null); } finally { setExportando(null); }
  };

  const cols: Columna<DocFila>[] = [
    { clave: 'numero', titulo: 'Número', principal: true, render: (f) => <span>{f.numero}<br />{claveCorta(f.clave_acceso)}</span> },
    { clave: 'fecha', titulo: 'Fecha', render: (f) => fechaHora(f.fecha) },
    { clave: 'cliente', titulo: 'Cliente', render: (f) => <span>{f.cliente_nombre || 'Consumidor final'}<br /><span className="text-sm text-suave">{f.cliente_identificacion || '—'}</span></span> },
    { clave: 'sub15', titulo: 'Base 15%', numerica: true, render: (f) => dinero(f.subtotal_iva) },
    { clave: 'sub0', titulo: 'Base 0%', numerica: true, render: (f) => dinero(f.subtotal_0) },
    { clave: 'iva', titulo: 'IVA', numerica: true, render: (f) => dinero(f.iva) },
    { clave: 'total', titulo: 'Total', numerica: true, render: (f) => <strong>{dinero(f.total)}</strong> },
    ...(esVenta
      ? [{ clave: 'pago', titulo: 'Pago', render: (f: DocFila) => (f.pagos ?? []).map((p) => etiquetaMetodo(p.metodo)).join(' + ') || '—' } as Columna<DocFila>]
      : [{ clave: 'motivo', titulo: 'Motivo', render: (f: DocFila) => <span>{f.motivo}<br /><span className="text-sm text-suave">Corrige {f.ventas?.numero ?? '—'}</span></span> } as Columna<DocFila>]),
    { clave: 'estado', titulo: 'Estado', render: (f) => <span className="flex flex-col items-start gap-1 max-sm:items-end"><PildoraEstado estado={f.estado} /><PildoraSri estado={f.sri_estado} ambiente={(f as { sri_ambiente?: number | null }).sri_ambiente} /></span> },
  ];

  const t = tot.datos;
  const nombre = esVenta ? 'Facturas' : 'Notas de crédito';
  return (
    <div className="space-y-4" data-testid={`lista-${tipo}`}>
      <EtiquetaPeriodo p={periodo} />
      {t ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {esVenta ? (
            <>
              <Cifra etiqueta="Facturas emitidas"><span data-testid="d-n">{t.totales.n}</span></Cifra>
              <Cifra etiqueta="Ventas sin IVA"><span data-testid="d-subtotal">{dinero(t.totales.subtotal)}</span></Cifra>
              <Cifra etiqueta="IVA"><span data-testid="d-iva">{dinero(t.totales.iva)}</span></Cifra>
              <Cifra etiqueta="Total emitido"><span data-testid="d-total">{dinero(t.totales.total)}</span></Cifra>
            </>
          ) : (
            <>
              <Cifra etiqueta="Notas de crédito emitidas"><span data-testid="d-n">{t.notas_credito.n}</span></Cifra>
              <Cifra etiqueta="Total devuelto (con IVA)"><span data-testid="d-total">{dinero(t.notas_credito.total)}</span></Cifra>
            </>
          )}
        </div>
      ) : null}

      <Tarjeta titulo={nombre}
        acciones={<Boton icono="sync" variante="secundario" onClick={exportar} cargando={exportando !== null}>
          {exportando ? `Descargando ${exportando.leidas} de ${exportando.total || '…'}` : 'Exportar CSV (todo el período)'}
        </Boton>}>
        <div className="mb-4 grid gap-3 md:grid-cols-[auto_minmax(0,18rem)] md:items-end">
          <Chips etiqueta="Estado" valor={estado} onCambio={setEstado}
            opciones={[{ valor: 'todas', etiqueta: 'Todas' }, { valor: 'emitida', etiqueta: 'Emitidas' }, { valor: 'anulada', etiqueta: 'Anuladas' }]} />
          <Selector label="Estado en el SRI" valor={sri} onCambio={setSri}
            opciones={[{ valor: 'todos', etiqueta: 'Todos' }, { valor: 'pendiente', etiqueta: 'Sin enviar' }, { valor: 'enviada', etiqueta: 'Enviadas, sin autorizar' },
              { valor: 'autorizada', etiqueta: 'Autorizadas' }, { valor: 'rechazada', etiqueta: 'Rechazadas' }, { valor: 'no_aplica', etiqueta: 'No aplica' }]} />
        </div>
        {resultado ? <p className="mb-3 rounded-lg bg-ok-claro px-4 py-3 text-base text-ok-oscuro" role="status" data-testid="resultado-exportacion">{resultado}</p> : null}
        {lista.error ? <ErrorCarga mensaje={lista.error} onReintentar={lista.recargar} />
          : lista.cargando ? <Cargando />
          : <>
              <Tabla columnas={cols} filas={lista.datos?.filas ?? []} idFila={(f) => f.id}
                vacio={<Vacio icono="reportes" titulo={`Sin ${nombre.toLowerCase()}`} texto={`No hay resultados para ${etiquetaPeriodo(periodo).toLowerCase()}.`} />} />
              <Paginador pagina={pagina} total={lista.datos?.total ?? 0} tam={TAM} onCambio={setPagina} />
            </>}
      </Tarjeta>
      <p className="text-sm text-suave">El archivo incluye todas las filas del período (también las anuladas), con el estado de cada una. Ábralo con Excel.</p>
    </div>
  );
}
