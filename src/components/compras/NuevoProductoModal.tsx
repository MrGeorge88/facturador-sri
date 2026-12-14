'use client';
import { useEffect, useState } from 'react';
import { dinero, redondear } from '../../lib/formato';
import {
  precioDesdePvp, precioParaMargen, productoGuardar, pvp, redondearPvp, sincronizar, useConfig,
} from '../../lib/datos';
import { mensajeDe } from '../../lib/datos/errores';
import { Boton, Campo, CampoNumero, Modal, useToast } from '../ui';
import type { LineaRevision } from './tipos';

/** Crea un artículo nuevo a partir de una línea de la factura (por `productoGuardar`). */
export function NuevoProductoModal({
  linea, onCerrar, onCreado,
}: { linea: LineaRevision | null; onCerrar: () => void; onCreado: (productoId: number) => void }) {
  const { config } = useConfig();
  const toast = useToast();
  const [codigo, setCodigo] = useState('');
  const [nombre, setNombre] = useState('');
  const [categoria, setCategoria] = useState('');
  const [pvpFinal, setPvpFinal] = useState<number | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!linea) return;
    setCodigo(linea.codigoProveedor);
    setNombre(linea.descripcion);
    setCategoria('');
    setError(null);
    const costo = linea.costo ?? 0;
    const sin = precioParaMargen(costo, config.margen_defecto);
    setPvpFinal(sin && costo > 0 ? redondearPvp(pvp(sin, linea.ivaPct)) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linea?.uid]);

  if (!linea) return null;
  const sinIva = pvpFinal !== null && pvpFinal > 0 ? precioDesdePvp(pvpFinal, linea.ivaPct) : 0;
  const costo = linea.costo ?? 0;
  const margenPct = sinIva > 0 ? redondear(((sinIva - costo) / sinIva) * 100, 1) : null;

  const guardar = async () => {
    setError(null);
    if (!codigo.trim() || !nombre.trim()) { setError('Escriba el código y el nombre del artículo.'); return; }
    setGuardando(true);
    try {
      const r = await productoGuardar({
        codigo: codigo.trim(), nombre: nombre.trim(), categoria: categoria.trim() || null,
        alterno: linea.codigoProveedor && linea.codigoProveedor.trim().toUpperCase() !== codigo.trim().toUpperCase() ? linea.codigoProveedor.trim() : null,
        precio: sinIva, iva_pct: linea.ivaPct, unidad: 'UND',
      });
      await sincronizar();
      toast.ok(`Artículo ${codigo.trim()} creado`);
      onCreado(r.producto_id);
    } catch (e) {
      setError(mensajeDe(e));
      toast.error(e);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal
      abierto onCerrar={onCerrar} titulo="Crear artículo nuevo" ancho="md"
      pie={<><Boton variante="secundario" onClick={onCerrar} disabled={guardando}>Volver</Boton><Boton tamano="lg" cargando={guardando} onClick={guardar}>Crear artículo</Boton></>}
    >
      <div className="space-y-4" data-testid="modal-nuevo-producto">
        <p className="text-base text-suave">Se crea con stock 0; el stock entra cuando ingrese la compra. El costo de esta factura queda como su costo.</p>
        <Campo label="Código" value={codigo} onChange={(e) => setCodigo(e.target.value)} requerido ayuda="El código con que lo va a buscar en el facturador" />
        <Campo label="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} requerido />
        <Campo label="Categoría" value={categoria} onChange={(e) => setCategoria(e.target.value)} ayuda="Opcional (por ejemplo FILTROS)" />
        <CampoNumero
          label="Precio de venta con IVA" valor={pvpFinal} onCambio={setPvpFinal}
          ayuda={margenPct !== null ? `Costo ${dinero(costo, 4)} sin IVA. Ganancia: ${margenPct} % del precio sin IVA.` : `Sugerido con su margen de ${config.margen_defecto} %.`}
        />
        {error ? <p role="alert" className="rounded-lg bg-peligro-claro p-3 text-base font-medium text-peligro-oscuro">{error}</p> : null}
      </div>
    </Modal>
  );
}
