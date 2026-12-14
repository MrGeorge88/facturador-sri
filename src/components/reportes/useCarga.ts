'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { mensajeDe } from '../../lib/datos';

/** Carga asíncrona con error y reintento. Ignora respuestas viejas si cambian las dependencias. */
export function useCarga<T>(cargar: () => Promise<T>, deps: unknown[], activo = true) {
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(activo);
  const [intento, setIntento] = useState(0);
  const marca = useRef(0);
  const fn = useRef(cargar);
  fn.current = cargar;

  useEffect(() => {
    if (!activo) return;
    const id = ++marca.current;
    setCargando(true); setError(null);
    fn.current().then(
      (d) => { if (id === marca.current) { setDatos(d); setCargando(false); } },
      (e) => { if (id === marca.current) { setError(mensajeDe(e)); setDatos(null); setCargando(false); } },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, intento, activo]);

  const recargar = useCallback(() => setIntento((n) => n + 1), []);
  return { datos, error, cargando, recargar };
}
