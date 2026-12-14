'use client';
import { useState } from 'react';
import { Boton, Campo, Tarjeta, useToast } from '@/components/ui';
import { hoyGuayaquil } from '@/lib/formato';
import { supabase } from '@/lib/supabase';

const PAGINA = 1000;

async function leerTodo(
  tabla: string, columnas: string, orden: string, alProgreso: (n: number) => void,
  filtro?: (q: any) => any, pagina = PAGINA, // eslint-disable-line @typescript-eslint/no-explicit-any
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let desde = 0; ; desde += pagina) {
    let q = supabase.from(tabla).select(columnas).order(orden).range(desde, desde + pagina - 1);
    if (filtro) q = filtro(q);
    const { data, error } = await q;
    if (error) throw new Error(`No se pudo leer ${tabla}: ${error.message}`);
    out.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    alProgreso(out.length);
    if (!data || data.length < pagina) break;
  }
  return out;
}

export function PestanaRespaldo() {
  const toast = useToast();
  const hoy = hoyGuayaquil();
  const [desde, setDesde] = useState(`${hoy.slice(0, 4)}-01-01`);
  const [hasta, setHasta] = useState(hoy);
  const [trabajando, setTrabajando] = useState(false);
  const [etapa, setEtapa] = useState('');
  const [avance, setAvance] = useState(0); // 0..1
  const [resumen, setResumen] = useState<string | null>(null);

  const descargar = async () => {
    if (!desde || !hasta || desde > hasta) { toast.aviso('Revise las fechas: "desde" debe ser antes que "hasta".'); return; }
    setTrabajando(true); setResumen(null); setAvance(0);
    try {
      const pasos = ['productos', 'costos', 'clientes', 'proveedores', 'ventas'];
      const conteo: Record<string, number> = {};
      const leer = async (i: number, etiqueta: string, tabla: string, cols: string, orden: string, filtro?: (q: any) => any, pag?: number) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        setEtapa(`Leyendo ${etiqueta}…`);
        const filas = await leerTodo(tabla, cols, orden, (n) => { setEtapa(`Leyendo ${etiqueta}: ${n.toLocaleString('es-EC')}`); }, filtro, pag);
        conteo[etiqueta] = filas.length;
        setAvance((i + 1) / pasos.length);
        return filas;
      };
      const productos = await leer(0, 'productos', 'productos', '*', 'id');
      const costos = await leer(1, 'costos', 'producto_costos', '*', 'producto_id');
      const clientes = await leer(2, 'clientes', 'clientes', '*', 'id');
      const proveedores = await leer(3, 'proveedores', 'proveedores', '*', 'id');
      const ventas = await leer(4, 'ventas', 'ventas', '*, items:venta_items(*)', 'id',
        (q) => q.gte('fecha', `${desde}T00:00:00-05:00`).lt('fecha', `${new Date(Date.parse(`${hasta}T12:00:00Z`) + 86400000).toISOString().slice(0, 10)}T00:00:00-05:00`), 300);
      setEtapa('Armando el archivo…');
      const cuerpo = JSON.stringify({
        generado: new Date().toISOString(), sistema: 'Facturador SRI', rango_ventas: { desde, hasta },
        productos, producto_costos: costos, clientes, proveedores, ventas,
      });
      const blob = new Blob([cuerpo], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `respaldo-facturador-${hoy}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      setResumen(`${conteo.productos} productos, ${conteo.clientes} clientes, ${conteo.proveedores} proveedores y ${conteo.ventas} ventas (${(blob.size / 1048576).toFixed(1)} MB).`);
      setEtapa('Listo');
      toast.ok('Respaldo descargado. Guárdelo en su Google Drive.');
    } catch (e) { toast.error(e instanceof Error ? e.message : e); setEtapa(''); } finally { setTrabajando(false); }
  };

  return (
    <div className="flex flex-col gap-5">
      <Tarjeta titulo="Respaldo de sus datos">
        <p className="text-lg">Descargue una copia de sus productos, clientes, proveedores y ventas (con sus líneas) en un solo archivo, y guárdela en su <b>Google Drive</b> u otro lugar seguro.</p>
        <p className="mt-2 rounded-lg bg-info-claro p-3 text-base text-info-oscuro">La copia automática a Google Drive todavía no existe en esta versión: por ahora el respaldo se descarga a mano. Conviene hacerlo al menos una vez por semana.</p>
        <div className="mt-4 grid max-w-xl gap-4 sm:grid-cols-2">
          <Campo label="Ventas desde" type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} />
          <Campo label="Ventas hasta" type="date" value={hasta} min={desde} max={hoy} onChange={(e) => setHasta(e.target.value)} />
        </div>
        <p className="mt-2 text-[0.95rem] text-suave">Productos, clientes y proveedores se descargan completos; el rango solo afecta a las ventas.</p>
        <div className="mt-4"><Boton tamano="lg" cargando={trabajando} onClick={descargar}>Descargar respaldo</Boton></div>
        {(trabajando || resumen) && (
          <div className="mt-4" aria-live="polite">
            <div className="h-4 w-full overflow-hidden rounded-full bg-fondo-hundido" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(avance * 100)}>
              <div className="h-full bg-marca transition-all" style={{ width: `${avance * 100}%` }} />
            </div>
            <p className="mt-2 text-base text-suave">{etapa}</p>
            {resumen && <p className="mt-1 text-lg font-semibold" data-testid="resumen-respaldo">{resumen}</p>}
          </div>
        )}
      </Tarjeta>
    </div>
  );
}
