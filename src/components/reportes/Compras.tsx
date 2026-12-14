'use client';
import { useMemo, useState } from 'react';
import { Boton, Cargando, Tabla, Tarjeta, Vacio, useToast, type Columna } from '../ui';
import { dinero, fechaCorta } from '../../lib/formato';
import { aCsv, comoTexto, descargarCsv, monto } from './csv';
import { comprasDelPeriodo, sumarCompra, type CompraFila } from './consultas';
import type { Periodo } from './periodo';
import { Cifra, ErrorCarga, EtiquetaPeriodo, Paginador } from './piezas';
import { useCarga } from './useCarga';

const TAM = 50;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function Compras({ periodo }: { periodo: Periodo }) {
  const toast = useToast();
  const [pagina, setPagina] = useState(0);
  const { datos, error, cargando, recargar } = useCarga(async () => { setPagina(0); return comprasDelPeriodo(periodo.desde, periodo.hasta); }, [periodo.desde, periodo.hasta]);

  const filas = datos ?? [];
  const tot = useMemo(() => {
    let b15 = 0; let b0 = 0; let iva = 0; let total = 0;
    for (const c of filas) { const s = sumarCompra(c); b15 += s.b15; b0 += s.b0; iva += Number(c.iva); total += Number(c.total); }
    return { b15: r2(b15), b0: r2(b0), iva: r2(iva), total: r2(total) };
  }, [filas]);

  if (cargando) return <Cargando texto="Buscando las compras…" />;
  if (error) return <ErrorCarga mensaje={error} onReintentar={recargar} />;

  const exportar = () => {
    const csv = aCsv(
      ['Fecha', 'RUC proveedor', 'Proveedor', 'Factura', 'Clave de acceso', 'Base 15%', 'Base 0%', 'IVA', 'Total'],
      filas.map((c) => { const s = sumarCompra(c); return [c.fecha, comoTexto(c.proveedores?.ruc), c.proveedores?.nombre ?? '', c.numero_factura ?? '', comoTexto(c.clave_acceso), monto(s.b15), monto(s.b0), monto(c.iva), monto(c.total)]; }),
    );
    descargarCsv(`compras_${periodo.desde}_${periodo.hasta}.csv`, csv);
    toast.ok(`Archivo descargado: ${filas.length} compras por ${dinero(tot.total)}`);
  };

  const cols: Columna<CompraFila>[] = [
    { clave: 'fecha', titulo: 'Fecha', principal: true, render: (c) => fechaCorta(c.fecha) },
    { clave: 'prov', titulo: 'Proveedor', render: (c) => <span>{c.proveedores?.nombre ?? '—'}<br /><span className="text-sm text-suave">RUC {c.proveedores?.ruc ?? '—'}</span></span> },
    { clave: 'factura', titulo: 'Factura', render: (c) => c.numero_factura ?? '—' },
    { clave: 'clave', titulo: 'Clave de acceso', render: (c) => (c.clave_acceso ? <span title={c.clave_acceso} className="font-mono text-sm">{c.clave_acceso.slice(0, 8)}…{c.clave_acceso.slice(-6)}</span> : '—') },
    { clave: 'b15', titulo: 'Base 15 %', numerica: true, render: (c) => dinero(sumarCompra(c).b15) },
    { clave: 'b0', titulo: 'Base 0 %', numerica: true, render: (c) => dinero(sumarCompra(c).b0) },
    { clave: 'iva', titulo: 'IVA', numerica: true, render: (c) => dinero(c.iva) },
    { clave: 'total', titulo: 'Total', numerica: true, render: (c) => <strong>{dinero(c.total)}</strong> },
  ];

  return (
    <div className="space-y-4" data-testid="lista-compras">
      <EtiquetaPeriodo p={periodo} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Cifra etiqueta="Facturas de compra"><span data-testid="c-n">{filas.length}</span></Cifra>
        <Cifra etiqueta="Base 15 %"><span data-testid="c-b15">{dinero(tot.b15)}</span></Cifra>
        <Cifra etiqueta="Base 0 %"><span data-testid="c-b0">{dinero(tot.b0)}</span></Cifra>
        <Cifra etiqueta="IVA pagado"><span data-testid="c-iva">{dinero(tot.iva)}</span></Cifra>
        <Cifra etiqueta="Total comprado"><span data-testid="c-total">{dinero(tot.total)}</span></Cifra>
      </div>
      <Tarjeta titulo="Compras" acciones={<Boton icono="sync" variante="secundario" onClick={exportar} disabled={filas.length === 0}>Exportar CSV (todo el período)</Boton>}>
        <Tabla columnas={cols} filas={filas.slice(pagina * TAM, (pagina + 1) * TAM)} idFila={(c) => c.id}
          vacio={<Vacio icono="compras" titulo="Sin compras" texto="No hay facturas de compra en este período." />} />
        <Paginador pagina={pagina} total={filas.length} tam={TAM} onCambio={setPagina} />
      </Tarjeta>
      <p className="text-sm text-suave">Las bases salen de las líneas de cada factura. Los totales de arriba son la suma de todas las filas, igual que el archivo.</p>
    </div>
  );
}
