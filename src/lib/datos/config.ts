// Configuración del negocio (tabla `config`, fila 1). Se lee una vez por sesión y se guarda en memoria.
import { useSyncExternalStore } from 'react';
import { supabase } from '../supabase';
import type { Config } from '../tipos';
import { aErrorNegocio } from './errores';

/** Valores de respaldo mientras llega la configuración real. */
export const CONFIG_POR_DEFECTO: Config = {
  id: 1, razon_social: null, nombre_comercial: null, ruc: null, direccion: null, telefono: null, email: null,
  establecimiento: '001', punto_emision: '102', secuencial_factura: 0, secuencial_nc: 0,
  iva_pct: 15, margenes: [30, 35, 40], margen_defecto: 35, descuento_max_cajero: 0,
  permitir_stock_negativo: true, ambiente_sri: 1, obligado_contabilidad: false,
  leyenda_regimen: null, ruc_proveedor_sistema: null, cajero_puede_fiar: false, sesion_horas: 10,
};

let actual: Config | null = null;
const suscriptores = new Set<() => void>();
const avisar = () => suscriptores.forEach((f) => f());

export async function cargarConfig(): Promise<Config | null> {
  const { data, error } = await supabase.from('config').select('*').eq('id', 1).maybeSingle();
  if (error) throw aErrorNegocio(error);
  actual = (data as Config | null) ?? null;
  avisar();
  return actual;
}

export function limpiarConfig() {
  actual = null;
  avisar();
}

/** Configuración actual (o los valores por defecto si aún no llegó). `cargada` indica si es la real. */
export function useConfig(): { config: Config; cargada: boolean; recargar: () => Promise<Config | null> } {
  useSyncExternalStore(
    (cb) => { suscriptores.add(cb); return () => suscriptores.delete(cb); },
    () => actual,
    () => null,
  );
  return { config: actual ?? CONFIG_POR_DEFECTO, cargada: actual !== null, recargar: cargarConfig };
}
