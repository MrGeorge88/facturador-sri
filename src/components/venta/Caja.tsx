'use client';
// Caja (punto de venta): búsqueda a la izquierda, la venta a la derecha (escritorio) o una hoja con barra inferior (teléfono).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Boton, Modal, useToast } from '../ui';
import { esClaveIdem, nuevaClaveIdem, obtenerProducto, precioVigente, useCatalogo, useConfig } from '../../lib/datos';
import { cantidad as fmtCantidad, dinero } from '../../lib/formato';
import { obtenerSupabase } from '../../lib/supabase';
import { useSesion } from '../../lib/sesion';
import type { Producto } from '../../lib/tipos';
import { BuscadorProductos, type BuscadorProductosApi } from './BuscadorProductos';
import { calcularTotales, cantidadMinima, crearLinea, esCm, type ClienteSel, type LineaVenta } from './calculo';
import { DialogoCobro } from './DialogoCobro';
import { CuerpoVenta, PieVenta } from './PanelVenta';
import { LIMITE_CONSUMIDOR_FINAL, type SelectorClienteApi } from './SelectorCliente';

const CLAVE_BORRADOR = 'facturador-venta-borrador';

/** `idem`: clave de idempotencia del intento de venta; solo cambia con «Nueva venta». */
interface Borrador { u: string; lineas: LineaVenta[]; cliente: ClienteSel | null; cf: boolean; idem?: string }

function leerBorrador(usuario: string): Borrador | null {
  try {
    const t = sessionStorage.getItem(CLAVE_BORRADOR);
    if (!t) return null;
    const b = JSON.parse(t) as Borrador;
    if (b.u !== usuario || !Array.isArray(b.lineas)) { sessionStorage.removeItem(CLAVE_BORRADOR); return null; }
    return b;
  } catch { return null; }
}
const borrarBorrador = () => { try { sessionStorage.removeItem(CLAVE_BORRADOR); } catch { /* sin almacenamiento */ } };

