'use client';
// Cierre de caja del día: dinero que debería haber, conteo de efectivo y recibo de 80 mm.
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Boton, Campo, CampoNumero, Cargando, Chips, EncabezadoPagina, Pildora, Tarjeta, cx } from '../ui';
import { dinero, fechaCorta, fechaHora, hoyGuayaquil } from '../../lib/formato';
import { reporteCaja, useConfig } from '../../lib/datos';
import { useSesion } from '../../lib/sesion';
import { Cifra, ErrorCarga, etiquetaMetodo } from './piezas';
import { useCarga } from './useCarga';
import { ncDelDia } from './consultas';

interface CajaDia {
  fecha: string; total: number; credito: number;
  ventas: { n: number; total: number }; abonos: { n: number; total: number }; anuladas: { n: number; total: number };
  por_metodo: { metodo: string; monto: number }[];
}
const DENOMINACIONES = [20, 10, 5, 1] as const;
const r2 = (n: number) => Math.round(n * 100) / 100;

const CSS_IMPRESION = `
.recibo-caja { display: none; }
@media print {
  @page { margin: 3mm; }
  body > *:not(.recibo-caja) { display: none !important; }
  body { background: #fff !important; }
  .recibo-caja { display: block !important; width: 74mm; margin: 0 auto; color: #000; font: 12px/1.35 "Courier New", monospace; }
  .recibo-caja h1 { font-size: 15px; text-align: center; margin: 0 0 2px; }
  .recibo-caja .c { text-align: center; }
  .recibo-caja .f { display: flex; justify-content: space-between; gap: 8px; }
  .recibo-caja .g { font-weight: 700; font-size: 13px; }
  .recibo-caja hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
  .recibo-caja .firma { margin-top: 28px; border-top: 1px solid #000; text-align: center; padding-top: 2px; }
}`;

