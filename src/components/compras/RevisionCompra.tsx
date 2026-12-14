'use client';
import { useMemo, useState } from 'react';
import { cantidad, dinero, fechaCorta, hoyGuayaquil, redondear } from '../../lib/formato';
import { compraIngresar, obtenerCosto, obtenerProducto, sincronizar, type AlertaCompra } from '../../lib/datos';
import { mensajeDe } from '../../lib/datos/errores';
import type { Producto } from '../../lib/tipos';
import { Boton, Campo, Confirmacion, Tarjeta, useToast } from '../ui';
import { BuscarProducto } from './BuscarProducto';
import { LineaRevisionCard } from './LineaRevisionCard';
import { NuevoProductoModal } from './NuevoProductoModal';
import { avisoDeCosto, nuevoUid, totalesDeLineas, type Borrador, type LineaRevision } from './tipos';

export interface ResultadoIngreso { compraId: number; alertas: AlertaCompra[]; total: number; unidades: number; articulos: number }

/** Pantalla de revisión: cabecera, líneas con su emparejamiento, totales y el botón "Ingresar a bodega". */
export function RevisionCompra({
  borrador, yaIngresada, posicion, onCambiar, onCancelar, onIngresado,
}: {
  borrador: Borrador;
  /** La clave ya está en compras (aviso; la base igual decide). */
  yaIngresada?: { fecha: string; numero: string | null } | null;
  posicion?: { actual: number; total: number };
  onCambiar: (b: Borrador) => void;
  onCancelar: () => void;
  onIngresado: (r: ResultadoIngreso) => void;
}) {
  const toast = useToast();
  const [creandoPara, setCreandoPara] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [errorBase, setErrorBase] = useState<string | null>(null);
  const esManual = borrador.origen === 'manual';

  const cambiarLinea = (uid: string, patch: Partial<LineaRevision>) =>
    onCambiar({ ...borrador, lineas: borrador.lineas.map((l) => (l.uid === uid ? { ...l, ...patch } : l)) });

  const totales = useMemo(() => totalesDeLineas(borrador.lineas), [borrador.lineas]);
  const doc = borrador.docTotales;
  const dif = doc ? redondear(totales.total - doc.total, 2) : 0;
  const hayDif = Boolean(doc) && Math.abs(dif) > 0.02;

  const pendientes = borrador.lineas.filter((l) => l.estado === 'sugerido' || l.estado === 'sin');
  const sinDatos = borrador.lineas.filter((l) => !l.cantidad || l.cantidad <= 0 || l.costo === null || l.costo < 0);
  const emparejadas = borrador.lineas.filter((l) => l.estado === 'emparejado');
  const unidades = redondear(emparejadas.reduce((s, l) => s + (l.cantidad ?? 0), 0), 2);
  const articulos = new Set(emparejadas.map((l) => l.productoId)).size;
  const sugeridas = borrador.lineas.filter((l) => l.estado === 'sugerido');

  // Líneas con costo raro que el dueño todavía no revisó.
  const raras = useMemo(
    () => emparejadas.filter((l) => !l.avisoVisto && avisoDeCosto(obtenerProducto(l.productoId!), obtenerCosto(l.productoId!)?.costo_ultimo, l.costo, dinero)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [borrador.lineas],
  );

  const agregarProducto = (p: Producto) => {
    const costo = obtenerCosto(p.id)?.costo_ultimo ?? null;
    const l: LineaRevision = {
      uid: nuevoUid(), codigoProveedor: '', descripcion: p.nombre, cantidad: 1, costo, ivaPct: p.iva_pct,
      productoId: p.id, estado: 'emparejado', como: 'elegido', sugerencias: [],
    };
    onCambiar({ ...borrador, lineas: [...borrador.lineas, l] });
  };
  const agregarGasto = () => {
    const l: LineaRevision = {
      uid: nuevoUid(), codigoProveedor: '', descripcion: 'Gasto (flete, servicio…)', cantidad: 1, costo: null, ivaPct: 15,
      productoId: null, estado: 'gasto', sugerencias: [],
    };
    onCambiar({ ...borrador, lineas: [...borrador.lineas, l] });
  };

  const puedeIngresar = pendientes.length === 0 && sinDatos.length === 0 && borrador.lineas.length > 0 && Boolean(borrador.numero.trim());

  const ingresar = async () => {
    setGuardando(true);
    setErrorBase(null);
    try {
      const r = await compraIngresar({
        proveedor: { ruc: borrador.proveedor.ruc, nombre: borrador.proveedor.nombre },
        numero_factura: borrador.numero.trim(),
        clave_acceso: borrador.clave,
        fecha: borrador.fecha || hoyGuayaquil(),
        origen: borrador.origen,
        items: borrador.lineas.map((l) => ({
          producto_id: l.estado === 'emparejado' ? l.productoId : null,
          codigo_proveedor: l.estado === 'emparejado' && l.codigoProveedor ? l.codigoProveedor : undefined,
          descripcion: l.descripcion,
          cantidad: l.cantidad ?? 0,
          costo_unit: l.costo ?? 0,
          iva_pct: l.ivaPct,
        })),
      });
      await sincronizar();
      onIngresado({ compraId: r.compra_id, alertas: r.alertas ?? [], total: (r as unknown as { total?: number }).total ?? totales.total, unidades, articulos });
    } catch (e) {
      const m = mensajeDe(e);
      setErrorBase(m);
      setConfirmando(false);
      toast.error(e);
    } finally {
      setGuardando(false);
    }
  };

  const lineaCrear = creandoPara ? borrador.lineas.find((l) => l.uid === creandoPara) ?? null : null;

  return (
    <div className="space-y-5" data-testid="revision-compra">
      {posicion && posicion.total > 1 ? (
        <p className="text-lg font-semibold text-suave" data-testid="posicion-cola">Factura {posicion.actual} de {posicion.total}</p>
      ) : null}

      <Tarjeta titulo="La factura">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <Dato t="Proveedor" v={<><span className="font-bold">{borrador.proveedor.nombre || '—'}</span>{borrador.proveedor.ruc ? <span className="block text-base text-suave">RUC {borrador.proveedor.ruc}</span> : null}</>} />
          <Dato t="Número de factura" v={esManual ? null : <span className="font-bold tabular-nums">{borrador.numero}</span>}>
            {esManual ? <Campo aria-label="Número de factura" value={borrador.numero} onChange={(e) => onCambiar({ ...borrador, numero: e.target.value })} placeholder="001-001-000000000" /> : null}
          </Dato>
          <Dato t="Fecha" v={esManual ? null : <span className="font-bold">{fechaCorta(borrador.fecha)}</span>}>
            {esManual ? <Campo aria-label="Fecha de la factura" type="date" value={borrador.fecha} onChange={(e) => onCambiar({ ...borrador, fecha: e.target.value })} /> : null}
          </Dato>
          <Dato t="Cómo entró" v={<span>{borrador.origen === 'xml' ? 'XML del proveedor' : borrador.origen === 'sri' ? 'Traída del SRI' : 'Escrita a mano'}{borrador.nombreArchivo ? <span className="block break-all text-sm text-suave">{borrador.nombreArchivo}</span> : null}</span>} />
          {borrador.clave ? <Dato t="Clave de acceso" v={<span className="break-all text-sm tabular-nums">{borrador.clave}</span>} /> : null}
        </dl>
        {yaIngresada ? (
          <p role="alert" data-testid="aviso-duplicada" className="mt-4 rounded-lg border-2 border-aviso bg-aviso-claro/60 p-3 text-base font-semibold text-aviso-oscuro">
            Parece que esta factura ya se ingresó{yaIngresada.fecha ? ` (compra del ${fechaCorta(yaIngresada.fecha)})` : ''}. Si la ingresa otra vez, la base la rechazará.
          </p>
        ) : null}
        {borrador.avisos.map((a) => (
          <p key={a} role="note" className="mt-3 rounded-lg bg-aviso-claro/60 p-3 text-base text-aviso-oscuro">{a}</p>
        ))}
      </Tarjeta>

      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl font-bold uppercase tracking-wide">Artículos ({borrador.lineas.length})</h2>
          {sugeridas.length > 1 ? (
            <Boton variante="secundario" onClick={() => onCambiar({ ...borrador, lineas: borrador.lineas.map((l) => (l.estado === 'sugerido' ? { ...l, estado: 'emparejado', como: 'sugerencia' } : l)) })}>
              Confirmar las {sugeridas.length} sugeridas
            </Boton>
          ) : null}
        </div>
        <p className="mb-3 text-base text-suave">Revise cada línea: verde = ya está emparejada; ámbar = confirme que es ese artículo; rojo = falta decidir. El costo es por unidad, sin IVA.</p>
        {borrador.lineas.length === 0 ? <p className="rounded-xl border border-dashed border-borde-fuerte p-6 text-center text-lg text-suave">Aún no hay artículos. Búsquelos abajo.</p> : null}
        <ul className="space-y-3">
          {borrador.lineas.map((l, i) => (
            <LineaRevisionCard
              key={l.uid} numero={i + 1} linea={l}
              onCambio={(patch) => cambiarLinea(l.uid, patch)} onCrearNuevo={() => setCreandoPara(l.uid)}
              onQuitar={esManual ? () => onCambiar({ ...borrador, lineas: borrador.lineas.filter((x) => x.uid !== l.uid) }) : undefined}
            />
          ))}
        </ul>
        {esManual ? (
          <div className="mt-4 space-y-3 rounded-xl border border-borde bg-fondo-suave p-4">
            <p className="text-lg font-semibold">Agregar un artículo</p>
            <BuscarProducto onElegir={agregarProducto} placeholder="Buscar el artículo por código o nombre" />
            <Boton variante="secundario" onClick={agregarGasto}>Agregar línea que no es inventario</Boton>
          </div>
        ) : null}
      </div>

      <Tarjeta titulo="Totales" realce={hayDif ? 'aviso' : 'ok'}>
        <div className="grid gap-4 sm:grid-cols-2" data-testid="totales-compra">
          <div>
            <p className="text-base text-suave">Sumando las líneas de arriba</p>
            <p className="text-base tabular-nums">Subtotal {dinero(totales.subtotal)} · IVA {dinero(totales.iva)}</p>
            <p className="text-2xl font-bold tabular-nums" data-testid="total-lineas">{dinero(totales.total)}</p>
          </div>
          {doc ? (
            <div>
              <p className="text-base text-suave">Según la factura</p>
              <p className="text-base tabular-nums">Subtotal {dinero(doc.subtotal)} · IVA {dinero(doc.iva)}</p>
              <p className="text-2xl font-bold tabular-nums">{dinero(doc.total)}</p>
            </div>
          ) : null}
        </div>
        {doc ? (
          hayDif ? (
            <p role="alert" data-testid="diferencia-total" className="mt-3 text-lg font-semibold text-aviso-oscuro">Hay una diferencia de {dinero(Math.abs(dif))} ({dif > 0 ? 'las líneas suman más' : 'las líneas suman menos'} que la factura). Revise cantidades y costos.</p>
          ) : <p className="mt-3 text-lg font-semibold text-ok-oscuro" data-testid="total-cuadra">Cuadra con la factura.</p>
        ) : null}
      </Tarjeta>

      {errorBase ? (
        <p role="alert" data-testid="error-base" className="rounded-xl border-2 border-peligro bg-peligro-claro p-4 text-lg font-semibold text-peligro-oscuro">{errorBase}</p>
      ) : null}

      {confirmando ? (
        <Confirmacion
          verbo="Ingresar a bodega" titulo="¿Ingresar esta compra?" cargando={guardando} onConfirmar={ingresar} onCancelar={() => setConfirmando(false)}
          mensaje={
            <div className="space-y-2">
              <p>Entrarán <b>{cantidad(unidades)} unidades</b> en <b>{articulos} {articulos === 1 ? 'artículo' : 'artículos'}</b> a bodega. Factura {borrador.numero} de {borrador.proveedor.nombre}, por <b>{dinero(totales.total)}</b>.</p>
              {borrador.lineas.some((l) => l.estado === 'gasto') ? <p className="text-base">Las líneas que no son inventario solo se anotan.</p> : null}
              {hayDif ? <p className="text-base font-semibold text-aviso-oscuro">Ojo: las líneas no cuadran con el total de la factura ({dinero(Math.abs(dif))} de diferencia).</p> : null}
              {raras.length > 0 ? <p className="text-base font-semibold text-aviso-oscuro">{raras.length} {raras.length === 1 ? 'línea tiene' : 'líneas tienen'} un costo raro ({raras.map((l) => l.codigoProveedor || l.descripcion).join(', ')}). Su stock entra, pero el costo de {raras.length === 1 ? 'ese artículo' : 'esos artículos'} no se actualiza.</p> : null}
            </div>
          }
        />
      ) : (
        <div className="space-y-3">
          {!puedeIngresar ? (
            <p className="text-lg font-semibold text-peligro-oscuro" data-testid="faltan">
              {pendientes.length > 0 ? `Faltan ${pendientes.length} ${pendientes.length === 1 ? 'línea' : 'líneas'} por emparejar. ` : ''}
              {sinDatos.length > 0 ? `${sinDatos.length} ${sinDatos.length === 1 ? 'línea necesita' : 'líneas necesitan'} cantidad y costo. ` : ''}
              {!borrador.numero.trim() ? 'Falta el número de factura. ' : ''}
              {borrador.lineas.length === 0 ? 'Agregue al menos un artículo.' : ''}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Boton tamano="xl" icono="compras" disabled={!puedeIngresar} onClick={() => setConfirmando(true)}>Ingresar a bodega</Boton>
            <Boton tamano="lg" variante="secundario" onClick={onCancelar} disabled={guardando}>{posicion && posicion.total > 1 ? 'Saltar esta factura' : 'Cancelar'}</Boton>
          </div>
        </div>
      )}

      <NuevoProductoModal
        linea={lineaCrear} onCerrar={() => setCreandoPara(null)}
        onCreado={(id) => { if (creandoPara) cambiarLinea(creandoPara, { productoId: id, estado: 'emparejado', como: 'nuevo', avisoVisto: false }); setCreandoPara(null); }}
      />
    </div>
  );
}

function Dato({ t, v, children }: { t: string; v: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm font-semibold uppercase tracking-wide text-suave">{t}</dt>
      <dd className="text-lg text-tinta">{v}{children}</dd>
    </div>
  );
}

