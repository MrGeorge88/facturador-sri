'use client';
// Cobrar: totales, formas de pago (con pago dividido y vuelto), consumidor final con confirmación,
// facturar (venta_crear) → enviar al SRI → ticket. El número y el total que se muestran al final son los del servidor.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Boton, Campo, CampoNumero, Casilla, Chips, Dinero, Modal, Pildora, cx, useToast } from '../ui';
import { mensajeDe, sincronizar, useConfig, ventaCrear, precioVigente, obtenerProducto } from '../../lib/datos';
import { dinero, formatearIdentificacion, redondear } from '../../lib/formato';
import { supabase } from '../../lib/supabase';
import { useSesion } from '../../lib/sesion';
import type { MetodoPago, PagoVenta } from '../../lib/tipos';
import { itemParaServidor, telefonoWhatsApp, type ClienteSel, type LineaVenta, type Totales } from './calculo';
import { emitirSri, type ResultadoSri } from './sri';
import { LIMITE_CONSUMIDOR_FINAL, REGLA_CONSUMIDOR_FINAL } from './SelectorCliente';
import { Ticket, ticketDesdeVenta, type VentaConItems } from './Ticket';
import { PildoraSri } from './PildoraSri';

interface FilaPago { id: number; metodo: MetodoPago; monto: number | null }

const METODOS: { valor: MetodoPago; etiqueta: string }[] = [
  { valor: 'efectivo', etiqueta: 'Efectivo' },
  { valor: 'transferencia', etiqueta: 'Transferencia' },
  { valor: 'tarjeta', etiqueta: 'Tarjeta' },
  { valor: 'credito', etiqueta: 'Crédito' },
];

const techo = (m: number, paso: number) => redondear(Math.ceil(m / paso - 1e-9) * paso, 2);
/** Billetes típicos para el recibido: los siguientes que alcanzan. */
function montosRapidos(m: number): number[] {
  const set = new Set<number>();
  for (const paso of [5, 10, 20, 50, 100]) { const v = techo(m, paso); if (v > m + 0.004) set.add(v); }
  return [...set].sort((a, b) => a - b).slice(0, 4);
}

interface Resultado {
  venta: VentaConItems | null;
  numero: string;
  total: number;
  ventaId: number;
  sri: ResultadoSri;
  recibido: number | null;
  cambio: number | null;
  cliente: ClienteSel | null;
}

function Paso({ estado, texto }: { estado: 'espera' | 'curso' | 'hecho'; texto: string }) {
  return (
    <li className={cx('flex items-center gap-3 text-xl', estado === 'espera' ? 'text-tenue' : 'text-tinta')}>
      {estado === 'hecho' ? (
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-ok text-white">✓</span>
      ) : estado === 'curso' ? (
        <span className="inline-block h-8 w-8 animate-girar rounded-full border-4 border-marca border-t-transparent" aria-hidden="true" />
      ) : (
        <span className="h-8 w-8 rounded-full border-2 border-borde-fuerte" aria-hidden="true" />
      )}
      {texto}
    </li>
  );
}