/** true cuando la pantalla es de escritorio (venta siempre visible a la derecha). */
function useEscritorio(): boolean {
  const [es, setEs] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(min-width: 1280px)');
    const f = () => setEs(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return es;
}

export function Caja() {
  const { usuario } = useSesion();
  const toast = useToast();
  const { config } = useConfig();
  const catalogo = useCatalogo();
  const escritorio = useEscritorio();

  const [lineas, setLineas] = useState<LineaVenta[]>([]);
  const [cliente, setCliente] = useState<ClienteSel | null>(null);
  const [consumidorFinal, setConsumidorFinal] = useState(false);
  const [cobrando, setCobrando] = useState(false);
  const [hoja, setHoja] = useState(false);
  const [precioAbierto, setPrecioAbierto] = useState<string | null>(null);
  const [faltaCliente, setFaltaCliente] = useState(false);
  const [ultimo, setUltimo] = useState<string | null>(null);
  const [restaurado, setRestaurado] = useState(false);
  const [ventaHecha, setVentaHecha] = useState(false);
  const [pidiendoNueva, setPidiendoNueva] = useState(false);
  // Clave del intento de venta (ventas.idem). Se reenvía igual si hay que volver a pulsar Facturar
  // (por ejemplo, se cortó la red después de guardar): la base devuelve la misma venta.
  const [idem, setIdem] = useState<string>(() => nuevaClaveIdem());

  const buscador = useRef<BuscadorProductosApi>(null);
  const selector = useRef<SelectorClienteApi>(null);
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ------------------------------------------------------------ borrador (sobrevive a un recargo accidental)
  useEffect(() => {
    if (!usuario) return;
    const b = leerBorrador(usuario.id);
    if (b) { setLineas(b.lineas); setCliente(b.cliente); setConsumidorFinal(b.cf); if (esClaveIdem(b.idem)) setIdem(b.idem); }
    setRestaurado(true);
  }, [usuario]);

  useEffect(() => {
    if (!restaurado || !usuario) return;
    if (ventaHecha || (lineas.length === 0 && !cliente && !consumidorFinal)) { borrarBorrador(); return; }
    try { sessionStorage.setItem(CLAVE_BORRADOR, JSON.stringify({ u: usuario.id, lineas, cliente, cf: consumidorFinal, idem } satisfies Borrador)); } catch { /* sin almacenamiento */ }
  }, [restaurado, usuario, lineas, cliente, consumidorFinal, ventaHecha, idem]);

  // Al cerrar sesión se borra el borrador.
  useEffect(() => {
    try {
      const { data } = obtenerSupabase().auth.onAuthStateChange((evento) => { if (evento === 'SIGNED_OUT') borrarBorrador(); });
      return () => data.subscription.unsubscribe();
    } catch { return undefined; }
  }, []);

  // ------------------------------------------------------------ cálculo
  const vigenteDe = useCallback((l: LineaVenta) => {
    const p = obtenerProducto(l.productoId);
    return p ? precioVigente(p) : l.precio;
  }, []);
  const totales = useMemo(
    () => calcularTotales(lineas, vigenteDe),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lineas, catalogo.version, vigenteDe],
  );
  const cfExcedido = consumidorFinal && totales.total > LIMITE_CONSUMIDOR_FINAL;
  const sinStock = !config.permitir_stock_negativo
    ? lineas.find((l) => { const p = obtenerProducto(l.productoId); return p ? l.cantidad > p.stock : false; })
    : undefined;

  // ------------------------------------------------------------ acciones
  const avisar = (texto: string) => {
    setUltimo(texto);
    if (temporizador.current) clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => setUltimo(null), 2500);
  };

  const agregar = useCallback((p: Producto) => {
    if (!config.permitir_stock_negativo && !(p.stock > 0)) { toast.aviso(`${p.codigo} no tiene stock.`); return; }
    setVentaHecha(false);
    setLineas((ls) => {
      const i = ls.findIndex((l) => l.productoId === p.id);
      if (i >= 0) {
        const paso = esCm(p.unidad) ? 10 : 1;
        const nuevas = [...ls];
        nuevas[i] = { ...nuevas[i], cantidad: nuevas[i].cantidad + paso };
        avisar(`${p.codigo} · ahora ${fmtCantidad(nuevas[i].cantidad)}`);
        return nuevas;
      }
      const l = crearLinea(p);
      if (esCm(p.unidad)) l.cantidad = Math.max(cantidadMinima(p.unidad), 10);
      avisar(`${p.codigo} agregado`);
      return [...ls, l];
    });
    setFaltaCliente(false);
  }, [config.permitir_stock_negativo, toast]);

  const cambiarLinea = (clave: string, patch: Partial<LineaVenta>) =>
    setLineas((ls) => ls.map((l) => (l.clave === clave ? { ...l, ...patch } : l)));
  const quitarLinea = (clave: string) => {
    setLineas((ls) => ls.filter((l) => l.clave !== clave));
    setPrecioAbierto((a) => (a === clave ? null : a));
  };

  const limpiarTodo = useCallback(() => {
    setLineas([]); setCliente(null); setConsumidorFinal(false); setCobrando(false); setHoja(false);
    setPrecioAbierto(null); setFaltaCliente(false); setPidiendoNueva(false); setVentaHecha(false); setUltimo(null);
    setIdem(nuevaClaveIdem());
    borrarBorrador();
    setTimeout(() => buscador.current?.enfocar(), 80);
  }, []);

  const elegirCliente = (c: ClienteSel) => { setCliente(c); setConsumidorFinal(false); setFaltaCliente(false); };
  const limpiarCliente = () => { setCliente(null); setConsumidorFinal(false); };

  const cobrar = useCallback(() => {
    if (lineas.length === 0) return;
    if (!cliente && !consumidorFinal) {
      setFaltaCliente(true);
      setHoja(true);
      setTimeout(() => selector.current?.enfocar(), 120);
      return;
    }
    setCobrando(true);
  }, [lineas.length, cliente, consumidorFinal]);

  // ------------------------------------------------------------ atajos de teclado (escritorio)
  useEffect(() => {
    const t = (e: KeyboardEvent) => {
      if (cobrando) return; // el diálogo maneja sus propias teclas
      if (e.key === 'F2') {
        e.preventDefault();
        if (lineas.length > 0 || cliente || consumidorFinal) setPidiendoNueva(true); else limpiarTodo();
      } else if (e.key === 'F4') {
        e.preventDefault();
        if (cliente || consumidorFinal) limpiarCliente();
        selector.current?.enfocar();
      } else if (e.key === 'F8') {
        e.preventDefault();
        cobrar();
      }
    };
    window.addEventListener('keydown', t);
    return () => window.removeEventListener('keydown', t);
  }, [cobrando, lineas.length, cliente, consumidorFinal, cobrar, limpiarTodo]);

  const mensajeCobro = faltaCliente && !cliente && !consumidorFinal
    ? (totales.total > LIMITE_CONSUMIDOR_FINAL ? 'Pasa de $50: elija un cliente con cédula o RUC.' : 'Elija el cliente o pulse «Consumidor final».')
    : cfExcedido ? 'Con este total hay que pedir la cédula o el RUC.' : null;
  const bloqueo = sinStock ? `No alcanza el stock de ${sinStock.codigo}.` : null;

  const propsCliente = {
    cliente, consumidorFinal, faltaCliente, onElegir: elegirCliente,
    onConsumidorFinal: () => { setConsumidorFinal(true); setCliente(null); setFaltaCliente(false); },
    onLimpiar: limpiarCliente,
  };
  const articulos = lineas.reduce((n, l) => n + (esCm(l.unidad) ? 1 : l.cantidad), 0);

  const cuerpo = (fija: boolean) => (
    <CuerpoVenta
      ref={selector} lineas={lineas} totales={totales} cliente={propsCliente} fija={fija}
      precioAbierto={precioAbierto} onPrecioAbierto={setPrecioAbierto} onCambiarLinea={cambiarLinea} onQuitarLinea={quitarLinea}
    />
  );
  const pie = () => (
    <PieVenta
      lineas={lineas} totales={totales} mensaje={mensajeCobro} bloqueo={bloqueo}
      onCobrar={cobrar} onVaciar={limpiarTodo}
    />
  );

  return (
    <div className="xl:grid xl:h-[calc(100dvh-var(--alto-encabezado,64px)-4.5rem)] xl:grid-cols-[minmax(0,1fr)_minmax(26rem,35rem)] xl:gap-6" data-testid="caja">
      {/* Izquierda: búsqueda */}
      <section className="flex min-h-0 flex-col pb-24 xl:pb-0" aria-label="Buscar productos">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h1 className="font-display text-3xl font-extrabold uppercase leading-none tracking-wide">Vender</h1>
          <Boton variante="secundario" href="/vender/historial" icono="reportes" data-testid="ir-historial">Ventas</Boton>
        </div>
        <BuscadorProductos ref={buscador} onAgregar={agregar} ultimoAgregado={ultimo} className="min-h-0 flex-1" />
        <p className="mt-2 hidden text-sm text-tenue xl:block" data-testid="atajos">F2 venta nueva · F4 cliente · F8 cobrar · Esc cierra las ventanas</p>
      </section>

      {/* Derecha: la venta (escritorio) */}
      {escritorio ? (
        <aside className="flex min-h-0 flex-col overflow-visible rounded-2xl border-2 border-borde-fuerte bg-white shadow-elevada" aria-label="La venta" data-testid="panel-venta">
          {cuerpo(true)}
          {pie()}
        </aside>
      ) : null}

      {/* Teléfono: barra fija con el total y hoja con la venta */}
      {!escritorio ? (
        <>
          <div
            className="fixed inset-x-0 z-30 border-t-2 border-borde-fuerte bg-white px-4 py-2 shadow-elevada"
            style={{ bottom: 'calc(66px + env(safe-area-inset-bottom))' }} data-testid="barra-cobro"
          >
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setHoja(true)} className="flex min-h-12 min-w-0 flex-1 flex-col items-start text-left" aria-label="Ver la venta">
                <span className="text-[0.95rem] text-suave">{lineas.length === 0 ? 'Venta vacía' : `${lineas.length} artículo${lineas.length === 1 ? '' : 's'} · ${fmtCantidad(articulos)} en total`}</span>
                <span className="text-3xl font-extrabold leading-none tabular-nums" data-testid="total-barra">{dinero(totales.total)}</span>
              </button>
              <Boton tamano="lg" onClick={() => setHoja(true)} data-testid="abrir-venta">Cobrar</Boton>
            </div>
          </div>
          <Modal
            abierto={hoja} onCerrar={() => setHoja(false)} titulo="La venta" modo="hoja" ancho="lg"
            pie={<div className="-mx-5 -mb-4 -mt-4 w-[calc(100%+2.5rem)]">{pie()}</div>}
          >
            {cuerpo(false)}
          </Modal>
        </>
      ) : null}

      {pidiendoNueva ? (
        <Modal
          abierto onCerrar={() => setPidiendoNueva(false)} titulo="¿Empezar una venta nueva?" ancho="sm" modo="centro"
          pie={<>
            <Boton variante="secundario" onClick={() => setPidiendoNueva(false)} data-foco-inicial>No, volver</Boton>
            <Boton variante="peligro" onClick={limpiarTodo} data-testid="confirmar-nueva">Vaciar y empezar</Boton>
          </>}
        >
          <p className="text-lg">La venta en curso no se ha facturado. Se descartarán los artículos y el cliente.</p>
        </Modal>
      ) : null}

      <DialogoCobro
        abierto={cobrando} onCerrar={() => setCobrando(false)} lineas={lineas} totales={totales}
        cliente={cliente} consumidorFinal={consumidorFinal} idem={idem}
        onGuardada={() => { setVentaHecha(true); borrarBorrador(); }} onNueva={limpiarTodo}
      />
    </div>
  );
}
