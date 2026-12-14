'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Boton, Campo, Casilla, Cargando, Confirmacion, Pildora, Tabla, Tarjeta, Vacio, cx, useToast, type Columna } from '@/components/ui';
import {
  PRESETS, compararClientes, compararProductos, compararProveedores,
  type ArchivoProcesado, type CampoProducto, type Consolidado, type OpcionesDiff, type ResultadoDiff,
} from '@/lib/kohinor';
import {
  importacionAbrir, importacionCerrar, importarClientes, importarComprasHistorial, importarProductos, importarProveedores, sincronizar,
} from '@/lib/datos';
import { mensajeDe } from '@/lib/datos/errores';
import { HistorialImportaciones } from './HistorialImportaciones';
import type { MensajeWorker } from './kohinor.worker';
import {
  NOMBRE_CAMPO, TIPO_ETIQUETA, cargarActuales, construirPasos, mostrarValor, type Actuales, type Paso,
} from './importarLib';

type Fase = 'subir' | 'leyendo' | 'revisar' | 'aplicando' | 'listo';
type Totales = Record<string, number>;

const USADOS = new Set(['articulos', 'precios', 'costos', 'existencias', 'clientes', 'compras', 'proveedores_saldo', 'generico']);
const PRESET_ORDEN = ['todo', 'solo_stock', 'stock_y_ventas', 'todo_menos_precios', 'solo_precios', 'solo_costos', 'solo_aplicacion', 'solo_datos'];
const num = (n: number) => n.toLocaleString('es-EC');
const nuevoDe = (d: ResultadoDiff<any>) => d.resumen; // eslint-disable-line @typescript-eslint/no-explicit-any

function Cifra({ valor, titulo, tono }: { valor: number; titulo: string; tono?: 'ok' | 'aviso' | 'neutro' }) {
  return (
    <div className={cx('rounded-lg p-3 text-center', tono === 'ok' ? 'bg-ok-claro' : tono === 'aviso' ? 'bg-aviso-claro' : 'bg-fondo-suave')}>
      <p className="num font-display text-3xl font-bold text-tinta">{num(valor)}</p>
      <p className="text-[0.95rem] text-suave">{titulo}</p>
    </div>
  );
}

