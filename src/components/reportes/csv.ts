// Exportación a CSV pensada para Excel en español: UTF-8 con BOM, separador ";", comillas dobles
// cuando hace falta, números con punto decimal y saltos de línea CRLF.

import { textoSeguroCsv } from '../../lib/csv';

export type Celda = string | number | null | undefined | { texto: string };

/** Texto que Excel debe tratar como texto (cédulas con cero inicial, claves de acceso de 49 dígitos). */
export const comoTexto = (v: string | null | undefined): Celda => (v ? { texto: v } : '');

function celda(v: Celda): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? (Math.round(v * 10000) / 10000).toString() : '';
  if (typeof v === 'object') return `"=""${v.texto.replace(/"/g, '""')}"""`; // ="123…" para que Excel no lo vuelva número
  const s = textoSeguroCsv(v); // evita que Excel lo lea como fórmula
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Dinero con 2 decimales y punto ("32.20"); Excel lo lee como número. */
export const monto = (n: number | null | undefined): string => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

export function aCsv(encabezados: string[], filas: Celda[][]): string {
  const lineas = [encabezados, ...filas].map((f) => f.map(celda).join(';'));
  return lineas.join('\r\n') + '\r\n';
}

/** Baja el archivo en el navegador (Blob, sin servidor). */
export function descargarCsv(nombre: string, contenido: string): void {
  const blob = new Blob(['﻿', contenido], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nombre; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
