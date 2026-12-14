'use client';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { mensajeDe } from '../../lib/datos/errores';
import { cx } from './cx';
import { Icono } from './Icono';

type TipoToast = 'ok' | 'error' | 'aviso' | 'info';
interface Aviso { id: number; tipo: TipoToast; texto: string }

export interface ToastApi {
  /** Operación lograda: `toast.ok('Venta guardada')`. */
  ok: (texto: string) => void;
  /** Falla: acepta texto o cualquier error (ErrorNegocio muestra el mensaje de la base). */
  error: (e: unknown) => void;
  aviso: (texto: string) => void;
  info: (texto: string) => void;
}

const DURACION: Record<TipoToast, number> = { ok: 4000, info: 5000, aviso: 8000, error: 12000 };
const ESTILO: Record<TipoToast, string> = {
  ok: 'border-l-ok', error: 'border-l-peligro', aviso: 'border-l-aviso', info: 'border-l-info',
};
const ICONO_COLOR: Record<TipoToast, string> = { ok: 'text-ok', error: 'text-peligro', aviso: 'text-aviso', info: 'text-info' };

const sinProveedor: ToastApi = {
  ok: (t) => console.info(t), error: (e) => console.error(mensajeDe(e)), aviso: (t) => console.warn(t), info: (t) => console.info(t),
};
const Ctx = createContext<ToastApi>(sinProveedor);

/** Colóquelo una vez en la raíz. Luego `const toast = useToast(); toast.ok('Guardado')`. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const siguiente = useRef(1);

  const quitar = useCallback((id: number) => setAvisos((a) => a.filter((x) => x.id !== id)), []);
  const poner = useCallback((tipo: TipoToast, texto: string) => {
    const id = siguiente.current++;
    setAvisos((a) => [...a.slice(-3), { id, tipo, texto }]);
    setTimeout(() => quitar(id), DURACION[tipo]);
  }, [quitar]);

  const api = useMemo<ToastApi>(() => ({
    ok: (t) => poner('ok', t),
    error: (e) => poner('error', mensajeDe(e)),
    aviso: (t) => poner('aviso', t),
    info: (t) => poner('info', t),
  }), [poner]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-3 top-3 z-[60] flex flex-col items-center gap-2 sm:inset-x-auto sm:right-4 sm:items-end">
        {avisos.map((a) => (
          <div
            key={a.id} role={a.tipo === 'error' ? 'alert' : 'status'}
            className={cx('pointer-events-auto flex w-full max-w-md animate-subir items-start gap-3 rounded-xl border border-borde border-l-[8px] bg-white py-3 pl-4 pr-2 shadow-elevada', ESTILO[a.tipo])}
          >
            <Icono nombre={a.tipo === 'ok' ? 'check' : a.tipo === 'info' ? 'info' : 'alerta'} className={cx('mt-0.5 flex-none', ICONO_COLOR[a.tipo])} />
            <p className="flex-1 text-lg font-medium leading-snug text-tinta">{a.texto}</p>
            <button
              type="button" onClick={() => quitar(a.id)} aria-label="Cerrar aviso"
              className="flex h-11 w-11 flex-none items-center justify-center rounded-lg text-suave hover:bg-fondo-hundido"
            >
              <Icono nombre="cerrar" tam={20} />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = (): ToastApi => useContext(Ctx);