export function DialogoCobro({
  abierto, onCerrar, lineas, totales, cliente, consumidorFinal, idem, onGuardada, onNueva,
}: {
  abierto: boolean;
  onCerrar: () => void;
  lineas: LineaVenta[];
  totales: Totales;
  cliente: ClienteSel | null;
  consumidorFinal: boolean;
  /** Clave de idempotencia del intento de venta (la misma en cada reintento). */
  idem: string;
  /** Se llama apenas la venta queda guardada (la caja borra el borrador). */
  onGuardada: () => void;
  onNueva: () => void;
}) {
  const toast = useToast();
  const { config } = useConfig();
  const { rol } = useSesion();
  // Vender a crédito: el propietario siempre; el cajero solo si el propietario lo permitió (revisión H9).
  const puedeFiar = rol === 'propietario' || (rol === 'cajero' && config.cajero_puede_fiar === true);
  const total = totales.total;
  const [fase, setFase] = useState<'cobro' | 'procesando' | 'resultado'>('cobro');
  const [paso, setPaso] = useState<'guardando' | 'sri' | 'listo'>('guardando');
  const [filas, setFilas] = useState<FilaPago[]>([{ id: 1, metodo: 'efectivo', monto: total }]);
  const [recibido, setRecibido] = useState<number | null>(null);
  const [confirmaCf, setConfirmaCf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<Resultado | null>(null);
  const [reintentando, setReintentando] = useState(false);
  const [telefonoManual, setTelefonoManual] = useState('');
  const [pidiendoTelefono, setPidiendoTelefono] = useState(false);
  const siguienteId = useRef(2);
  const ocupado = useRef(false);
  const tResultado = useRef(0);
  const botonNueva = useRef<HTMLButtonElement>(null);

  // Cada vez que se abre, empieza limpio (antes de pintar, para que no pise lo que se marque enseguida).
  useLayoutEffect(() => {
    if (!abierto) return;
    setFase('cobro'); setPaso('guardando'); setRes(null); setError(null); setRecibido(null); setConfirmaCf(false);
    setPidiendoTelefono(false); setTelefonoManual(''); siguienteId.current = 2; ocupado.current = false;
    setFilas([{ id: 1, metodo: 'efectivo', monto: totales.total }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  // Con una sola forma de pago, el monto sigue al total.
  useEffect(() => {
    if (fase !== 'cobro') return;
    setFilas((f) => (f.length === 1 && f[0].monto !== total ? [{ ...f[0], monto: total }] : f));
  }, [total, fase]);

  const hayCredito = filas.some((f) => f.metodo === 'credito');
  const sumaSinCredito = redondear(filas.filter((f) => f.metodo !== 'credito').reduce((s, f) => s + (f.monto ?? 0), 0), 2);
  const restante = redondear(total - sumaSinCredito, 2);
  const pagosCuadran = hayCredito ? restante >= -0.004 : Math.abs(restante) < 0.005;
  const filaEfectivo = filas.find((f) => f.metodo === 'efectivo');
  const montoEfectivo = filaEfectivo?.monto ?? 0;
  const cambio = recibido !== null && montoEfectivo > 0 ? redondear(recibido - montoEfectivo, 2) : null;
  const recibidoCorto = cambio !== null && cambio < 0;

  const cfInvalido = consumidorFinal && total > LIMITE_CONSUMIDOR_FINAL;
  const cfSinConfirmar = consumidorFinal && !confirmaCf;
  const sinCliente = !cliente && !consumidorFinal;
  const razon =
    sinCliente ? 'Falta elegir el cliente.'
    : cfInvalido ? 'A consumidor final solo hasta $50. Pida la cédula o el RUC.'
    : cfSinConfirmar ? 'Confirme que es consumidor final para poder facturar.'
    : !pagosCuadran ? (restante > 0 ? `Faltan ${dinero(restante)} por cobrar.` : `Los pagos pasan del total por ${dinero(-restante)}.`)
    : recibidoCorto ? 'El efectivo recibido no alcanza.'
    : lineas.length === 0 ? 'No hay artículos.'
    : null;

  const cambiarFila = (id: number, patch: Partial<FilaPago>) => setFilas((f) => f.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const agregarFila = () => {
    setFilas((f) => {
      const usado = redondear(f.filter((x) => x.metodo !== 'credito').reduce((s, x) => s + (x.monto ?? 0), 0), 2);
      let resto = redondear(total - usado, 2);
      const nuevas = [...f];
      if (resto <= 0.004) { // todo estaba cubierto: se parte el primero por la mitad
        const mitad = redondear(total / 2, 2);
        nuevas[0] = { ...nuevas[0], monto: mitad };
        resto = redondear(total - mitad, 2);
      }
      const usadas = new Set(nuevas.map((x) => x.metodo));
      const metodo = (['transferencia', 'tarjeta', 'efectivo'] as MetodoPago[]).find((m) => !usadas.has(m)) ?? 'tarjeta';
      return [...nuevas, { id: siguienteId.current++, metodo, monto: resto }];
    });
  };
  const quitarFila = (id: number) => setFilas((f) => (f.length > 1 ? f.filter((x) => x.id !== id) : f));

  const pagosPayload = (): PagoVenta[] => {
    const p: PagoVenta[] = [];
    for (const f of filas) if (f.metodo !== 'credito' && (f.monto ?? 0) > 0) p.push({ metodo: f.metodo, monto: redondear(f.monto ?? 0, 2) });
    if (hayCredito && restante > 0.004) p.push({ metodo: 'credito', monto: restante });
    return p;
  };

  const vigente = (l: LineaVenta) => { const p = obtenerProducto(l.productoId); return p ? precioVigente(p) : l.precio; };

  const traerVenta = async (id: number): Promise<VentaConItems | null> => {
    const { data, error: e } = await supabase.from('ventas').select('*, venta_items(*)').eq('id', id).maybeSingle();
    if (e || !data) return null;
    return data as unknown as VentaConItems;
  };

  const facturar = async () => {
    if (razon || ocupado.current) return;
    ocupado.current = true;
    setError(null); setFase('procesando'); setPaso('guardando');
    const pagos = pagosPayload();
    const recibidoFinal = recibido; const cambioFinal = cambio !== null && cambio > 0 ? cambio : null;
    let guardada;
    try {
      guardada = await ventaCrear({
        ...(cliente ? { cliente_id: cliente.id } : { consumidor_final: true }),
        items: lineas.map((l) => itemParaServidor(l, vigente(l))),
        pagos,
        idem,
      });
    } catch (e) {
      ocupado.current = false;
      setFase('cobro'); setError(mensajeDe(e)); toast.error(e);
      return;
    }
    onGuardada();
    if (guardada.repetida) toast.info(`La venta ${guardada.numero} ya se había guardado antes de que se cortara la conexión. No se facturó dos veces.`);
    void sincronizar();
    setPaso('sri');
    const sri = await emitirSri('factura', guardada.venta_id);
    const venta = await traerVenta(guardada.venta_id);
    setRes({ venta, numero: guardada.numero, total: guardada.total, ventaId: guardada.venta_id, sri, recibido: recibidoFinal, cambio: cambioFinal, cliente });
    setPaso('listo'); setFase('resultado');
    tResultado.current = Date.now();
    setTimeout(() => botonNueva.current?.focus(), 60);
  };

  const reintentar = async () => {
    if (!res) return;
    setReintentando(true);
    const sri = await emitirSri('factura', res.ventaId);
    const venta = await traerVenta(res.ventaId);
    setRes({ ...res, sri, venta: venta ?? res.venta });
    setReintentando(false);
  };

  const nueva = () => { if (Date.now() - tResultado.current < 600) return; onNueva(); };

  // En el resultado: F2 abre una venta nueva; Enter también si no hay un botón enfocado.
  useEffect(() => {
    if (!abierto || fase !== 'resultado') return;
    const t = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); nueva(); }
      else if (e.key === 'Enter') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A') return;
        e.preventDefault(); nueva();
      }
    };
    window.addEventListener('keydown', t);
    return () => window.removeEventListener('keydown', t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto, fase]);

  const ticket = useMemo(() => {
    if (!res?.venta) return null;
    return ticketDesdeVenta(res.venta, { recibido: res.recibido, cambio: res.cambio });
  }, [res]);

  const nombreNegocio = config.nombre_comercial || config.razon_social || 'Mi negocio';
  const textoWhatsApp = (r: Resultado) =>
    `${nombreNegocio}\nFactura ${r.numero}\nTotal: ${dinero(r.total)}\n` +
    (r.sri.sri_estado === 'autorizada' ? 'Autorizada por el SRI.' : 'Pendiente de autorización del SRI.') + '\n¡Gracias por su compra!';
  const abrirWhatsApp = (telefono: string | null | undefined) => {
    if (!res) return;
    const n = telefonoWhatsApp(telefono);
    if (!n) { setPidiendoTelefono(true); return; }
    window.open(`https://wa.me/${n}?text=${encodeURIComponent(textoWhatsApp(res))}`, '_blank', 'noopener');
    setPidiendoTelefono(false);
  };

  const cerrar = () => {
    if (fase === 'procesando') return;
    if (fase === 'resultado') { nueva(); return; }
    onCerrar();
  };

  // ------------------------------------------------------------ vistas
  const vistaCobro = (
    <div
      className="flex flex-col gap-4"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && !razon) { e.preventDefault(); void facturar(); }
      }}
    >
      <div className="rounded-xl border border-borde bg-fondo-suave p-3" data-testid="totales-cobro">
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-lg">
          <dt className="text-suave">Subtotal 15%</dt><dd className="text-right tabular-nums" data-testid="sub15">{dinero(totales.subtotal15)}</dd>
          <dt className="text-suave">Subtotal 0%</dt><dd className="text-right tabular-nums">{dinero(totales.subtotal0)}</dd>
          <dt className="text-suave">Descuento</dt><dd className="text-right tabular-nums">{dinero(totales.descuento)}</dd>
          <dt className="text-suave">IVA 15%</dt><dd className="text-right tabular-nums">{dinero(totales.iva)}</dd>
          <dt className="border-t border-borde pt-1 font-display text-2xl font-extrabold uppercase tracking-wide">Total</dt>
          <dd className="border-t border-borde pt-1 text-right text-3xl font-extrabold tabular-nums" data-testid="total-cobro">{dinero(total)}</dd>
        </dl>
        <p className="mt-2 text-base text-suave">
          Cliente: <strong className="text-tinta">{cliente ? `${cliente.nombre} · ${formatearIdentificacion(cliente.identificacion)}` : 'Consumidor final'}</strong>
        </p>
      </div>

      {consumidorFinal ? (
        <div className={cx('rounded-xl border-2 p-3', cfInvalido ? 'border-peligro bg-peligro-claro/50' : 'border-aviso bg-aviso-claro/50')} data-testid="confirmar-cf">
          <p className="text-lg font-semibold text-tinta">Factura a consumidor final</p>
          <p className="text-base text-tinta">{REGLA_CONSUMIDOR_FINAL} Si el cliente tiene cédula, es mejor ponerla.</p>
          {cfInvalido ? (
            <p className="mt-1 text-base font-bold text-peligro" role="alert">Con este total ya no se puede: pase al cliente con cédula o RUC.</p>
          ) : (
            <Casilla marcada={confirmaCf} onCambio={setConfirmaCf} etiqueta="Entiendo: no se podrá anular ni corregir" />
          )}
        </div>
      ) : null}

      <section aria-label="Forma de pago" className="flex flex-col gap-3">
        <h3 className="font-display text-xl font-bold uppercase tracking-wide">Forma de pago</h3>
        {filas.map((f, i) => (
          <div key={f.id} className="rounded-xl border border-borde p-3" data-testid="fila-pago">
            <Chips
              etiqueta={`Forma de pago ${i + 1}`} valor={f.metodo} bloque
              opciones={METODOS.filter((m) => m.valor !== 'credito' || puedeFiar).map((m) => ({ ...m, etiqueta: m.etiqueta, deshabilitada: m.valor === 'credito' && !cliente }))}
              onCambio={(m) => cambiarFila(f.id, { metodo: m })}
            />
            {f.metodo === 'credito' ? (
              <p className="mt-2 text-lg" data-testid="monto-credito">
                Queda a crédito: <strong className="tabular-nums">{dinero(Math.max(0, restante))}</strong>
                <span className="block text-base text-suave">Se cobra después, desde Cuentas.</span>
              </p>
            ) : (
              <div className="mt-2 flex items-end gap-2">
                <CampoNumero
                  label={filas.length > 1 ? `Monto ${METODOS.find((m) => m.valor === f.metodo)?.etiqueta.toLowerCase()}` : 'Monto'}
                  valor={f.monto} onCambio={(v) => cambiarFila(f.id, { monto: v })} claseContenedor="flex-1" min={0}
                  disabled={filas.length === 1}
                />
                {filas.length > 1 ? (
                  <Boton variante="secundario" onClick={() => quitarFila(f.id)} aria-label="Quitar esta forma de pago">Quitar</Boton>
                ) : null}
              </div>
            )}
            {f.metodo === 'efectivo' && (f.monto ?? 0) > 0 && f.id === filaEfectivo?.id ? (
              <div className="mt-3 border-t border-borde pt-3" data-testid="efectivo">
                <CampoNumero label="Recibido" valor={recibido} onCambio={setRecibido} placeholder="¿Cuánto entrega el cliente?" id="recibido" />
                <div className="mt-2 flex flex-wrap gap-2">
                  <Boton variante="secundario" onClick={() => setRecibido(f.monto)}>Justo</Boton>
                  {montosRapidos(f.monto ?? 0).map((m) => (
                    <Boton key={m} variante="secundario" onClick={() => setRecibido(m)}>{dinero(m, 0)}</Boton>
                  ))}
                </div>
                {cambio !== null ? (
                  <p className={cx('mt-3 rounded-lg px-3 py-2 text-xl', cambio < 0 ? 'bg-peligro-claro text-peligro-oscuro' : 'bg-ok-claro text-ok-oscuro')} aria-live="polite" data-testid="cambio">
                    {cambio < 0 ? <>Faltan <strong className="tabular-nums">{dinero(-cambio)}</strong></> : <>Vuelto: <strong className="text-3xl tabular-nums">{dinero(cambio)}</strong></>}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}
        {filas.length < 3 ? (
          <Boton variante="fantasma" icono="agregar" onClick={agregarFila} data-testid="dividir-pago" className="self-start">Dividir el pago en otra forma</Boton>
        ) : null}
        {filas.length > 1 || hayCredito ? (
          <p className={cx('text-lg font-semibold', pagosCuadran ? 'text-ok-oscuro' : 'text-aviso-oscuro')} aria-live="polite" data-testid="estado-pagos">
            {pagosCuadran
              ? (hayCredito && restante > 0.004 ? `Pagos cuadran · ${dinero(restante)} a crédito` : 'Los pagos cuadran con el total')
              : restante > 0 ? `Faltan ${dinero(restante)}` : `Sobran ${dinero(-restante)}`}
          </p>
        ) : null}
      </section>

      {error ? <p role="alert" className="rounded-lg bg-peligro-claro px-3 py-2 text-lg font-semibold text-peligro-oscuro" data-testid="error-cobro">{error}</p> : null}
    </div>
  );

  const vistaProceso = (
    <div className="flex flex-col items-center gap-6 py-6" data-testid="progreso">
      <ul className="flex flex-col gap-4">
        <Paso estado={paso === 'guardando' ? 'curso' : 'hecho'} texto="Guardando la venta" />
        <Paso estado={paso === 'guardando' ? 'espera' : paso === 'sri' ? 'curso' : 'hecho'} texto="Enviando la factura al SRI" />
        <Paso estado={paso === 'listo' ? 'hecho' : 'espera'} texto="Listo" />
      </ul>
      <p className="text-lg text-suave">No cierre esta ventana.</p>
    </div>
  );

  const vistaResultado = res ? (() => {
    const est = res.sri.sri_estado;
    const ok = est === 'autorizada';
    const tel = res.cliente?.telefono ?? null;
    return (
      <div className="grid gap-5 md:grid-cols-[1fr_auto]" data-testid="resultado">
        <div className="flex flex-col gap-3">
          <div className={cx('rounded-xl border-2 p-4', ok ? 'border-ok bg-ok-claro' : est === 'enviada' ? 'border-aviso bg-aviso-claro' : 'border-peligro bg-peligro-claro')} role="status" data-testid="estado-sri" data-estado={est}>
            <PildoraSri estado={est} ambiente={res.sri.clave_acceso ? Number(res.sri.clave_acceso.charAt(23)) : null} largo />
            {!ok ? (
              <p className={cx('mt-2 text-lg font-semibold', est === 'enviada' ? 'text-tinta' : 'text-peligro-oscuro')}>
                La venta está guardada y el stock ya se descontó, pero todavía no es una factura válida.
              </p>
            ) : res.sri.numero_autorizacion ? (
              <p className="mt-2 break-all text-base text-tinta" data-testid="autorizacion">Autorización: <span className="tabular-nums">{res.sri.numero_autorizacion}</span></p>
            ) : null}
            {res.sri.mensaje ? <p className="mt-1 text-base text-tinta" data-testid="mensaje-sri">{res.sri.mensaje}</p> : null}
          </div>
          <div className="rounded-xl border border-borde p-3">
            <p className="text-base text-suave">Factura</p>
            <p className="text-2xl font-extrabold tabular-nums" data-testid="numero-venta">{res.numero}</p>
            <p className="mt-1 text-base text-suave">Total cobrado</p>
            <p className="text-4xl font-extrabold tabular-nums" data-testid="total-servidor">{dinero(res.total)}</p>
            {res.cambio !== null && res.cambio > 0 ? <p className="mt-1 text-xl" data-testid="vuelto-final">Vuelto: <strong>{dinero(res.cambio)}</strong></p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Boton variante="secundario" icono="info" onClick={() => window.print()} data-testid="imprimir">Imprimir</Boton>
            <Boton variante="secundario" onClick={() => abrirWhatsApp(tel)} data-testid="whatsapp">Enviar por WhatsApp</Boton>
            {!ok ? <Boton variante="secundario" icono="sync" cargando={reintentando} onClick={() => void reintentar()} data-testid="reintentar-sri">Reintentar envío al SRI</Boton> : null}
          </div>
          {pidiendoTelefono ? (
            <div className="flex items-end gap-2 rounded-xl border border-borde p-3" data-testid="pedir-telefono">
              <Campo label="Número de WhatsApp del cliente" inputMode="tel" placeholder="0991234567" value={telefonoManual} claseContenedor="flex-1"
                onChange={(e) => setTelefonoManual(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); abrirWhatsApp(telefonoManual); } }}
                error={telefonoManual && !telefonoWhatsApp(telefonoManual) ? 'Escriba un celular válido (ej. 0991234567).' : undefined} />
              <Boton onClick={() => abrirWhatsApp(telefonoManual)} disabled={!telefonoWhatsApp(telefonoManual)}>Abrir WhatsApp</Boton>
            </div>
          ) : null}
        </div>
        <div className="max-h-[60dvh] overflow-y-auto md:max-h-[70dvh]">
          {ticket ? <Ticket datos={ticket} /> : (
            <p className="rounded-xl border border-borde p-4 text-lg text-suave">No se pudo cargar el ticket. La venta {res.numero} está guardada; búsquela en Ventas.</p>
          )}
        </div>
      </div>
    );
  })() : null;

  return (
    <Modal
      abierto={abierto} onCerrar={cerrar} cerrarAlClicFuera={fase === 'cobro'}
      titulo={fase === 'resultado' ? 'Venta registrada' : fase === 'procesando' ? 'Facturando' : 'Cobrar'}
      ancho={fase === 'resultado' ? 'xl' : 'md'}
      pie={
        fase === 'cobro' ? (
          <>
            {razon ? <p className="mr-auto text-base font-semibold text-aviso-oscuro" data-testid="razon-bloqueo">{razon}</p> : null}
            <Boton variante="secundario" tamano="lg" onClick={onCerrar}>Volver</Boton>
            <Boton tamano="xl" disabled={Boolean(razon)} onClick={() => void facturar()} data-testid="facturar" data-foco-inicial>
              Facturar {dinero(total)}
            </Boton>
          </>
        ) : fase === 'resultado' ? (
          <>
            <span className="mr-auto hidden text-sm text-tenue md:inline">Enter o F2: venta nueva</span>
            <Boton ref={botonNueva} tamano="xl" onClick={nueva} data-testid="nueva-venta" data-foco-inicial>Nueva venta</Boton>
          </>
        ) : undefined
      }
    >
      {fase === 'cobro' ? vistaCobro : fase === 'procesando' ? vistaProceso : vistaResultado}
    </Modal>
  );
}
