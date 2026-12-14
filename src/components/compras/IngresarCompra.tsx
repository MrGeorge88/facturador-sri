'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useCatalogo, useConfig } from '../../lib/datos';
import { Chips, EncabezadoPagina, useToast } from '../ui';
import { clavesYaIngresadas, type ContextoBorrador } from './datos';
import { crearIndiceCodigos } from './emparejar';
import { EntradaManual, EntradaSri, EntradaXml, type PrellenadoManual } from './Entradas';
import { ResultadoCompra } from './ResultadoCompra';
import { RevisionCompra, type ResultadoIngreso } from './RevisionCompra';
import type { Borrador } from './tipos';

type Via = 'xml' | 'sri' | 'mano';
type Fase = 'entrada' | 'revision' | 'resultado';

/** Ingresar compra: tres entradas (XML, reporte del SRI, a mano) y una sola pantalla de revisión. */
export function IngresarCompra() {
  const toast = useToast();
  const { config } = useConfig();
  const { todos } = useCatalogo();
  const cacheEquiv = useRef<ContextoBorrador['cacheEquiv']>(new Map());
  const [via, setVia] = useState<Via>('xml');
  const [fase, setFase] = useState<Fase>('entrada');
  const [cola, setCola] = useState<Borrador[]>([]);
  const [i, setI] = useState(0);
  const [resultado, setResultado] = useState<ResultadoIngreso | null>(null);
  const [duplicadas, setDuplicadas] = useState<Map<string, { fecha: string; numero: string | null }>>(new Map());
  const [prellenado, setPrellenado] = useState<PrellenadoManual | null>(null);
  const [hechas, setHechas] = useState(0);

  const contexto = useCallback((): ContextoBorrador => ({ config, indice: crearIndiceCodigos(todos()), cacheEquiv: cacheEquiv.current }), [config, todos]);

  const recibir = async (borradores: Borrador[]) => {
    if (borradores.length === 0) return;
    const claves = borradores.map((b) => b.clave).filter((c): c is string => Boolean(c));
    try { setDuplicadas(claves.length ? await clavesYaIngresadas(claves) : new Map()); } catch { setDuplicadas(new Map()); }
    setCola(borradores); setI(0); setHechas(0); setResultado(null); setFase('revision');
  };

  const actual = cola[i];
  const cambiarActual = (b: Borrador) => setCola((c) => c.map((x, k) => (k === i ? b : x)));
  const volver = () => { setFase('entrada'); setCola([]); setI(0); setResultado(null); };
  const avanzar = () => {
    if (i + 1 < cola.length) { setI(i + 1); setFase('revision'); setResultado(null); } else volver();
  };

  const titulo = useMemo(() => (fase === 'resultado' ? 'Compra ingresada' : fase === 'revision' ? 'Revisar la factura' : 'Ingresar compra'), [fase]);

  return (
    <>
      <EncabezadoPagina
        titulo={titulo} atras={{ href: '/compras', texto: 'Compras' }}
        subtitulo={fase === 'entrada' ? 'Elija cómo quiere ingresar la factura del proveedor. Ya no hace falta digitar nada.' : undefined}
      />

      {fase === 'entrada' ? (
        <div className="space-y-5">
          <Chips<Via>
            etiqueta="Cómo ingresar la factura" valor={via} onCambio={(v) => { setVia(v); if (v !== 'mano') setPrellenado(null); }}
            opciones={[{ valor: 'xml', etiqueta: 'Subir XML' }, { valor: 'sri', etiqueta: 'Reporte del SRI' }, { valor: 'mano', etiqueta: 'A mano' }]}
          />
          {via === 'xml' ? <EntradaXml contexto={contexto} onBorradores={(b) => void recibir(b)} /> : null}
          {via === 'sri' ? (
            <EntradaSri
              contexto={contexto} onBorradores={(b) => void recibir(b)}
              onManualDesdeClave={(d) => { setPrellenado({ ruc: d.ruc, numero: d.numero, fecha: d.fecha, clave: d.clave }); setVia('mano'); }}
            />
          ) : null}
          {via === 'mano' ? <EntradaManual prellenado={prellenado} onEmpezar={(b) => void recibir([b])} /> : null}
        </div>
      ) : null}

      {fase === 'revision' && actual ? (
        <RevisionCompra
          key={actual.id} borrador={actual} yaIngresada={actual.clave ? duplicadas.get(actual.clave) ?? null : null}
          posicion={{ actual: i + 1, total: cola.length }} onCambiar={cambiarActual} onCancelar={avanzar}
          onIngresado={(r) => { setResultado(r); setHechas((h) => h + 1); setFase('resultado'); toast.ok('Compra ingresada'); }}
        />
      ) : null}

      {fase === 'resultado' && resultado && actual ? (
        <ResultadoCompra
          key={resultado.compraId} resultado={resultado} numeroFactura={actual.numero} proveedor={actual.proveedor.nombre}
          hayMas={i + 1 < cola.length} onSiguiente={avanzar} onTerminar={volver}
        />
      ) : null}
      {fase === 'entrada' && hechas > 0 ? <p className="mt-4 text-base text-suave">Ingresó {hechas} {hechas === 1 ? 'factura' : 'facturas'} en esta sesión.</p> : null}
    </>
  );
}
