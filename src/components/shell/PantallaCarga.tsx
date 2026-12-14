import { Logo } from '../ui/Logo';

/** Pantalla completa mientras se lee la sesión. */
export function PantallaCarga({ texto = 'Cargando…' }: { texto?: string }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4" role="status" aria-live="polite">
      <Logo />
      <div className="flex items-center gap-3 text-lg text-suave">
        <span className="inline-block h-6 w-6 animate-girar rounded-full border-[3px] border-marca border-t-transparent" aria-hidden="true" />
        {texto}
      </div>
    </main>
  );
}
