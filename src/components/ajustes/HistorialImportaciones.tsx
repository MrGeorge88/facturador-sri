'use client';
import { useCallback, useEffect, useState } from 'react';
import { Boton, Campo, Cargando, Pildora, Tabla, Tarjeta, Vacio, useToast, type Columna } from '@/components/ui';
import { fechaHora } from '@/lib/formato';
import { supabase } from '@/lib/supabase';
import { mostrarValor } from './importarLib';

interface Importacion { id: number; tipo: string; archivo: string | null; resumen: Record<string, any> | null; usuario_id: string | null; creado_en: string; cerrada_en: string | null; usuario?: string } // eslint-disable-line @typescript-eslint/no-explicit-any
interface Cambio { id: number; entidad: string; clave: string; campo: string; antes: string | null; despues: string | null }

const POR_PAGINA = 50;

function Detalle({ imp, onVolver }: { imp: Importacion; onVolver: () => void }) {
  const toast = useToast();
  const [pagina, setPagina] = useState(0);
  const [filas, setFilas] = useState<Cambio[] | null>(null);
  const [total, setTotal] = useState(0);
  const [buscar, setBuscar] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => { const t = setTimeout(() => { setQ(buscar.trim()); setPagina(0); }, 350); return () => clearTimeout(t); }, [buscar]);

  useEffect(() => {
    let vivo = true;
    setFilas(null);
    let consulta = supabase.from('importacion_cambios').select('id,entidad,clave,campo,antes,despues', { count: 'exact' }).eq('importacion_id', imp.id);
    if (q) consulta = consulta.ilike('clave', `%${q.replace(/[%,()]/g, '')}%`);
    consulta.order('id').range(pagina * POR_PAGINA, pagina * POR_PAGINA + POR_PAGINA - 1).then(({ data, error, count }) => {
      if (!vivo) return;
      if (error) { toast.error(error.message); setFilas([]); return; }
      setFilas((data ?? []) as Cambio[]);
      setTotal(count ?? 0);
    });
    return () => { vivo = false; };
  }, [imp.id, pagina, q, toast]);

  const columnas: Columna<Cambio>[] = [
    { clave: 'clave', titulo: 'Código / identificación', principal: true },
    { clave: 'entidad', titulo: 'Qué', render: (c) => c.entidad },
    { clave: 'campo', titulo: 'Campo' },
    { clave: 'antes', titulo: 'Antes', render: (c) => mostrarValor(c.antes) },
    { clave: 'despues', titulo: 'Después', render: (c) => mostrarValor(c.despues) },
  ];
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Boton variante="secundario" icono="atras" onClick={onVolver}>Volver al historial</Boton>
        <p className="text-lg">Importación n.º {imp.id} · {fechaHora(imp.creado_en)} · <b>{total.toLocaleString('es-EC')}</b> cambios registrados</p>
      </div>
      <Campo label="Buscar por código o identificación" value={buscar} onChange={(e) => setBuscar(e.target.value)} claseContenedor="mb-3 max-w-md" />
      <Tabla columnas={columnas} filas={filas ?? []} idFila={(c) => c.id} cargando={!filas} vacio={<Vacio titulo="Sin cambios registrados" texto="Esta importación no cambió ningún dato." />} />
      <div className="mt-3 flex items-center justify-between gap-3">
        <Boton variante="secundario" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>Anterior</Boton>
        <span className="text-base text-suave">Página {pagina + 1} de {paginas}</span>
        <Boton variante="secundario" disabled={pagina + 1 >= paginas} onClick={() => setPagina((p) => p + 1)}>Siguiente</Boton>
      </div>
    </div>
  );
}

export function HistorialImportaciones({ recargar }: { recargar: number }) {
  const toast = useToast();
  const [lista, setLista] = useState<Importacion[] | null>(null);
  const [abierta, setAbierta] = useState<Importacion | null>(null);

  const cargar = useCallback(async () => {
    const { data, error } = await supabase.from('importaciones').select('id,tipo,archivo,resumen,usuario_id,creado_en,cerrada_en').order('id', { ascending: false }).limit(25);
    if (error) { toast.error(error.message); setLista([]); return; }
    const filas = (data ?? []) as Importacion[];
    const ids = [...new Set(filas.map((f) => f.usuario_id).filter(Boolean))] as string[];
    if (ids.length) {
      const { data: pf } = await supabase.from('perfiles').select('id,nombre').in('id', ids);
      const por = new Map((pf ?? []).map((p) => [p.id as string, p.nombre as string]));
      for (const f of filas) f.usuario = f.usuario_id ? por.get(f.usuario_id) : undefined;
    }
    setLista(filas);
  }, [toast]);
  useEffect(() => { void cargar(); }, [cargar, recargar]);

  const columnas: Columna<Importacion>[] = [
    { clave: 'fecha', titulo: 'Fecha', principal: true, render: (i) => fechaHora(i.creado_en) },
    { clave: 'usuario', titulo: 'Usuario', render: (i) => i.usuario ?? '—' },
    { clave: 'archivo', titulo: 'Archivos', ocultarMovil: true, render: (i) => <span className="line-clamp-2 max-w-xs break-words text-[0.95rem]">{i.archivo ?? '—'}</span> },
    {
      clave: 'resumen', titulo: 'Resumen', render: (i) => {
        const r = i.resumen;
        if (!r) return i.cerrada_en ? '—' : <Pildora estado="aviso">Sin cerrar</Pildora>;
        const p = r.productos; const c = r.clientes;
        return (
          <span className="text-[0.95rem]">
            {p ? `Productos: ${p.nuevos ?? 0} nuevos, ${p.cambiados ?? 0} cambiados. ` : ''}{c ? `Clientes: ${c.nuevos ?? 0} nuevos, ${c.cambiados ?? 0} cambiados. ` : ''}
            {r.preset ? `Se aplicó: ${r.preset}.` : ''}
          </span>
        );
      },
    },
    { clave: 'ver', titulo: '', render: (i) => <Boton variante="secundario" onClick={() => setAbierta(i)}>Ver cambios</Boton> },
  ];

  return (
    <Tarjeta titulo="Historial de importaciones" acciones={!abierta && <Boton variante="fantasma" onClick={() => void cargar()}>Actualizar</Boton>}>
      {abierta ? <Detalle imp={abierta} onVolver={() => setAbierta(null)} /> : !lista ? <Cargando /> : (
        <>
          <p className="mb-3 text-base text-suave">Cada importación guarda qué dato cambió, de qué valor a cuál y quién lo hizo. Los datos viejos nunca se borran: se comparan, se actualizan y queda el registro.</p>
          <Tabla columnas={columnas} filas={lista} idFila={(i) => i.id} vacio={<Vacio titulo="Todavía no se ha importado nada" />} />
        </>
      )}
    </Tarjeta>
  );
}
