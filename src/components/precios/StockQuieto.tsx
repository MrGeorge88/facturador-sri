'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cantidad, dinero, fechaCorta, hoyGuayaquil, redondear } from '../../lib/formato';
import { ofertaFijar, pvp, sincronizar, useConfig } from '../../lib/datos';
import { Boton, Campo, CampoNumero, Casilla, Chips, Confirmacion, Pildora, Tarjeta, useToast } from '../ui';
import {
  esCm, esStockQuieto, grupoLiquidar, LIQ_OFRECER_DINERO, LIQ_YA_DINERO, LIQ_YA_UNIDAD, ofertaPara, textoWhatsApp,
  type FilaProducto, type GrupoLiquidar,
} from './calculos';
import { useMas } from './datos';

const LOTE = 200;
const UMBRALES = [
  { valor: 0, etiqueta: 'Todo el stock quieto' }, { valor: 90, etiqueta: 'Más de 3 meses' },
  { valor: 180, etiqueta: 'Más de 6 meses' }, { valor: 365, etiqueta: 'Más de 1 año' },
];
const GRUPOS: { id: GrupoLiquidar; titulo: string; texto: string }[] = [
  { id: 'ya', titulo: 'Liquidar ya', texto: `Aquí está la plata parada: cada artículo tiene ${dinero(LIQ_YA_DINERO, 0)} o más en bodega, o cuesta ${dinero(LIQ_YA_UNIDAD, 0)} o más por unidad.` },
  { id: 'ofrecer', titulo: 'Ofrecer a talleres', texto: `Entre ${dinero(LIQ_OFRECER_DINERO, 0)} y ${dinero(LIQ_YA_DINERO, 0)} parados por artículo. Ofrézcalos a talleres y mecánicos con la lista para WhatsApp de abajo.` },
  { id: 'dejar', titulo: 'Surtido: dejar', texto: `Menos de ${dinero(LIQ_OFRECER_DINERO, 0)} parados por artículo. Los repuestos baratos y específicos son lo que hace que su almacén sea el que sí lo tiene; rematarlos recupera casi nada.` },
];

interface Quieto { f: FilaProducto; grupo: GrupoLiquidar; costoUnit: number; pvpLista: number }