export function CierreCaja() {
  const { perfil, usuario, rol } = useSesion();
  const { config } = useConfig();
  const hoy = useMemo(() => hoyGuayaquil(), []);
  const [fecha, setFecha] = useState(hoy);
  const valida = /^\d{4}-\d{2}-\d{2}$/.test(fecha);
  const { datos: c, error, cargando, recargar } = useCarga(() => reporteCaja(fecha) as unknown as Promise<CajaDia>, [fecha], valida);

  const { datos: nc } = useCarga(() => ncDelDia(fecha), [fecha], valida);

  const [modo, setModo] = useState<'total' | 'billetes'>('total');
  const [contadoDirecto, setContadoDirecto] = useState<number | null>(null);
  const [cuentas, setCuentas] = useState<Record<number, number | null>>({});
  const [monedas, setMonedas] = useState<number | null>(null);

  const metodo = (m: string) => Number(c?.por_metodo.find((x) => x.metodo === m)?.monto ?? 0);
  const esperado = metodo('efectivo');
  const hayBilletes = monedas !== null || Object.values(cuentas).some((v) => v !== null);
  const sumaBilletes = r2(DENOMINACIONES.reduce((s, d) => s + d * (cuentas[d] ?? 0), 0) + (monedas ?? 0));
  const contado = modo === 'total' ? contadoDirecto : hayBilletes ? sumaBilletes : null;
  const diferencia = contado === null ? null : r2(contado - esperado);
  const quien = perfil?.nombre || usuario?.email || '';
  const negocio = config.nombre_comercial || config.razon_social || 'Mi negocio';

  if (rol === null) return <Cargando />;
  const veOtros = rol === 'propietario' || rol === 'contadora';

  return (
    <div className="space-y-5" data-testid="cierre-caja">
      <style>{CSS_IMPRESION}</style>
      <EncabezadoPagina titulo="Cierre de caja" subtitulo="¿Está bien la plata? Compare lo que debería haber con lo que cuenta."
        atras={veOtros ? { href: '/reportes', texto: 'Reportes' } : undefined} />

      <div className="flex flex-wrap items-end gap-3">
        <Campo label="Fecha" type="date" value={fecha} max={hoy} onChange={(e) => setFecha(e.target.value)} claseContenedor="w-56" />
        <Boton variante="secundario" onClick={() => setFecha(hoy)} disabled={fecha === hoy}>Hoy</Boton>
      </div>
      <p className="text-lg font-semibold" data-testid="etiqueta-periodo">{valida ? `Caja del ${fechaCorta(fecha)}` : 'Elija una fecha'}</p>

      {error ? <ErrorCarga mensaje={error} onReintentar={recargar} /> : cargando || !c ? <Cargando texto="Sumando la caja…" /> : (
        <>
          <div className="grid gap-3 lg:grid-cols-3">
            <Cifra etiqueta="Efectivo que debería haber" grande className="border-2 border-tinta lg:col-span-1"
              nota="Ventas cobradas en efectivo más abonos de cuentas en efectivo">
              <span data-testid="c-esperado">{dinero(esperado)}</span>
            </Cifra>
            <Cifra etiqueta="Transferencias"><span data-testid="c-transferencia">{dinero(metodo('transferencia'))}</span></Cifra>
            <Cifra etiqueta="Tarjetas"><span data-testid="c-tarjeta">{dinero(metodo('tarjeta'))}</span></Cifra>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Cifra etiqueta="Total que entró hoy" nota="Efectivo + transferencias + tarjetas"><span data-testid="c-total">{dinero(c.total)}</span></Cifra>
            <Cifra etiqueta="Vendido a crédito" nota="No entró plata: queda por cobrar"><span data-testid="c-credito">{dinero(c.credito)}</span></Cifra>
            <Cifra etiqueta="Ventas del día" nota={`${c.ventas.n} ${c.ventas.n === 1 ? 'factura' : 'facturas'}`}><span data-testid="c-ventas">{dinero(c.ventas.total)}</span></Cifra>
            <Cifra etiqueta="Anuladas" nota={`${c.anuladas.n} ${c.anuladas.n === 1 ? 'factura' : 'facturas'} (no cuentan)`}><span data-testid="c-anuladas">{dinero(c.anuladas.total)}</span></Cifra>
          </div>
          {nc && nc.n > 0 ? (
            <p className="rounded-xl border-2 border-aviso bg-aviso-claro px-4 py-3 text-base font-semibold" role="note" data-testid="c-notas-credito">
              Hoy se {nc.n === 1 ? 'emitió 1 nota de crédito' : `emitieron ${nc.n} notas de crédito`} por {dinero(nc.total)}. Si devolvió esa plata en efectivo, réstela de «Efectivo que debería haber»: el sistema no sabe cómo se devolvió.
            </p>
          ) : null}
          {c.abonos.n > 0 ? (
            <p className="text-base text-suave">Abonos a cuentas cobrados hoy: {c.abonos.n} por {dinero(c.abonos.total)} (todas las formas de pago; ya están sumados arriba).</p>
          ) : null}

          <Tarjeta titulo="Conteo de efectivo">
            <p className="mb-4 text-base text-suave" data-testid="aviso-conteo">Este conteo no se guarda en el sistema: imprima el recibo si quiere dejar constancia.</p>
            <Chips etiqueta="Cómo contar" valor={modo} onCambio={setModo} opciones={[{ valor: 'total', etiqueta: 'Escribir el total' }, { valor: 'billetes', etiqueta: 'Contar por billetes' }]} />
            <div className="mt-4">
              {modo === 'total' ? (
                <CampoNumero label="Efectivo contado" valor={contadoDirecto} onCambio={setContadoDirecto} claseContenedor="max-w-xs" id="contado-total" />
              ) : (
                <div className="grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {DENOMINACIONES.map((d) => (
                    <div key={d}>
                      <CampoNumero label={`Billetes de $${d}`} prefijo="" decimales={0} min={0} valor={cuentas[d] ?? null}
                        onCambio={(v) => setCuentas((s) => ({ ...s, [d]: v }))} id={`den-${d}`} ayuda={`= ${dinero(d * (cuentas[d] ?? 0))}`} />
                    </div>
                  ))}
                  <CampoNumero label="Monedas (en dólares)" valor={monedas} onCambio={setMonedas} id="den-monedas" />
                </div>
              )}
            </div>
            <dl className="mt-5 grid max-w-xl gap-2 text-lg">
              <div className="flex justify-between"><dt>Contado</dt><dd className="tabular-nums font-semibold" data-testid="contado">{contado === null ? '—' : dinero(contado)}</dd></div>
              <div className="flex justify-between"><dt>Debería haber</dt><dd className="tabular-nums font-semibold">{dinero(esperado)}</dd></div>
            </dl>
            <div data-testid="diferencia" data-valor={diferencia ?? ''} aria-live="polite"
              className={cx('mt-3 rounded-xl border-2 p-4', diferencia === null ? 'border-borde bg-fondo-suave' : diferencia === 0 ? 'border-ok bg-ok-claro' : diferencia > 0 ? 'border-aviso bg-aviso-claro' : 'border-peligro bg-peligro-claro')}>
              {diferencia === null ? <p className="text-lg text-suave">Escriba lo que contó para ver si cuadra.</p> : (
                <p className="flex flex-wrap items-center gap-3 text-2xl font-bold tabular-nums">
                  {diferencia === 0 ? <Pildora estado="ok">Cuadra</Pildora> : diferencia > 0 ? <Pildora estado="aviso">Sobra</Pildora> : <Pildora estado="peligro">Falta</Pildora>}
                  {diferencia === 0 ? 'La caja cuadra' : dinero(Math.abs(diferencia))}
                </p>
              )}
            </div>
          </Tarjeta>

          <Boton icono="caja" tamano="lg" onClick={() => window.print()}>Imprimir cierre (80 mm)</Boton>

          {createPortal(
            <div className="recibo-caja" data-testid="recibo-caja" aria-hidden="true">
              <h1>{negocio}</h1>
              {config.ruc ? <div className="c">RUC {config.ruc}</div> : null}
              <div className="c g">CIERRE DE CAJA</div>
              <hr />
              <div className="f"><span>Fecha caja</span><span>{fechaCorta(fecha)}</span></div>
              <div className="f"><span>Impreso</span><span>{fechaHora(new Date())}</span></div>
              <div className="f"><span>Usuario</span><span>{quien}</span></div>
              <hr />
              <div className="f"><span>Ventas ({c.ventas.n})</span><span>{dinero(c.ventas.total)}</span></div>
              {c.abonos.n > 0 ? <div className="f"><span>Abonos ({c.abonos.n})</span><span>{dinero(c.abonos.total)}</span></div> : null}
              <div className="f"><span>A crédito</span><span>{dinero(c.credito)}</span></div>
              <div className="f"><span>Anuladas ({c.anuladas.n})</span><span>{dinero(c.anuladas.total)}</span></div>
              <hr />
              {c.por_metodo.map((m) => <div className="f" key={m.metodo}><span>{etiquetaMetodo(m.metodo)}</span><span>{dinero(m.monto)}</span></div>)}
              <div className="f g"><span>TOTAL ENTRÓ</span><span>{dinero(c.total)}</span></div>
              <hr />
              <div className="f g"><span>EFECTIVO ESPERADO</span><span>{dinero(esperado)}</span></div>
              {contado !== null && diferencia !== null ? (
                <>
                  <div className="f"><span>Efectivo contado</span><span>{dinero(contado)}</span></div>
                  <div className="f g"><span>{diferencia === 0 ? 'CUADRA' : diferencia > 0 ? 'SOBRA' : 'FALTA'}</span><span>{diferencia === 0 ? dinero(0) : dinero(Math.abs(diferencia))}</span></div>
                </>
              ) : <div className="c">Sin conteo de efectivo</div>}
              <div className="firma">Firma de quien cierra</div>
              <div className="c" style={{ marginTop: 6 }}>{quien}</div>
            </div>,
            document.body,
          )}
        </>
      )}
    </div>
  );
}
