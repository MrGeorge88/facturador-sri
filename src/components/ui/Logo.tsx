import { cx } from './cx';

/**
 * Logo genérico de Facturador SRI: un mostrador estilizado y el nombre del sistema.
 * El nombre del negocio sale de Ajustes > Negocio y va en tickets y facturas, no aquí.
 * `compacto` lo reduce para encabezados. Para usar el logo propio del negocio, cambie este archivo.
 */
export function Logo({ compacto = false, altura, className }: { compacto?: boolean; altura?: number; className?: string }) {
  const h = altura ?? (compacto ? 38 : 76);
  return (
    <span
      role="img"
      aria-label="Facturador SRI"
      className={cx('inline-flex items-center select-none', className)}
      style={{ gap: h * 0.18 }}
    >
      <svg width={h} height={h} viewBox="0 0 64 64" aria-hidden="true" focusable="false" style={{ flex: 'none' }}>
        <rect x="4" y="30" width="56" height="10" rx="3" fill="#C8102E" />
        <rect x="10" y="40" width="44" height="20" rx="2" fill="currentColor" opacity="0.85" />
        <rect x="22" y="8" width="20" height="18" rx="2" fill="currentColor" opacity="0.85" />
        <rect x="26" y="12" width="12" height="3" fill="#fff" />
        <rect x="26" y="18" width="8" height="3" fill="#fff" />
      </svg>
      <span
        className="font-display font-extrabold text-tinta"
        style={{ fontSize: h * 0.4, lineHeight: 1, letterSpacing: '0.01em' }}
      >
        Facturador <span className="text-marca">SRI</span>
      </span>
    </span>
  );
}
