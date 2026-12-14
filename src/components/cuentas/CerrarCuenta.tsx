'use client';
// Cerrar y facturar: revisión → forma(s) de pago del saldo → cuentaCerrar → emisión al SRI (nunca rompe el flujo).
import { useEffect, useMemo, useState } from 'react';
import { Boton, CampoNumero, Chips, Dinero, Modal } from '@/components/ui';
import { cuentaCerrar, mensajeDe, nuevaClaveIdem, sincronizar } from '@/lib/datos';
import { cantidad, dinero, redondear } from '@/lib/formato';
import type { MetodoPago, PagoVenta } from '@/lib/tipos';
import { emitirFactura, type Detalle, type RespuestaSri } from './consultas';
import { METODOS, totalLineaConIva } from './util';

interface FilaPago { metodo: MetodoPago; monto: number | null }

export interface ResultadoCierre { ventaId: number; numero: string; sri: RespuestaSri }

export function CerrarCuenta({ detalle, abierto, onCerrar, onHecho }: {
  detalle: Detalle; abierto: boolean; onCerrar: () => void; onHecho: (r: ResultadoCierre) => void;
}) {
  const { cuenta, items, abonos } = detalle;
  const saldo = Math.max(0, redondear(cuenta.saldo, 2));
  const [pagos, setPagos] = useState<FilaPago[]>([]);
  const [recibido, setRecibido] = useState<number | null>(null);
  const [fase, setFase] = useState<'revisar' | 'cerrando' | 'sri'>('revisar');
  const [error, setError] = useState<string | null>(null);
  // Una cuenta se cierra una sola vez: una clave por cuenta. Si la red se corta después de que la base
  // la cerró, el reintento devuelve esa misma factura en vez de un error.
  const idem = useMemo(() => nuevaClaveIdem(), [cuenta.id]);

  useEffect(() => {
    if (abierto) { setPagos(saldo > 0 ? [{ metodo: 'efectivo', monto: saldo }] : []); setRecibido(null); setFase('revisar'); setError(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  // Si los totales se refrescan con el cierre abierto y hay una sola forma de pago, sigue al saldo.
  useEffect(() => { setPagos((l) => (l.length === 1 && l[0].monto !== saldo ? [{ ...l[0], monto: saldo }] : l)); }, [saldo]);

  const sumaPagos = useMemo(() => redondear(pagos.reduce((s, p) => s + (p.monto ?? 0), 0), 2), [pagos]);
  const falta = redondear(saldo - sumaPagos, 2);
  const pagosOk = saldo <= 0 ? true : Math.abs(falta) <= 0.01 && pagos.every((p) => (p.monto ?? 0) > 0);
  const efectivo = redondear(pagos.filter((p) => p.metodo === 'efectivo').reduce((s, p) => s + (p.monto ?? 0), 0), 2);
  const vuelto = recibido !== null && efectivo > 0 ? redondear(recibido - efectivo, 2) : null;
  const ocupado = fase !== 'revisar';

  const cambiar = (i: number, parche: Partial<FilaPago>) => setPagos((l) => l.map((p, k) => (k === i ? { ...p, ...parche } : p)));
  const otra = () => setPagos((l) => [...l, { metodo: l.some((p) => p.metodo === 'efectivo') ? 'transferencia' : 'efectivo', monto: falta > 0 ? falta : null }]);
  const quitarFila = (i: number) => setPagos((l) => {
    const r = l.filter((_, k) => k !== i);
    if (r.length === 1) r[0] = { ...r[0], monto: saldo };
    return r;
  });

  const confirmar = async () => {
    setError(null);
    setFase('cerrando');
    let res;
    try {
      const dto: PagoVenta[] = saldo > 0 ? pagos.map((p) => ({ metodo: p.metodo, monto: redondear(p.monto ?? 0, 2) })) : [];
      res = await cuentaCerrar(cuenta.id, dto, idem);
    } catch (e) {
      setError(mensajeDe(e));
      setFase('revisar');
      return;
    }
    setFase('sri');
    void sincronizar().catch(() => undefined);
    const sri = await emitirFactura(res.venta_id);
    setFase('revisar');
    onHecho({ ventaId: res.venta_id, numero: res.numero, sri });
  };

  const textoFase = fase === 'cerrando' ? 'Cerrando la cuenta…' : fase === 'sri' ? 'Enviando la factura al SRI…' : '';

  return (
    <Modal
      abierto={abierto} onCerrar={ocupado ? () => undefined : onCerrar} titulo="Cerrar y facturar" ancho="lg" cerrarAlClicFuera={!ocupado}
      pie={(
        <>
          <Boton variante="secundario" onClick={onCerrar} disabled={ocupado}>Volver</Boton>
          <Boton tamano="xl" cargando={ocupado} disabled={!pagosOk || items.length === 0} onClick={confirmar} data-testid="confirmar-cierre">
            {ocupado ? textoFase : 'Cerrar y facturar'}
          </Boton>
        </>
      )}
    >
      <div className="space-y-4">
        <p className="rounded-lg bg-info-claro px-4 py-3 text-base font-medium text-tinta" data-testid="aviso-cierre">
          Se emite una sola factura por todo. El stock ya se descontó cuando se entregó cada repuesto.
        </p>

        <div>
          <p className="mb-1 font-display text-xl font-bold uppercase tracking-wide">{cuenta.cliente_nombre}</p>
          <ul className="max-h-56 divide-y divide-borde overflow-y-auto rounded-lg border border-borde" data-testid="resumen-lineas">
            {items.map((it) => (
              <li key={it.id} className="flex items-baseline justify-between gap-3 px-3 py-2 text-base">
                <span className="min-w-0"><span className="tabular-nums">{cantidad(it.cantidad)} ×</span> {it.descripcion}</span>
                <span className="flex-none font-semibold tabular-nums">{dinero(totalLineaConIva(it.cantidad, it.precio_unit, it.iva_pct))}</span>
              </li>
            ))}
          </ul>
        </div>

        <dl className="space-y-1 text-lg">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{dinero(cuenta.subtotal)}</dd></div>
          <div className="flex justify-between"><dt>IVA</dt><dd className="tabular-nums">{dinero(cuenta.iva)}</dd></div>
          <div className="flex justify-between font-bold"><dt>Total de la factura</dt><dd className="tabular-nums">{dinero(cuenta.total)}</dd></div>
          <div className="flex justify-between"><dt>Ya abonado ({abonos.filter((a) => !a.anulado).length} {abonos.filter((a) => !a.anulado).length === 1 ? 'abono' : 'abonos'})</dt><dd className="tabular-nums">− {dinero(cuenta.abonado)}</dd></div>
          <div className="flex items-baseline justify-between border-t-2 border-borde-fuerte pt-2 text-xl font-extrabold"><dt>Falta cobrar</dt><dd><Dinero valor={saldo} grande /></dd></div>
        </dl>

        {saldo <= 0 ? (
          <p className="rounded-lg bg-ok-claro px-4 py-3 text-base font-medium text-ok-oscuro">Los abonos ya cubren todo el total. No hay nada más que cobrar.</p>
        ) : (
          <div className="space-y-3" data-testid="pagos-cierre">
            <p className="text-lg font-semibold">¿Cómo paga lo que falta?</p>
            {pagos.map((p, i) => (
              <div key={i} className="space-y-2 rounded-xl border-2 border-borde p-3">
                <Chips etiqueta={`Forma de pago ${i + 1}`} opciones={METODOS} valor={p.metodo} onCambio={(m) => cambiar(i, { metodo: m })} />
                <div className="flex flex-wrap items-end gap-3">
                  <CampoNumero label="Monto" valor={p.monto} onCambio={(v) => cambiar(i, { monto: v })} min={0} max={saldo} claseContenedor="w-44" />
                  {pagos.length > 1 ? <Boton variante="fantasma" onClick={() => quitarFila(i)}>Quitar esta forma</Boton> : null}
                </div>
              </div>
            ))}
            {falta > 0.01 && pagos.length < 3 ? <Boton variante="secundario" icono="agregar" onClick={otra}>Dividir con otra forma de pago</Boton> : null}
            {!pagosOk ? (
              <p role="status" className="text-base font-semibold text-aviso-oscuro">
                {falta > 0 ? `Todavía faltan ${dinero(falta)} por asignar.` : `Se pasó ${dinero(-falta)}: los pagos deben sumar ${dinero(saldo)}.`}
              </p>
            ) : null}
            {efectivo > 0 ? (
              <div className="rounded-xl bg-fondo-suave p-3">
                <CampoNumero label={`Efectivo recibido (para dar el vuelto de ${dinero(efectivo)})`} valor={recibido} onCambio={setRecibido} min={0} claseContenedor="max-w-xs" />
                {vuelto !== null ? (
                  <p className="mt-2 text-xl font-bold" data-testid="vuelto">{vuelto >= 0 ? `Vuelto: ${dinero(vuelto)}` : `Faltan ${dinero(-vuelto)}`}</p>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
        {error ? <p role="alert" className="rounded-lg bg-peligro-claro px-4 py-3 text-base font-medium text-peligro-oscuro" data-testid="error-cierre">{error}</p> : null}
      </div>
    </Modal>
  );
}
