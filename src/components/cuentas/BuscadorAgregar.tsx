'use client';
// "Agregar y seguir": búsqueda grande al estilo caja. Escribir, ↑ ↓, Enter agrega UNA unidad;
// un código exacto + Enter agrega directo. El stock baja en el acto (la base lo hace).
import { useMemo, useRef, useState, useEffect } from 'react';
import { Boton, Buscador, CampoNumero, Pildora, SoloRol, useNavegacionLista, useToast } from '@/components/ui';
import {
  cuentaAgregar, enOferta, margen as calcMargen, mensajeDe, precioDesdePvp, precioMinimoCajero, precioVigente, productoPorCodigo,
  pvp, pvpVigente, sincronizar, useCatalogo, useConfig, useCosto,
} from '@/lib/datos';
import { cantidad as fmtCant, dinero } from '@/lib/formato';
import { useSesion } from '@/lib/sesion';
import type { Producto } from '@/lib/tipos';

type Aviso = { tipo: 'ok' | 'error'; texto: string } | null;

export function BuscadorAgregar({ cuentaId, onAgregado }: { cuentaId: number; onAgregado: () => void | Promise<void> }) {
  const { buscar, version } = useCatalogo();
  const { config } = useConfig();
  const { rol } = useSesion();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [cant, setCant] = useState<number | null>(1);
  const [manual, setManual] = useState<{ id: number; pvp: number | null } | null>(null);
  const [masOpciones, setMasOpciones] = useState(false);
  const [aviso, setAviso] = useState<Aviso>(null);
  const [agregando, setAgregando] = useState(false);
  const bloqueo = useRef(false);
  const entrada = useRef<HTMLInputElement>(null);

  const res = useMemo(() => (q.trim() ? buscar(q, { limite: 8 }) : []), [q, buscar, version]);

  // Mientras se agrega, el buscador queda deshabilitado y pierde el foco: se lo devolvemos al
  // terminar (ya habilitado), para poder seguir agregando sin tocar el ratón.
  const yaAgrego = useRef(false);
  useEffect(() => {
    if (agregando) { yaAgrego.current = true; return; }
    if (yaAgrego.current) entrada.current?.focus({ preventScroll: true });
  }, [agregando]);

  const precioDe = (p: Producto) => {
    const iva = p.iva_pct ?? config.iva_pct;
    if (manual && manual.id === p.id && manual.pvp !== null && manual.pvp > 0) return { pvp: manual.pvp, unit: precioDesdePvp(manual.pvp, iva) };
    return { pvp: pvpVigente(p, config.iva_pct), unit: precioVigente(p) };
  };

  const agregar = async (p: Producto | undefined) => {
    if (!p || bloqueo.current) return;
    const n = cant && cant > 0 ? cant : 1;
    bloqueo.current = true;
    setAgregando(true);
    setAviso(null);
    try {
      await cuentaAgregar(cuentaId, p.id, n, precioDe(p).unit);
      setAviso({ tipo: 'ok', texto: `Agregado: ${fmtCant(n)} × ${p.nombre} (${p.codigo})` });
      setQ(''); setCant(1); setManual(null); setMasOpciones(false);
      await Promise.all([onAgregado(), sincronizar().catch(() => undefined)]);
    } catch (e) {
      const texto = mensajeDe(e);
      setAviso({ tipo: 'error', texto });
      toast.error(e);
    } finally {
      bloqueo.current = false;
      setAgregando(false);
      entrada.current?.focus();
    }
  };

  const elegir = (i: number) => {
    const exacto = q.trim() ? productoPorCodigo(q) : undefined;
    if (exacto?.activo) return void agregar(exacto);
    if (res[i]) return void agregar(res[i]);
    if (q.trim()) setAviso({ tipo: 'error', texto: `No se encontró “${q.trim()}”. Pruebe con otro código o nombre.` });
  };
  const lista = useNavegacionLista(res.length, elegir, q);
  const resaltado = res[lista.indice];
  const costo = useCosto(resaltado?.id);

  const iva = resaltado ? resaltado.iva_pct ?? config.iva_pct : config.iva_pct;
  const pvpCampo = resaltado ? precioDe(resaltado).pvp : null;
  const minimoPvp = resaltado ? pvp(precioMinimoCajero(resaltado, config.descuento_max_cajero), iva) : null;
  const costoRef = costo ? costo.costo_ultimo ?? costo.costo_promedio : null;
  const margenAhora = resaltado && costoRef !== null && costoRef !== undefined ? calcMargen(precioDe(resaltado).unit, costoRef) : null;

  return (
    <div className="space-y-3" data-testid="agregar-articulo">
      <Buscador
        ref={entrada} valor={q} onCambio={(t) => { setQ(t); setAviso(null); }} autoEnfocar disabled={agregando}
        placeholder="Código o nombre" aria-label="Buscar repuesto para agregar" data-testid="buscar-articulo"
        {...lista.props}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-h-[1.5rem] text-base" role="status" aria-live="polite" data-testid="aviso-agregar">
          {aviso ? <span className={aviso.tipo === 'ok' ? 'font-semibold text-ok-oscuro' : 'font-semibold text-peligro'}>{aviso.texto}</span>
            : <span className="text-suave">Escriba, elija con ↑ ↓ y pulse Enter: se agrega 1 unidad.</span>}
        </p>
        <Boton variante="fantasma" onClick={() => setMasOpciones((v) => !v)} aria-expanded={masOpciones} data-testid="mas-opciones">
          {masOpciones ? 'Ocultar cantidad y precio' : 'Cantidad o precio distinto'}
        </Boton>
      </div>

      {masOpciones ? (
        <div className="grid gap-3 rounded-xl border-2 border-borde bg-fondo-suave p-3 sm:grid-cols-2" data-testid="panel-opciones">
          <CampoNumero label="Cantidad" prefijo="" decimales={2} fijo={false} min={0.01} valor={cant} onCambio={setCant} onEnter={() => elegir(lista.indice)} />
          <CampoNumero
            label={resaltado ? `Precio con IVA de ${resaltado.codigo}` : 'Precio con IVA'}
            valor={pvpCampo} disabled={!resaltado} min={0} onEnter={() => elegir(lista.indice)}
            onCambio={(v) => resaltado && setManual({ id: resaltado.id, pvp: v })}
            ayuda={rol === 'cajero' && minimoPvp !== null ? `Lo mínimo que puede cobrar: ${dinero(minimoPvp)} con IVA.` : resaltado ? 'Déjelo igual para cobrar el precio de lista.' : 'Primero busque el repuesto.'}
          />
          <SoloRol roles={['propietario', 'contadora']}>
            {resaltado ? (
              <p className="text-base text-suave sm:col-span-2" data-testid="info-costo">
                Costo {costoRef !== null && costoRef !== undefined ? dinero(costoRef, 4) : 'sin dato'} sin IVA · Margen {margenAhora === null ? 'sin dato' : `${margenAhora.toFixed(1)}%`}
              </p>
            ) : null}
          </SoloRol>
        </div>
      ) : null}

      {res.length > 0 ? (
        <ul role="listbox" aria-label="Repuestos encontrados" className="overflow-hidden rounded-xl border-2 border-borde" data-testid="resultados-articulos">
          {res.map((p, i) => {
            const pv = pvpVigente(p, config.iva_pct);
            return (
              <li key={p.id} role="option" aria-selected={i === lista.indice}>
                <button
                  type="button" disabled={agregando} onClick={() => void agregar(p)} onMouseEnter={() => lista.setIndice(i)}
                  data-codigo={p.codigo}
                  className={`flex min-h-[64px] w-full items-center justify-between gap-3 border-b border-borde px-4 py-2 text-left last:border-b-0 hover:bg-fondo-suave ${i === lista.indice ? 'bg-marca-claro' : ''}`}
                >
                  <span className="min-w-0">
                    <span className="block text-base font-bold tabular-nums">{p.codigo}</span>
                    <span className="block text-lg font-semibold leading-tight">{p.nombre}</span>
                    {p.aplicacion ? <span className="block truncate text-base text-suave">{p.aplicacion}</span> : null}
                  </span>
                  <span className="flex flex-none flex-col items-end gap-1">
                    <span className="text-xl font-bold tabular-nums">{dinero(pv)}</span>
                    {enOferta(p) ? <Pildora estado="aviso">Oferta</Pildora> : null}
                    <span className={`text-base ${p.stock <= 0 ? 'font-semibold text-peligro' : 'text-suave'}`}>{p.stock <= 0 ? 'Sin stock' : `Stock ${fmtCant(p.stock)}`}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
