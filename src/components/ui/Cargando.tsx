import { cx } from './cx';

/** Indicador de carga con texto. `<Cargando texto="Buscando…" />` */
export function Cargando({ texto = 'Cargando…', className }: { texto?: string; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={cx('flex items-center justify-center gap-3 px-4 py-10 text-lg text-suave', className)}>
      <span className="inline-block h-7 w-7 animate-girar rounded-full border-[3px] border-marca border-t-transparent" aria-hidden="true" />
      <span>{texto}</span>
    </div>
  );
}
