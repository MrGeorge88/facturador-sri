'use client';
import { useState } from 'react';
import { Boton, Campo, Chips, CampoNumero, Confirmacion, Dinero, Modal, Pildora, SoloRol, Tarjeta, useToast } from '@/components/ui';
import { abonoAnular, cuentaAbonar, mensajeDe, useConfig } from '@/lib/datos';
import { dinero, fechaHora, redondear } from '@/lib/formato';
import type { MetodoPago } from '@/lib/tipos';
import type { Detalle } from './consultas';
import { Imprimible } from './Imprimible';
import { ReciboAbono } from './Tickets';
import { METODOS, nombreMetodo } from './util';

export function AbonosCuenta({ detalle, editable, onCambio }: { detalle: Detalle; editable: boolean; onCambio: () => void | Promise<void> }) {
  const { cuenta, abonos, nombres } = detalle;
  const { config } = useConfig();
  const toast = useToast();
  const [abierto, setAbierto] = useState(false);
  const [monto, setMonto] = useState<number | null>(null);
  const [metodo, setMetodo] = useState<MetodoPago>('efectivo');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imprimir, setImprimir] = useState<React.ReactNode | null>(null);

  const [anulando, setAnulando] = useState<number | null>(null);
  const [motivoAnular, setMotivoAnular] = useState('');
  const [confirmaAnular, setConfirmaAnular] = useState(false);
  const anularAbono = async () => {
    if (anulando === null) return;
    if (!motivoAnular.trim()) { toast.aviso('Escriba el motivo.'); setConfirmaAnular(false); return; }
    setGuardando(true);
    try {
      await abonoAnular(anulando, motivoAnular.trim());
      toast.ok('Abono anulado.');
      setAnulando(null); setMotivoAnular(''); setConfirmaAnular(false);
      await onCambio();
    } catch (e) { toast.error(e); setConfirmaAnular(false); } finally { setGuardando(false); }
  };

  const saldo = Math.max(0, redondear(cuenta.saldo, 2));
  const abrir = () => { setMonto(saldo > 0 ? saldo : null); setMetodo('efectivo'); setError(null); setAbierto(true); };

  const guardar = async () => {
    if (!monto || monto <= 0) { setError('Escriba cuánto abona el cliente.'); return; }
    if (monto > saldo + 0.01) { setError(`El abono no puede pasar del saldo (${dinero(saldo)}).`); return; }
    setGuardando(true);
    setError(null);
    try {
      const r = await cuentaAbonar(cuenta.id, monto, metodo);
      toast.ok(`Abono de ${dinero(monto)} registrado. Saldo: ${dinero(r.saldo)}`);
      setAbierto(false);
      await onCambio();
    } catch (e) {
      setError(mensajeDe(e));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Tarjeta
      titulo="Abonos"
      acciones={editable && saldo > 0 ? <Boton variante="secundario" tamano="lg" icono="caja" onClick={abrir} data-testid="registrar-abono">Registrar abono</Boton> : undefined}
    >
      {abonos.length === 0 ? (
        <p className="text-base text-suave">Todavía no hay abonos.</p>
      ) : (
        <ul data-testid="lista-abonos">
          {abonos.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-borde py-2.5 last:border-b-0">
              <div>
                <p className="text-lg font-semibold">{nombreMetodo(a.metodo)} {a.anulado ? <Pildora estado="peligro">Anulado</Pildora> : null}</p>
                <p className="text-base text-suave">{fechaHora(a.fecha)} · {a.usuario_id ? nombres[a.usuario_id] ?? 'Usuario' : 'Usuario'}</p>
                {a.anulado && a.anulado_motivo ? <p className="text-base text-suave">Motivo: {a.anulado_motivo}</p> : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={a.anulado ? 'line-through opacity-60' : undefined}><Dinero valor={a.monto} grande /></span>
                {!a.anulado ? (
                  <Boton variante="fantasma" onClick={() => setImprimir(<ReciboAbono negocio={config} cuenta={cuenta} abono={a} usuario={a.usuario_id ? nombres[a.usuario_id] ?? null : null} />)}>
                    Imprimir recibo
                  </Boton>
                ) : null}
                {!a.anulado && editable ? (
                  <SoloRol roles={['propietario']}>
                    <Boton variante="fantasma" onClick={() => { setAnulando(a.id); setMotivoAnular(''); setConfirmaAnular(false); }} data-testid="anular-abono">Anular</Boton>
                  </SoloRol>
                ) : null}
              </div>
              {anulando === a.id ? (
                <div className="w-full space-y-3 rounded-xl border-2 border-peligro p-3" data-testid="form-anular-abono">
                  <Campo label="Motivo de la anulación del abono" requerido value={motivoAnular} onChange={(e) => setMotivoAnular(e.target.value)} />
                  {confirmaAnular ? (
                    <Confirmacion peligro verbo="Anular abono" titulo={`¿Anular el abono de ${dinero(a.monto)}?`}
                      mensaje="El saldo de la cuenta sube en ese valor. Queda registrado quién y por qué." cargando={guardando}
                      onConfirmar={() => void anularAbono()} onCancelar={() => setConfirmaAnular(false)} />
                  ) : (
                    <div className="flex gap-3">
                      <Boton variante="secundario" onClick={() => setAnulando(null)}>Volver</Boton>
                      <Boton variante="peligro" onClick={() => setConfirmaAnular(true)}>Anular abono</Boton>
                    </div>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <Modal
        abierto={abierto} onCerrar={() => setAbierto(false)} titulo="Registrar abono" ancho="sm"
        pie={<><Boton variante="secundario" onClick={() => setAbierto(false)}>Cancelar</Boton><Boton tamano="lg" cargando={guardando} onClick={guardar} data-testid="guardar-abono">Registrar abono</Boton></>}
      >
        <div className="space-y-4">
          <p className="text-lg">Saldo de la cuenta: <Dinero valor={saldo} grande /></p>
          <CampoNumero label="Monto del abono" valor={monto} onCambio={setMonto} min={0} max={saldo} onEnter={guardar} requerido />
          <div>
            <p className="mb-1.5 text-base font-semibold">¿Cómo paga?</p>
            <Chips etiqueta="Forma de pago del abono" opciones={METODOS} valor={metodo} onCambio={setMetodo} />
          </div>
          {error ? <p role="alert" className="rounded-lg bg-peligro-claro px-4 py-3 text-base font-medium text-peligro-oscuro">{error}</p> : null}
        </div>
      </Modal>
      <Imprimible nodo={imprimir} onTerminar={() => setImprimir(null)} />
    </Tarjeta>
  );
}
