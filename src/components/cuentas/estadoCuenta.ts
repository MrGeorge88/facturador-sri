// Texto plano del estado de cuenta para el mecánico (WhatsApp). Solo arma el texto: nunca "envía" nada.
import { cantidad, dinero, fechaCorta } from '@/lib/formato';
import type { Detalle } from './consultas';
import { claveDia, etiquetaDia, nombreMetodo, totalLineaConIva } from './util';

export function textoEstadoCuenta(d: Detalle, negocio: string): string {
  const { cuenta, items, abonos } = d;
  const lineas: string[] = [];
  lineas.push(`*${negocio}*`);
  lineas.push(`Estado de cuenta de ${cuenta.cliente_nombre ?? 'cliente'}`);
  lineas.push(`Cuenta N.º ${cuenta.id} · corte al ${fechaCorta(new Date())}`);
  lineas.push('');
  const dias = new Map<string, typeof items>();
  for (const it of items) {
    const k = claveDia(it.fecha);
    dias.set(k, [...(dias.get(k) ?? []), it]);
  }
  for (const [k, lista] of [...dias.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    lineas.push(`${etiquetaDia(k) === 'Hoy' || etiquetaDia(k) === 'Ayer' ? `${etiquetaDia(k)} ${fechaCorta(k)}` : fechaCorta(k)}`);
    for (const it of lista) {
      lineas.push(`• ${cantidad(it.cantidad)} x ${it.descripcion} (${it.codigo}) — ${dinero(totalLineaConIva(it.cantidad, it.precio_unit, it.iva_pct))}`);
    }
  }
  if (items.length === 0) lineas.push('(Sin artículos)');
  lineas.push('');
  lineas.push(`Subtotal: ${dinero(cuenta.subtotal)}`);
  lineas.push(`IVA: ${dinero(cuenta.iva)}`);
  lineas.push(`*Total: ${dinero(cuenta.total)}*`);
  if (abonos.length) {
    lineas.push('Abonos:');
    for (const a of abonos) lineas.push(`• ${fechaCorta(a.fecha)} ${nombreMetodo(a.metodo)}: ${dinero(a.monto)}`);
  }
  lineas.push(`Abonado: ${dinero(cuenta.abonado)}`);
  lineas.push(`*Saldo: ${dinero(cuenta.saldo)}*`);
  return lineas.join('\n');
}
