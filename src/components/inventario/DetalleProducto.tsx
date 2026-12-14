'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  costoGuardar, enOferta, margen, precioVigente, pvp, pvpVigente, sincronizar, stockAjustar, useCosto, useProducto,
} from '../../lib/datos';
import { cantidad, cantidadConUnidad, dinero, fechaCorta, fechaHora, hace, numero, porcentaje } from '../../lib/formato';
import { useSesion } from '../../lib/sesion';
import { supabase } from '../../lib/supabase';
import type { FuenteCosto, Movimiento } from '../../lib/tipos';
import {
  Boton, Campo, CampoNumero, Cargando, Casilla, Dinero, EncabezadoPagina, Modal, Pildora, SoloRol, Tabla, Tarjeta, Vacio,
  cx, useToast, type Columna,
} from '../ui';
import { FormProducto } from './FormProducto';
import { PildoraStock, documentoMov, tipoEnPalabras } from './util';

type Pestana = 'datos' | 'movimientos';

export function DetalleProducto({ id }: { id: number }) {
  const { rol } = useSesion();
  const p = useProducto(Number.isFinite(id) ? id : null);
  const [pestana, setPestana] = useState<Pestana>('datos');
  const [editar, setEditar] = useState(false);
  const [ajustar, setAjustar] = useState(false);
  const [costo, setCosto] = useState(false);
  const [version, setVersion] = useState(0); // recarga movimientos y compras tras un cambio
  const recargar = useCallback(() => setVersion((v) => v + 1), []);

  if (!p) {
    return (
      <>
        <EncabezadoPagina titulo="Artículo" atras={{ href: '/inventario', texto: 'Inventario' }} />
        <BuscandoArticulo />
      </>
    );
  }
  const esDueno = rol === 'propietario';

  return (
    <>
      <EncabezadoPagina
        titulo={p.codigo} subtitulo={p.nombre} atras={{ href: '/inventario', texto: 'Inventario' }}
        acciones={esDueno ? (
          <>
            <Boton variante="secundario" onClick={() => setEditar(true)}>Editar</Boton>
            <Boton variante="secundario" onClick={() => setAjustar(true)}>Ajustar stock</Boton>
            <Boton variante="secundario" href={`/precios?producto=${p.id}`}>Calcular precio</Boton>
          </>
        ) : undefined}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <PildoraStock p={p} />
        {enOferta(p) ? <Pildora estado="aviso">En oferta</Pildora> : null}
        {p.activo === false ? <Pildora estado="neutro">Inactivo</Pildora> : null}
      </div>

      <div role="tablist" aria-label="Secciones" className="mb-4 flex gap-2">
        {([['datos', 'Datos'], ['movimientos', 'Movimientos']] as const).map(([k, t]) => (
          <button
            key={k} type="button" role="tab" aria-selected={pestana === k} onClick={() => setPestana(k)}
            className={cx(
              'min-h-control flex-1 rounded-lg border-2 px-5 text-base font-semibold sm:flex-none',
              pestana === k ? 'border-tinta bg-tinta text-white' : 'border-borde-fuerte bg-white text-tinta hover:bg-fondo-suave',
            )}
          >{t}</button>
        ))}
      </div>

      {pestana === 'datos' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Tarjeta titulo="Artículo">
            <Datos filas={[
              ['Código', p.codigo], ['Nombre', p.nombre], ['Códigos alternos', p.alterno], ['Aplicación', p.aplicacion],
              ['Categoría', p.categoria], ['Unidad', p.unidad], ['Ubicación', p.ubicacion],
            ]} />
          </Tarjeta>
          <Tarjeta titulo="Existencias y precios">
            <Datos filas={[
              ['Stock', <span key="s" className="num text-xl font-bold">{cantidadConUnidad(p.stock, p.unidad)}</span>],
              ['Stock mínimo', cantidad(p.stock_min ?? 0)],
              ['Precio de lista (sin IVA)', dinero(p.precio, 4)],
              ['Precio de oferta (sin IVA)', p.precio_oferta !== null ? dinero(p.precio_oferta, 4) : 'Sin oferta'],
              ['IVA', `${p.iva_pct}%`],
              ['Precio al público (con IVA)', <Dinero key="pvp" valor={pvpVigente(p)} grande />],
              ...(enOferta(p) ? [['Lista con IVA', dinero(pvp(p.precio, p.iva_pct))] as [string, string]] : []),
              ['Vendido este año', cantidad(p.vendido_anio ?? 0)],
              ['Última venta', p.ultima_venta ? `${fechaCorta(p.ultima_venta)} (${hace(p.ultima_venta)})` : 'Nunca'],
            ]} />
          </Tarjeta>
          <SoloRol roles={['propietario', 'contadora']}>
            <BloqueCostos id={p.id} version={version} puedeEditar={esDueno} onCorregir={() => setCosto(true)} className="lg:col-span-2" />
          </SoloRol>
        </div>
      ) : (
        <Movimientos productoId={p.id} version={version} unidad={p.unidad} />
      )}

      {editar ? <FormProducto abierto producto={p} onCerrar={() => setEditar(false)} onGuardado={() => { setEditar(false); recargar(); }} /> : null}
      {ajustar ? <AjustarStock abierto stock={p.stock} id={p.id} codigo={p.codigo} onCerrar={() => setAjustar(false)} onListo={() => { setAjustar(false); recargar(); }} /> : null}
      {costo ? <CorregirCosto abierto id={p.id} onCerrar={() => setCosto(false)} onListo={() => { setCosto(false); recargar(); }} /> : null}
    </>
  );
}

