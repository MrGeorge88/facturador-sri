'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { dinero, fechaCorta, hoyGuayaquil } from '../../lib/formato';
import { mensajeDe } from '../../lib/datos/errores';
import { aErrorNegocio } from '../../lib/datos';
import { partesClave } from '../../lib/sri/claveAcceso';
import { parsearReporteRecibidos, type FilaRecibida } from '../../lib/sri/recibidos';
import { supabase } from '../../lib/supabase';
import { Boton, Campo, Casilla, Pildora, Tarjeta, cx } from '../ui';
import {
  borradorDesdeXml, consultarSri, listarProveedores, MENSAJE_SRI_NO_DISPONIBLE,
  type ContextoBorrador, type ProveedorLite,
} from './datos';
import { nuevoUid, type Borrador } from './tipos';

type Fabrica = () => ContextoBorrador;

// ---------------------------------------------------------------- Subir XML

export function EntradaXml({ contexto, onBorradores }: { contexto: Fabrica; onBorradores: (b: Borrador[], errores: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [errores, setErrores] = useState<string[]>([]);

  const leer = async (archivos: FileList | File[]) => {
    const lista = Array.from(archivos);
    if (lista.length === 0) return;
    setLeyendo(true);
    setErrores([]);
    const ctx = contexto();
    const ok: Borrador[] = [];
    const malos: string[] = [];
    for (const f of lista) {
      try {
        ok.push(await borradorDesdeXml(await f.text(), 'xml', f.name, ctx));
      } catch (e) {
        malos.push(e instanceof Error ? e.message : mensajeDe(e));
      }
    }
    setLeyendo(false);
    setErrores(malos);
    if (input.current) input.current.value = '';
    onBorradores(ok, malos);
  };

  return (
    <Tarjeta titulo="Subir el XML del proveedor">
      <p className="mb-4 text-lg text-suave">Es el archivo .xml que el proveedor le envía por correo con la factura. Puede elegir varios a la vez; se revisan uno por uno.</p>
      <input
        ref={input} id="archivos-xml" data-testid="archivos-xml" type="file" accept=".xml,text/xml,application/xml" multiple className="sr-only"
        onChange={(e) => e.target.files && void leer(e.target.files)}
      />
      <label
        htmlFor="archivos-xml"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void leer(e.dataTransfer.files); }}
        className={cx('flex min-h-[140px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-borde-fuerte bg-fondo-suave p-6 text-center hover:border-tinta', leyendo && 'opacity-60')}
      >
        <span className="font-display text-2xl font-bold uppercase">{leyendo ? 'Leyendo…' : 'Elegir archivos XML'}</span>
        <span className="text-base text-suave">Toque aquí o arrastre los archivos</span>
      </label>
      {errores.length ? (
        <ul role="alert" data-testid="errores-xml" className="mt-4 space-y-1 rounded-lg bg-peligro-claro p-3 text-base font-medium text-peligro-oscuro">
          {errores.map((m) => <li key={m}>{m}</li>)}
        </ul>
      ) : null}
    </Tarjeta>
  );
}

// ---------------------------------------------------------------- Reporte del SRI y clave

/** Decodifica el TXT del portal: UTF-8 y, si trae caracteres rotos, Windows-1252. */
function decodificar(buf: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf8;
}

interface FilaReporte extends FilaRecibida { ingresada: boolean }

