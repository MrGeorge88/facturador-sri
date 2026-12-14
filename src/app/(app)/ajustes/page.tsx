'use client';
import { useEffect, useState } from 'react';
import { Pestanas } from '@/components/ajustes/Pestanas';
import { PestanaFacturacion } from '@/components/ajustes/PestanaFacturacion';
import { PestanaImportar } from '@/components/ajustes/PestanaImportar';
import { PestanaNegocio } from '@/components/ajustes/PestanaNegocio';
import { PestanaRespaldo } from '@/components/ajustes/PestanaRespaldo';
import { PestanaUsuarios } from '@/components/ajustes/PestanaUsuarios';
import { EncabezadoPagina } from '@/components/ui';
import { usePermiso } from '@/lib/sesion';

const PESTANAS = [
  { id: 'negocio', titulo: 'Negocio' },
  { id: 'usuarios', titulo: 'Usuarios' },
  { id: 'facturacion', titulo: 'Facturación electrónica' },
  { id: 'importar', titulo: 'Importar datos' },
  { id: 'respaldo', titulo: 'Respaldo' },
];

export default function Pagina() {
  const sinAcceso = usePermiso(['propietario']);
  const [activa, setActiva] = useState('negocio');

  useEffect(() => {
    const h = window.location.hash.slice(1);
    if (PESTANAS.some((p) => p.id === h)) setActiva(h);
  }, []);
  const cambiar = (id: string) => { setActiva(id); try { history.replaceState(null, '', `#${id}`); } catch { /* sin historial */ } };

  if (sinAcceso) return sinAcceso;
  return (
    <>
      <EncabezadoPagina titulo="Ajustes" subtitulo="Datos del negocio, usuarios, facturación electrónica, importación y respaldo." />
      <Pestanas pestanas={PESTANAS} activa={activa} onCambio={cambiar} />
      <div role="tabpanel" id={`panel-${activa}`} aria-labelledby={`pest-${activa}`}>
        {activa === 'negocio' && <PestanaNegocio />}
        {activa === 'usuarios' && <PestanaUsuarios />}
        {activa === 'facturacion' && <PestanaFacturacion />}
        {activa === 'importar' && <PestanaImportar />}
        {activa === 'respaldo' && <PestanaRespaldo />}
      </div>
    </>
  );
}
