import { useCallback, useEffect, useState } from 'react';
import { usePos, Modal, Dinero, Campo, Seg, PedirTexto } from './comun.jsx';
import { pesos, num, fechaHora, hora, metodoNombre, duracion, minutosDesde, CATEGORIAS_GASTO } from '../lib/format.js';
import { LeerFactura, AvisoLeida } from './LeerFactura.jsx';

const DENOMINACIONES = [100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50];

export default function Caja() {
  const { estado, llamar, refrescar, avisar, imprimir, esAdmin, ponerCuenta, config, backend } = usePos();
  const feActiva = Boolean(config.facturacion?.activa);
  const [feOcupada, setFeOcupada] = useState(null);
  const [res, setRes] = useState(null);
  const [hist, setHist] = useState([]);
  const [cerradas, setCerradas] = useState([]);
  const [modal, setModal] = useState(null);
  const turnoId = estado.turno?.id;

  const cargar = useCallback(async () => {
    const [r, h] = await Promise.all([
      turnoId ? llamar('bpos_turno_resumen', {}, { silencioso: true }) : Promise.resolve(null),
      llamar('bpos_turnos', { p_limite: 15 }, { silencioso: true }),
    ]);
    setRes(r); setHist(h || []);
    const deCaja = turnoId || h?.[0]?.id;
    setCerradas(deCaja ? await llamar('bpos_cuentas_cerradas', { p_turno: deCaja }, { silencioso: true }) : []);
  }, [llamar, turnoId]);

  useEffect(() => { cargar().catch(() => {}); }, [cargar, estado.cuentas.length]);

  // Factura electrónica: enviar o reintentar, consultar el estado en la DIAN y ver el PDF de Siigo.
  const enviarFactura = async (c) => {
    setFeOcupada(c.id);
    try {
      if (c.fe_estado !== 'pendiente') await llamar('bpos_fe_reintentar', { p_cuenta: c.id });
      const r = await backend.facturacion({ accion: 'enviar', cuenta_id: c.id });
      avisar(r.aviso || `Factura ${r.cuenta?.fe_numero || ''} ${r.cuenta?.fe_estado === 'aceptada' ? 'aceptada por la DIAN' : 'enviada'}`.trim(), r.aviso ? 'error' : 'ok');
    } catch (e) { if (e.cuenta || !/sesión/.test(e.message)) avisar(e.message, 'error'); }
    finally { setFeOcupada(null); await cargar().catch(() => {}); }
  };
  const consultarFactura = async (c) => {
    setFeOcupada(c.id);
    try { const r = await backend.facturacion({ accion: 'consultar', cuenta_id: c.id }); avisar(`Estado: ${r.cuenta?.fe_estado === 'aceptada' ? 'aceptada por la DIAN' : r.cuenta?.fe_estado}`); }
    catch (e) { avisar(e.message, 'error'); }
    finally { setFeOcupada(null); await cargar().catch(() => {}); }
  };
  const pdfFactura = async (c) => {
    try {
      const r = await backend.facturacion({ accion: 'pdf', cuenta_id: c.id });
      if (!r.base64) throw new Error('Siigo no devolvió el PDF.');
      const bytes = Uint8Array.from(atob(r.base64), (x) => x.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { avisar(e.message, 'error'); }
  };

  const abrirTurno = async (base) => {
    await llamar('bpos_abrir_turno', { p_base: base });
    await refrescar(); avisar('Caja abierta');
  };
  const cajaListada = turnoId ? res : hist[0];

  return (
    <div className="pagina">
      {!estado.turno ? (
        <AbrirCaja sugerida={hist[0]?.base_siguiente ?? hist[0]?.base ?? 0} onAbrir={(b) => abrirTurno(b).catch(() => {})} />
      ) : res && (
        <section className="tarjeta caja-abierta">
          <div className="fila entre">
            <div>
              <h2>Caja {res.numero} abierta</h2>
              <div className="peq suave">Desde {fechaHora(res.abierto_en)} · abrió {res.abierto_por} · lleva {duracion(minutosDesde(res.abierto_en, estado.ahora))}</div>
              <div className="peq suave">Sigue abierta aunque pase la medianoche: solo se cierra cuando tú la cierres.</div>
            </div>
            <div className="fila">
              <button className="btn" onClick={() => setModal('gasto')}>Registrar gasto</button>
              <button className="btn" onClick={() => setModal('mov')}>Entrada / salida</button>
              <button className="btn" onClick={() => imprimir({ tipo: 'cierre', datos: res }, { ver: true })}>Cuadre parcial</button>
              <button className="btn cobrar" onClick={() => setModal('cerrar')}>Cerrar caja</button>
            </div>
          </div>
          <div className="kpis">
            <div className="tarjeta"><span>Efectivo que debe haber</span><b>{pesos(res.efectivo_esperado)}</b><span className="peq">base {pesos(res.base)} + ventas {pesos(res.efectivo_ventas)}{res.entradas || res.salidas ? ` ± movimientos` : ''}</span></div>
            <div className="tarjeta"><span>Total recibido</span><b>{pesos(res.total_pagos)}</b><span className="peq">{res.cuentas_cerradas} cuentas cerradas</span></div>
            <div className="tarjeta"><span>Propinas</span><b>{pesos(res.propinas)}</b></div>
            <div className="tarjeta"><span>Cuentas abiertas</span><b>{estado.cuentas.length}</b><span className="peq">pasan a la siguiente caja</span></div>
            <div className="tarjeta"><span>Cancelado sin pagar</span><b>{pesos(totalCancelado(res))}</b>
              <span className="peq">{res.cancelaciones_resumen.precuenta.n} pre-cuenta{res.cancelaciones_resumen.precuenta.n === 1 ? '' : 's'} cancelada{res.cancelaciones_resumen.precuenta.n === 1 ? '' : 's'}</span></div>
          </div>
          <PorMetodo res={res} />
          <TurnosCaja res={res} />
          <Cancelaciones lista={res.cancelaciones} />
          {res.movimientos.length > 0 && (
            <div>
              <h3 style={{ marginBottom: 8 }}>Movimientos de efectivo</h3>
              <div className="tabla-wrap"><table className="apilar">
                <thead><tr><th>Hora</th><th>Tipo</th><th>Motivo</th><th>Por</th><th className="n">Valor</th></tr></thead>
                <tbody>{res.movimientos.map((m, i) => (
                  <tr key={i}><td data-l="Hora">{hora(m.creado_en)}</td><td data-l="Tipo">{m.tipo === 'entrada' ? 'Entrada' : 'Salida'}</td><td data-l="Motivo">{m.motivo}</td><td data-l="Por">{m.por}</td><td className="n" data-l="Valor">{m.tipo === 'salida' ? '−' : ''}{pesos(m.monto)}</td></tr>
                ))}</tbody>
              </table></div>
            </div>
          )}
        </section>
      )}

      <section className="tarjeta">
        <div className="fila entre" style={{ marginBottom: 10 }}>
          <h3>{cajaListada ? `Cuentas de la caja ${cajaListada.numero}` : 'Cuentas cerradas'}</h3>
          <span className={feActiva ? 'fe-pill' : 'etiqueta'}>Factura electrónica {feActiva ? 'encendida' : 'apagada'}</span>
        </div>
        {cerradas.some((c) => ['pendiente', 'error', 'rechazada'].includes(c.fe_estado)) && (
          <div className="etiqueta roja" style={{ whiteSpace: 'normal', padding: '6px 10px', marginBottom: 10 }}>
            Hay facturas electrónicas sin enviar o con error. Revísalas en la columna Factura y usa «Reintentar».
          </div>
        )}
        {cerradas.length === 0 ? <div className="vacio">Todavía no hay cuentas cerradas en esta caja.</div> : (
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>N°</th><th>Hora</th><th>Cliente</th><th>Pago</th><th>Factura</th><th className="n">Total</th><th /></tr></thead>
            <tbody>{cerradas.map((c) => (
              <tr key={c.id} className={c.estado === 'anulada' ? 'inactivo' : ''}>
                <td data-l="N°">{c.numero ?? '—'}</td>
                <td data-l="Hora">{fechaHora(c.fecha)}</td>
                <td data-l="Cliente">{c.cliente}{c.cliente_doc ? <span className="peq suave"> · {c.cliente_doc}</span> : null}{c.estado === 'anulada' && <span className="etiqueta roja" style={{ marginLeft: 6 }}>Anulada</span>}</td>
                <td data-l="Pago">{(c.metodos || '').split(', ').filter(Boolean).map((m) => metodoNombre[m]).join(', ')}</td>
                <td data-l="Factura"><EstadoFactura c={c} feActiva={feActiva} esAdmin={esAdmin} ocupada={feOcupada === c.id}
                  onEnviar={() => enviarFactura(c)} onConsultar={() => consultarFactura(c)} onPdf={() => pdfFactura(c)} onAnotar={() => setModal({ tipo: 'ref', c })} /></td>
                <td className="n" data-l="Total">{pesos(c.total)}</td>
                <td data-l="">
                  <div className="fila fin">
                    <button className="btn chico" onClick={async () => imprimir({ tipo: 'comprobante', datos: await llamar('bpos_cuenta', { p_cuenta: c.id }) })}>Reimprimir</button>
                    {esAdmin && c.estado === 'pagada' && turnoId && <button className="btn chico peligro" onClick={() => setModal({ tipo: 'anular', c })}>Anular</button>}
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <section className="tarjeta">
        <h3 style={{ marginBottom: 10 }}>Historial de cajas</h3>
        {hist.length === 0 ? <div className="vacio">Sin cajas todavía.</div> : (
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>N°</th><th>Abrió</th><th>Cerró</th><th className="n">Recibido</th><th className="n">Esperado</th><th className="n">Contado</th><th className="n">Diferencia</th><th /></tr></thead>
            <tbody>{hist.map((t) => (
              <tr key={t.id}>
                <td data-l="N°">{t.numero}</td>
                <td data-l="Abrió">{fechaHora(t.abierto_en)} · {t.abierto_por}</td>
                <td data-l="Cerró">{t.cerrado_en ? `${fechaHora(t.cerrado_en)} · ${t.cerrado_por}` : <span className="etiqueta verde">Abierta</span>}</td>
                <td className="n" data-l="Recibido">{pesos(t.total_pagos)}</td>
                <td className="n" data-l="Esperado">{pesos(t.efectivo_esperado)}</td>
                <td className="n" data-l="Contado">{t.efectivo_contado != null ? pesos(t.efectivo_contado) : '—'}</td>
                <td className={`n ${t.diferencia < 0 ? 'alerta-txt' : t.diferencia > 0 ? 'ok-txt' : ''}`} data-l="Diferencia">{t.diferencia != null ? pesos(t.diferencia) : '—'}</td>
                <td data-l=""><button className="btn chico" onClick={() => imprimir({ tipo: 'cierre', datos: t }, { ver: true })}>Tirilla</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      {modal === 'mov' && <MovimientoModal onCerrar={() => setModal(null)} onListo={(r) => setRes(r)} />}
      {modal === 'gasto' && res && <GastoCajaModal efectivo={res.efectivo_esperado} onCerrar={() => setModal(null)} onListo={(r) => setRes(r)} />}
      {modal === 'cerrar' && res && <Arqueo res={res} abiertas={estado.cuentas.length} onCerrar={() => setModal(null)}
        onCerrada={async (r) => { imprimir({ tipo: 'cierre', datos: r }, { ver: true }); await refrescar(); await cargar(); }} />}
      {modal?.tipo === 'ref' && (
        <PedirTexto titulo={`Factura Siigo · comprobante ${modal.c.numero}`} etiqueta="N° de factura o POS electrónico" boton="Guardar" obligatorio={false}
          onCerrar={() => setModal(null)}
          onAceptar={async (t) => { await llamar('bpos_ref_factura', { p_cuenta: modal.c.id, p_ref: t }); await cargar(); }} />
      )}
      {modal?.tipo === 'anular' && (
        <PedirTexto titulo={`Anular comprobante ${modal.c.numero}`} peligro boton="Anular" minimo={10} multilinea
          mensaje="Se devuelve el inventario y los pagos salen de esta caja. Si ya tiene factura electrónica, haz la nota crédito en Siigo."
          onCerrar={() => setModal(null)}
          onAceptar={async (m) => { ponerCuenta(await llamar('bpos_anular_cuenta', { p_cuenta: modal.c.id, p_motivo: m })); avisar('Comprobante anulado'); await cargar(); }} />
      )}
    </div>
  );
}

export const TIPO_CANCEL = { precuenta: 'Pre-cuenta cancelada', comprobante: 'Comprobante anulado' };
export const TIPO_PLURAL = { precuenta: 'Pre-cuentas canceladas sin pagar', comprobante: 'Comprobantes anulados' };
const totalCancelado = (r) => (r?.cancelaciones || []).filter((x) => x.tipo !== 'comprobante').reduce((a, x) => a + Number(x.valor), 0);
const detalleItems = (items) => (items || []).map((i) => `${num(i.cantidad)} ${i.nombre}`).join(', ');

/** Trazabilidad de la caja: pre-cuentas canceladas sin pagar y comprobantes anulados, con quién, cuándo y por qué. */
function Cancelaciones({ lista }) {
  if (!lista?.length) return null;
  return (
    <div>
      <h3 style={{ marginBottom: 8 }}>Cancelaciones en esta caja <span className="peq suave">· salen en el cierre</span></h3>
      <div className="tabla-wrap"><table className="apilar">
        <thead><tr><th>Hora</th><th>Qué</th><th>Cuenta</th><th>Detalle</th><th>Por</th><th>Motivo</th><th className="n">Valor</th></tr></thead>
        <tbody>{lista.map((x, i) => (
          <tr key={i}>
            <td data-l="Hora">{hora(x.creado_en)}</td>
            <td data-l="Qué"><span className="etiqueta roja">{TIPO_CANCEL[x.tipo]}</span></td>
            <td data-l="Cuenta">{x.cuenta}</td>
            <td data-l="Detalle" className="peq">{detalleItems(x.items) || 'Vacía'}{x.abonos > 0 ? ` · abonos devueltos ${pesos(x.abonos)}` : ''}</td>
            <td data-l="Por">{x.por}</td>
            <td data-l="Motivo" className="cancel-motivo">{x.motivo}</td>
            <td className="n" data-l="Valor">{pesos(x.valor)}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}

const FE_TEXTO = {
  pendiente: ['Pendiente', 'ambar'], enviando: ['Enviando…', 'ambar'], enviada: ['En validación DIAN', 'ambar'],
  aceptada: ['Aceptada DIAN', 'verde'], rechazada: ['Rechazada DIAN', 'roja'], error: ['Error al enviar', 'roja'],
};

function EstadoFactura({ c, feActiva, esAdmin, ocupada, onEnviar, onConsultar, onPdf, onAnotar }) {
  if (c.estado !== 'pagada') return c.fe_numero || c.ref_factura || '';
  const fe = FE_TEXTO[c.fe_estado];
  if (!fe) {
    return (
      <div className="fe-estado">
        {c.ref_factura ? <span>{c.ref_factura}</span> : <button className="btn chico" onClick={onAnotar}>Anotar n°</button>}
        {feActiva && esAdmin && !c.ref_factura && <button className="btn chico" disabled={ocupada} onClick={onEnviar}>Facturar en Siigo</button>}
      </div>
    );
  }
  return (
    <div className="fe-estado">
      <span className={`etiqueta ${fe[1]}`}>{c.fe_numero ? `${c.fe_numero} · ` : ''}{fe[0]}</span>
      {c.fe_error && <span className="fe-error">{c.fe_error}</span>}
      <div className="fila" style={{ gap: 4 }}>
        {['pendiente', 'error', 'rechazada', 'enviando'].includes(c.fe_estado) && <button className="btn chico" disabled={ocupada} onClick={onEnviar}>{ocupada ? 'Enviando…' : c.fe_estado === 'pendiente' ? 'Enviar' : 'Reintentar'}</button>}
        {c.fe_estado === 'enviada' && <button className="btn chico" disabled={ocupada} onClick={onConsultar}>Actualizar</button>}
        {['enviada', 'aceptada'].includes(c.fe_estado) && <button className="btn chico" onClick={onPdf}>PDF</button>}
      </div>
    </div>
  );
}

function PorMetodo({ res }) {
  const filas = Object.entries(res.pagos).sort((a, b) => b[1] - a[1]);
  return (
    <div className="tabla-wrap">
      <table className="apilar">
        <thead><tr><th>Medio de pago</th><th className="n">Pagos</th><th className="n">Valor</th></tr></thead>
        <tbody>
          {filas.length === 0 && <tr><td colSpan={3} className="suave">Sin pagos todavía.</td></tr>}
          {filas.map(([m, v]) => (
            <tr key={m}><td data-l="Medio">{metodoNombre[m]}</td><td className="n" data-l="Pagos">{res.pagos_n[m]}</td><td className="n" data-l="Valor"><b>{pesos(v)}</b></td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AbrirCaja({ sugerida, onAbrir }) {
  const [base, setBase] = useState(sugerida || '');
  useEffect(() => { if (sugerida) setBase(sugerida); }, [sugerida]);
  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 14, maxWidth: 520 }}>
      <h2>Abrir caja</h2>
      <p className="suave" style={{ margin: 0 }}>Cuenta el efectivo con el que arrancas (la base). La caja queda abierta hasta que la cierres, aunque pase la medianoche.</p>
      <Dinero etiqueta="Base en efectivo" valor={base} onCambio={setBase} grande autoFocus />
      <button className="btn cobrar" onClick={() => onAbrir(Number(base) || 0)}>Abrir caja con {pesos(Number(base) || 0)}</button>
    </section>
  );
}

function MovimientoModal({ onCerrar, onListo }) {
  const { llamar, avisar } = usePos();
  const [tipo, setTipo] = useState('salida');
  const [monto, setMonto] = useState('');
  const [motivo, setMotivo] = useState('');
  const guardar = async () => {
    const r = await llamar('bpos_mov_caja', { p_tipo: tipo, p_monto: Number(monto), p_motivo: motivo });
    onListo(r); avisar('Movimiento registrado'); onCerrar();
  };
  return (
    <Modal titulo="Movimiento de efectivo" onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!monto || !motivo.trim()} onClick={() => guardar().catch(() => {})}>Registrar</button>
    </>}>
      <Seg etiqueta="Tipo" valor={tipo} onCambio={setTipo} opciones={[{ valor: 'salida', texto: 'Salida (pago, compra)' }, { valor: 'entrada', texto: 'Entrada (sencillo, otro)' }]} />
      <Dinero etiqueta="Valor" valor={monto} onCambio={setMonto} />
      <Campo etiqueta="Motivo"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={120} placeholder="Ej. Compra de hielo, domicilio, sencillo" /></Campo>
    </Modal>
  );
}

/**
 * Gasto pagado con el efectivo de la caja (cualquier usuario, cajeros incluidos): sale como salida de caja y
 * queda en Administración → Gastos. Con foto de la factura se llena solo y se revisa antes de registrar.
 */
const CATEGORIAS_CAJA = CATEGORIAS_GASTO.filter((c) => c.valor !== 'nomina');
function GastoCajaModal({ efectivo, onCerrar, onListo }) {
  const { llamar, avisar } = usePos();
  const [f, setF] = useState({ categoria: 'proveedores', descripcion: '', beneficiario: '', valor: '', referencia: '' });
  const [leida, setLeida] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const aplicarLeida = (x) => {
    setLeida(x);
    setF((v) => ({
      ...v,
      categoria: CATEGORIAS_CAJA.some((c) => c.valor === x.categoria_gasto) ? x.categoria_gasto : v.categoria,
      descripcion: x.descripcion_gasto || x.items[0]?.descripcion || v.descripcion,
      beneficiario: x.proveedor || v.beneficiario,
      valor: x.total || v.valor,
      referencia: x.factura ? `Fact. ${x.factura}` : v.referencia,
    }));
  };
  const valor = Number(f.valor) || 0;
  const ok = valor > 0 && f.descripcion.trim() && valor <= efectivo;
  const guardar = async () => {
    setOcupado(true);
    try {
      const r = await llamar('bpos_gasto_caja', { p: { ...f, valor } });
      onListo(r.resumen); avisar(`Gasto registrado: salieron ${pesos(valor)} de la caja`); onCerrar();
    } catch { setOcupado(false); }
  };
  return (
    <Modal titulo="Registrar gasto pagado con la caja" onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!ok || ocupado} onClick={guardar}>Registrar {valor > 0 ? pesos(valor) : ''}</button>
    </>}>
      <LeerFactura destino="gasto" onLeida={aplicarLeida} />
      <AvisoLeida leida={leida} total={valor} />
      <Campo etiqueta="Categoría">
        <select value={f.categoria} onChange={set('categoria')}>{CATEGORIAS_CAJA.map((c) => <option key={c.valor} value={c.valor}>{c.texto}</option>)}</select>
      </Campo>
      <Campo etiqueta="Qué se pagó"><input value={f.descripcion} onChange={set('descripcion')} maxLength={200} placeholder="Ej. Hielo, limones, domicilio, arreglo de la nevera" /></Campo>
      <div className="rejilla2">
        <Campo etiqueta="A quién (opcional)"><input value={f.beneficiario} onChange={set('beneficiario')} maxLength={120} placeholder="Proveedor o persona" /></Campo>
        <Campo etiqueta="N° de factura o recibo (opcional)"><input value={f.referencia} onChange={set('referencia')} maxLength={80} /></Campo>
      </div>
      <Dinero etiqueta="Valor pagado" valor={f.valor} onCambio={set('valor')} grande />
      <p className="peq suave" style={{ margin: 0, color: valor > efectivo ? 'var(--alerta)' : undefined }}>
        {valor > efectivo ? `En la caja debería haber ${pesos(efectivo)}: no alcanza.` : `Sale del efectivo de la caja (hay ${pesos(efectivo)}). Queda en el cuadre y en los gastos del negocio.`}
      </p>
    </Modal>
  );
}

/** Cierre en una pantalla: lo que debe haber, conteo por billetes, diferencia y base para la siguiente caja. */
function Arqueo({ res, abiertas, onCerrar, onCerrada }) {
  const { llamar, avisar } = usePos();
  const k = useConteo();
  const [notas, setNotas] = useState('');
  const [seguir, setSeguir] = useState(false);
  const [baseSig, setBaseSig] = useState(res.base);
  const [ocupado, setOcupado] = useState(false);

  const { contado } = k;
  const dif = contado == null ? null : contado - res.efectivo_esperado;
  const listo = k.listo(res.efectivo_esperado);
  const baseOk = !seguir || (Number(baseSig) >= 0 && Number(baseSig) <= (contado ?? 0));

  const cerrar = async () => {
    setOcupado(true);
    try {
      const r = await llamar('bpos_cerrar_turno', {
        p_contado: contado, p_notas: notas || null, p_conteo: k.detalle,
        p_base_siguiente: seguir ? Number(baseSig) || 0 : null,
      });
      avisar(seguir ? `Caja ${r.numero} cerrada · caja ${r.siguiente?.numero} abierta` : `Caja ${r.numero} cerrada`);
      onCerrar(); await onCerrada(r);
    } catch { setOcupado(false); }
  };

  return (
    <Modal titulo={`Cerrar caja ${res.numero}`} ancho onCerrar={onCerrar} pie={<>
      <span className="suave peq" style={{ marginRight: 'auto' }}>Abierta desde {fechaHora(res.abierto_en)}</span>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn cobrar" disabled={!listo || !baseOk || ocupado} onClick={cerrar}>Cerrar caja e imprimir</button>
    </>}>
      {abiertas > 0 && <div className="etiqueta ambar" style={{ whiteSpace: 'normal', padding: '6px 10px' }}>Hay {abiertas} cuenta{abiertas === 1 ? '' : 's'} abierta{abiertas === 1 ? '' : 's'}: siguen abiertas y se cobran en la siguiente caja.</div>}
      <div className="arqueo">
        <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
          <h3>Lo que debe haber</h3>
          <table><tbody>
            {Object.entries(res.pagos).sort((a, b) => b[1] - a[1]).map(([m, v]) => (
              <tr key={m}><td>{metodoNombre[m]} <span className="peq suave">({res.pagos_n[m]})</span></td><td className="n">{pesos(v)}</td></tr>
            ))}
            {Object.keys(res.pagos).length === 0 && <tr><td className="suave">Sin ventas en esta caja</td><td /></tr>}
            <tr><td className="suave">Base + entradas − salidas</td><td className="n">{pesos(res.base + res.entradas - res.salidas)}</td></tr>
            <tr><td><b>Efectivo en caja</b></td><td className="n"><b>{pesos(res.efectivo_esperado)}</b></td></tr>
            {res.propinas > 0 && <tr><td className="suave">Incluye propinas</td><td className="n">{pesos(res.propinas)}</td></tr>}
          </tbody></table>
          <h3>Cancelaciones de la caja</h3>
          <table><tbody>
            {['precuenta', 'comprobante'].map((t) => (
              <tr key={t}><td>{TIPO_PLURAL[t]} <span className="peq suave">({res.cancelaciones_resumen[t].n})</span></td>
                <td className="n">{pesos(res.cancelaciones_resumen[t].valor)}</td></tr>
            ))}
          </tbody></table>
          {res.cancelaciones.length > 0 && <div className="peq suave">El detalle con motivos sale impreso en el cierre.</div>}
          <Resultado dif={dif} />
        </div>
        <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
          {k.vista('Efectivo contado')}
          <label className="check"><input type="checkbox" checked={seguir} onChange={(e) => setSeguir(e.target.checked)} /> Dejar base y abrir la siguiente caja de una vez</label>
          {seguir && (
            <div className="rejilla2">
              <Dinero etiqueta="Base que queda" valor={baseSig} onCambio={setBaseSig} />
              <div className="campo"><span>Efectivo a retirar</span><b className="monto-grande" style={{ fontSize: 22 }}>{pesos(Math.max(0, (contado ?? 0) - (Number(baseSig) || 0)))}</b></div>
            </div>
          )}
          {!baseOk && <div className="peq alerta-txt">La base no puede ser mayor que el efectivo contado.</div>}
          <Campo etiqueta="Notas (opcional)"><input value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={300} placeholder="Ej. faltante por billete roto" /></Campo>
        </div>
      </div>
    </Modal>
  );
}

const Resultado = ({ dif }) => (
  <div className={`resultado ${dif == null ? '' : dif < 0 ? 'falta' : dif > 0 ? 'sobra' : 'cuadra'}`}>
    <span>{dif == null ? 'Cuenta el efectivo' : dif === 0 ? 'Cuadra exacto' : dif < 0 ? 'Falta' : 'Sobra'}</span>
    <b className="num">{dif == null ? '—' : pesos(Math.abs(dif))}</b>
  </div>
);

/** Conteo de efectivo por billetes o total (cierre de caja y entrega de turno). */
function useConteo() {
  const [modo, setModo] = useState('billetes');
  const [conteo, setConteo] = useState({});
  const [total, setTotal] = useState('');
  const suma = DENOMINACIONES.reduce((a, d) => a + d * (Number(conteo[d]) || 0), 0);
  const contado = modo === 'billetes' ? suma : (total === '' ? null : Number(total));
  const detalle = modo === 'billetes'
    ? Object.fromEntries(Object.entries(conteo).filter(([, q]) => Number(q) > 0).map(([d, q]) => [d, Number(q)])) : null;
  const vista = (titulo) => (
    <>
      <div className="fila entre">
        <h3>{titulo}</h3>
        <Seg etiqueta="Forma de contar" valor={modo} onCambio={setModo} opciones={[{ valor: 'billetes', texto: 'Por billetes' }, { valor: 'total', texto: 'Total' }]} />
      </div>
      {modo === 'billetes' ? (
        <div className="billetes">
          {DENOMINACIONES.map((d) => (
            <label key={d} className="billete">
              <span className="num">{pesos(d)}</span>
              <input inputMode="numeric" value={conteo[d] ?? ''} placeholder="0" aria-label={`Cantidad de ${pesos(d)}`}
                onChange={(e) => setConteo({ ...conteo, [d]: e.target.value.replace(/\D/g, '') })} onFocus={(e) => e.target.select()} />
              <span className="num suave">{conteo[d] ? pesos(d * Number(conteo[d])) : ''}</span>
            </label>
          ))}
          <div className="fila entre" style={{ paddingTop: 6, borderTop: '2px solid var(--tinta)' }}><b>Total contado</b><b className="monto-grande">{pesos(suma)}</b></div>
        </div>
      ) : (
        <Dinero etiqueta="Total en efectivo" valor={total} onCambio={setTotal} grande />
      )}
    </>
  );
  // Listo para guardar: un total escrito, o billetes contados (o nada que contar).
  const listo = (esperado) => contado != null && (modo === 'total' || suma > 0 || esperado === 0);
  return { modo, suma, contado, detalle, vista, listo };
}

/* ------------------------------------------------------------------ */
/* Turnos de cajeros: cada uno abre y entrega su turno en la caja abierta */
/* ------------------------------------------------------------------ */
function TurnosCaja({ res }) {
  const { estado, llamar, refrescar, avisar, imprimir, esAdmin } = usePos();
  const [lista, setLista] = useState([]);
  const [modal, setModal] = useState(null);
  const mio = estado.mi_turno;
  const cargar = useCallback(async () => setLista(await llamar('bpos_turnos_cajero', {}, { silencioso: true })), [llamar]);
  useEffect(() => { cargar().catch(() => {}); }, [cargar, res, mio?.id, estado.turnos_abiertos?.length]);
  const actual = lista.find((t) => t.id === mio?.id);
  const listo = async (r, msg) => { avisar(msg); if (r) imprimir({ tipo: 'turno', datos: r }, { ver: true }); await refrescar(); await cargar(); };

  return (
    <div>
      <div className="fila entre" style={{ marginBottom: 8 }}>
        <h3>Turnos de cajeros <span className="peq suave">· cada uno abre al llegar y entrega al irse; la caja sigue abierta</span></h3>
        {mio
          ? <button className="btn primario" onClick={() => setModal({ tipo: 'cerrar' })}>Cerrar mi turno y entregar</button>
          : <button className="btn primario" onClick={() => setModal({ tipo: 'abrir' })}>Abrir mi turno</button>}
      </div>
      {mio && <div className="peq suave" style={{ marginBottom: 8 }}>Tu turno N° {mio.numero} va desde {hora(mio.abierto_en)}{actual ? ` · has cobrado ${pesos(actual.total_cobrado)} (${pesos(actual.efectivo_cobrado)} en efectivo)` : ''}.</div>}
      {lista.length === 0 ? <div className="vacio peq">Nadie ha abierto turno en esta caja.</div> : (
        <div className="tabla-wrap"><table className="apilar">
          <thead><tr><th>N°</th><th>Cajero</th><th>Horario</th><th className="n">Cobrado</th><th className="n">En efectivo</th><th className="n">Entregó</th><th className="n">Diferencia</th><th /></tr></thead>
          <tbody>{lista.map((t) => (
            <tr key={t.id}>
              <td data-l="N°">{t.numero}</td>
              <td data-l="Cajero">{t.cajero}{!t.cerrado_en && <span className="etiqueta verde" style={{ marginLeft: 6 }}>En turno</span>}</td>
              <td data-l="Horario">{hora(t.abierto_en)} – {t.cerrado_en ? hora(t.cerrado_en) : 'ahora'}</td>
              <td className="n" data-l="Cobrado">{pesos(t.total_cobrado)}</td>
              <td className="n" data-l="En efectivo">{pesos(t.efectivo_cobrado)}</td>
              <td className="n" data-l="Entregó">{t.efectivo_contado != null ? pesos(t.efectivo_contado) : '—'}</td>
              <td className={`n ${t.diferencia < 0 ? 'alerta-txt' : t.diferencia > 0 ? 'ok-txt' : ''}`} data-l="Diferencia">{t.diferencia != null ? pesos(t.diferencia) : '—'}</td>
              <td data-l="">
                <div className="fila fin">
                  <button className="btn chico" onClick={() => imprimir({ tipo: 'turno', datos: t }, { ver: true })}>Tirilla</button>
                  {esAdmin && !t.cerrado_en && t.id !== mio?.id && <button className="btn chico" onClick={() => setModal({ tipo: 'ajeno', t })}>Cerrar</button>}
                </div>
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {modal?.tipo === 'abrir' && <AbrirTurno res={res} onCerrar={() => setModal(null)} onListo={(r) => listo(null, `Turno ${r.numero} abierto`)} />}
      {modal?.tipo === 'cerrar' && actual && <EntregarTurno t={actual} onCerrar={() => setModal(null)} onListo={(r) => listo(r, `Turno ${r.numero} cerrado`)} />}
      {modal?.tipo === 'ajeno' && (
        <PedirTexto titulo={`Cerrar el turno de ${modal.t.cajero}`} etiqueta="Nota (opcional)" boton="Cerrar turno" obligatorio={false}
          mensaje="Se cierra sin conteo de efectivo. Úsalo si el cajero se fue sin entregar."
          onCerrar={() => setModal(null)}
          onAceptar={async (n) => { const r = await llamar('bpos_cerrar_turno_cajero', { p_turno: modal.t.id, p_notas: n || null }); await listo(r, `Turno de ${modal.t.cajero} cerrado`); }} />
      )}
    </div>
  );
}

function AbrirTurno({ res, onCerrar, onListo }) {
  const { llamar } = usePos();
  const k = useConteo();
  const [contar, setContar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const dif = contar && k.listo(res.efectivo_esperado) ? k.contado - res.efectivo_esperado : null;
  const abrir = async () => {
    setOcupado(true);
    try { onListo(await llamar('bpos_abrir_mi_turno', { p_contado: contar ? k.contado : null })); onCerrar(); } catch { setOcupado(false); }
  };
  return (
    <Modal titulo="Abrir mi turno" ancho={contar} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn cobrar" disabled={ocupado || (contar && !k.listo(res.efectivo_esperado))} onClick={abrir}>{contar ? 'Recibir la caja y abrir turno' : 'Abrir turno'}</button>
    </>}>
      <p style={{ margin: 0 }}>Desde ahora lo que cobres queda en tu turno. En la caja debería haber <b>{pesos(res.efectivo_esperado)}</b> en efectivo.</p>
      <label className="check"><input type="checkbox" checked={contar} onChange={(e) => setContar(e.target.checked)} /> Contar el efectivo que recibo</label>
      {contar && <>{k.vista('Efectivo que recibo')}<Resultado dif={dif} /></>}
    </Modal>
  );
}

function EntregarTurno({ t, onCerrar, onListo }) {
  const { llamar } = usePos();
  const k = useConteo();
  const [notas, setNotas] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const dif = k.listo(t.efectivo_esperado) ? k.contado - t.efectivo_esperado : null;
  const cerrar = async () => {
    setOcupado(true);
    try {
      onListo(await llamar('bpos_cerrar_mi_turno', { p_contado: k.contado, p_conteo: k.detalle, p_notas: notas || null }));
      onCerrar();
    } catch { setOcupado(false); }
  };
  return (
    <Modal titulo={`Cerrar mi turno N° ${t.numero}`} ancho onCerrar={onCerrar} pie={<>
      <span className="suave peq" style={{ marginRight: 'auto' }}>Desde {fechaHora(t.abierto_en)}</span>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn cobrar" disabled={ocupado || !k.listo(t.efectivo_esperado)} onClick={cerrar}>Entregar turno e imprimir</button>
    </>}>
      <div className="arqueo">
        <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
          <h3>Lo que cobraste</h3>
          <table><tbody>
            {Object.entries(t.pagos).sort((a, b) => b[1] - a[1]).map(([m, v]) => (
              <tr key={m}><td>{metodoNombre[m]} <span className="peq suave">({t.pagos_n[m]})</span></td><td className="n">{pesos(v)}</td></tr>
            ))}
            {Object.keys(t.pagos).length === 0 && <tr><td className="suave">Sin cobros en tu turno</td><td /></tr>}
            <tr><td><b>Total cobrado</b></td><td className="n"><b>{pesos(t.total_cobrado)}</b></td></tr>
            <tr><td className="suave">Cuentas cerradas</td><td className="n">{t.cuentas_cerradas}</td></tr>
            {(t.entradas > 0 || t.salidas > 0) && <tr><td className="suave">Entradas − salidas de efectivo</td><td className="n">{pesos(t.entradas - t.salidas)}</td></tr>}
          </tbody></table>
          <h3>Efectivo de la caja</h3>
          <table><tbody>
            {t.contado_inicial != null && <tr><td className="suave">Recibiste contado</td><td className="n">{pesos(t.contado_inicial)}</td></tr>}
            <tr><td><b>Debe haber ahora</b></td><td className="n"><b>{pesos(t.efectivo_esperado)}</b></td></tr>
          </tbody></table>
          <Resultado dif={dif} />
        </div>
        <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
          {k.vista('Efectivo que entregas')}
          <Campo etiqueta="Notas (opcional)"><input value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={300} placeholder="Ej. dejé el sencillo en la bolsa" /></Campo>
        </div>
      </div>
    </Modal>
  );
}
