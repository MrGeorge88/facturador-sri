'use client';
import { useMemo, useState } from 'react';
import {
  precioDesdePvp, productoGuardar, pvp, sincronizar, stockAjustar, useCatalogo, useConfig,
} from '../../lib/datos';
import { dinero } from '../../lib/formato';
import type { Producto, ProductoGuardarPayload } from '../../lib/tipos';
import { Boton, Campo, CampoNumero, Casilla, Modal, Selector, useToast } from '../ui';

/** Crear (producto = null) o editar un artículo. Solo propietario (la base lo valida). */
export function FormProducto({
  abierto, producto, onCerrar, onGuardado,
}: { abierto: boolean; producto: Producto | null; onCerrar: () => void; onGuardado: (id: number) => void }) {
  const toast = useToast();
  const cat = useCatalogo();
  const { config } = useConfig();
  const esNuevo = producto === null;

  const [codigo, setCodigo] = useState(producto?.codigo ?? '');
  const [nombre, setNombre] = useState(producto?.nombre ?? '');
  const [alterno, setAlterno] = useState(producto?.alterno ?? '');
  const [aplicacion, setAplicacion] = useState(producto?.aplicacion ?? '');
  const [categoria, setCategoria] = useState(producto?.categoria ?? '');
  const [unidad, setUnidad] = useState(producto?.unidad ?? 'UND');
  const [ubicacion, setUbicacion] = useState(producto?.ubicacion ?? '');
  const [stockMin, setStockMin] = useState<number | null>(producto?.stock_min ?? 0);
  const [iva, setIva] = useState<number>(producto?.iva_pct ?? config.iva_pct);
  const [pvpEdit, setPvpEdit] = useState<number | null>(null); // null = no tocó el precio
  const [stockInicial, setStockInicial] = useState<number | null>(null);
  const [activo, setActivo] = useState(producto?.activo !== false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sugerencias = useMemo(() => {
    const cats = new Set<string>(), unis = new Set<string>(['UND', 'CM', 'JGO', 'PAR']), ubis = new Set<string>();
    for (const p of cat.todos()) {
      if (p.categoria?.trim()) cats.add(p.categoria.trim());
      if (p.unidad?.trim()) unis.add(p.unidad.trim());
      if (p.ubicacion?.trim()) ubis.add(p.ubicacion.trim());
    }
    return { cats: [...cats].sort(), unis: [...unis].sort(), ubis: [...ubis].sort() };
  }, [cat]);

  const precioActual = producto?.precio ?? 0;
  const pvpMostrado = pvpEdit ?? pvp(precioActual, iva);
  const precioSinIva = pvpEdit === null ? precioActual : precioDesdePvp(pvpEdit, iva);

  const opcionesIva = useMemo(() => {
    const s = new Set<number>([config.iva_pct, 0]);
    if (producto) s.add(producto.iva_pct);
    return [...s].sort((a, b) => b - a).map((v) => ({ valor: v, etiqueta: v === 0 ? 'Sin IVA (0%)' : `IVA ${v}%` }));
  }, [config.iva_pct, producto]);

  const guardar = async () => {
    setError(null);
    if (!nombre.trim()) return setError('Escriba el nombre del artículo.');
    if (esNuevo && !codigo.trim()) return setError('Escriba el código del artículo.');
    if (pvpEdit !== null && pvpEdit < 0) return setError('El precio no puede ser negativo.');
    const p: ProductoGuardarPayload = {
      nombre: nombre.trim(),
      alterno: alterno.trim() || null,
      aplicacion: aplicacion.trim() || null,
      categoria: categoria.trim() || null,
      unidad: unidad.trim() || 'UND',
      ubicacion: ubicacion.trim() || null,
      stock_min: stockMin ?? 0,
      iva_pct: iva,
      activo,
    };
    if (esNuevo) { p.codigo = codigo.trim(); p.precio = pvpEdit === null ? 0 : precioDesdePvp(pvpEdit, iva); }
    else { p.id = producto.id; if (pvpEdit !== null) p.precio = precioSinIva; }
    setGuardando(true);
    try {
      const r = await productoGuardar(p);
      if (esNuevo && stockInicial !== null && stockInicial > 0) {
        await stockAjustar(r.producto_id, stockInicial, 'Stock inicial al crear el artículo');
      }
      await sincronizar();
      toast.ok(esNuevo ? `Artículo ${codigo.trim()} creado` : 'Cambios guardados');
      onGuardado(r.producto_id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.');
      toast.error(e);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal
      abierto={abierto} onCerrar={onCerrar} ancho="lg" titulo={esNuevo ? 'Nuevo producto' : `Editar ${producto.codigo}`}
      pie={<>
        <Boton variante="secundario" onClick={onCerrar} disabled={guardando}>Cancelar</Boton>
        <Boton tamano="lg" cargando={guardando} onClick={guardar}>{esNuevo ? 'Crear producto' : 'Guardar cambios'}</Boton>
      </>}
    >
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void guardar(); }}>
        {esNuevo ? <Campo label="Código" requerido value={codigo} onChange={(e) => setCodigo(e.target.value)} claseContenedor="sm:col-span-1" autoComplete="off" /> : null}
        <Campo label="Nombre" requerido value={nombre} onChange={(e) => setNombre(e.target.value)} claseContenedor={esNuevo ? 'sm:col-span-1' : 'sm:col-span-2'} />
        <Campo label="Aplicación (vehículo)" value={aplicacion} onChange={(e) => setAplicacion(e.target.value)} ayuda="Ejemplo: KIA PREGIO - BUSETAS" />
        <Campo label="Códigos alternos" value={alterno} onChange={(e) => setAlterno(e.target.value)} ayuda="Códigos de proveedor o equivalencias" />
        <Campo label="Categoría" list="lista-categorias" value={categoria} onChange={(e) => setCategoria(e.target.value)} />
        <Campo label="Ubicación" list="lista-ubicaciones" value={ubicacion} onChange={(e) => setUbicacion(e.target.value)} ayuda="Estante o percha" />
        <Campo label="Unidad" list="lista-unidades" value={unidad} onChange={(e) => setUnidad(e.target.value)} ayuda="UND, CM, JGO…" />
        <CampoNumero label="Stock mínimo" prefijo="" decimales={2} fijo={false} min={0} valor={stockMin} onCambio={setStockMin} ayuda="Avisa cuando queda este número o menos" />
        <Selector label="IVA" opciones={opcionesIva} valor={iva} onCambio={setIva} />
        <CampoNumero
          label="Precio al público (con IVA)" valor={pvpMostrado} onCambio={(v) => setPvpEdit(v ?? 0)} min={0}
          ayuda={`Precio de lista sin IVA: ${dinero(precioSinIva, 4)}`}
        />
        {esNuevo ? (
          <CampoNumero label="Stock inicial (opcional)" prefijo="" decimales={2} fijo={false} min={0} valor={stockInicial} onCambio={setStockInicial}
            ayuda="Lo que hay en la percha hoy" />
        ) : null}
        {!esNuevo ? (
          <Casilla marcada={activo} onCambio={setActivo} etiqueta="Artículo activo" descripcion="Si lo desactiva deja de aparecer en Vender" className="sm:col-span-2" />
        ) : null}
        {error ? <p role="alert" className="text-base font-medium text-peligro sm:col-span-2">{error}</p> : null}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
      <datalist id="lista-categorias">{sugerencias.cats.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="lista-ubicaciones">{sugerencias.ubis.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="lista-unidades">{sugerencias.unis.map((c) => <option key={c} value={c} />)}</datalist>
    </Modal>
  );
}