function BuscandoArticulo() {
  const [espera, setEspera] = useState(true);
  useEffect(() => { const t = setTimeout(() => setEspera(false), 6000); return () => clearTimeout(t); }, []);
  if (espera) return <Cargando texto="Buscando el artículo…" />;
  return <Vacio icono="inventario" titulo="No encontramos ese artículo" texto="Puede que se haya borrado o que aún no llegue a este equipo." accion={<Boton href="/inventario">Volver al inventario</Boton>} />;
}

function Datos({ filas }: { filas: [string, React.ReactNode][] }) {
  return (
    <dl className="divide-y divide-borde">
      {filas.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="text-suave">{k}</dt>
          <dd className="min-w-0 text-right font-medium text-tinta">{v === null || v === '' ? '—' : v}</dd>
        </div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------- Movimientos (kardex)
const POR_PAGINA = 25;

function Movimientos({ productoId, version, unidad }: { productoId: number; version: number; unidad: string }) {
  const [filas, setFilas] = useState<Movimiento[]>([]);
  const [hayMas, setHayMas] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async (desde: number) => {
    setCargando(true); setError(null);
    // Una sola consulta por página; se pide una fila de más para saber si hay otra página.
    const { data, error: e } = await supabase.from('movimientos').select('*').eq('producto_id', productoId)
      .order('fecha', { ascending: false }).order('id', { ascending: false }).range(desde, desde + POR_PAGINA);
    if (e) { setError(e.message); setCargando(false); return; }
    const lote = (data ?? []) as Movimiento[];
    setHayMas(lote.length > POR_PAGINA);
    setFilas((prev) => (desde === 0 ? lote.slice(0, POR_PAGINA) : [...prev, ...lote.slice(0, POR_PAGINA)]));
    setCargando(false);
  }, [productoId]);

  useEffect(() => { void cargar(0); }, [cargar, version]);

  const columnas: Columna<Movimiento>[] = [
    { clave: 'fecha', titulo: 'Fecha', principal: true, render: (m) => <span className="num">{fechaHora(m.fecha)}</span> },
    { clave: 'tipo', titulo: 'Qué pasó', render: (m) => tipoEnPalabras(m.tipo) },
    { clave: 'cantidad', titulo: 'Cantidad', numerica: true,
      render: (m) => <span className={cx('font-semibold', m.cantidad < 0 ? 'text-peligro' : 'text-ok-oscuro')}>{m.cantidad > 0 ? '+' : ''}{cantidadConUnidad(m.cantidad, unidad)}</span> },
    { clave: 'despues', titulo: 'Quedó', numerica: true, render: (m) => cantidad(m.stock_despues) },
    { clave: 'nota', titulo: 'Nota', render: (m) => <span className="text-suave">{m.nota || '—'}</span> },
    { clave: 'doc', titulo: 'Documento', render: (m) => <span className="text-suave">{documentoMov(m.ref_tabla, m.ref_id)}</span> },
  ];

  return (
    <div>
      {error ? <p role="alert" className="mb-3 text-peligro">No se pudo cargar: {error}</p> : null}
      <Tabla columnas={columnas} filas={filas} idFila={(m) => m.id} cargando={cargando && filas.length === 0}
        vacio={<Vacio icono="inventario" titulo="Sin movimientos" texto="Aquí aparecerán las ventas, compras y ajustes de este artículo." />} />
      {hayMas ? (
        <div className="mt-4 flex justify-center">
          <Boton variante="secundario" tamano="lg" cargando={cargando} onClick={() => void cargar(filas.length)}>Ver movimientos anteriores</Boton>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- Costos (solo propietario y contadora)
interface Compra {
  fecha: string; proveedor: string | null; cantidad: number; costo_unit: number; atipico: boolean;
  compra_item_id: number; numero_factura: string | null; motivo_atipico: string | null;
}

const FUENTES: Record<FuenteCosto, string> = {
  compra: 'Factura de compra', kohinor: 'Sistema anterior (Kohinor)', estimado: 'Estimado', manual: 'Puesto a mano',
};

function Sparkline({ valores }: { valores: number[] }) {
  if (valores.length < 2) return null;
  const w = 140, h = 36, m = 4;
  const min = Math.min(...valores), max = Math.max(...valores);
  const rango = max - min || 1;
  const pts = valores.map((v, i) => [m + (i * (w - 2 * m)) / (valores.length - 1), h - m - ((v - min) / rango) * (h - 2 * m)]);
  const ult = pts[pts.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img"
      aria-label={`Evolución de lo que pagó: de ${dinero(valores[0], 4)} a ${dinero(valores[valores.length - 1], 4)}`}>
      <polyline points={pts.map((q) => q.join(',')).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="text-suave" />
      <circle cx={ult[0]} cy={ult[1]} r="4" className="fill-marca" />
    </svg>
  );
}

/** Flecha con texto (nunca solo color): compara una compra con la anterior. */
function Comparacion({ ahora, antes }: { ahora: number; antes: number | null }) {
  if (antes === null || antes <= 0) return <span className="text-suave">—</span>;
  const d = ((ahora - antes) / antes) * 100;
  if (Math.abs(d) < 0.5) return <span className="text-suave">= igual</span>;
  return d > 0
    ? <span className="font-semibold text-aviso-oscuro">▲ más caro ({porcentaje(Math.round(d * 10) / 10)})</span>
    : <span className="font-semibold text-ok-oscuro">▼ más barato ({porcentaje(Math.round(-d * 10) / 10)})</span>;
}

function BloqueCostos({ id, version, puedeEditar, onCorregir, className }: {
  id: number; version: number; puedeEditar: boolean; onCorregir: () => void; className?: string;
}) {
  const p = useProducto(id);
  const k = useCosto(id);
  const [compras, setCompras] = useState<Compra[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const { data, error: e } = await supabase.from('v_producto_compras')
        .select('compra_item_id,fecha,proveedor,cantidad,costo_unit,atipico,numero_factura,motivo_atipico').eq('producto_id', id)
        .order('fecha', { ascending: false }).order('compra_item_id', { ascending: false }).limit(40);
      if (!vivo) return;
      if (e) { setError(e.message); setCompras([]); } else setCompras((data ?? []) as Compra[]);
    })();
    return () => { vivo = false; };
  }, [id, version]);

  if (!p) return null;
  const costoBase = k ? (k.costo_ultimo ?? k.costo_promedio) : null;
  const vigente = precioVigente(p);
  const mg = costoBase !== null && costoBase !== undefined ? margen(vigente, costoBase) : null;
  const estimado = !k || !k.confiable || k.fuente === 'estimado';

  const normales = (compras ?? []).filter((c) => !c.atipico); // de la más nueva a la más vieja
  const ultimo = normales[0] ?? null;
  const sumaCant = normales.reduce((s, c) => s + (c.cantidad > 0 ? c.cantidad : 0), 0);
  const promedio = sumaCant > 0 ? normales.reduce((s, c) => s + (c.cantidad > 0 ? c.cantidad * c.costo_unit : 0), 0) / sumaCant : null;
  const cronologico = [...normales].reverse().slice(-20).map((c) => c.costo_unit);

  const columnas: Columna<Compra>[] = [
    { clave: 'fecha', titulo: 'Fecha', principal: true, render: (c) => <span className="num">{fechaCorta(c.fecha)}</span> },
    { clave: 'proveedor', titulo: 'Proveedor', render: (c) => c.proveedor ?? '—' },
    { clave: 'cantidad', titulo: 'Cantidad', numerica: true, render: (c) => cantidad(c.cantidad) },
    { clave: 'costo', titulo: 'Costo unitario', numerica: true, render: (c) => dinero(c.costo_unit, 4) },
    { clave: 'cmp', titulo: 'Frente a la compra anterior', render: (c) => {
      if (c.atipico) return (
        <span className="flex flex-col items-start gap-1">
          <Pildora estado="aviso">Precio raro: no cuenta</Pildora>
          {c.motivo_atipico ? <span className="text-sm text-suave">{c.motivo_atipico}</span> : null}
        </span>
      );
      const i = normales.indexOf(c);
      return <Comparacion ahora={c.costo_unit} antes={normales[i + 1]?.costo_unit ?? null} />;
    } },
  ];

  return (
    <Tarjeta
      className={className} titulo="Costos" realce={estimado ? 'aviso' : undefined}
      acciones={puedeEditar ? <Boton variante="secundario" onClick={onCorregir}>{estimado ? 'Confirmar costo' : 'Corregir costo'}</Boton> : undefined}
    >
      {estimado ? (
        <p className="mb-4 flex flex-wrap items-center gap-2">
          <Pildora estado="aviso">Costo estimado: confírmelo</Pildora>
          <span className="text-suave">No lo use para fijar precios hasta confirmarlo.</span>
        </p>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Datos filas={[
          ['Costo último', k?.costo_ultimo != null ? dinero(k.costo_ultimo, 4) : '—'],
          ['Costo promedio', k?.costo_promedio != null ? dinero(k.costo_promedio, 4) : '—'],
          ['Confiable', k ? (k.confiable ? 'Sí' : 'No') : '—'],
          ['Fuente', k?.fuente ? FUENTES[k.fuente] : '—'],
          ['Última compra', k?.ultima_compra ? `${fechaCorta(k.ultima_compra)}${k.ultimo_proveedor ? ` · ${k.ultimo_proveedor}` : ''}` : '—'],
        ]} />
        <Datos filas={[
          ['Precio de venta (sin IVA)', dinero(vigente, 4)],
          ['Margen actual', mg === null ? '—' : porcentaje(Math.round(mg * 10) / 10)],
          ['Ganancia por unidad', costoBase != null ? dinero(vigente - costoBase, 4) : '—'],
        ]} />
      </div>

      <h3 className="mb-2 mt-6 font-display text-lg font-bold uppercase tracking-wide">Lo que ha pagado en sus compras</h3>
      {compras === null ? <Cargando texto="Buscando compras…" /> : error ? <p role="alert" className="text-peligro">No se pudo cargar: {error}</p> : compras.length === 0 ? (
        <p className="text-suave">Todavía no hay compras registradas de este artículo.</p>
      ) : (
        <>
          <div className="mb-4 grid gap-3 rounded-lg bg-fondo-suave p-4 sm:grid-cols-3">
            <div>
              <p className="text-sm uppercase tracking-wide text-suave">Último precio que compró</p>
              <p className="num text-2xl font-bold">{ultimo ? dinero(ultimo.costo_unit, 4) : '—'}</p>
              {ultimo ? <p className="text-sm text-suave">{fechaCorta(ultimo.fecha)}{ultimo.proveedor ? ` · ${ultimo.proveedor}` : ''}</p> : null}
            </div>
            <div>
              <p className="text-sm uppercase tracking-wide text-suave">Promedio de lo que compró</p>
              <p className="num text-2xl font-bold">{promedio !== null ? dinero(promedio, 4) : '—'}</p>
              <p className="text-sm text-suave">Ponderado por cantidad, {numero(normales.length, 0)} compras normales</p>
            </div>
            <div>
              <p className="text-sm uppercase tracking-wide text-suave">¿Más caro o más barato?</p>
              <p className="text-lg">
                {ultimo && promedio !== null ? <><Comparacion ahora={ultimo.costo_unit} antes={promedio} /><span className="text-suave"> frente al promedio</span></> : '—'}
              </p>
              <div className="mt-1"><Sparkline valores={cronologico} /></div>
            </div>
          </div>
          <Tabla columnas={columnas} filas={compras} idFila={(c) => c.compra_item_id} />
        </>
      )}
    </Tarjeta>
  );
}

// ---------------------------------------------------------------- Ajustar stock
function AjustarStock({ abierto, id, codigo, stock, onCerrar, onListo }: {
  abierto: boolean; id: number; codigo: string; stock: number; onCerrar: () => void; onListo: () => void;
}) {
  const toast = useToast();
  const [nuevo, setNuevo] = useState<number | null>(stock);
  const [motivo, setMotivo] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dif = nuevo === null ? 0 : nuevo - stock;

  const guardar = async () => {
    setError(null);
    if (nuevo === null) return setError('Escriba cuántas unidades hay.');
    if (nuevo < 0) return setError('El stock no puede ser negativo.');
    if (!motivo.trim()) return setError('Escriba el motivo del ajuste.');
    setGuardando(true);
    try {
      await stockAjustar(id, nuevo, motivo.trim());
      await sincronizar();
      toast.ok(`Stock de ${codigo} ajustado a ${cantidad(nuevo)}`);
      onListo();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo ajustar.'); toast.error(e); } finally { setGuardando(false); }
  };

  return (
    <Modal abierto={abierto} onCerrar={onCerrar} titulo={`Ajustar stock de ${codigo}`}
      pie={<><Boton variante="secundario" onClick={onCerrar} disabled={guardando}>Cancelar</Boton><Boton tamano="lg" cargando={guardando} onClick={guardar}>Guardar ajuste</Boton></>}>
      <div className="grid gap-4">
        <p className="text-lg">En el sistema hay <strong className="num">{cantidad(stock)}</strong>.</p>
        <CampoNumero label="Cuántas unidades hay en realidad" prefijo="" decimales={2} fijo={false} min={0} valor={nuevo} onCambio={setNuevo}
          onEnter={() => void guardar()}
          ayuda={nuevo !== null && dif !== 0 ? `Diferencia: ${dif > 0 ? '+' : ''}${cantidad(dif)}` : undefined} />
        <Campo label="Motivo (obligatorio)" requerido value={motivo} onChange={(e) => setMotivo(e.target.value)}
          placeholder="Ejemplo: se contó en la percha y faltaban 2" onKeyDown={(e) => { if (e.key === 'Enter') void guardar(); }} />
        {error ? <p role="alert" className="text-base font-medium text-peligro">{error}</p> : null}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Confirmar o corregir costo
function CorregirCosto({ abierto, id, onCerrar, onListo }: { abierto: boolean; id: number; onCerrar: () => void; onListo: () => void }) {
  const toast = useToast();
  const k = useCosto(id);
  const [valor, setValor] = useState<number | null>(k?.costo_ultimo ?? k?.costo_promedio ?? null);
  const [confiable, setConfiable] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const guardar = async () => {
    setError(null);
    if (valor === null || valor < 0) return setError('Escriba el costo por unidad, sin IVA.');
    setGuardando(true);
    try {
      await costoGuardar(id, valor, confiable);
      await sincronizar();
      toast.ok('Costo guardado');
      onListo();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar.'); toast.error(e); } finally { setGuardando(false); }
  };

  return (
    <Modal abierto={abierto} onCerrar={onCerrar} titulo="Confirmar o corregir el costo"
      pie={<><Boton variante="secundario" onClick={onCerrar} disabled={guardando}>Cancelar</Boton><Boton tamano="lg" cargando={guardando} onClick={guardar}>Guardar costo</Boton></>}>
      <div className="grid gap-4">
        <CampoNumero label="Costo por unidad (sin IVA)" decimales={4} valor={valor} onCambio={setValor} min={0} onEnter={() => void guardar()}
          ayuda="Lo que le cuesta cada unidad al comprarla" />
        <Casilla marcada={confiable} onCambio={setConfiable} etiqueta="Estoy seguro de este costo" descripcion="Si no está seguro, déjelo sin marcar y seguirá apareciendo como estimado" />
        <p className="text-suave">Esto cambia el costo último. El promedio solo se reemplaza si no había uno confiable.</p>
        {error ? <p role="alert" className="text-base font-medium text-peligro">{error}</p> : null}
      </div>
    </Modal>
  );
}
