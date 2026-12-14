'use client';
import { useMemo, useState } from 'react';
import { dinero, redondear } from '../../lib/formato';
import {
  margen, precioDesdePvp, preciosAplicar, pvp, redondearPvp, sincronizar, useCatalogo, useConfig,
} from '../../lib/datos';
import type { AlertaCompra } from '../../lib/datos';
import type { Producto } from '../../lib/tipos';
import { Boton, CampoNumero, Confirmacion, Tarjeta, useToast } from '../ui';
import { PildoraMargen } from '../precios/PildoraMargen';
import { cambioDeCosto } from './tipos';
import type { ResultadoIngreso } from './RevisionCompra';

function sugeridoPvp(a: AlertaCompra, p: Producto | undefined, margenDefecto: number): number | null {
  const sin = a.precio_sugerido ?? (a.costo_nuevo > 0 ? a.costo_nuevo / (1 - margenDefecto / 100) : null);
  if (sin === null || !p) return null;
  return redondearPvp(pvp(sin, p.iva_pct), p.unidad);
}

export function ResultadoCompra({
  resultado, numeroFactura, proveedor, hayMas, onSiguiente, onTerminar,
}: {
  resultado: ResultadoIngreso; numeroFactura: string; proveedor: string; hayMas: boolean;
  onSiguiente: () => void; onTerminar: () => void;
}) {
  const toast = useToast();
  const { obtener } = useCatalogo();
  const { config } = useConfig();
  const normales = resultado.alertas.filter((a) => !('atipico' in a && (a as { atipico?: boolean }).atipico));
  const atipicas = resultado.alertas.filter((a) => 'atipico' in a && (a as { atipico?: boolean }).atipico);
  const subio = normales.filter((a) => a.costo_antes !== null && a.costo_nuevo > a.costo_antes);
  const bajo = normales.filter((a) => !(a.costo_antes !== null && a.costo_nuevo > a.costo_antes));

  const inicial = useMemo(() => {
    const m: Record<number, number | null> = {};
    for (const a of normales) m[a.producto_id] = sugeridoPvp(a, obtener(a.producto_id), config.margen_defecto);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultado.compraId]);
  const [pvps, setPvps] = useState<Record<number, number | null>>(inicial);
  const [hechos, setHechos] = useState<Record<number, number>>({});
  const [ocupado, setOcupado] = useState<number | 'todos' | null>(null);
  const [confirmandoTodos, setConfirmandoTodos] = useState(false);

  const aplicar = async (ids: number[]) => {
    const lista = ids.flatMap((id) => {
      const p = obtener(id);
      const v = pvps[id];
      return p && v && v > 0 ? [{ producto_id: id, precio: precioDesdePvp(v, p.iva_pct), v }] : [];
    });
    if (lista.length === 0) return;
    setOcupado(ids.length === 1 ? ids[0] : 'todos');
    try {
      await preciosAplicar(lista.map(({ producto_id, precio }) => ({ producto_id, precio })));
      setHechos((h) => ({ ...h, ...Object.fromEntries(lista.map((x) => [x.producto_id, x.v])) }));
      toast.ok(lista.length === 1 ? 'Precio actualizado' : `${lista.length} precios actualizados`);
      await sincronizar();
    } catch (e) {
      toast.error(e);
    } finally {
      setOcupado(null);
      setConfirmandoTodos(false);
    }
  };

  const pendientes = normales.filter((a) => hechos[a.producto_id] === undefined && pvps[a.producto_id]);

  const fila = (a: AlertaCompra) => {
    const p = obtener(a.producto_id);
    const hecho = hechos[a.producto_id];
    const cambio = cambioDeCosto(a.costo_antes, a.costo_nuevo);
    const v = pvps[a.producto_id] ?? null;
    const margenNuevo = p && v ? margen(precioDesdePvp(v, p.iva_pct), a.costo_nuevo) : null;
    return (
      <li key={a.producto_id} data-testid="fila-alerta" data-codigo={a.codigo} className="rounded-xl border border-borde bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-lg font-bold">{a.codigo}</p>
            <p className="text-base text-suave">{p?.nombre}</p>
          </div>
          <PildoraMargen valor={a.margen_ahora} prefijo="Margen ahora " />
        </div>
        <p className="mt-2 text-base tabular-nums">
          Costo: {a.costo_antes !== null ? dinero(a.costo_antes, 4) : 'sin dato'} → <b>{dinero(a.costo_nuevo, 4)}</b>
          {cambio.tipo === 'sube' || cambio.tipo === 'baja' ? <span className={cambio.tipo === 'sube' ? 'ml-1 font-semibold text-peligro' : 'ml-1 font-semibold text-ok'}>({cambio.texto})</span> : null}
          {p ? <> · Precio de hoy con IVA <b>{dinero(pvp(p.precio, p.iva_pct))}</b></> : null}
        </p>
        {hecho !== undefined ? (
          <p className="mt-3 text-lg font-semibold text-ok-oscuro" data-testid="precio-actualizado">Precio actualizado a {dinero(hecho)} con IVA.</p>
        ) : (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <CampoNumero
              label="Precio nuevo con IVA" valor={v} onCambio={(x) => setPvps((s) => ({ ...s, [a.producto_id]: x }))}
              claseContenedor="w-48" ayuda={margenNuevo !== null ? `Dejaría ${redondear(margenNuevo, 1)} % de margen` : undefined}
            />
            <Boton cargando={ocupado === a.producto_id} disabled={!v || ocupado !== null} onClick={() => aplicar([a.producto_id])}>Actualizar precio</Boton>
          </div>
        )}
      </li>
    );
  };

  const bloque = (titulo: string, lista: AlertaCompra[], nota: string, testid: string) =>
    lista.length ? (
      <Tarjeta titulo={titulo} realce="aviso">
        <div data-testid={testid}>
          <p className="mb-3 text-base text-suave">{nota}</p>
          <ul className="space-y-3">{lista.map(fila)}</ul>
        </div>
      </Tarjeta>
    ) : null;

  return (
    <div className="space-y-5" data-testid="resultado-compra">
      <div className="rounded-xl border-2 border-ok bg-ok-claro p-5">
        <p className="font-display text-2xl font-bold uppercase text-ok-oscuro">Compra ingresada</p>
        <p className="text-lg text-tinta">Factura {numeroFactura} de {proveedor}: {resultado.unidades} unidades en {resultado.articulos} {resultado.articulos === 1 ? 'artículo' : 'artículos'}, por {dinero(resultado.total)}. El stock y los costos ya están al día.</p>
      </div>

      {normales.length === 0 && atipicas.length === 0 ? (
        <p className="text-lg text-suave">Ningún artículo quedó con margen bajo. No hay precios que revisar.</p>
      ) : null}

      {pendientes.length > 1 ? (
        confirmandoTodos ? (
          <Confirmacion
            verbo="Actualizar todos" titulo={`¿Actualizar ${pendientes.length} precios?`} cargando={ocupado === 'todos'}
            mensaje="Se cambiará el precio de venta de los artículos de abajo a los precios nuevos que ve en cada fila."
            onConfirmar={() => aplicar(pendientes.map((a) => a.producto_id))} onCancelar={() => setConfirmandoTodos(false)}
          />
        ) : (
          <Boton variante="secundario" tamano="lg" onClick={() => setConfirmandoTodos(true)}>Actualizar todos ({pendientes.length})</Boton>
        )
      ) : null}

      {bloque(`Subió el costo de ${subio.length} ${subio.length === 1 ? 'artículo' : 'artículos'}`, subio,
        'El costo nuevo es mayor y el precio de venta ya no deja el margen que usted quiere. Revise el precio sugerido (redondeado) y actualícelo.', 'alertas-subio')}
      {bloque(`${bajo.length} ${bajo.length === 1 ? 'queda' : 'quedan'} con margen bajo`, bajo,
        `El margen con el precio de hoy es menor a ${config.margen_defecto} %. Margen = lo que gana sobre el precio de venta, sin IVA.`, 'alertas-bajo')}

      {atipicas.length ? (
        <Tarjeta titulo="No se tocó el costo" realce="peligro">
          <div data-testid="alertas-atipicas">
            <ul className="space-y-3">
              {atipicas.map((a) => (
                <li key={a.producto_id} className="rounded-xl border border-borde bg-white p-4" data-testid="fila-atipica" data-codigo={a.codigo}>
                  <p className="text-lg font-bold">{a.codigo} <span className="text-base font-normal text-suave">{obtener(a.producto_id)?.nombre}</span></p>
                  <p className="text-base tabular-nums">Costo de esta factura {dinero(a.costo_nuevo, 4)}; el que tenía {a.costo_antes !== null ? dinero(a.costo_antes, 4) : 'sin dato'}.</p>
                  <p className="text-base font-semibold text-peligro-oscuro">No se tocó el costo: revise si vino por caja. El stock sí entró.</p>
                  <div className="mt-2"><Boton variante="secundario" href={`/precios?producto=${a.producto_id}`}>Revisar el costo y el precio</Boton></div>
                </li>
              ))}
            </ul>
          </div>
        </Tarjeta>
      ) : null}

      <div className="flex flex-wrap gap-3">
        {hayMas ? <Boton tamano="xl" onClick={onSiguiente}>Siguiente factura</Boton> : <Boton tamano="xl" onClick={onTerminar}>Terminar</Boton>}
        <Boton tamano="lg" variante="secundario" href="/compras">Ver compras</Boton>
      </div>
    </div>
  );
}
