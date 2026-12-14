'use client';
import { useState } from 'react';
import { costoGuardar, sincronizar } from '../../lib/datos';
import { Boton, CampoNumero, useToast } from '../ui';

/** "Confirmar costo": guarda el costo como confiable (costoGuardar). */
export function ConfirmarCosto({
  productoId, inicial, etiqueta = 'Costo sin IVA', onHecho, compacto = false,
}: { productoId: number; inicial: number | null; etiqueta?: string; onHecho?: () => void; compacto?: boolean }) {
  const toast = useToast();
  const [valor, setValor] = useState<number | null>(inicial);
  const [ocupado, setOcupado] = useState(false);
  const guardar = async () => {
    if (valor === null || valor < 0) { toast.aviso('Escriba el costo del artículo.'); return; }
    setOcupado(true);
    try {
      await costoGuardar(productoId, valor, true);
      await sincronizar();
      toast.ok('Costo confirmado');
      onHecho?.();
    } catch (e) {
      toast.error(e);
    } finally {
      setOcupado(false);
    }
  };
  return (
    <div className={compacto ? 'flex flex-wrap items-end gap-2' : 'flex flex-wrap items-end gap-3'} data-testid="confirmar-costo">
      <CampoNumero label={etiqueta} decimales={4} fijo={false} valor={valor} onCambio={setValor} claseContenedor="w-40" aria-label={etiqueta} />
      <Boton cargando={ocupado} onClick={guardar} data-testid="btn-confirmar-costo">Confirmar costo</Boton>
    </div>
  );
}
