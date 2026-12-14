'use client';
import { useMemo, useState } from 'react';
import { conteoAplicar, conteoDescartar, precioVigente, sincronizar, stockAjustar, useCatalogo } from '../../lib/datos';
import { cantidad, dinero, hoyGuayaquil, numero } from '../../lib/formato';
import { useSesion } from '../../lib/sesion';
import type { Conteo, Producto } from '../../lib/tipos';
import { Boton, Casilla, Chips, Confirmacion, Dinero, Pildora, SoloRol, Tabla, Tarjeta, Vacio, useToast, type Columna } from '../ui';
import type { ItemConteo } from './useConteoItems';
import { descargarCsv } from './util';

interface Fila {
  p: Producto | undefined;
  id: number;
  contado: number;
  sistema: number;
  dif: number;
  vCosto: number;
  vPrecio: number;
}

/** Revisión de diferencias y aplicación del conteo (el propietario aplica; la contadora solo lee). */
export function ConteoRevision({ conteo, nombre, esperados, items, onCambioEstado }: {
  conteo: Conteo; nombre: string; esperados: Producto[]; items: Map<number, ItemConteo>;
  onCambioEstado: (estado: 'aplicado' | 'descartado') => void;
}) {
  const cat = useCatalogo();
  const toast = useToast();
  const { rol } = useSesion();
  const dueno = rol === 'propietario';
  const veCostos = rol === 'propietario' || rol === 'contadora';
  const abierto = conteo.estado === 'abierto';

  const [soloDif, setSoloDif] = useState(true);
  const [destinoNo, setDestinoNo] = useState<'dejar' | 'cero'>('dejar');
  const [pidiendo, setPidiendo] = useState<'aplicar' | 'descartar' | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const [resultado, setResultado] = useState<{ ajustados: number; sin_cambio: number; ceros: number } | null>(null);
  const [verNoContados, setVerNoContados] = useState(false);

  const filas = useMemo<Fila[]>(() => [...items.values()].filter((i) => i.stock_sistema !== undefined).map((i) => {
    const p = cat.obtener(i.producto_id);
    const sistema = i.stock_sistema ?? 0;
    const dif = Math.round((i.contado - sistema) * 100) / 100;
    const k = cat.costo(i.producto_id);
    const c = k ? (k.costo_promedio ?? k.costo_ultimo) : null;
    return { p, id: i.producto_id, contado: i.contado, sistema, dif, vCosto: dif * (c ?? 0), vPrecio: dif * (p ? precioVigente(p) : 0) };
  }).sort((a, b) => (a.p?.codigo ?? '').localeCompare(b.p?.codigo ?? '', 'es', { numeric: true })), [items, cat]);

  const conDif = filas.filter((f) => f.dif !== 0);
  const faltan = conDif.filter((f) => f.dif < 0);
  const sobran = conDif.filter((f) => f.dif > 0);
  const suma = (l: Fila[], k: 'dif' | 'vCosto' | 'vPrecio') => l.reduce((s, f) => s + f[k], 0);
  const noContados = useMemo(() => esperados.filter((p) => !items.has(p.id)), [esperados, items]);
  const noContadosConStock = noContados.filter((p) => p.stock > 0);
  const sinCostoEnDif = conDif.filter((f) => { const k = cat.costo(f.id); return !k || (k.costo_promedio ?? k.costo_ultimo) == null; }).length;
  const pendientesEnvio = [...items.values()].filter((i) => i.estado !== 'guardado').length;
  const hayItems = [...items.values()].some((i) => i.stock_sistema !== undefined);

  const columnas: Columna<Fila>[] = [
    { clave: 'codigo', titulo: 'Código', principal: true, render: (f) => <span className="font-semibold">{f.p?.codigo ?? `Artículo ${f.id}`}</span> },
    { clave: 'nombre', titulo: 'Artículo', render: (f) => f.p?.nombre ?? '—' },
    { clave: 'contado', titulo: 'Contado', numerica: true, render: (f) => cantidad(f.contado) },
    { clave: 'sistema', titulo: 'Stock al contar', numerica: true, render: (f) => cantidad(f.sistema) },
    { clave: 'dif', titulo: 'Diferencia', numerica: true, render: (f) => (
      f.dif === 0 ? <span className="text-suave">Igual</span>
        : f.dif < 0 ? <span className="font-semibold text-peligro">Faltan {cantidad(-f.dif)}</span>
          : <span className="font-semibold text-ok-oscuro">Sobran {cantidad(f.dif)}</span>) },
    ...(veCostos ? [
      { clave: 'vc', titulo: 'Valor a costo', numerica: true, render: (f: Fila) => (f.dif === 0 ? '—' : <Dinero valor={f.vCosto} negativoEnVino />) },
    ] : []),
    { clave: 'vp', titulo: 'Valor a precio', numerica: true, render: (f) => (f.dif === 0 ? '—' : <Dinero valor={f.vPrecio} negativoEnVino />) },
  ];

  const csv = () => {
    const enc = ['codigo', 'nombre', 'ubicacion', 'estado', 'contado', 'stock_al_contar', 'diferencia'];
    if (veCostos) enc.push('valor_a_costo');
    enc.push('valor_a_precio');
    const filasCsv: (string | number | null)[][] = [enc];
    for (const f of filas) {
      const r: (string | number | null)[] = [f.p?.codigo ?? f.id, f.p?.nombre ?? '', f.p?.ubicacion ?? '',
        f.dif === 0 ? 'igual' : f.dif < 0 ? 'faltan' : 'sobran', f.contado, f.sistema, f.dif];
      if (veCostos) r.push(Math.round(f.vCosto * 100) / 100);
      r.push(Math.round(f.vPrecio * 100) / 100);
      filasCsv.push(r);
    }
    for (const p of noContados) {
      const r: (string | number | null)[] = [p.codigo, p.nombre, p.ubicacion ?? '', 'no contado', null, p.stock, null];
      if (veCostos) r.push(null);
      r.push(null);
      filasCsv.push(r);
    }
    descargarCsv(`conteo-${conteo.id}-diferencias-${hoyGuayaquil()}.csv`, filasCsv);
  };

  const aplicar = async () => {
    setTrabajando(true);
    try {
      const r = await conteoAplicar(conteo.id);
      let ceros = 0;
      if (destinoNo === 'cero') {
        await sincronizar();
        for (const p of noContadosConStock) {
          try { await stockAjustar(p.id, 0, `Conteo "${nombre}": no se encontró al contar`); ceros++; } catch (e) { toast.error(e); break; }
        }
      }
      await sincronizar();
      setResultado({ ajustados: r.ajustados, sin_cambio: r.sin_cambio, ceros });
      setPidiendo(null);
      onCambioEstado('aplicado');
      toast.ok('Conteo aplicado');
    } catch (e) { toast.error(e); setPidiendo(null); } finally { setTrabajando(false); }
  };

  const descartar = async () => {
    setTrabajando(true);
    try { await conteoDescartar(conteo.id); toast.ok('Conteo descartado'); onCambioEstado('descartado'); setPidiendo(null); }
    catch (e) { toast.error(e); setPidiendo(null); } finally { setTrabajando(false); }
  };

  if (resultado) {
    return (
      <Tarjeta titulo="Conteo aplicado" realce="ok">
        <p className="text-xl">Se ajustó el stock de <strong>{numero(resultado.ajustados, 0)}</strong> artículos; <strong>{numero(resultado.sin_cambio, 0)}</strong> estaban bien.</p>
        {resultado.ceros > 0 ? <p className="mt-1 text-lg">Además se puso en 0 el stock de {numero(resultado.ceros, 0)} artículos no contados.</p> : null}
        <div className="mt-4 flex flex-wrap gap-3">
          <Boton href="/inventario">Ver el inventario</Boton>
          <Boton variante="secundario" onClick={csv}>Descargar diferencias</Boton>
        </div>
      </Tarjeta>
    );
  }

  return (
    <div id="reporte-conteo" className="grid gap-4">
      <style>{`@media print { body * { visibility: hidden !important; } #reporte-conteo, #reporte-conteo * { visibility: visible !important; } #reporte-conteo { position: absolute; left: 0; top: 0; width: 100%; } .no-imprimir { display: none !important; } }`}</style>

      {!abierto ? <p className="text-lg text-suave">Este conteo está {conteo.estado === 'aplicado' ? 'aplicado' : 'descartado'}. Solo puede consultarlo.</p> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Tarjeta titulo="Faltan" realce="peligro">
          <p className="num text-3xl font-bold">{cantidad(-suma(faltan, 'dif'))} <span className="text-lg font-normal text-suave">unidades en {numero(faltan.length, 0)} artículos</span></p>
          <SoloRol roles={['propietario', 'contadora']}><p className="num">A costo: <Dinero valor={suma(faltan, 'vCosto')} /></p></SoloRol>
          <p className="num">A precio de venta: <Dinero valor={suma(faltan, 'vPrecio')} /></p>
        </Tarjeta>
        <Tarjeta titulo="Sobran" realce="ok">
          <p className="num text-3xl font-bold">{cantidad(suma(sobran, 'dif'))} <span className="text-lg font-normal text-suave">unidades en {numero(sobran.length, 0)} artículos</span></p>
          <SoloRol roles={['propietario', 'contadora']}><p className="num">A costo: <Dinero valor={suma(sobran, 'vCosto')} /></p></SoloRol>
          <p className="num">A precio de venta: <Dinero valor={suma(sobran, 'vPrecio')} /></p>
        </Tarjeta>
        <Tarjeta titulo="Contados">
          <p className="num text-3xl font-bold">{numero(filas.length, 0)} <span className="text-lg font-normal text-suave">artículos</span></p>
          <p className="num">{numero(filas.length - conDif.length, 0)} sin diferencia · {numero(conDif.length, 0)} con diferencia</p>
        </Tarjeta>
      </div>

      {veCostos && sinCostoEnDif > 0 ? <p className="text-base text-aviso-oscuro">Ojo: {numero(sinCostoEnDif, 0)} {sinCostoEnDif === 1 ? 'artículo con diferencia no tiene' : 'artículos con diferencia no tienen'} costo registrado y cuentan como $0.00 en el valor a costo.</p> : null}
      <p className="rounded-lg bg-fondo-suave px-4 py-3 text-base">
        <strong>Cómo se aplica:</strong> la diferencia que se encontró en el momento de contar se suma o resta al stock de hoy; así las ventas hechas después de contar se respetan.
      </p>

      <Tarjeta
        titulo="Diferencias" relleno="ninguno"
        acciones={<span className="no-imprimir flex flex-wrap gap-2">
          <Boton variante="secundario" onClick={csv} disabled={!hayItems}>Descargar diferencias</Boton>
          <Boton variante="secundario" onClick={() => window.print()} disabled={!hayItems}>Imprimir</Boton>
        </span>}
      >
        <div className="no-imprimir border-b border-borde px-4 py-1 sm:px-5">
          <Casilla marcada={soloDif} onCambio={setSoloDif} etiqueta="Mostrar solo las diferencias" />
        </div>
        <div className="p-2 sm:p-3">
          <Tabla columnas={columnas} filas={soloDif ? conDif : filas} idFila={(f) => f.id}
            vacio={<Vacio icono="check" titulo={hayItems ? 'No hay diferencias' : 'Todavía no hay nada contado'} texto={hayItems ? 'Todo lo contado coincide con el sistema.' : 'Cuando se cuente algo aparecerá aquí.'} />} />
        </div>
      </Tarjeta>

      <Tarjeta titulo={`No contados (${numero(noContados.length, 0)})`}>
        {noContados.length === 0 ? <p className="text-suave">Se contó todo lo que estaba en la lista.</p> : (
          <>
            <p className="mb-3 text-base">{noContados.length === 1 ? '1 artículo de la lista no se contó' : `${numero(noContados.length, 0)} artículos de la lista no se contaron`} ({numero(noContadosConStock.length, 0)} con stock en el sistema).</p>
            {abierto && dueno ? (
              <Chips
                etiqueta="Qué hacer con los no contados" valor={destinoNo} onCambio={setDestinoNo}
                opciones={[{ valor: 'dejar', etiqueta: 'Dejarlos como están' }, { valor: 'cero', etiqueta: 'Ponerlos en 0' }]}
              />
            ) : null}
            {destinoNo === 'cero' ? <p className="mt-2 text-base font-medium text-peligro">Se pondrá en 0 el stock de {numero(noContadosConStock.length, 0)} artículos que nadie contó.</p> : null}
            <Boton variante="fantasma" className="no-imprimir mt-2" onClick={() => setVerNoContados((v) => !v)}>{verNoContados ? 'Ocultar la lista' : 'Ver la lista'}</Boton>
            {verNoContados ? (
              <ul className="mt-2 grid max-h-96 gap-1 overflow-y-auto sm:grid-cols-2">
                {noContados.slice(0, 300).map((p) => (
                  <li key={p.id} className="flex justify-between gap-3 border-b border-borde py-1.5 text-base">
                    <span><strong className="num">{p.codigo}</strong> {p.nombre}</span><span className="num text-suave">{cantidad(p.stock)}</span>
                  </li>
                ))}
                {noContados.length > 300 ? <li className="py-2 text-suave">…y {numero(noContados.length - 300, 0)} más (están en el archivo descargable).</li> : null}
              </ul>
            ) : null}
          </>
        )}
      </Tarjeta>

      {abierto && dueno ? (
        <div className="no-imprimir grid gap-3">
          {pendientesEnvio > 0 ? <p role="alert" className="font-medium text-aviso-oscuro"><Pildora estado="aviso">Hay {pendientesEnvio} artículos sin enviar</Pildora> Espere a que se envíen antes de aplicar.</p> : null}
          {pidiendo === 'aplicar' ? (
            <Confirmacion
              verbo="Aplicar conteo" titulo="¿Aplicar este conteo?" cargando={trabajando}
              mensaje={<>
                Se ajustará el stock de <strong>{numero(conDif.length, 0)}</strong> artículos (faltan {cantidad(-suma(faltan, 'dif'))}, sobran {cantidad(suma(sobran, 'dif'))} unidades).{' '}
                {destinoNo === 'cero'
                  ? <>Además se pondrá en 0 el stock de <strong>{numero(noContadosConStock.length, 0)}</strong> artículos no contados.</>
                  : <>Los {numero(noContados.length, 0)} artículos no contados quedan como están.</>}{' '}
                Esto no se puede deshacer.
              </>}
              onConfirmar={aplicar} onCancelar={() => setPidiendo(null)}
            />
          ) : pidiendo === 'descartar' ? (
            <Confirmacion
              peligro verbo="Descartar conteo" titulo="¿Descartar este conteo?" cargando={trabajando}
              mensaje="No se cambiará ningún stock y el conteo se cierra. Esto no se puede deshacer."
              onConfirmar={descartar} onCancelar={() => setPidiendo(null)}
            />
          ) : (
            <div className="flex flex-wrap gap-3">
              <Boton tamano="xl" onClick={() => setPidiendo('aplicar')} disabled={!hayItems || pendientesEnvio > 0}>Aplicar conteo</Boton>
              <Boton tamano="lg" variante="peligro" onClick={() => setPidiendo('descartar')}>Descartar</Boton>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
