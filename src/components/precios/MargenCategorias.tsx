'use client';
import { useMemo, useState } from 'react';
import { dinero, porcentaje, redondear } from '../../lib/formato';
import { margen, preciosAplicar, pvp, sincronizar, useConfig } from '../../lib/datos';
import { Boton, Casilla, CampoNumero, Confirmacion, Tarjeta, useToast } from '../ui';
import { PildoraMargen } from './PildoraMargen';
import { FilaListado, ListaTarjeta } from './FilaListado';
import { sugerirPrecio, type FilaProducto, type MargenRealizado } from './calculos';
import { useMas } from './datos';

const SIN_CATEGORIA = 'Sin categoría';
const TODAS = '__todas__';
const LOTE = 200;

interface ItemPlan { f: FilaProducto; pvpActual: number; pvpNuevo: number; sinNuevo: number; margenActual: number; destino: number }
interface Plan { categoria: string; items: ItemPlan[]; estimadosOmitidos: number; enOfertaOmitidos: number; sinPrecioOmitidos: number }

export function MargenCategorias({ filas, margenes, periodoTexto }: { filas: FilaProducto[]; margenes: MargenRealizado[]; periodoTexto: string }) {
  const toast = useToast();
  const { config } = useConfig();
  const [metas, setMetas] = useState<Record<string, number | null>>({});
  const [conEstimados, setConEstimados] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [fuera, setFuera] = useState<Set<number>>(new Set());
  const [confirmando, setConfirmando] = useState(false);
  const [aplicando, setAplicando] = useState(false);

  const categoriaDe = (f: FilaProducto) => f.p.categoria?.trim() || SIN_CATEGORIA;

  // Una pasada por el catálogo y otra por el reporte: margen vendido y margen de lista por categoría.
  const cats = useMemo(() => {
    const idCat = new Map<number, string>();
    const m = new Map<string, { nombre: string; articulos: number; venta: number; ventaCC: number; ganancia: number; listaGan: number; listaVenta: number }>();
    const get = (n: string) => { let x = m.get(n); if (!x) { x = { nombre: n, articulos: 0, venta: 0, ventaCC: 0, ganancia: 0, listaGan: 0, listaVenta: 0 }; m.set(n, x); } return x; };
    for (const f of filas) {
      const n = categoriaDe(f);
      idCat.set(f.p.id, n);
      const x = get(n);
      x.articulos++;
      if (f.p.stock > 0 && f.costo !== null && f.p.precio > 0) { x.listaGan += (f.p.precio - f.costo) * f.p.stock; x.listaVenta += f.p.precio * f.p.stock; }
    }
    for (const r of margenes) { const x = get(idCat.get(r.producto_id) ?? SIN_CATEGORIA); x.venta += r.venta; x.ventaCC += r.venta_con_costo; x.ganancia += r.ganancia; }
    return [...m.values()].sort((a, b) => b.venta - a.venta || a.nombre.localeCompare(b.nombre));
  }, [filas, margenes]);
  const { visibles, hayMas, faltan, verMas } = useMas(cats, 15);

  const metaDe = (c: string) => metas[c] ?? config.margen_defecto;

  const calcular = (categoria: string) => {
    const items: ItemPlan[] = [];
    let estimados = 0, oferta = 0, sinPrecio = 0;
    for (const f of filas) {
      if (categoria !== TODAS && categoriaDe(f) !== categoria) continue;
      if (!(f.p.stock > 0) || f.costo === null || f.costo <= 0) continue;
      const meta = metaDe(categoriaDe(f));
      if (!(f.p.precio > 0)) { sinPrecio++; continue; }
      const actual = margen(f.p.precio, f.costo);
      if (actual === null || actual >= meta - 1e-9) continue;
      if (f.estimado && !conEstimados) { estimados++; continue; }
      if (f.p.precio_oferta !== null) { oferta++; continue; }
      const s = sugerirPrecio(f.costo, Math.min(meta, 90), f.p.iva_pct, f.p.unidad);
      const pvpActual = pvp(f.p.precio, f.p.iva_pct);
      if (!s || s.pvpRedondo <= pvpActual + 0.004) continue;
      items.push({ f, pvpActual, pvpNuevo: s.pvpRedondo, sinNuevo: s.sinIvaRedondo, margenActual: actual, destino: meta });
    }
    items.sort((a, b) => b.f.valorCosto - a.f.valorCosto);
    setPlan({ categoria, items, estimadosOmitidos: estimados, enOfertaOmitidos: oferta, sinPrecioOmitidos: sinPrecio });
    setFuera(new Set());
    setConfirmando(false);
  };

  const elegidos = plan ? plan.items.filter((i) => !fuera.has(i.f.p.id)) : [];
  const planMas = useMas(plan?.items ?? [], 25, plan);

  const aplicar = async () => {
    setAplicando(true);
    try {
      let n = 0;
      for (let k = 0; k < elegidos.length; k += LOTE) {
        const r = await preciosAplicar(elegidos.slice(k, k + LOTE).map((i) => ({ producto_id: i.f.p.id, precio: i.sinNuevo })));
        n += r.n ?? 0;
      }
      await sincronizar();
      toast.ok(`${n} precios actualizados`);
      setPlan(null);
    } catch (e) {
      toast.error(e);
    } finally {
      setAplicando(false);
      setConfirmando(false);
    }
  };

  return (
    <Tarjeta titulo="Margen objetivo por categoría">
      <p className="mb-4 text-base text-suave">
        Margen = lo que gana sobre el precio de venta, sin IVA. Fije cuánto quiere ganar en cada categoría (por defecto {config.margen_defecto} %) y vea qué precios tendrían que subir. Nada cambia hasta que usted lo confirme. El margen vendido es de: {periodoTexto.toLowerCase()}.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Boton tamano="lg" onClick={() => calcular(TODAS)} data-testid="btn-plan-todas">Ver precios que cambiarían en todas</Boton>
        <Casilla marcada={conEstimados} onCambio={(v) => { setConEstimados(v); setPlan(null); }} etiqueta="Incluir artículos con costo estimado" descripcion="Por defecto se dejan fuera: su costo no está confirmado." />
      </div>
      <ul className="divide-y divide-borde overflow-hidden rounded-xl border border-borde" data-testid="lista-categorias">
        {visibles.map((c) => (
          <li key={c.nombre} data-categoria={c.nombre} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-lg font-bold">{c.nombre}</p>
              <p className="flex flex-wrap items-center gap-2 text-[0.95rem] text-suave">
                {c.ventaCC > 0 ? <><span>Margen vendido</span><PildoraMargen valor={(c.ganancia / c.ventaCC) * 100} /></> : c.venta > 0 ? <span>Vendido sin costo registrado</span> : <span>Sin ventas en el período</span>}
                {c.listaVenta > 0 ? <span className="tabular-nums">· Margen de lista {porcentaje(redondear((c.listaGan / c.listaVenta) * 100, 1))}</span> : null}
                <span>· {c.articulos} artículos</span>
              </p>
            </div>
            <div className="flex items-end gap-2">
              <CampoNumero label="Margen objetivo" prefijo="" sufijo="%" decimales={1} fijo={false} min={0} max={90} valor={metaDe(c.nombre)} onCambio={(v) => setMetas((s) => ({ ...s, [c.nombre]: v }))} claseContenedor="w-36" />
              <Boton variante="secundario" onClick={() => calcular(c.nombre)}>Ver precios que cambiarían</Boton>
            </div>
          </li>
        ))}
      </ul>
      {hayMas ? <div className="mt-3"><Boton variante="secundario" onClick={verMas}>Ver más categorías ({faltan})</Boton></div> : null}

      {plan ? (
        <div className="mt-5 space-y-3" data-testid="plan-categoria">
          <h3 className="font-display text-2xl font-bold uppercase tracking-wide">{plan.items.length === 0 ? 'Nada que cambiar' : `${plan.items.length} ${plan.items.length === 1 ? 'artículo cambiaría' : 'artículos cambiarían'} de precio`}{plan.categoria !== TODAS ? ` en ${plan.categoria}` : ''}</h3>
          <p className="text-base text-suave">
            {plan.items.length === 0 ? 'Todos los artículos con stock ya ganan lo que usted pide o más. ' : 'Solo artículos con stock cuyo margen de lista está por debajo del objetivo. '}
            {plan.estimadosOmitidos ? `Se dejaron fuera ${plan.estimadosOmitidos} con costo estimado. ` : ''}
            {plan.enOfertaOmitidos ? `${plan.enOfertaOmitidos} están en oferta y no se tocan. ` : ''}
            {plan.sinPrecioOmitidos ? `${plan.sinPrecioOmitidos} no tienen precio de venta. ` : ''}
          </p>
          {plan.items.length > 0 ? (
            <>
              <div className="flex flex-wrap gap-2">
                <Boton variante="secundario" onClick={() => setFuera(new Set())}>Marcar todos</Boton>
                <Boton variante="fantasma" onClick={() => setFuera(new Set(plan.items.map((i) => i.f.p.id)))}>Quitar todos</Boton>
              </div>
              <ListaTarjeta testid="plan-items">
                {planMas.visibles.map((i) => (
                  <li key={i.f.p.id} data-codigo={i.f.p.codigo} className="flex items-start gap-3 px-3 py-2">
                    <Casilla
                      marcada={!fuera.has(i.f.p.id)} onCambio={(v) => setFuera((s) => { const n = new Set(s); if (v) n.delete(i.f.p.id); else n.add(i.f.p.id); return n; })}
                      etiqueta={<span className="sr-only">Cambiar el precio de {i.f.p.codigo}</span>}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-xl font-bold leading-tight [overflow-wrap:anywhere]">{i.f.p.codigo}</p>
                      <p className="text-base">{i.f.p.nombre}</p>
                      <p className="text-[0.95rem] text-suave tabular-nums">Hay {i.f.p.stock} · margen {porcentaje(redondear(i.margenActual, 1))} → {porcentaje(i.destino)}</p>
                    </div>
                    <p className="flex-none text-right text-lg tabular-nums">{dinero(i.pvpActual)} → <b>{dinero(i.pvpNuevo)}</b><span className="block text-sm text-suave">con IVA</span></p>
                  </li>
                ))}
              </ListaTarjeta>
              {planMas.hayMas ? <Boton variante="secundario" onClick={planMas.verMas}>Ver más ({planMas.faltan} restantes)</Boton> : null}
              {confirmando ? (
                <Confirmacion
                  verbo={`Aplicar a ${elegidos.length} artículos`} titulo="¿Cambiar estos precios?" cargando={aplicando} onConfirmar={aplicar} onCancelar={() => setConfirmando(false)}
                  mensaje={<>Se cambiará el precio de venta de <b>{elegidos.length}</b> {elegidos.length === 1 ? 'artículo' : 'artículos'}. Desde ese momento el facturador cobra el precio nuevo.</>}
                />
              ) : (
                <Boton tamano="xl" disabled={elegidos.length === 0} onClick={() => setConfirmando(true)} data-testid="btn-aplicar-plan">Aplicar a {elegidos.length} {elegidos.length === 1 ? 'artículo' : 'artículos'}</Boton>
              )}
            </>
          ) : null}
        </div>
      ) : null}
    </Tarjeta>
  );
}
