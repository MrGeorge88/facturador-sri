// Lee y consolida los reportes de Kohinor fuera del hilo principal (SheetJS tarda varios segundos).
import {
  consolidar, identificarReporte, leerLibro, parsearReporte,
  type ArchivoProcesado, type Consolidado, type Reporte,
} from '@/lib/kohinor';

interface Entrada { archivos: { nombre: string; datos: ArrayBuffer }[] }
export type MensajeWorker =
  | { tipo: 'progreso'; i: number; n: number; nombre: string }
  | { tipo: 'listo'; archivos: ArchivoProcesado[]; consolidado: Consolidado }
  | { tipo: 'error'; mensaje: string };

const ctx = self as unknown as {
  onmessage: ((ev: { data: Entrada }) => void) | null;
  postMessage: (m: MensajeWorker) => void;
};

ctx.onmessage = (ev) => {
  try {
    const { archivos } = ev.data;
    const procesados: ArchivoProcesado[] = [];
    archivos.forEach((a, i) => {
      ctx.postMessage({ tipo: 'progreso', i, n: archivos.length, nombre: a.nombre });
      try {
        const m = leerLibro(a.datos);
        const id = identificarReporte(m);
        const p = parsearReporte(m, id.tipo);
        procesados.push({ nombre: a.nombre, tipo: id.tipo, razones: id.razones, reporte: p.reporte, avisos: p.reporte?.avisos ?? [], error: p.error });
      } catch (e) {
        procesados.push({ nombre: a.nombre, tipo: 'desconocido', razones: [], reporte: null, avisos: [], error: `No se pudo leer el archivo: ${(e as Error).message}` });
      }
    });
    ctx.postMessage({ tipo: 'progreso', i: archivos.length, n: archivos.length, nombre: 'Juntando los datos…' });
    const reportes = procesados.flatMap((p) => (p.reporte ? [p.reporte as Reporte] : []));
    ctx.postMessage({ tipo: 'listo', archivos: procesados, consolidado: consolidar(reportes, {}) });
  } catch (e) {
    ctx.postMessage({ tipo: 'error', mensaje: (e as Error).message });
  }
};
