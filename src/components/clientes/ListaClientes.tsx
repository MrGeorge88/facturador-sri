'use client';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Boton, Buscador, EncabezadoPagina, Modal, Pildora, SoloRol, Tabla, Vacio, useNavegacionLista, type Columna } from '@/components/ui';
import { useClientes } from '@/lib/datos';
import { numero } from '@/lib/formato';
import type { Cliente } from '@/lib/tipos';
import { FormularioCliente } from './FormularioCliente';

const SIN_BUSQUEDA = 100; // sin texto solo se pintan los primeros 100 (son ~1.200 clientes)
const CON_BUSQUEDA = 60;

export function ListaClientes() {
  const router = useRouter();
  const { buscar, todos, total, version, listo } = useClientes();
  const [q, setQ] = useState('');
  const [nuevo, setNuevo] = useState(false);

  const lista = useMemo(() => {
    if (q.trim()) return buscar(q, CON_BUSQUEDA);
    return todos().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).slice(0, SIN_BUSQUEDA);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, version]);
  const abrir = (c: Cliente) => router.push(`/clientes/${c.id}`);
  const nav = useNavegacionLista(lista.length, (i) => abrir(lista[i]), q);

  const columnas: Columna<Cliente>[] = [
    { clave: 'nombre', titulo: 'Nombre', principal: true, render: (c) => <span className="text-lg font-semibold">{c.nombre} {c.activo === false ? <Pildora estado="neutro">Inactivo</Pildora> : null}</span> },
    { clave: 'identificacion', titulo: 'Cédula / RUC' },
    { clave: 'telefono', titulo: 'Teléfono', render: (c) => c.telefono || '—' },
    { clave: 'email', titulo: 'Correo', ocultarMovil: true, render: (c) => c.email || '—' },
  ];

  return (
    <>
      <EncabezadoPagina
        titulo="Clientes"
        subtitulo={listo ? `${numero(total, 0)} clientes guardados` : 'Cargando clientes…'}
        acciones={<SoloRol roles={['propietario', 'cajero']}><Boton tamano="lg" icono="agregar" onClick={() => setNuevo(true)} data-testid="nuevo-cliente">Nuevo cliente</Boton></SoloRol>}
      />
      <div className="mb-4">
        <Buscador valor={q} onCambio={setQ} placeholder="Nombre, cédula o RUC" autoEnfocar aria-label="Buscar cliente" data-testid="buscar-cliente" {...nav.props} />
      </div>
      <Tabla
        columnas={columnas} filas={lista} idFila={(c) => c.id} onFila={abrir} cargando={!listo}
        filaResaltada={(c) => lista[nav.indice]?.id === c.id && q.trim() !== ''}
        vacio={<Vacio icono="clientes" titulo={q.trim() ? `No hay clientes con “${q.trim()}”` : 'Todavía no hay clientes'} texto={q.trim() ? 'Revise las letras o los números. También puede crear uno nuevo.' : undefined} />}
      />
      {!q.trim() && total > SIN_BUSQUEDA ? (
        <p className="mt-3 text-base text-suave">Se muestran los primeros {SIN_BUSQUEDA} por orden alfabético. Escriba arriba para buscar entre los {numero(total, 0)}.</p>
      ) : null}
      {q.trim() && lista.length >= CON_BUSQUEDA ? <p className="mt-3 text-base text-suave">Hay más resultados: escriba un poco más para afinar.</p> : null}

      <Modal abierto={nuevo} onCerrar={() => setNuevo(false)} titulo="Nuevo cliente" ancho="md">
        <FormularioCliente identInicial={/^\d+$/.test(q.trim()) ? q.trim() : ''} nombreInicial={q.trim() && !/^\d+$/.test(q.trim()) ? q.trim() : ''} onCancelar={() => setNuevo(false)} onGuardado={(c) => { setNuevo(false); router.push(`/clientes/${c.id}`); }} />
      </Modal>
    </>
  );
}
