'use client';
import { useEffect, useState } from 'react';
import { Boton, Campo, CampoNumero, Cargando, Casilla, Confirmacion, Selector, Tarjeta, useToast } from '@/components/ui';
import { configGuardar, useConfig } from '@/lib/datos';
import type { ConfigGuardarPayload } from '@/lib/tipos';

const LEYENDAS = [
  { valor: '', etiqueta: 'Ninguna (régimen general)' },
  { valor: 'CONTRIBUYENTE RÉGIMEN RIMPE', etiqueta: 'CONTRIBUYENTE RÉGIMEN RIMPE' },
  { valor: 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE', etiqueta: 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE' },
];

const numero = (n: number, largo = 9) => String(n).padStart(largo, '0');

export function PestanaNegocio() {
  const { config, cargada, recargar } = useConfig();
  const toast = useToast();
  const [f, setF] = useState(config);
  const [margenNuevo, setMargenNuevo] = useState<number | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [errores, setErrores] = useState<Record<string, string>>({});
  // numeración
  const [sigFactura, setSigFactura] = useState<number | null>(null);
  const [sigNc, setSigNc] = useState<number | null>(null);
  const [confirmaSec, setConfirmaSec] = useState(false);
  const [guardandoSec, setGuardandoSec] = useState(false);

  useEffect(() => {
    if (!cargada) return;
    setF(config);
    setSigFactura(config.secuencial_factura + 1);
    setSigNc(config.secuencial_nc + 1);
  }, [cargada, config]);

  const poner = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const txt = (k: 'razon_social' | 'nombre_comercial' | 'ruc' | 'direccion' | 'telefono' | 'email' | 'ruc_proveedor_sistema') => ({
    value: f[k] ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement>) => poner(k, e.target.value as never),
  });

  const agregarMargen = () => {
    const m = margenNuevo;
    if (m === null || !Number.isInteger(m) || m < 1 || m > 99) { toast.aviso('Escriba un margen entero entre 1 y 99.'); return; }
    if (f.margenes.includes(m)) { toast.aviso(`El ${m}% ya está en la lista.`); return; }
    poner('margenes', [...f.margenes, m].sort((a, b) => a - b));
    setMargenNuevo(null);
  };
  const quitarMargen = (m: number) => {
    if (f.margenes.length <= 1) { toast.aviso('Debe quedar al menos un margen.'); return; }
    const resto = f.margenes.filter((x) => x !== m);
    setF((x) => ({ ...x, margenes: resto, margen_defecto: x.margen_defecto === m ? resto[0] : x.margen_defecto }));
  };

  const guardar = async () => {
    const e: Record<string, string> = {};
    if (!f.razon_social?.trim()) e.razon_social = 'Escriba la razón social.';
    if (!/^\d{13}$/.test((f.ruc ?? '').trim())) e.ruc = 'El RUC tiene 13 dígitos.';
    if (!f.direccion?.trim()) e.direccion = 'Escriba la dirección.';
    if (!/^\d{3}$/.test(f.establecimiento)) e.establecimiento = 'Son 3 dígitos, por ejemplo 001.';
    if (!/^\d{3}$/.test(f.punto_emision)) e.punto_emision = 'Son 3 dígitos, por ejemplo 102.';
    if (!(f.iva_pct >= 0 && f.iva_pct <= 100)) e.iva_pct = 'El IVA va entre 0 y 100.';
    if (f.ruc_proveedor_sistema && !/^\d{13}$/.test(f.ruc_proveedor_sistema.trim())) e.ruc_proveedor_sistema = 'El RUC del proveedor tiene 13 dígitos.';
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = 'El correo no parece válido.';
    setErrores(e);
    if (Object.keys(e).length) { toast.aviso('Revise los campos marcados.'); return; }
    const vacioNulo = (s: string | null) => (s && s.trim() ? s.trim() : null);
    const p: ConfigGuardarPayload = {
      razon_social: f.razon_social?.trim(), nombre_comercial: vacioNulo(f.nombre_comercial), ruc: f.ruc?.trim(),
      direccion: f.direccion?.trim(), telefono: vacioNulo(f.telefono), email: vacioNulo(f.email),
      establecimiento: f.establecimiento, punto_emision: f.punto_emision, iva_pct: f.iva_pct,
      margenes: f.margenes, margen_defecto: f.margen_defecto, descuento_max_cajero: f.descuento_max_cajero,
      permitir_stock_negativo: f.permitir_stock_negativo, obligado_contabilidad: f.obligado_contabilidad,
      leyenda_regimen: vacioNulo(f.leyenda_regimen), ruc_proveedor_sistema: vacioNulo(f.ruc_proveedor_sistema),
      cajero_puede_fiar: f.cajero_puede_fiar === true, sesion_horas: Math.min(72, Math.max(1, Math.round(f.sesion_horas || 10))),
    };
    setGuardando(true);
    try {
      await configGuardar(p);
      await recargar();
      toast.ok('Datos del negocio guardados.');
    } catch (err) { toast.error(err); } finally { setGuardando(false); }
  };

  const guardarSecuenciales = async () => {
    setGuardandoSec(true);
    try {
      const p: Record<string, number> = {};
      if (sigFactura !== null && sigFactura - 1 !== config.secuencial_factura) p.secuencial_factura = sigFactura - 1;
      if (sigNc !== null && sigNc - 1 !== config.secuencial_nc) p.secuencial_nc = sigNc - 1;
      await configGuardar(p as ConfigGuardarPayload);
      await recargar();
      setConfirmaSec(false);
      toast.ok('Numeración actualizada.');
    } catch (err) { toast.error(err); } finally { setGuardandoSec(false); }
  };

  if (!cargada) return <Cargando texto="Cargando los datos del negocio…" />;

  const minFactura = config.secuencial_factura + 1;
  const minNc = config.secuencial_nc + 1;
  const secCambia = (sigFactura !== null && sigFactura !== minFactura) || (sigNc !== null && sigNc !== minNc);
  const secValida = sigFactura !== null && sigFactura >= minFactura && sigNc !== null && sigNc >= minNc;
  const leyendaOpc = f.leyenda_regimen && !LEYENDAS.some((l) => l.valor === f.leyenda_regimen)
    ? [...LEYENDAS, { valor: f.leyenda_regimen, etiqueta: f.leyenda_regimen }] : LEYENDAS;

  return (
    <div className="flex flex-col gap-5">
      <Tarjeta titulo="Datos del negocio">
        <div className="grid gap-4 md:grid-cols-2">
          <Campo label="Razón social" requerido {...txt('razon_social')} error={errores.razon_social} ayuda="Como está en el RUC" />
          <Campo label="Nombre comercial" {...txt('nombre_comercial')} />
          <Campo label="RUC" requerido inputMode="numeric" maxLength={13} {...txt('ruc')} error={errores.ruc} />
          <Campo label="Teléfono" inputMode="tel" {...txt('telefono')} />
          <Campo label="Dirección" requerido {...txt('direccion')} error={errores.direccion} claseContenedor="md:col-span-2" />
          <Campo label="Correo" type="email" {...txt('email')} error={errores.email} claseContenedor="md:col-span-2" />
        </div>
      </Tarjeta>

      <Tarjeta titulo="Facturación">
        <div className="grid gap-4 md:grid-cols-2">
          <Campo label="Establecimiento" requerido inputMode="numeric" maxLength={3} value={f.establecimiento} onChange={(e) => poner('establecimiento', e.target.value)} error={errores.establecimiento} ayuda="Registrado en el SRI (001)" />
          <Campo label="Punto de emisión" requerido inputMode="numeric" maxLength={3} value={f.punto_emision} onChange={(e) => poner('punto_emision', e.target.value)} error={errores.punto_emision} ayuda="Registrado en el SRI (por ejemplo 102)" />
          <CampoNumero label="IVA" prefijo="" sufijo="%" decimales={2} fijo={false} min={0} max={100} valor={f.iva_pct} onCambio={(v) => poner('iva_pct', v ?? 0)} error={errores.iva_pct} />
          <Selector label="Leyenda de régimen" opciones={leyendaOpc} valor={f.leyenda_regimen ?? ''} onCambio={(v) => poner('leyenda_regimen', v || null)}
            ayuda="Sale impresa en la factura. Si no sabe cuál es, pregunte a su contadora." />
          <div className="md:col-span-2">
            <Casilla marcada={f.obligado_contabilidad} onCambio={(v) => poner('obligado_contabilidad', v)} etiqueta="Obligado a llevar contabilidad"
              descripcion="Consta en el RUC (SI u NO). Sale en cada factura." />
          </div>
          <div className="md:col-span-2">
            <Campo label="RUC del proveedor del sistema" inputMode="numeric" maxLength={13} {...txt('ruc_proveedor_sistema')} error={errores.ruc_proveedor_sistema}
              ayuda="Desde 2026 el SRI pide poner en cada factura el RUC de quien proveyó el sistema de facturación (Resolución NAC-DGERCGC26-00000027). Si el sistema es propio, se pone el RUC del negocio; confírmelo con su contadora. Vacío = no se envía." />
          </div>
        </div>
      </Tarjeta>

      <Tarjeta titulo="Ventas y precios">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <p className="mb-1 text-base font-semibold text-tinta">Márgenes preestablecidos</p>
            <p className="mb-2 text-[0.95rem] text-suave">Márgenes que se ofrecen al fijar precios. Toque uno para marcarlo como el preestablecido.</p>
            <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Margen preestablecido">
              {f.margenes.map((m) => {
                const def = f.margen_defecto === m;
                return (
                  <span key={m} className={`inline-flex items-stretch overflow-hidden rounded-lg border-2 ${def ? 'border-marca' : 'border-borde-fuerte'}`}>
                    <button type="button" role="radio" aria-checked={def} onClick={() => poner('margen_defecto', m)}
                      className={`min-h-control px-4 text-base font-semibold ${def ? 'bg-marca text-white' : 'bg-white text-tinta hover:bg-fondo-suave'}`}>
                      {m}%{def ? ' · preestablecido' : ''}
                    </button>
                    <button type="button" aria-label={`Quitar ${m}%`} onClick={() => quitarMargen(m)}
                      className="min-h-control border-l border-borde-fuerte bg-white px-3 text-lg text-suave hover:bg-peligro-claro hover:text-peligro-oscuro">×</button>
                  </span>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <CampoNumero label="Agregar margen" prefijo="" sufijo="%" decimales={0} min={1} max={99} valor={margenNuevo} onCambio={setMargenNuevo} onEnter={agregarMargen} claseContenedor="w-44" />
              <Boton variante="secundario" icono="agregar" onClick={agregarMargen}>Agregar</Boton>
            </div>
          </div>
          <CampoNumero label="Descuento máximo del cajero" prefijo="" sufijo="%" decimales={2} fijo={false} min={0} max={100} valor={f.descuento_max_cajero}
            onCambio={(v) => poner('descuento_max_cajero', v ?? 0)} ayuda="Cuánto puede bajar el cajero del precio de lista. 0 = ninguno." />
          <div className="self-center">
            <Casilla marcada={f.permitir_stock_negativo} onCambio={(v) => poner('permitir_stock_negativo', v)} etiqueta="Permitir vender sin stock"
              descripcion="Si se apaga, no se puede vender más de lo que hay." />
          </div>
          <div className="self-center">
            <Casilla marcada={f.cajero_puede_fiar === true} onCambio={(v) => poner('cajero_puede_fiar', v)} etiqueta="El cajero puede vender a crédito"
              descripcion="Apagado (recomendado): solo usted fía. Para los talleres está la cuenta abierta. El sistema no lleva el cobro de esos créditos." />
          </div>
          <CampoNumero label="Cerrar la sesión sola después de" prefijo="" sufijo="horas sin uso" decimales={0} min={1} max={72} valor={f.sesion_horas ?? 10}
            onCambio={(v) => poner('sesion_horas', v ?? 10)} ayuda="Para el computador del facturador: si nadie lo usa, pide la clave otra vez." />
        </div>
      </Tarjeta>

      <div className="flex justify-end"><Boton tamano="xl" cargando={guardando} onClick={guardar}>Guardar datos del negocio</Boton></div>

      <Tarjeta titulo="Numeración de comprobantes" realce="aviso">
        <p className="mb-3 text-base text-tinta">
          Sirve para <b>continuar la numeración</b> que traía el sistema anterior. Solo se puede <b>subir</b>: el sistema nunca acepta un número
          menor al último emitido, porque el SRI no admite números repetidos.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <CampoNumero label="Próxima factura" prefijo="" decimales={0} min={minFactura} valor={sigFactura} onCambio={setSigFactura}
            ayuda={`Saldrá como ${f.establecimiento}-${f.punto_emision}-${numero(sigFactura ?? minFactura)}. Mínimo permitido: ${minFactura}.`} />
          <CampoNumero label="Próxima nota de crédito" prefijo="" decimales={0} min={minNc} valor={sigNc} onCambio={setSigNc}
            ayuda={`Saldrá como ${f.establecimiento}-${f.punto_emision}-${numero(sigNc ?? minNc)}. Mínimo permitido: ${minNc}.`} />
        </div>
        <div className="mt-4">
          {confirmaSec ? (
            <Confirmacion verbo="Cambiar numeración" titulo="¿Cambiar la numeración?" cargando={guardandoSec} onConfirmar={guardarSecuenciales} onCancelar={() => setConfirmaSec(false)}
              mensaje={<>La próxima factura será la <b>{numero(sigFactura ?? 0)}</b> y la próxima nota de crédito la <b>{numero(sigNc ?? 0)}</b>. Los números que se salten no se pueden recuperar.</>} />
          ) : (
            <Boton variante="secundario" disabled={!secCambia || !secValida} onClick={() => setConfirmaSec(true)}>Cambiar numeración…</Boton>
          )}
        </div>
      </Tarjeta>
    </div>
  );
}