export function EntradaSri({
  contexto, onBorradores, onManualDesdeClave,
}: {
  contexto: Fabrica; onBorradores: (b: Borrador[], errores: string[]) => void;
  onManualDesdeClave: (d: { ruc: string; numero: string; fecha: string; clave: string }) => void;
}) {
  const [filas, setFilas] = useState<FilaReporte[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [limite, setLimite] = useState(25);
  const [trayendo, setTrayendo] = useState(false);
  const [mensajes, setMensajes] = useState<string[]>([]);
  const [noDisponible, setNoDisponible] = useState<string | null>(null);
  const [clave, setClave] = useState('');
  const [buscandoClave, setBuscandoClave] = useState(false);

  const leerReporte = async (archivo: File | undefined) => {
    setErrorArchivo(null); setAviso(null); setFilas(null); setMensajes([]); setNoDisponible(null); setSel(new Set());
    if (!archivo) return;
    try {
      const r = parsearReporteRecibidos(decodificar(await archivo.arrayBuffer()));
      const facturas = r.filas.filter((f) => f.codDoc === '01');
      const otras = r.filas.length - facturas.length;
      // Una sola consulta: las claves ya ingresadas desde la fecha más antigua del reporte.
      const desde = facturas.map((f) => f.fechaEmision).filter((x): x is string => Boolean(x)).sort()[0];
      let q = supabase.from('compras').select('clave_acceso').not('clave_acceso', 'is', null).limit(5000);
      if (desde) q = q.gte('fecha', desde);
      const { data, error } = await q;
      if (error) throw aErrorNegocio(error);
      const ya = new Set((data ?? []).map((d) => d.clave_acceso as string));
      const lista = facturas.map((f) => ({ ...f, ingresada: ya.has(f.claveAcceso) }));
      setFilas(lista);
      setSel(new Set(lista.filter((f) => !f.ingresada).map((f) => f.claveAcceso)));
      const partes = [`${facturas.length} facturas en el reporte`];
      if (otras > 0) partes.push(`${otras} notas de crédito u otros comprobantes que no se ingresan como compra`);
      if (r.descartadas.length > 0) partes.push(`${r.descartadas.length} líneas descartadas (sin clave o clave inválida)`);
      setAviso(partes.join(' · '));
    } catch (e) {
      setErrorArchivo(e instanceof Error ? e.message : mensajeDe(e));
    }
  };

  const traer = async (claves: string[]) => {
    const ctx = contexto();
    const borradores: Borrador[] = [];
    const msgs: string[] = [];
    for (let i = 0; i < claves.length; i += 10) {
      const r = await consultarSri(claves.slice(i, i + 10));
      if (!r.ok) { setNoDisponible(r.mensaje); return { borradores, msgs, fallo: true }; }
      for (const x of r.resultados) {
        const corta = `…${x.clave.slice(-12)}`;
        if (x.estado === 'AUTORIZADO' && x.xml) {
          try { borradores.push(await borradorDesdeXml(x.xml, 'sri', undefined, ctx)); } catch (e) { msgs.push(`${corta}: ${e instanceof Error ? e.message : mensajeDe(e)}`); }
        } else if (x.estado === 'AUTORIZADO') {
          msgs.push(`${corta}: el SRI no devolvió el XML. Suba el XML que le envió el proveedor.`);
        } else {
          msgs.push(`${corta}: ${x.estado === 'EN_PROCESO' ? 'el SRI todavía lo está procesando, intente más tarde' : x.estado === 'ERROR_RED' ? 'no se pudo consultar ahora' : `estado ${x.estado}`}${x.mensaje ? ` (${x.mensaje})` : ''}.`);
        }
      }
    }
    return { borradores, msgs, fallo: false };
  };

  const traerSeleccion = async () => {
    setTrayendo(true); setMensajes([]); setNoDisponible(null);
    const r = await traer([...sel]);
    setTrayendo(false);
    setMensajes(r.msgs);
    if (r.borradores.length) onBorradores(r.borradores, r.msgs);
  };

  const parte = useMemo(() => {
    const limpia = clave.replace(/\D/g, '');
    return limpia.length === 49 ? { limpia, p: partesClave(limpia) } : null;
  }, [clave]);

  const buscarClave = async () => {
    if (!parte) return;
    setBuscandoClave(true); setMensajes([]); setNoDisponible(null);
    const r = await traer([parte.limpia]);
    setBuscandoClave(false);
    setMensajes(r.msgs);
    if (r.borradores.length) onBorradores(r.borradores, r.msgs);
  };

  const visibles = (filas ?? []).slice(0, limite);
  const nSel = sel.size;

  return (
    <div className="space-y-5">
      <Tarjeta titulo="Reporte de comprobantes recibidos">
        <p className="mb-4 text-lg text-suave">En el portal del SRI descargue el reporte “Comprobantes recibidos” (archivo .txt) y súbalo aquí. Verá cuáles facturas aún no ha ingresado.</p>
        <input
          id="archivo-reporte" data-testid="archivo-reporte" type="file" accept=".txt,text/plain" className="sr-only"
          onChange={(e) => void leerReporte(e.target.files?.[0])}
        />
        <label htmlFor="archivo-reporte" className="flex min-h-control-lg cursor-pointer items-center justify-center rounded-xl border-2 border-dashed border-borde-fuerte bg-fondo-suave px-6 py-4 text-center text-xl font-semibold hover:border-tinta">
          Elegir el reporte .txt
        </label>
        {errorArchivo ? <p role="alert" className="mt-3 rounded-lg bg-peligro-claro p-3 text-base font-medium text-peligro-oscuro" data-testid="error-reporte">{errorArchivo}</p> : null}
        {aviso ? <p className="mt-3 text-base text-suave" data-testid="resumen-reporte">{aviso}</p> : null}

        {filas && filas.length > 0 ? (
          <div className="mt-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <p className="text-lg font-semibold" data-testid="pendientes-reporte">{filas.filter((f) => !f.ingresada).length} por ingresar · {filas.filter((f) => f.ingresada).length} ya ingresadas</p>
              <div className="flex gap-2">
                <Boton variante="secundario" onClick={() => setSel(new Set(filas.filter((f) => !f.ingresada).map((f) => f.claveAcceso)))}>Marcar las pendientes</Boton>
                <Boton variante="fantasma" onClick={() => setSel(new Set())}>Quitar marcas</Boton>
              </div>
            </div>
            <ul className="divide-y divide-borde overflow-hidden rounded-xl border border-borde" data-testid="filas-reporte">
              {visibles.map((f) => (
                <li key={f.claveAcceso} data-clave={f.claveAcceso} className={cx('flex items-start gap-3 px-3 py-2', f.ingresada && 'bg-fondo-suave')}>
                  <div className="pt-0.5">
                    <Casilla
                      marcada={sel.has(f.claveAcceso)} disabled={f.ingresada}
                      onCambio={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(f.claveAcceso); else n.delete(f.claveAcceso); return n; })}
                      etiqueta={<span className="sr-only">Elegir factura {f.serie}</span>}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{f.razonSocialEmisor || f.rucEmisor} <span className="font-normal text-suave">· {f.serie}</span></p>
                    <p className="text-base text-suave tabular-nums">{fechaCorta(f.fechaEmision)} · Total {dinero(f.total)}</p>
                  </div>
                  {f.ingresada ? <Pildora estado="ok">Ya ingresada</Pildora> : <Pildora estado="aviso">Pendiente</Pildora>}
                </li>
              ))}
            </ul>
            {filas.length > limite ? <div className="mt-3"><Boton variante="secundario" onClick={() => setLimite((l) => l + 25)}>Ver más ({filas.length - limite} restantes)</Boton></div> : null}
            <div className="mt-4">
              <Boton tamano="lg" cargando={trayendo} disabled={nSel === 0} onClick={traerSeleccion}>
                {nSel === 0 ? 'Marque facturas para traerlas' : `Traer ${nSel} ${nSel === 1 ? 'factura' : 'facturas'} del SRI`}
              </Boton>
            </div>
          </div>
        ) : filas ? <p className="mt-3 text-lg">No hay facturas en ese reporte.</p> : null}

        {noDisponible ? (
          <p role="alert" data-testid="sri-no-disponible" className="mt-4 rounded-lg border-2 border-aviso bg-aviso-claro/60 p-3 text-lg font-semibold text-aviso-oscuro">{noDisponible || MENSAJE_SRI_NO_DISPONIBLE}</p>
        ) : null}
        {mensajes.length ? (
          <ul data-testid="mensajes-sri" className="mt-3 space-y-1 rounded-lg bg-aviso-claro/60 p-3 text-base text-aviso-oscuro">
            {mensajes.map((m) => <li key={m}>{m}</li>)}
          </ul>
        ) : null}
      </Tarjeta>

      <Tarjeta titulo="Tengo la clave de acceso">
        <p className="mb-3 text-lg text-suave">Pegue los 49 dígitos de la factura. Se llenan solos el proveedor, el número y la fecha.</p>
        <Campo label="Clave de acceso" value={clave} onChange={(e) => setClave(e.target.value)} inputMode="numeric" placeholder="49 dígitos" data-testid="campo-clave" />
        {clave.trim() && !parte ? <p className="mt-2 text-base text-suave">Van {clave.replace(/\D/g, '').length} de 49 dígitos.</p> : null}
        {parte && !parte.p ? <p role="alert" className="mt-2 text-base font-medium text-peligro">Esa clave no es válida.</p> : null}
        {parte?.p ? (
          <div className="mt-3 space-y-3" data-testid="datos-clave">
            {!parte.p.valida ? <p role="alert" className="text-base font-medium text-aviso-oscuro">El dígito verificador no coincide: revise que la copió completa.</p> : null}
            {parte.p.tipoComprobante !== '01' ? <p role="alert" className="text-base font-medium text-peligro">Esa clave es de {parte.p.nombreTipo.toLowerCase()}, no de una factura.</p> : null}
            <p className="text-lg">{parte.p.nombreTipo} <b className="tabular-nums">{parte.p.numero}</b> · RUC <b>{parte.p.ruc}</b> · {fechaCorta(parte.p.fechaEmision)}</p>
            <div className="flex flex-wrap gap-3">
              <Boton cargando={buscandoClave} onClick={buscarClave} disabled={parte.p.tipoComprobante !== '01'}>Buscarla en el SRI</Boton>
              <Boton variante="secundario" onClick={() => onManualDesdeClave({ ruc: parte.p!.ruc, numero: parte.p!.numero, fecha: parte.p!.fechaEmision, clave: parte.limpia })}>Llenar a mano con estos datos</Boton>
            </div>
          </div>
        ) : null}
      </Tarjeta>
    </div>
  );
}

