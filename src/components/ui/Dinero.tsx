import { dinero } from '../../lib/formato';
import { cx } from './cx';

/** Importe con formato $1,234.56 y cifras tabulares. `<Dinero valor={total} grande />` */
export function Dinero({
  valor, grande = false, negativoEnVino = false, className,
}: { valor: number | null | undefined; grande?: boolean; negativoEnVino?: boolean; className?: string }) {
  return (
    <span className={cx('whitespace-nowrap tabular-nums', grande ? 'text-2xl font-bold' : 'font-semibold', negativoEnVino && (valor ?? 0) < 0 && 'text-peligro', className)}>
      {dinero(valor)}
    </span>
  );
}
