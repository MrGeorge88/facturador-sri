'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { conteoAbrir, useCatalogo } from '../../lib/datos';
import { fechaHora, numero } from '../../lib/formato';
import { supabase } from '../../lib/supabase';
import type { Conteo } from '../../lib/tipos';
import { Boton, Campo, Casilla, Cargando, EncabezadoPagina, Modal, Pildora, Selector, SoloRol, Tarjeta, Vacio, useToast } from '../ui';
import { esperadosDe, metaDe } from './util';

export function ConteosLista() {
  const cat = useCatalogo();
  const [conteos, setConteos] = useState<Conteo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState(false);

  const cargar = useCallback(async () => {
    setError(null);
    // Una sola consulta: la vista trae cuántos artículos lleva cada conteo.
    const { data, error: e } = await supabase.from('v_conteos').select('*').order('creado_en', { ascending: false }).limit(30);
    if (e) { setError(e.message); setConteos([]); return; }
    setConteos((data ?? []) as Conteo[]);
  }, []);

  useEffect(() => {
    void cargar();
    const alVolver = () => { if (document.visibilityState === 'visible') void cargar(); };
    document.addEventListener('visibilitychange', alVolver);
    return () => document.removeEventListener('visibilitychange', alVolver);
  }, [cargar]);

  const todos = useMemo(() => cat.todos(), [cat]);
  const abiertos = (conteos ?? []).filter((c) => c.estado === 'abierto');
  const historial = (conteos ?? []).filter((c) => c.estado !== 'abierto');

  return (
    <>
      <EncabezadoPagina
        titulo="Toma de inventario" subtitulo="Cuente producto por producto con el celular."
        atras={{ href: '/inventario', texto: 'Inventario' }}
        acciones={<SoloRol roles={['propietario']}><Boton icono="agregar" onClick={() => setNuevo(true)}>Nuevo conteo</Boton></SoloRol>}
      />
      {error ? <p role="alert" className="mb-3 text-peligro">No se pudo cargar: {error}</p> : null}
      {conteos === null ? <Cargando /> : (
        <div className="grid gap-5">
          <Tarjeta titulo="Conteos abiertos" realce={abiertos.length ? 'marca' : undefined}>
            {abiertos.length === 0 ? (
              <Vacio icono="inventario" titulo="No hay conteos abiertos" texto="El propietario abre uno para empezar a contar." />
            ) : (
              <ul className="divide-y divide-borde">
                {abiertos.map((c) => <Fila key={c.id} c={c} contados={c.n_items} todos={todos} />)}
              </ul>
            )}
          </Tarjeta>
          <Tarjeta titulo="Historial">
            {historial.length === 0 ? <p className="text-suave">Todavía no hay conteos terminados.</p> : (
              <ul className="divide-y divide-borde">
                {historial.map((c) => <Fila key={c.id} c={c} contados={c.n_items} todos={todos} />)}
              </ul>
            )}
          </Tarjeta>
        </div>
      )}
      {nuevo ? <NuevoConteo onCerrar={() => setNuevo(false)} /> : null}
    </>
  );
}