function BloqueDiff({ titulo, d, completo, nota }: { titulo: string; d: ResultadoDiff<any>; completo: boolean; nota?: string }) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = nuevoDe(d);
  return (
    <div data-testid={`diff-${titulo.toLowerCase()}`}>
      <h3 className="mb-2 font-display text-xl font-bold uppercase tracking-wide">{titulo}</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Cifra valor={r.nuevos} titulo="Nuevos" tono={r.nuevos ? 'ok' : 'neutro'} />
        <Cifra valor={r.cambian} titulo="Cambian" tono={r.cambian ? 'aviso' : 'neutro'} />
        <Cifra valor={r.iguales} titulo="Iguales" />
        <Cifra valor={r.desaparecen} titulo="No vienen en el archivo" />
      </div>
      {!completo && r.desaparecen > 0 && <p className="mt-1 text-[0.95rem] text-suave">Solo cuenta si el archivo trae el catálogo completo.</p>}
      {nota && <p className="mt-1 text-[0.95rem] text-suave">{nota}</p>}
      {Object.keys(r.porCampo).length > 0 && (
        <p className="mt-2 text-base">
          <b>Cambios por campo:</b>{' '}
          {Object.entries(r.porCampo).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${NOMBRE_CAMPO[c] ?? c}: ${num(n as number)}`).join(' · ')}
        </p>
      )}
    </div>
  );
}

interface FilaMuestra { id: string; entidad: string; clave: string; nombre: string; campo: string; antes: unknown; despues: unknown; ausente?: boolean; alerta?: boolean }

export function PestanaImportar() {
  const toast = useToast();
  const [fase, setFase] = useState<Fase>('subir');
  const [arrastrando, setArrastrando] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);
  const [archivos, setArchivos] = useState<ArchivoProcesado[]>([]);
  const [consolidado, setConsolidado] = useState<Consolidado | null>(null);
  const [progresoLectura, setProgresoLectura] = useState('');
  const [errorLectura, setErrorLectura] = useState<string | null>(null);
  const [actuales, setActuales] = useState<Actuales | null>(null);
  const [preset, setPreset] = useState('todo');
  const [crearNuevos, setCrearNuevos] = useState(true);
  const [ausentesCero, setAusentesCero] = useState(false);
  const [buscar, setBuscar] = useState('');
  const [entidadMuestra, setEntidadMuestra] = useState<'productos' | 'clientes' | 'proveedores'>('productos');
  const [verAlertas, setVerAlertas] = useState(false);
  const [verAvisos, setVerAvisos] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  // aplicar
  const [pasos, setPasos] = useState<Paso[]>([]);
  const [paso, setPaso] = useState(0);
  const [errorPaso, setErrorPaso] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const impId = useRef<number | null>(null);
  const totales = useRef<Totales>({});
  const t0 = useRef(0);
  const [duracion, setDuracion] = useState(0);
  const [recargarHistorial, setRecargarHistorial] = useState(0);
  const [resumenFinal, setResumenFinal] = useState<Record<string, unknown> | null>(null);

  const completoCatalogo = consolidado?.alcance.catalogo_completo ?? false;
  const nombresArchivos = archivos.filter((a) => USADOS.has(a.tipo)).map((a) => a.nombre).join(', ');

  // ---------------------------------------------------------------- lectura (Web Worker)
  const leer = useCallback(async (lista: File[]) => {
    if (!lista.length) return;
    setFase('leyendo'); setErrorLectura(null); setProgresoLectura('Preparando…');
    try {
      const entradas = await Promise.all(lista.map(async (f) => ({ nombre: f.name, datos: await f.arrayBuffer() })));
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30))); // deja pintar el aviso
      const resultado = await new Promise<{ archivos: ArchivoProcesado[]; consolidado: Consolidado }>((ok, mal) => {
        const w = new Worker(new URL('./kohinor.worker.ts', import.meta.url));
        w.onmessage = (ev: MessageEvent<MensajeWorker>) => {
          const m = ev.data;
          if (m.tipo === 'progreso') setProgresoLectura(m.i < m.n ? `Leyendo archivo ${m.i + 1} de ${m.n}: ${m.nombre}` : m.nombre);
          else if (m.tipo === 'listo') { w.terminate(); ok({ archivos: m.archivos, consolidado: m.consolidado }); }
          else { w.terminate(); mal(new Error(m.mensaje)); }
        };
        w.onerror = (e) => { w.terminate(); mal(new Error(e.message || 'Falló la lectura de los archivos.')); };
        w.postMessage({ archivos: entradas }, entradas.map((e) => e.datos));
      });
      setArchivos(resultado.archivos);
      setConsolidado(resultado.consolidado);
      setProgresoLectura('Comparando con lo que ya hay en el sistema…');
      setActuales(await cargarActuales());
      setPreset('todo'); setCrearNuevos(true); setAusentesCero(false); setBuscar('');
      setFase('revisar');
    } catch (e) {
      setErrorLectura(e instanceof Error ? e.message : mensajeDe(e));
      setFase('subir');
    }
  }, []);

  const alElegir = (fs: FileList | null) => { if (fs) void leer(Array.from(fs)); };

  // ---------------------------------------------------------------- comparación (se recalcula al cambiar el preset)
  const diffs = useMemo(() => {
    if (!consolidado || !actuales) return null;
    const opciones: OpcionesDiff<CampoProducto> = { preset, nuevos: crearNuevos ? 'todos' : 'ninguno', ausentesStockCero: ausentesCero && completoCatalogo && PRESETS[preset].campos.includes('stock') };
    return {
      productos: compararProductos(consolidado.productos, actuales.productos, opciones),
      clientes: compararClientes(consolidado.clientes, actuales.clientes),
      proveedores: compararProveedores(consolidado.proveedores, actuales.proveedores),
    };
  }, [consolidado, actuales, preset, crearNuevos, ausentesCero, completoCatalogo]);

  const muestra = useMemo<FilaMuestra[]>(() => {
    if (!diffs || !consolidado) return [];
    const d = diffs[entidadMuestra];
    const nombreNuevo = (x: any) => String(x.nombre ?? ''); // eslint-disable-line @typescript-eslint/no-explicit-any
    const filas: FilaMuestra[] = [];
    const nombres = new Map<string, string>();
    const act = actuales![entidadMuestra];
    d.cambian.forEach((c) => {
      const nombre = String(act.get(c.clave)?.nombre ?? '');
      nombres.set(c.clave, nombre);
      c.campos.forEach((cc) => filas.push({ id: `${c.clave}|${cc.campo}`, entidad: entidadMuestra, clave: c.clave, nombre, campo: cc.campo, antes: cc.antes, despues: cc.despues, ausente: c.ausente, alerta: c.alertas.length > 0 }));
    });
    (d.nuevos as unknown[]).forEach((n) => {
      const x = n as Record<string, unknown>;
      const clave = String(x.codigo ?? x.identificacion ?? x.ruc);
      filas.push({ id: `${clave}|nuevo`, entidad: entidadMuestra, clave, nombre: nombreNuevo(x), campo: 'nuevo', antes: null, despues: nombreNuevo(x) });
    });
    const q = buscar.trim().toLowerCase();
    return q ? filas.filter((f) => f.clave.toLowerCase().includes(q) || f.nombre.toLowerCase().includes(q)) : filas;
  }, [diffs, consolidado, actuales, entidadMuestra, buscar]);

  const alertas = diffs ? [...diffs.productos.alertas, ...diffs.clientes.alertas, ...diffs.proveedores.alertas] : [];
  const alertasPorTipo = alertas.reduce<Record<string, number>>((a, x) => ({ ...a, [x.tipo]: (a[x.tipo] ?? 0) + 1 }), {});
  const NOMBRE_ALERTA: Record<string, string> = {
    precio: 'precios que cambian más de 50 %', stock: 'cambios de stock grandes (más de 100 unidades o de signo)', costo: 'costos que pasan a "no confiable"',
    archivo_parcial: 'archivo incompleto', nombre: 'nombres de clientes que cambian por completo', nuevo_sin_nombre: 'productos nuevos sin nombre',
  };

  // ---------------------------------------------------------------- aplicar
  const planAplicar = useCallback((): Paso[] => (diffs && consolidado
    ? construirPasos(diffs.productos, diffs.clientes, diffs.proveedores, consolidado, consolidado.compras.length > 0) : []), [diffs, consolidado]);

  const resumenDe = useCallback((parcial: boolean): Record<string, unknown> => {
    const t = totales.current;
    const g = (e: string, campos: string[]) => Object.fromEntries(campos.map((c) => [c, t[`${e}.${c}`] ?? 0]));
    return {
      origen: 'kohinor', preset: PRESETS[preset]?.titulo ?? preset, archivos: archivos.map((a) => ({ nombre: a.nombre, tipo: a.tipo })),
      productos: g('productos', ['nuevos', 'cambiados', 'iguales']), clientes: g('clientes', ['nuevos', 'cambiados', 'iguales', 'omitidos']),
      proveedores: g('proveedores', ['nuevos', 'cambiados', 'iguales', 'omitidos']), compras: g('compras', ['compras', 'items', 'omitidas']),
      parcial, segundos: Math.round((Date.now() - t0.current) / 100) / 10,
    };
  }, [archivos, preset]);

  const cerrar = useCallback(async (parcial = false) => {
    const resumen = resumenDe(parcial);
    await importacionCerrar(impId.current!, resumen);
    setResumenFinal(resumen);
    setDuracion(Date.now() - t0.current);
    try { await sincronizar(); } catch { /* la app sincroniza sola */ }
    setRecargarHistorial((n) => n + 1);
    setFase('listo');
    impId.current = null;
  }, [resumenDe]);

  const ejecutar = useCallback(async (lista: Paso[], desde: number) => {
    setTrabajando(true); setErrorPaso(null); setFase('aplicando');
    try {
      if (impId.current === null) {
        const r = await importacionAbrir('kohinor', nombresArchivos.slice(0, 480) || 'archivos');
        impId.current = r.importacion_id;
      }
      for (let i = desde; i < lista.length; i++) {
        setPaso(i);
        const p = lista[i];
        const id = impId.current!;
        let r: Record<string, number>;
        if (p.entidad === 'productos') r = (await importarProductos(id, p.filas as never)) as unknown as Record<string, number>;
        else if (p.entidad === 'clientes') r = (await importarClientes(id, p.filas as never)) as unknown as Record<string, number>;
        else if (p.entidad === 'proveedores') r = (await importarProveedores(id, p.filas as never)) as unknown as Record<string, number>;
        else r = (await importarComprasHistorial(id, p.filas as never)) as Record<string, number>;
        const t = totales.current;
        for (const [k, v] of Object.entries(r ?? {})) if (typeof v === 'number') t[`${p.entidad}.${k}`] = (t[`${p.entidad}.${k}`] ?? 0) + v;
        setPaso(i + 1);
      }
      await cerrar();
    } catch (e) {
      setErrorPaso(mensajeDe(e));
    } finally { setTrabajando(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nombresArchivos, cerrar]);

  const empezarAplicar = () => {
    const lista = planAplicar();
    setPasos(lista); setPaso(0); totales.current = {}; impId.current = null; t0.current = Date.now(); setConfirmando(false); setResumenFinal(null);
    void ejecutar(lista, 0);
  };

  const reiniciar = () => {
    setFase('subir'); setArchivos([]); setConsolidado(null); setActuales(null); setPasos([]); setPaso(0); setErrorPaso(null); setResumenFinal(null); setConfirmando(false);
    if (entrada.current) entrada.current.value = '';
  };

  useEffect(() => {
    if (fase !== 'aplicando') return;
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', f);
    return () => window.removeEventListener('beforeunload', f);
  }, [fase]);

  // ---------------------------------------------------------------- pantalla
  const columnasArchivos: Columna<ArchivoProcesado>[] = [
    { clave: 'nombre', titulo: 'Archivo', principal: true, render: (a) => <span className="break-all">{a.nombre}</span> },
    { clave: 'tipo', titulo: 'Qué es', render: (a) => (a.tipo === 'desconocido' ? <Pildora estado="aviso">No reconocido</Pildora> : TIPO_ETIQUETA[a.tipo] ?? a.tipo) },
    { clave: 'filas', titulo: 'Filas', numerica: true, render: (a) => (a.reporte ? num((a.reporte as { filas: unknown[] }).filas.length) : '—') },
    {
      clave: 'estado', titulo: 'Estado', render: (a) => (a.error ? <span className="text-peligro-oscuro">{a.error}</span>
        : a.tipo === 'desconocido' ? <span className="text-suave">Se ignora: {a.razones[0] ?? 'no se reconoce su contenido'}</span>
        : !USADOS.has(a.tipo) ? <span className="text-suave">Se lee pero no cambia datos (solo control)</span>
        : <span>{a.avisos.length ? `${num(a.avisos.length)} aviso${a.avisos.length === 1 ? '' : 's'}` : 'Sin avisos'}</span>),
    },
  ];

  const hayCambios = diffs ? ['productos', 'clientes', 'proveedores'].some((k) => { const r = diffs[k as 'productos'].resumen; return r.nuevos + r.cambian > 0; }) || (consolidado?.compras.length ?? 0) > 0 : false;
  const columnasMuestra: Columna<FilaMuestra>[] = [
    { clave: 'clave', titulo: entidadMuestra === 'productos' ? 'Código' : entidadMuestra === 'clientes' ? 'Identificación' : 'RUC', principal: true },
    { clave: 'nombre', titulo: 'Nombre', ocultarMovil: true, render: (f) => <span className="line-clamp-1">{f.nombre}</span> },
    { clave: 'campo', titulo: 'Campo', render: (f) => (f.campo === 'nuevo' ? <Pildora estado="ok">Nuevo</Pildora> : <span>{NOMBRE_CAMPO[f.campo] ?? f.campo}{f.ausente ? ' (no viene en el archivo)' : ''}{f.alerta ? ' ⚠' : ''}</span>) },
    { clave: 'antes', titulo: 'Antes', render: (f) => (f.campo === 'nuevo' ? '—' : mostrarValor(f.antes)) },
    { clave: 'despues', titulo: 'Después', render: (f) => <b>{mostrarValor(f.despues)}</b> },
  ];

  const resumenProductos = diffs?.productos.resumen;
  const pct = pasos.length ? Math.round((paso / pasos.length) * 100) : 0;

  return (
    <div className="flex flex-col gap-5">
      {(fase === 'subir' || fase === 'leyendo') && (
        <Tarjeta titulo="1. Subir los reportes de Kohinor">
          <p className="mb-3 text-lg">Elija los archivos <b>.xls</b> tal como salen de Kohinor, todos juntos y en cualquier orden. No hace falta renombrarlos ni abrirlos: el sistema reconoce cada reporte por lo que trae adentro.</p>
          <div
            onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }} onDragLeave={() => setArrastrando(false)}
            onDrop={(e) => { e.preventDefault(); setArrastrando(false); if (fase === 'subir') alElegir(e.dataTransfer.files); }}
            className={cx('flex flex-col items-center gap-3 rounded-xl border-2 border-dashed p-8 text-center', arrastrando ? 'border-marca bg-marca-claro/30' : 'border-borde-fuerte bg-fondo-suave')}
          >
            {fase === 'leyendo' ? (
              <div aria-live="polite" data-testid="leyendo"><Cargando texto={progresoLectura} /><p className="mt-2 text-base text-suave">Puede tardar unos segundos por archivo. La pantalla sigue funcionando.</p></div>
            ) : (
              <>
                <p className="text-lg text-suave">Arrastre los archivos aquí o</p>
                <input ref={entrada} id="archivos-kohinor" data-testid="archivos-kohinor" type="file" multiple accept=".xls,.xlsx" className="sr-only" aria-label="Archivos de Kohinor" onChange={(e) => alElegir(e.target.files)} />
                <Boton tamano="lg" icono="agregar" onClick={() => entrada.current?.click()}>Elegir archivos…</Boton>
              </>
            )}
          </div>
          {errorLectura && <p role="alert" className="mt-3 rounded-lg bg-peligro-claro p-3 text-peligro-oscuro">{errorLectura}</p>}
        </Tarjeta>
      )}

      {(fase === 'revisar' || fase === 'aplicando' || fase === 'listo') && consolidado && (
        <Tarjeta titulo="Archivos leídos" acciones={fase === 'revisar' && <Boton variante="secundario" onClick={reiniciar}>Empezar de nuevo</Boton>}>
          <div data-testid="resumen-archivos">
            <p className="mb-3 text-lg">
              <b>{archivos.filter((a) => USADOS.has(a.tipo) && !a.error).length}</b> de {archivos.length} archivos se usan
              {archivos.some((a) => a.tipo === 'desconocido') && <> · <b>{archivos.filter((a) => a.tipo === 'desconocido').length}</b> no se reconocen y se ignoran</>}.
              {' '}Resultado: <b>{num(consolidado.resumen.productos)}</b> productos, <b>{num(consolidado.clientes.length)}</b> clientes, <b>{num(consolidado.proveedores.length)}</b> proveedores y <b>{num(consolidado.compras.length)}</b> facturas de compra.
            </p>
            <Tabla columnas={columnasArchivos} filas={archivos} idFila={(a) => a.nombre} />
            {(consolidado.avisos.length > 0 || archivos.some((a) => a.avisos.length)) && (
              <div className="mt-3">
                <Boton variante="fantasma" onClick={() => setVerAvisos((v) => !v)}>{verAvisos ? 'Ocultar avisos de lectura' : 'Ver avisos de lectura'}</Boton>
                {verAvisos && (
                  <ul className="mt-2 max-h-72 list-disc space-y-1 overflow-auto pl-6 text-[0.95rem]">
                    {[...archivos.flatMap((a) => a.avisos.map((x) => ({ ...x, archivo: a.nombre }))), ...consolidado.avisos.map((x) => ({ ...x, archivo: 'Al juntar' }))].slice(0, 300).map((x, i) => (
                      <li key={i}><span className="text-suave">{x.archivo}:</span> {x.mensaje}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </Tarjeta>
      )}

      {fase === 'revisar' && diffs && consolidado && (
        <>
          <Tarjeta titulo="2. Qué aplicar">
            <div role="radiogroup" aria-label="Qué aplicar" className="grid gap-2 md:grid-cols-2">
              {PRESET_ORDEN.filter((k) => PRESETS[k]).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={preset === k} onClick={() => setPreset(k)}
                  className={cx('min-h-control rounded-lg border-2 p-3 text-left transition-colors', preset === k ? 'border-marca bg-marca-claro/30' : 'border-borde-fuerte bg-white hover:bg-fondo-suave')}>
                  <span className="block text-lg font-semibold text-tinta">{PRESETS[k].titulo}</span>
                  <span className="block text-[0.95rem] text-suave">{PRESETS[k].descripcion}</span>
                </button>
              ))}
            </div>
            <div className="mt-3 grid gap-1 md:grid-cols-2">
              <Casilla marcada={crearNuevos} onCambio={setCrearNuevos} etiqueta="Crear los productos que no existen" descripcion="Los productos nuevos se crean completos." />
              <Casilla marcada={ausentesCero && completoCatalogo && PRESETS[preset].campos.includes('stock')} onCambio={setAusentesCero}
                disabled={!completoCatalogo || !PRESETS[preset].campos.includes('stock')} etiqueta="Poner stock 0 a lo que el archivo no trae"
                descripcion="Para el día del cambio: el reporte de existencias solo lista lo que tiene stock." />
            </div>
          </Tarjeta>

          <Tarjeta titulo="3. Revisar las diferencias" realce={alertas.length ? 'aviso' : undefined}>
            <div data-testid="revision" className="flex flex-col gap-5">
              {alertas.length > 0 && (
                <div className="rounded-xl border-2 border-aviso bg-aviso-claro/50 p-4" role="region" aria-label="Cosas para revisar" data-testid="alertas">
                  <p className="font-display text-xl font-bold uppercase tracking-wide">Revise esto antes de aplicar ({num(alertas.length)})</p>
                  {diffs.productos.alertas.some((a) => a.tipo === 'archivo_parcial') && <p className="mt-2 rounded-lg bg-peligro-claro p-3 text-lg font-semibold text-peligro-oscuro">{diffs.productos.alertas.find((a) => a.tipo === 'archivo_parcial')!.mensaje}</p>}
                  <ul className="mt-2 list-disc space-y-1 pl-6 text-lg">
                    {Object.entries(alertasPorTipo).filter(([t]) => t !== 'archivo_parcial').map(([t, n]) => <li key={t}><b>{num(n)}</b> {NOMBRE_ALERTA[t] ?? t}</li>)}
                  </ul>
                  <Boton className="mt-2" variante="fantasma" onClick={() => setVerAlertas((v) => !v)}>{verAlertas ? 'Ocultar el detalle' : 'Ver el detalle'}</Boton>
                  {verAlertas && <ul className="mt-2 max-h-72 list-disc space-y-1 overflow-auto pl-6 text-[0.95rem]">{alertas.slice(0, 400).map((a, i) => <li key={i}>{a.mensaje}</li>)}</ul>}
                </div>
              )}
              <BloqueDiff titulo="Productos" d={diffs.productos} completo={completoCatalogo} />
              <BloqueDiff titulo="Clientes" d={diffs.clientes} completo={consolidado.alcance.clientes_completos} />
              <BloqueDiff titulo="Proveedores" d={diffs.proveedores} completo={false} />
              <p className="text-lg"><b>Historial de compras:</b> {num(consolidado.compras.length)} facturas ({num(consolidado.resumen.compras.lineas)} líneas). Solo quedan como historial: no cambian stock ni costos, y las que ya están registradas se saltan.</p>
            </div>
          </Tarjeta>

          <Tarjeta titulo="Detalle de los cambios" acciones={
            <div className="flex gap-2">
              {(['productos', 'clientes', 'proveedores'] as const).map((e) => (
                <Boton key={e} variante={entidadMuestra === e ? 'primario' : 'secundario'} onClick={() => setEntidadMuestra(e)}>{e[0].toUpperCase() + e.slice(1)}</Boton>
              ))}
            </div>}>
            <Campo label="Buscar por código o nombre" value={buscar} onChange={(e) => setBuscar(e.target.value)} claseContenedor="mb-3 max-w-md" />
            <p className="mb-2 text-base text-suave">Mostrando {num(Math.min(100, muestra.length))} de {num(muestra.length)} cambios{buscar ? ' que coinciden' : ''}. Se aplican todos, no solo los que ve aquí.</p>
            <Tabla columnas={columnasMuestra} filas={muestra.slice(0, 100)} idFila={(f) => f.id} vacio={<Vacio titulo="Nada que mostrar" texto="No hay cambios en esta lista con el filtro actual." />} />
          </Tarjeta>

          <Tarjeta titulo="4. Aplicar">
            {confirmando ? (
              <Confirmacion peligro verbo="Aplicar importación" titulo="¿Aplicar estos cambios al sistema?" onConfirmar={empezarAplicar} onCancelar={() => setConfirmando(false)}
                mensaje={
                  <ul className="list-disc space-y-1 pl-6">
                    <li>Qué se aplica: <b>{PRESETS[preset].titulo}</b>.</li>
                    <li>Productos: <b>{num(resumenProductos!.nuevos)}</b> nuevos y <b>{num(resumenProductos!.cambian)}</b> con cambios.</li>
                    <li>Clientes: <b>{num(diffs.clientes.resumen.nuevos)}</b> nuevos y <b>{num(diffs.clientes.resumen.cambian)}</b> con cambios. Proveedores: <b>{num(diffs.proveedores.resumen.nuevos)}</b> nuevos y <b>{num(diffs.proveedores.resumen.cambian)}</b> con cambios.</li>
                    <li>Historial de compras: hasta <b>{num(consolidado.compras.length)}</b> facturas.</li>
                    <li>Cada cambio queda registrado con antes y después. No se borra nada.</li>
                    {alertas.length > 0 && <li className="font-semibold text-peligro-oscuro">Hay {num(alertas.length)} avisos sin revisar arriba.</li>}
                  </ul>} />
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <Boton tamano="xl" data-testid="btn-aplicar" disabled={!hayCambios} onClick={() => setConfirmando(true)}>Aplicar cambios…</Boton>
                {!hayCambios && <span className="text-lg text-suave">No hay nada que aplicar con esta selección.</span>}
              </div>
            )}
          </Tarjeta>
        </>
      )}

      {(fase === 'aplicando' || fase === 'listo') && (
        <Tarjeta titulo={fase === 'listo' ? 'Importación terminada' : 'Aplicando…'} realce={fase === 'listo' ? 'ok' : errorPaso ? 'peligro' : undefined}>
          <div data-testid="progreso-importacion" aria-live="polite">
            <div className="h-5 w-full overflow-hidden rounded-full bg-fondo-hundido" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fase === 'listo' ? 100 : pct}>
              <div className="h-full bg-marca transition-all" style={{ width: `${fase === 'listo' ? 100 : pct}%` }} />
            </div>
            <p className="mt-2 text-lg">{fase === 'listo' ? `Listo en ${Math.round(duracion / 100) / 10} s.` : errorPaso ? `Se detuvo en: ${pasos[paso]?.etiqueta ?? ''}` : `${pasos[paso]?.etiqueta ?? 'Cerrando…'} (${paso} de ${pasos.length} listas)`}</p>
          </div>
          {errorPaso && (
            <div role="alert" className="mt-3 rounded-lg border-2 border-peligro bg-peligro-claro p-4">
              <p className="text-lg font-semibold text-peligro-oscuro">{errorPaso}</p>
              <p className="mt-1 text-base">Lo que ya se aplicó se conserva. Esta tanda no se aplicó, así que puede reintentar desde aquí sin duplicar nada.</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <Boton cargando={trabajando} onClick={() => void ejecutar(pasos, paso)}>Reintentar desde esta tanda</Boton>
                <Boton variante="secundario" cargando={trabajando} onClick={async () => { try { await cerrar(true); } catch (e) { setErrorPaso(mensajeDe(e)); } }}>Cerrar con lo aplicado hasta aquí</Boton>
              </div>
            </div>
          )}
          {fase === 'listo' && resumenFinal && (
            <div data-testid="import-listo" className="mt-3 space-y-1 text-lg">
              {(['productos', 'clientes', 'proveedores'] as const).map((e) => {
                const r = resumenFinal[e] as Record<string, number>;
                return <p key={e}><b>{e[0].toUpperCase() + e.slice(1)}:</b> {num(r.nuevos)} nuevos, {num(r.cambiados)} cambiados, {num(r.iguales)} iguales.</p>;
              })}
              <p><b>Compras (historial):</b> {num((resumenFinal.compras as Record<string, number>).compras)} facturas nuevas, {num((resumenFinal.compras as Record<string, number>).items)} líneas, {num((resumenFinal.compras as Record<string, number>).omitidas)} ya estaban.</p>
              <div className="pt-2"><Boton variante="secundario" onClick={reiniciar}>Hacer otra importación</Boton></div>
            </div>
          )}
        </Tarjeta>
      )}

      <HistorialImportaciones recargar={recargarHistorial} />

      <Tarjeta titulo="Día del cambio (pasar de Kohinor al sistema nuevo)">
        <ol className="list-decimal space-y-2 pl-6 text-lg">
          <li><b>Cerrar el día en Kohinor</b>: que no quede ninguna venta, compra ni ajuste pendiente. Anotar el último número de factura de Kohinor.</li>
          <li><b>Exportar de Kohinor</b>, con fecha final = hoy: Resumen de existencias (obligatorio, es el stock real), Facturas de compras, Costos de artículos, Lista de clientes y Estado de cuenta de proveedores. Los precios solo si no los corrigió en el sistema nuevo.</li>
          <li><b>Subir</b> todos los archivos juntos en esta pantalla.</li>
          <li><b>Revisar</b> las diferencias. Lo habitual: elegir <b>«Solo stock»</b> (si los precios ya están corregidos) o <b>«Todo menos precios»</b>, y marcar «Poner stock 0 a lo que el archivo no trae».</li>
          <li><b>Aplicar.</b> Cada cambio queda registrado y un cambio de stock queda en el kardex.</li>
          <li>En la pestaña <b>Negocio</b>, en «Numeración de comprobantes», poner la próxima factura = último número de Kohinor + 1.</li>
          <li><b>Desde ese momento se vende solo en el sistema nuevo.</b> Si se vuelve a vender en Kohinor, el stock de aquí deja de ser el real.</li>
        </ol>
        <p className="mt-3 text-[0.95rem] text-suave">Si algo no cuadra no se borra nada: se corrige con un ajuste de inventario o repitiendo la importación con otro archivo.</p>
      </Tarjeta>
    </div>
  );
}
