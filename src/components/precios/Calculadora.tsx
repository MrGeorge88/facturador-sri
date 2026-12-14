'use client';
import { useEffect, useMemo, useState } from 'react';
import { cantidad, dinero, fechaCorta, redondear } from '../../lib/formato';
import { margen, preciosAplicar, pvp, sincronizar, useConfig, useCosto, useProducto } from '../../lib/datos';
import { Boton, CampoNumero, Chips, Modal, useToast } from '../ui';
import { claseMargen, PildoraMargen } from './PildoraMargen';
import { ConfirmarCosto } from './ConfirmarCosto';
import { esCm, margenDePvp, sugerirPrecio } from './calculos';

const FUENTE: Record<string, string> = { compra: 'una compra', kohinor: 'el sistema anterior (Kohinor)', estimado: 'una estimación', manual: 'una corrección manual' };

/** Calculadora de precio (hoja). Se abre desde cualquier fila, desde el buscador o con /precios?producto=<id>. */
export function Calculadora({ productoId, onCerrar }: { productoId: number | null; onCerrar: () => void }) {
  const toast = useToast();
  const { config } = useConfig();
  const p = useProducto(productoId);
  const c = useCosto(productoId);
  const [m, setM] = useState<number | null>(config.margen_defecto);
  const [pvpTecleado, setPvpTecleado] = useState<number | null>(null);
  const [base, setBase] = useState<'ultimo' | 'promedio'>('ultimo');
  const [aplicando, setAplicando] = useState(false);
  const [editandoCosto, setEditandoCosto] = useState(false);

  useEffect(() => {
    setM(config.margen_defecto); setPvpTecleado(null); setEditandoCosto(false);
    setBase('ultimo');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productoId]);

  const ult = c?.costo_ultimo ?? null;
  const prom = c?.costo_promedio ?? null;
  const baseEfectiva: 'ultimo' | 'promedio' = base === 'ultimo' ? (ult !== null ? 'ultimo' : 'promedio') : (prom !== null ? 'promedio' : 'ultimo');
  const costo = baseEfectiva === 'ultimo' ? ult ?? prom : prom ?? ult;

  const calc = useMemo(() => {
    if (!p || costo === null || costo <= 0) return null;
    const iva = p.iva_pct;
    const s = m !== null ? sugerirPrecio(costo, m, iva, p.unidad) : null;
    const pvpFinal = pvpTecleado ?? s?.pvpRedondo ?? null;
    if (pvpFinal === null || pvpFinal <= 0) return { s, pvpFinal: null as number | null, sinFinal: null as number | null, margenFinal: null as number | null, gananciaU: null as number | null };
    const d = margenDePvp(pvpFinal, iva, costo);
    return { s, pvpFinal, sinFinal: d.sinIva, margenFinal: d.margen, gananciaU: d.gananciaUnidad };
  }, [p, costo, m, pvpTecleado]);

  if (!p) return null;
  const iva = p.iva_pct;
  const pvpHoy = pvp(p.precio, iva);
  const margenHoy = costo !== null ? margen(p.precio, costo) : null;
  const diff = calc?.pvpFinal ? redondear(calc.pvpFinal - pvpHoy, 2) : null;
  const vendido = p.vendido_anio ?? 0;
  const efecto = (() => {
    if (diff === null || !calc?.sinFinal) return '';
    if (Math.abs(diff) < 0.005) return 'Es el mismo precio de hoy.';
    const extra = redondear(Math.abs(calc.sinFinal - p.precio) * vendido, 2);
    const base1 = `${diff > 0 ? 'Sube' : 'Baja'} ${dinero(Math.abs(diff))} por unidad${esCm(p.unidad) ? ' (por cm)' : ''}.`;
    return vendido > 0
      ? `${base1} Con lo vendido este año (${cantidad(vendido)} ${esCm(p.unidad) ? 'cm' : 'unidades'}) habría ganado ${dinero(extra)} ${diff > 0 ? 'más' : 'menos'}.`
      : `${base1} Este año no se vendió, así que no cambia lo ganado.`;
  })();

  const usar = async () => {
    if (!calc?.sinFinal) return;
    setAplicando(true);
    try {
      await preciosAplicar([{ producto_id: p.id, precio: calc.sinFinal }]);
      await sincronizar();
      toast.ok(`Precio de ${p.codigo} actualizado a ${dinero(calc.pvpFinal)} con IVA`);
      setPvpTecleado(null);
    } catch (e) {
      toast.error(e);
    } finally {
      setAplicando(false);
    }
  };

  const opcionesMargen = config.margenes.map((x) => ({ valor: x, etiqueta: `${x} %` }));
  const unidad = esCm(p.unidad) ? ' por cm' : '';

  return (
    <Modal abierto onCerrar={onCerrar} titulo="Calculadora de precio" ancho="lg" modo="auto" pie={<Boton variante="secundario" onClick={onCerrar}>Cerrar</Boton>}>
      <div className="space-y-5" data-testid="calculadora" data-producto={p.id}>
        <div>
          <p className="font-display text-3xl font-extrabold leading-tight [overflow-wrap:anywhere]" data-testid="calc-codigo">{p.codigo}</p>
          <p className="text-xl text-tinta">{p.nombre}</p>
          <p className="text-base text-suave">Hay {cantidad(p.stock)} en bodega · Se vendieron {cantidad(vendido)} este año</p>
        </div>

        {/* Costo */}
        <section className="space-y-2 rounded-xl bg-fondo-suave p-4" aria-label="Costo">
          <h3 className="font-display text-xl font-bold uppercase tracking-wide">Lo que le cuesta</h3>
          {costo === null ? (
            <p role="alert" className="text-lg font-semibold text-peligro-oscuro">Este artículo no tiene costo registrado. Escríbalo para poder calcular.</p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-lg tabular-nums">
              <dt className="text-suave">Costo último</dt><dd className="text-right font-semibold" data-testid="calc-costo-ultimo">{ult !== null ? dinero(ult, 4) : '—'}</dd>
              <dt className="text-suave">Costo promedio</dt><dd className="text-right font-semibold">{prom !== null ? dinero(prom, 4) : '—'}</dd>
              <dt className="text-suave">De dónde viene</dt><dd className="text-right">{c?.fuente ? FUENTE[c.fuente] ?? c.fuente : '—'}</dd>
              <dt className="text-suave">Última compra</dt><dd className="text-right">{c?.ultima_compra ? fechaCorta(c.ultima_compra) : '—'}{c?.ultimo_proveedor ? ` · ${c.ultimo_proveedor}` : ''}</dd>
            </dl>
          )}
          {c && c.confiable === false ? (
            <p role="alert" data-testid="calc-costo-estimado" className="rounded-lg border-2 border-aviso bg-aviso-claro/60 p-3 text-base font-semibold text-aviso-oscuro">
              Costo estimado: no es un dato confirmado. Confírmelo antes de fijar el precio.
            </p>
          ) : null}
          {ult !== null && prom !== null && Math.abs(ult - prom) > 0.0001 ? (
            <Chips<'ultimo' | 'promedio'> etiqueta="Calcular sobre" valor={baseEfectiva} onCambio={setBase} opciones={[{ valor: 'ultimo', etiqueta: 'Costo último' }, { valor: 'promedio', etiqueta: 'Costo promedio' }]} />
          ) : null}
          {costo === null || (c && c.confiable === false) || editandoCosto ? (
            <div className="pt-1"><ConfirmarCosto productoId={p.id} inicial={costo} onHecho={() => setEditandoCosto(false)} /></div>
          ) : <Boton variante="fantasma" onClick={() => setEditandoCosto(true)}>Corregir el costo</Boton>}
        </section>

        {/* Hoy */}
        <section className="space-y-2" aria-label="Precio de hoy">
          <h3 className="font-display text-xl font-bold uppercase tracking-wide">Precio de hoy</h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-lg tabular-nums">
            <dt className="text-suave">Sin IVA</dt><dd className="text-right font-semibold" data-testid="calc-precio-sin">{dinero(p.precio, 4)}{unidad}</dd>
            <dt className="text-suave">Con IVA ({iva} %)</dt><dd className="text-right font-semibold" data-testid="calc-precio-con">{dinero(pvpHoy)}{unidad}</dd>
            <dt className="text-suave">Margen de hoy</dt><dd className="text-right"><PildoraMargen valor={margenHoy} /></dd>
            <dt className="text-suave">Ganancia por unidad</dt><dd className={`text-right font-semibold ${claseMargen(margenHoy)}`}>{costo !== null ? dinero(p.precio - costo) : '—'}</dd>
          </dl>
          {p.precio_oferta !== null ? <p className="rounded-lg bg-info-claro p-3 text-base">Está en oferta a {dinero(pvp(p.precio_oferta, iva))} con IVA. Cambiar el precio de lista no quita la oferta.</p> : null}
          <p className="text-base text-suave">Margen = lo que gana sobre el precio de venta, sin IVA.</p>
        </section>

        {costo !== null && costo > 0 ? (
          <section className="space-y-4" aria-label="Calcular">
            <h3 className="font-display text-xl font-bold uppercase tracking-wide">¿Cuánto quiere ganar?</h3>
            <Chips<number> etiqueta="Margen" opciones={opcionesMargen} valor={opcionesMargen.some((o) => o.valor === m) ? m : null} onCambio={(v) => { setM(v); setPvpTecleado(null); }} />
            <div className="flex flex-wrap items-center gap-4">
              <CampoNumero label="Margen" prefijo="" sufijo="%" decimales={1} fijo={false} min={0} max={90} valor={m} onCambio={(v) => { setM(v); setPvpTecleado(null); }} claseContenedor="w-36" />
              <input
                type="range" min={0} max={70} step={1} value={Math.min(70, m ?? 0)} aria-label="Margen, deslizador"
                onChange={(e) => { setM(Number(e.target.value)); setPvpTecleado(null); }} className="h-10 min-w-[12rem] flex-1 accent-marca"
              />
            </div>

            {calc?.s && pvpTecleado === null ? (
              <div className="space-y-1 rounded-xl border border-borde p-4" data-testid="calc-sugerido">
                <p className="text-base text-suave">Precio sugerido</p>
                <dl className="grid grid-cols-2 gap-x-4 text-lg tabular-nums">
                  <dt className="text-suave">Sin IVA</dt><dd className="text-right font-semibold" data-testid="calc-sugerido-sin">{dinero(calc.s.sinIva)}</dd>
                  <dt className="text-suave">Con IVA, sin redondear</dt><dd className="text-right font-semibold" data-testid="calc-sugerido-crudo">{dinero(calc.s.conIvaCrudo)}</dd>
                </dl>
                <p className="pt-1 text-base text-suave">Precio redondo con IVA</p>
                <p className="font-display text-5xl font-extrabold tabular-nums text-tinta" data-testid="calc-redondo">{dinero(calc.s.pvpRedondo)}<span className="text-xl font-semibold">{unidad}</span></p>
              </div>
            ) : null}

            <CampoNumero
              label="O escriba el precio final con IVA" valor={pvpTecleado} onCambio={setPvpTecleado} placeholder="Ej. 12.50"
              ayuda={pvpTecleado !== null ? 'Se usa el precio que escribió. Borre el campo para volver al sugerido.' : undefined}
            />

            {calc?.pvpFinal ? (
              <div className="space-y-2 rounded-xl bg-fondo-suave p-4" data-testid="calc-resultado">
                <dl className="grid grid-cols-2 items-center gap-x-4 gap-y-1 text-lg tabular-nums">
                  <dt className="text-suave">Precio final con IVA</dt><dd className="text-right text-2xl font-bold" data-testid="calc-final">{dinero(calc.pvpFinal)}</dd>
                  <dt className="text-suave">Margen real</dt><dd className="text-right" data-testid="calc-margen-real"><PildoraMargen valor={calc.margenFinal} /></dd>
                  <dt className="text-suave">Ganancia por unidad</dt><dd className="text-right font-semibold">{calc.gananciaU !== null ? dinero(calc.gananciaU) : '—'}</dd>
                </dl>
                <p className="text-lg font-semibold" data-testid="calc-efecto">{efecto}</p>
                {calc.margenFinal !== null && calc.margenFinal < 0 ? <p role="alert" className="font-semibold text-peligro">Con ese precio perdería plata en cada unidad.</p> : null}
                <Boton tamano="xl" bloque cargando={aplicando} onClick={usar} data-testid="btn-usar-precio">Usar este precio</Boton>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </Modal>
  );
}