function Fila({ c, contados, todos }: { c: Conteo; contados: number | undefined; todos: import('../../lib/tipos').Producto[] }) {
  const nombre = c.nombre;
  const meta = useMemo(() => metaDe(c), [c]);
  const esperados = useMemo(() => (c.estado === 'abierto' ? esperadosDe(todos, meta).length : null), [c.estado, todos, meta]);
  const pct = esperados && contados !== undefined ? Math.min(100, Math.round((contados / esperados) * 100)) : null;
  return (
    <li>
      <Link href={`/inventario/conteo/${c.id}`} className="flex min-h-control flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 hover:bg-fondo-suave sm:px-2">
        <div className="min-w-0">
          <p className="text-lg font-semibold">{nombre}</p>
          <p className="text-sm text-suave">
            {fechaHora(c.creado_en)} · {meta.ciego ? 'a ciegas' : 'con stock a la vista'}
            {meta.cat ? ` · categoría ${meta.cat}` : meta.ub ? ` · ubicación ${meta.ub}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="num text-base">
            {contados === undefined ? '…' : esperados ? `${numero(contados, 0)} de ${numero(esperados, 0)}` : `${numero(contados, 0)} contados`}
            {pct !== null ? ` (${pct}%)` : ''}
          </span>
          <Pildora estado={c.estado === 'aplicado' ? 'ok' : 'neutro'}>
            {c.estado === 'abierto' ? 'Abierto' : c.estado === 'aplicado' ? 'Aplicado' : 'Descartado'}
          </Pildora>
        </div>
      </Link>
    </li>
  );
}

function NuevoConteo({ onCerrar }: { onCerrar: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const cat = useCatalogo();
  const [nombre, setNombre] = useState('');
  const [alcance, setAlcance] = useState<'stock' | 'cat' | 'ub'>('stock');
  const [valor, setValor] = useState('');
  const [ciego, setCiego] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { cats, ubis } = useMemo(() => {
    const c = new Set<string>(), u = new Set<string>();
    for (const p of cat.todos()) { if (p.categoria?.trim()) c.add(p.categoria.trim()); if (p.ubicacion?.trim()) u.add(p.ubicacion.trim()); }
    return { cats: [...c].sort((a, b) => a.localeCompare(b, 'es')), ubis: [...u].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })) };
  }, [cat]);
  const opciones = (alcance === 'cat' ? cats : ubis).map((v) => ({ valor: v, etiqueta: v }));

  const abrir = async () => {
    setError(null);
    if (!nombre.trim()) return setError('Póngale un nombre al conteo, por ejemplo "Estante de frenos".');
    if (alcance !== 'stock' && !valor) return setError(alcance === 'cat' ? 'Elija la categoría.' : 'Elija la ubicación.');
    setGuardando(true);
    try {
      const r = await conteoAbrir(nombre.trim(), ciego, alcance === 'cat' ? { cat: valor } : alcance === 'ub' ? { ub: valor } : null);
      toast.ok('Conteo abierto');
      router.push(`/inventario/conteo/${r.conteo_id}`);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo abrir.'); toast.error(e); setGuardando(false); }
  };

  return (
    <Modal abierto onCerrar={onCerrar} titulo="Nuevo conteo"
      pie={<><Boton variante="secundario" onClick={onCerrar} disabled={guardando}>Cancelar</Boton><Boton tamano="lg" cargando={guardando} onClick={abrir}>Abrir conteo</Boton></>}>
      <div className="grid gap-4">
        <Campo label="Nombre del conteo" requerido value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Estante de frenos" onKeyDown={(e) => { if (e.key === 'Enter') void abrir(); }} />
        <Selector label="Qué se espera contar" valor={alcance} onCambio={(v) => { setAlcance(v as 'stock' | 'cat' | 'ub'); setValor(''); }}
          opciones={[{ valor: 'stock', etiqueta: 'Todo lo que tiene stock' }, { valor: 'cat', etiqueta: 'Una categoría' }, { valor: 'ub', etiqueta: 'Una ubicación (estante)' }]}
          ayuda="Solo arma la lista de pendientes: se puede contar cualquier artículo." />
        {alcance !== 'stock' ? <Selector label={alcance === 'cat' ? 'Categoría' : 'Ubicación'} opciones={opciones} valor={valor} onCambio={setValor} placeholder="Elija…" /> : null}
        <Casilla marcada={ciego} onCambio={setCiego} etiqueta="Contar a ciegas (recomendado)"
          descripcion="No muestra el stock del sistema. Así nadie confirma un número por costumbre." />
      </div>
      {error ? <p role="alert" className="mt-3 text-base font-medium text-peligro">{error}</p> : null}
    </Modal>
  );
}