export function StockQuieto({ filas }: { filas: FilaProducto[] }) {
  const toast = useToast();
  const { config } = useConfig();
  const hoy = hoyGuayaquil();
  const [umbral, setUmbral] = useState(0);
  const [grupo, setGrupo] = useState<GrupoLiquidar>('ya');
  const [nivel, setNivel] = useState<number | 'otro'>(0);
  const [otro, setOtro] = useState<number | null>(15);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [conf, setConf] = useState<Set<number>>(new Set());
  const [confirmando, setConfirmando] = useState(false);
  const [quitando, setQuitando] = useState<'todas' | null>(null);
  const [ocupado, setOcupado] = useState<number | 'plan' | 'todas' | null>(null);

  const quietos = useMemo(() => {
    const r: Quieto[] = [];
    for (const f of filas) {
      if (!esStockQuieto(f.p, umbral, hoy)) continue;
      const costoUnit = f.costo ?? 0;
      r.push({ f, grupo: grupoLiquidar(f.valorCosto, costoUnit), costoUnit, pvpLista: pvp(f.p.precio, f.p.iva_pct) });
    }
    return r.sort((a, b) => b.f.valorCosto - a.f.valorCosto);
  }, [filas, umbral, hoy]);

  const totales = useMemo(() => {
    const t = { costo: 0, precio: 0, n: quietos.length, porGrupo: { ya: { n: 0, m: 0 }, ofrecer: { n: 0, m: 0 }, dejar: { n: 0, m: 0 } } as Record<GrupoLiquidar, { n: number; m: number }> };
    for (const q of quietos) { t.costo += q.f.valorCosto; t.precio += q.f.p.stock * q.f.p.precio; t.porGrupo[q.grupo].n++; t.porGrupo[q.grupo].m += q.f.valorCosto; }
    return t;
  }, [quietos]);

  const delGrupo = useMemo(() => quietos.filter((q) => q.grupo === grupo), [quietos, grupo]);
  const { visibles, hayMas, faltan, verMas } = useMas(delGrupo, 25, `${grupo}|${umbral}`);
  const nivelPct = nivel === 'otro' ? Math.min(90, Math.max(0, otro ?? 0)) : nivel;

  /** Oferta calculada de un artículo. Con costo estimado sin confirmar se queda al costo. */
  const ofertaDe = (q: Quieto) => {
    const bloqueado = q.f.estimado && !conf.has(q.f.p.id);
    return ofertaPara(q.costoUnit, bloqueado ? 0 : nivelPct, q.f.p.iva_pct, q.f.p.unidad, q.pvpLista);
  };
  const seleccionable = (q: Quieto) => q.f.costo !== null && q.f.costo > 0 && q.f.p.precio_oferta === null && ofertaDe(q).pvp < q.pvpLista - 0.004;

  const plan = useMemo(() => {
    let n = 0, costo = 0, caja = 0;
    const items: { q: Quieto; o: ReturnType<typeof ofertaDe> }[] = [];
    for (const q of quietos) {
      if (!sel.has(q.f.p.id) || !seleccionable(q)) continue;
      const o = ofertaDe(q);
      items.push({ q, o }); n++; costo += q.f.valorCosto; caja += q.f.p.stock * o.sinIva;
    }
    return { n, costo: redondear(costo, 2), caja: redondear(caja, 2), perdida: Math.max(0, redondear(costo - caja, 2)), items };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quietos, sel, conf, nivelPct]);

  const marcarTop = () => {
    const ids = delGrupo.filter(seleccionable).slice(0, 20).map((q) => q.f.p.id);
    setSel(new Set(ids));
  };

  const ponerOferta = async () => {
    setOcupado('plan');
    try {
      for (let k = 0; k < plan.items.length; k += LOTE) {
        await ofertaFijar(plan.items.slice(k, k + LOTE).map(({ q, o }) => ({ producto_id: q.f.p.id, precio_oferta: o.sinIva })));
      }
      await sincronizar();
      toast.ok(`${plan.items.length} ${plan.items.length === 1 ? 'artículo en oferta' : 'artículos en oferta'}. El facturador ya cobra ese precio.`);
      setSel(new Set());
    } catch (e) {
      toast.error(e);
    } finally {
      setOcupado(null);
      setConfirmando(false);
    }
  };

  // ---------------------------------------------------------------- Ofertas vigentes
  const ofertas = useMemo(() => filas.filter((f) => f.p.precio_oferta !== null).sort((a, b) => a.p.codigo.localeCompare(b.p.codigo)), [filas]);
  const masOfertas = useMas(ofertas, 15);
  const quitar = async (ids: number[], quien: number | 'todas') => {
    setOcupado(quien);
    try {
      for (let k = 0; k < ids.length; k += LOTE) await ofertaFijar(ids.slice(k, k + LOTE).map((id) => ({ producto_id: id, precio_oferta: null })));
      await sincronizar();
      toast.ok(ids.length === 1 ? 'Oferta quitada' : `${ids.length} ofertas quitadas`);
    } catch (e) {
      toast.error(e);
    } finally {
      setOcupado(null);
      setQuitando(null);
    }
  };

  const generado = useMemo(
    () => textoWhatsApp(ofertas.map((f) => ({ codigo: f.p.codigo, nombre: f.p.nombre, antes: pvp(f.p.precio, f.p.iva_pct), ahora: pvp(f.p.precio_oferta as number, f.p.iva_pct), stock: f.p.stock, porCm: esCm(f.p.unidad) })), config.direccion, config.nombre_comercial),
    [ofertas, config.direccion, config.nombre_comercial],
  );
  const [editado, setEditado] = useState<string | null>(null);
  useEffect(() => setEditado(null), [generado]);
  const area = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const copiar = async () => {
    const texto = editado ?? generado;
    try {
      await navigator.clipboard.writeText(texto);
      toast.ok('Texto copiado. Péguelo en WhatsApp: desde aquí no se envía nada.');
    } catch {
      area.current?.focus(); area.current?.select();
      toast.aviso('Texto seleccionado. Cópielo con Ctrl+C o manteniendo presionado.');
    }
  };

  return (
    <div className="space-y-5">
      <Tarjeta titulo="Stock quieto y liquidación">
        <p className="mb-4 text-base text-suave">Artículos con unidades en bodega que no se han vendido este año. La plata parada a costo es lo que le costó comprarlos.</p>
        <Chips<number> etiqueta="Sin venderse" valor={umbral} onCambio={setUmbral} opciones={UMBRALES} />
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="liq-resumen">
          <Cifra t="Plata parada, a costo" v={dinero(totales.costo)} fuerte testid="liq-costo" />
          <Cifra t="Si se vendiera a su precio, sin IVA" v={dinero(totales.precio)} />
          <Cifra t="Artículos quietos" v={totales.n.toLocaleString('en-US')} />
        </div>
        <div className="mt-4"><Chips<GrupoLiquidar> etiqueta="Grupo de liquidación" valor={grupo} onCambio={setGrupo}
          opciones={GRUPOS.map((g) => ({ valor: g.id, etiqueta: `${g.titulo} · ${totales.porGrupo[g.id].n} · ${dinero(totales.porGrupo[g.id].m, 0)}` }))} /></div>
        <p className="my-3 text-lg" data-testid="liq-grupo-texto">{GRUPOS.find((g) => g.id === grupo)?.texto}</p>

        <div className="rounded-xl border border-borde p-4">
          <p className="mb-2 text-lg font-semibold">Precio de liquidación (sobre el costo)</p>
          <Chips<number | 'otro'>
            etiqueta="Nivel" valor={nivel} onCambio={setNivel}
            opciones={[{ valor: 0, etiqueta: 'A costo' }, { valor: 10, etiqueta: 'Costo −10 %' }, { valor: 20, etiqueta: 'Costo −20 %' }, { valor: 30, etiqueta: 'Costo −30 %' }, { valor: 'otro', etiqueta: 'Otro' }]}
          />
          {nivel === 'otro' ? <div className="mt-3"><CampoNumero label="Costo menos (%)" prefijo="" sufijo="%" decimales={1} fijo={false} min={0} max={90} valor={otro} onCambio={setOtro} claseContenedor="w-44" /></div> : null}
          <p className="mt-2 text-base text-suave">“A costo” redondea hacia arriba para no perder nada. Con pérdida, el precio se redondea hacia abajo para que se vea como oferta. Los artículos con costo estimado se quedan “a costo” hasta que marque “Confirmo el costo”.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Boton variante="secundario" onClick={marcarTop}>Marcar los 20 con más plata parada</Boton>
            <Boton variante="fantasma" onClick={() => setSel(new Set())}>Quitar marcas</Boton>
          </div>
        </div>

        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div>
            {delGrupo.length === 0 ? <p className="rounded-xl border border-dashed border-borde-fuerte p-6 text-center text-lg text-suave">No hay artículos en este grupo.</p> : (
              <ul className="divide-y divide-borde overflow-hidden rounded-xl border border-borde bg-white" data-testid="liq-lista">
                {visibles.map((q) => {
                  const p = q.f.p;
                  const o = ofertaDe(q);
                  const puede = seleccionable(q);
                  const bloqueado = q.f.estimado && !conf.has(p.id);
                  return (
                    <li key={p.id} data-codigo={p.codigo} className="flex items-start gap-3 px-3 py-3">
                      <div className="pt-0.5">
                        <Casilla marcada={sel.has(p.id) && puede} disabled={!puede} onCambio={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(p.id); else n.delete(p.id); return n; })} etiqueta={<span className="sr-only">Elegir {p.codigo}</span>} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 font-display text-xl font-bold leading-tight [overflow-wrap:anywhere]">{p.codigo}{p.precio_oferta !== null ? <Pildora estado="neutro" className="!bg-info-claro !text-info">En oferta</Pildora> : null}</p>
                        <p className="text-base">{p.nombre}</p>
                        <p className="text-[0.95rem] text-suave tabular-nums">
                          Hay {cantidad(p.stock)}{esCm(p.unidad) ? ' cm' : ''} · Costo {q.f.costo !== null ? dinero(q.f.costo, 4) : 'sin dato'} · <b className="text-tinta">Parado {dinero(q.f.valorCosto)}</b>
                          {p.ultima_venta ? ` · Última venta ${fechaCorta(p.ultima_venta)}` : ''}
                        </p>
                        {q.f.estimado ? <Pildora estado="aviso">Costo estimado</Pildora> : null}
                        {q.f.costo === null ? <Pildora estado="peligro">Sin costo: no se puede calcular</Pildora> : (
                          <p className="text-lg tabular-nums" data-testid="liq-oferta">
                            Precio hoy {dinero(q.pvpLista)} → {p.precio_oferta !== null ? <b>oferta {dinero(pvp(p.precio_oferta, p.iva_pct))}</b> : o.pvp >= q.pvpLista - 0.004 ? <span className="text-suave">sin rebaja posible</span> : <b>oferta {dinero(o.pvp)}</b>}{esCm(p.unidad) ? ' por cm' : ''}
                          </p>
                        )}
                        {q.f.estimado && p.precio_oferta === null ? (
                          <Casilla marcada={conf.has(p.id)} onCambio={(v) => setConf((s) => { const n = new Set(s); if (v) n.add(p.id); else n.delete(p.id); return n; })} etiqueta="Confirmo el costo" descripcion={bloqueado ? 'Hasta entonces solo se ofrece a costo.' : undefined} />
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {hayMas ? <div className="mt-3"><Boton variante="secundario" onClick={verMas}>Ver más ({faltan} restantes)</Boton></div> : null}
          </div>

          <div className="lg:sticky lg:top-4 lg:self-start">
            <div className="space-y-3 rounded-xl border-2 border-borde-fuerte bg-fondo-suave p-4" data-testid="liq-plan">
              <p className="font-display text-xl font-bold uppercase tracking-wide">Plan de liquidación</p>
              {plan.n === 0 ? <p className="text-base text-suave">Marque artículos para ver cuánta plata vuelve.</p> : (
                <>
                  <p className="text-lg font-semibold" data-testid="liq-plan-n">{plan.n} {plan.n === 1 ? 'artículo elegido' : 'artículos elegidos'}</p>
                  <dl className="grid grid-cols-2 gap-y-1 text-lg tabular-nums">
                    <dt className="text-suave">Costo de lo elegido</dt><dd className="text-right font-semibold">{dinero(plan.costo)}</dd>
                    <dt className="text-suave">Vuelve si se vende todo</dt><dd className="text-right text-xl font-bold" data-testid="liq-caja">{dinero(plan.caja)}</dd>
                    <dt className="text-suave">Pérdida frente al costo</dt><dd className={`text-right text-xl font-bold ${plan.perdida > 0 ? 'text-peligro' : 'text-ok-oscuro'}`} data-testid="liq-perdida">{dinero(plan.perdida)}</dd>
                  </dl>
                  <p className="text-sm text-suave">Cifras sin IVA, con las unidades que hay hoy en bodega.</p>
                  {confirmando ? (
                    <Confirmacion
                      verbo="Poner en oferta" titulo={`¿Poner ${plan.n} ${plan.n === 1 ? 'artículo' : 'artículos'} en oferta?`} cargando={ocupado === 'plan'} onConfirmar={ponerOferta} onCancelar={() => setConfirmando(false)}
                      mensaje={<>El facturador cobrará el precio de oferta desde ahora. Perderá {dinero(plan.perdida)} frente al costo si se vende todo. Puede quitar la oferta cuando quiera.</>}
                    />
                  ) : <Boton tamano="xl" bloque onClick={() => setConfirmando(true)} data-testid="btn-poner-oferta">Poner en oferta</Boton>}
                </>
              )}
            </div>
          </div>
        </div>
      </Tarjeta>

      <Tarjeta titulo={`Ofertas vigentes (${ofertas.length})`}>
        {ofertas.length === 0 ? <p className="text-lg text-suave">No hay artículos en oferta.</p> : (
          <div className="space-y-4">
            <ul className="divide-y divide-borde overflow-hidden rounded-xl border border-borde" data-testid="lista-ofertas">
              {masOfertas.visibles.map((f) => (
                <li key={f.p.id} data-codigo={f.p.codigo} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="font-display text-xl font-bold leading-tight [overflow-wrap:anywhere]">{f.p.codigo}</p>
                    <p className="text-base">{f.p.nombre}</p>
                  </div>
                  <p className="text-lg tabular-nums"><span className="text-suave line-through">{dinero(pvp(f.p.precio, f.p.iva_pct))}</span> <b>{dinero(pvp(f.p.precio_oferta as number, f.p.iva_pct))}</b></p>
                  <Boton variante="secundario" cargando={ocupado === f.p.id} onClick={() => void quitar([f.p.id], f.p.id)}>Quitar oferta</Boton>
                </li>
              ))}
            </ul>
            {masOfertas.hayMas ? <Boton variante="secundario" onClick={masOfertas.verMas}>Ver más ({masOfertas.faltan})</Boton> : null}
            {quitando ? (
              <Confirmacion peligro verbo="Quitar todas las ofertas" titulo={`¿Quitar las ${ofertas.length} ofertas?`} cargando={ocupado === 'todas'} onConfirmar={() => void quitar(ofertas.map((f) => f.p.id), 'todas')} onCancelar={() => setQuitando(null)}
                mensaje="Todos esos artículos vuelven a su precio normal en el facturador." />
            ) : ofertas.length > 1 ? <Boton variante="peligro" onClick={() => setQuitando('todas')}>Quitar todas las ofertas</Boton> : null}

            <div className="rounded-xl bg-fondo-suave p-4">
              <h3 className="font-display text-xl font-bold uppercase tracking-wide">Lista para WhatsApp</h3>
              <p className="mb-2 text-base text-suave">Copie este texto y péguelo en su estado de WhatsApp o en el grupo de mecánicos. Aquí no se envía nada.</p>
              <Campo ref={area} lineas={12} aria-label="Lista de ofertas para WhatsApp" value={editado ?? generado} onChange={(e) => setEditado(e.target.value)} data-testid="texto-whatsapp" />
              <div className="mt-3"><Boton variante="secundario" icono="check" onClick={copiar} data-testid="btn-copiar-whatsapp">Copiar texto</Boton></div>
            </div>
          </div>
        )}
      </Tarjeta>
    </div>
  );
}

function Cifra({ t, v, fuerte, testid }: { t: string; v: string; fuerte?: boolean; testid?: string }) {
  return (
    <div className="rounded-xl border border-borde bg-white p-3">
      <p className="text-sm font-semibold uppercase tracking-wide text-suave">{t}</p>
      <p className={fuerte ? 'text-3xl font-bold tabular-nums' : 'text-2xl font-semibold tabular-nums'} data-testid={testid}>{v}</p>
    </div>
  );
}