// ---------------------------------------------------------------- A mano

export interface PrellenadoManual { ruc?: string; nombre?: string; numero?: string; fecha?: string; clave?: string }

export function EntradaManual({
  prellenado, onEmpezar,
}: { prellenado?: PrellenadoManual | null; onEmpezar: (b: Borrador) => void }) {
  const [proveedores, setProveedores] = useState<ProveedorLite[]>([]);
  const [q, setQ] = useState('');
  const [ruc, setRuc] = useState(prellenado?.ruc ?? '');
  const [nombre, setNombre] = useState(prellenado?.nombre ?? '');
  const [numero, setNumero] = useState(prellenado?.numero ?? '');
  const [fecha, setFecha] = useState(prellenado?.fecha ?? hoyGuayaquil());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { listarProveedores().then(setProveedores).catch(() => undefined); }, []);
  useEffect(() => {
    if (!prellenado) return;
    setRuc(prellenado.ruc ?? ''); setNombre(prellenado.nombre ?? ''); setNumero(prellenado.numero ?? ''); setFecha(prellenado.fecha ?? hoyGuayaquil());
  }, [prellenado]);
  useEffect(() => {
    // Si el RUC pegado ya es un proveedor conocido, se completa su nombre.
    const conocido = prellenado?.ruc ? proveedores.find((p) => p.ruc === prellenado.ruc) : undefined;
    if (conocido) setNombre(conocido.nombre);
  }, [prellenado?.ruc, proveedores]);

  const coincidencias = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    return proveedores.filter((p) => p.nombre.toLowerCase().includes(t) || (p.ruc ?? '').includes(t)).slice(0, 6);
  }, [q, proveedores]);

  const empezar = () => {
    if (!ruc.trim() && !nombre.trim()) { setError('Elija el proveedor o escriba su RUC y nombre.'); return; }
    if (!numero.trim()) { setError('Escriba el número de la factura.'); return; }
    if (!fecha) { setError('Escriba la fecha de la factura.'); return; }
    setError(null);
    onEmpezar({
      id: nuevoUid(), origen: 'manual', proveedor: { ruc: ruc.replace(/\s/g, ''), nombre: nombre.trim() },
      numero: numero.trim(), fecha, clave: prellenado?.clave, lineas: [], avisos: [],
    });
  };

  return (
    <Tarjeta titulo="Escribir la factura a mano">
      <div className="space-y-4" data-testid="entrada-manual">
        <div>
          <Campo label="Buscar un proveedor ya registrado" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre o RUC" />
          {coincidencias.length ? (
            <ul className="mt-2 divide-y divide-borde overflow-hidden rounded-xl border border-borde">
              {coincidencias.map((p) => (
                <li key={p.id}>
                  <button type="button" className="flex min-h-control w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-fondo-suave" onClick={() => { setRuc(p.ruc ?? ''); setNombre(p.nombre); setQ(''); }}>
                    <span className="font-semibold">{p.nombre}</span><span className="text-base text-suave">{p.ruc ?? 'sin RUC'}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Campo label="RUC del proveedor" value={ruc} onChange={(e) => setRuc(e.target.value)} inputMode="numeric" placeholder="13 dígitos" ayuda="Si es un proveedor nuevo, escriba su RUC y nombre" />
          <Campo label="Nombre del proveedor" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          <Campo label="Número de factura" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="001-001-000000000" />
          <Campo label="Fecha de la factura" type="date" value={fecha} max={hoyGuayaquil()} onChange={(e) => setFecha(e.target.value)} />
        </div>
        {error ? <p role="alert" className="text-base font-medium text-peligro">{error}</p> : null}
        <Boton tamano="lg" onClick={empezar}>Seguir: agregar los artículos</Boton>
      </div>
    </Tarjeta>
  );
}
