import { pesos, fechaLarga, metodoNombre, num, hora, TZ } from '../lib/format.js';
import { impuestosIncluidos } from '../lib/totales.js';

const TIPO_TICKET = { precuenta: 'Pre-cuenta cancelada', comprobante: 'Comprobante anulado' };

const R = ({ a, b, className }) => {
  const sub = typeof a === 'string' && a.startsWith('  ');
  return <div className={`r ${className || ''} ${sub ? 'sub' : ''}`}><span>{sub ? a.trimStart() : a}</span><span>{b}</span></div>;
};

/** Dato con la etiqueta en negrilla, como en la factura: «Cliente: CLIENTE FINAL». */
const D = ({ k, v }) => (v || v === 0 ? <div className="d"><b>{k}:</b> {v}</div> : null);

/** 25/11/2026 05:07:56 p. m. (hora de Bogotá). */
export function fechaFactura(iso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(iso ? new Date(iso) : new Date()).map((x) => [x.type, x.value]));
  const h = Number(p.hour);
  return `${p.day}/${p.month}/${p.year} ${String(h % 12 || 12).padStart(2, '0')}:${p.minute}:${p.second} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

function Cabecera({ negocio }) {
  return (
    <div className="cab">
      <div className="c t">{negocio?.nombre || 'Bahía Pádel'}</div>
      {negocio?.nit && <div className="c">NIT/Doc: {negocio.nit}</div>}
      {negocio?.direccion && <div className="c">Dir.: {negocio.direccion}</div>}
      {negocio?.telefono && <div className="c">Tel.: {negocio.telefono}</div>}
      {negocio?.web && <div className="c">{negocio.web}</div>}
    </div>
  );
}

/** Junta líneas iguales (mismo producto y precio) para que la factura salga limpia. */
function consolidar(items) {
  const out = [];
  const por = new Map();
  for (const i of items) {
    if (i.importe_manual != null) { out.push({ ...i }); continue; }
    const k = `${i.nombre}|${i.precio}`;
    const ya = por.get(k);
    if (ya) { ya.cantidad = Number(ya.cantidad) + Number(i.cantidad); ya.importe += i.importe; }
    else { const n = { ...i, cantidad: Number(i.cantidad) }; por.set(k, n); out.push(n); }
  }
  return out;
}

/** Tabla Und · Producto · Precio · Total. Una línea con valor convenido o compartido va como 1 unidad por su valor. */
function Lineas({ items }) {
  return (
    <div className="tabla-tk">
      <div className="fila-tk enc"><span>Und</span><span>Producto</span><span className="n precio">Precio</span><span className="n">Total</span></div>
      {consolidar(items).map((i) => {
        const manual = i.importe_manual != null;
        const nota = manual ? (i.nota?.startsWith('Compartido') || i.nota?.includes('Dividido') ? ' (parte compartida)' : ' (valor convenido)') : '';
        return (
          <div className="fila-tk" key={i.id}>
            <span>{manual ? 1 : num(i.cantidad)}</span>
            <span className="pn">{i.nombre}{nota}</span>
            <span className="n precio">{pesos(manual ? i.importe : i.precio)}</span>
            <span className="n">{pesos(i.importe)}</span>
          </div>
        );
      })}
    </div>
  );
}

const medios = (pagos) => [...new Set(pagos.map((p) => metodoNombre[p.metodo] || p.metodo))].join(', ');

/** tipo: 'precuenta' (la cuenta abierta del cliente) o 'comprobante' (cuenta cerrada). */
export function TicketCuenta({ cuenta, negocio, tipo, papel, propinaPct, consumidorFinal = '222222222222' }) {
  const cerrada = tipo === 'comprobante';
  const imp = impuestosIncluidos(cuenta.items, cuenta.descuento);
  const sugerida = Math.round((cuenta.subtotal - cuenta.descuento) * (propinaPct || 0) / 100);
  const mostrarPropina = !cerrada && cuenta.propina === 0 && sugerida > 0;
  const nombre = (cerrada ? cuenta.cliente_nombre || cuenta.nombre : cuenta.nombre) || '';
  const sinCliente = !cuenta.cliente_doc && (!nombre || /^(consumidor final|venta rápida)/i.test(nombre));
  const titulo = !cerrada ? ['Pre-cuenta', null]
    : cuenta.sin_conexion ? ['Comprobante sin conexión', cuenta.numero_local]
    : cuenta.fe_numero ? ['Factura Electrónica de Venta', `No. ${cuenta.fe_numero}`]
      : ['Comprobante de Venta', `No. ${String(cuenta.numero ?? '').padStart(6, '0')}`];
  const aPagar = !cerrada && cuenta.pagado > 0 ? cuenta.saldo : cuenta.total;
  const conAjustes = cuenta.descuento > 0 || cuenta.propina > 0;
  return (
    <div className={`tk ${papel === '58' ? 'p58' : ''}`}>
      <Cabecera negocio={negocio} />
      <div className="datos">
        <div className="d"><b>{titulo[0]}{titulo[1] ? ':' : ''}</b>{titulo[1] ? ` ${titulo[1]}` : ''}</div>
        <D k="Fecha" v={fechaFactura(cerrada ? cuenta.cerrada_en : undefined)} />
        <D k="Cliente" v={sinCliente ? 'CLIENTE FINAL' : nombre.toUpperCase()} />
        <D k="Documento" v={cuenta.cliente_doc || (cerrada ? consumidorFinal : null)} />
        {cerrada && cuenta.pagos.length > 0 && <D k="Medio de pago" v={medios(cuenta.pagos)} />}
        {cerrada && <D k="Forma de pago" v="Contado" />}
        <D k="Vendedor" v={(cerrada ? cuenta.cerrada_por : cuenta.abierta_por) || ''} />
      </div>
      <Lineas items={cuenta.items} />
      {conAjustes && (
        <div className="ajustes">
          <R a="Subtotal" b={pesos(cuenta.subtotal)} />
          {cuenta.descuento > 0 && <R a={`Descuento${cuenta.descuento_motivo ? ` (${cuenta.descuento_motivo})` : ''}`} b={`-${pesos(cuenta.descuento)}`} />}
          {cuenta.propina > 0 && <R a="Propina voluntaria" b={pesos(cuenta.propina)} />}
        </div>
      )}
      {!cerrada && cuenta.pagos.map((p) => <R key={p.id} a={`Abono ${metodoNombre[p.metodo]}${p.referencia ? ` ${p.referencia}` : ''}`} b={`-${pesos(p.monto)}`} />)}
      <div className="c valor-et">VALOR A PAGAR:</div>
      <div className="c valor">{pesos(aPagar)}</div>
      {mostrarPropina && (
        <div className="propina">
          <R a={`Propina sugerida ${propinaPct}%`} b={pesos(sugerida)} />
          <R a="Total con propina" b={pesos(aPagar + sugerida)} />
          <div className="c peq">La propina es voluntaria. Puede aceptarla, rechazarla o cambiar el valor.</div>
        </div>
      )}
      {cerrada && cuenta.pagos.some((p) => p.metodo === 'efectivo' && p.cambio > 0) && cuenta.pagos.filter((p) => p.metodo === 'efectivo' && p.cambio > 0).map((p) => (
        <R key={p.id} a="Recibido / cambio" b={`${pesos(p.recibido)} / ${pesos(p.cambio)}`} />
      ))}
      {imp.length > 0 && (
        <div className="impuestos">
          <div>Impuestos incluidos:</div>
          {imp.map((g) => <R key={g.impuesto + g.pct} a={`${g.impuesto} ${num(g.pct)}% s/ ${pesos(g.bruto - g.valor)}`} b={pesos(g.valor)} />)}
        </div>
      )}
      {cuenta.fe_cufe && <div className="cufe">CUFE: {cuenta.fe_cufe}</div>}
      {!cuenta.fe_numero && cuenta.ref_factura && <D k="Factura Siigo" v={cuenta.ref_factura} />}
      {cerrada && !cuenta.fe_numero && (['pendiente', 'enviando', 'error', 'rechazada'].includes(cuenta.fe_estado) || cuenta.fe_sin_conexion) && (
        <div className="c peq">{cuenta.fe_sin_conexion ? 'Factura electrónica: se emite cuando vuelva el internet.' : 'Factura electrónica en trámite.'}</div>
      )}
      <div className="c pie">
        {!cerrada ? 'Pre-cuenta: no es documento de pago.'
          : cuenta.fe_numero ? 'Representación impresa de la factura electrónica. La factura llega al correo del cliente.'
            : cuenta.sin_conexion ? 'Venta registrada sin internet. Documento interno; queda en el sistema al volver la conexión.'
            : 'Documento interno. No es factura electrónica.'}
      </div>
      {negocio?.pie && <div className="c">{negocio.pie}</div>}
    </div>
  );
}

export function TicketCierre({ r, negocio, papel }) {
  return (
    <div className={`tk ${papel === '58' ? 'p58' : ''}`}>
      <Cabecera negocio={negocio} />
      <hr />
      <div className="c t">{r.cerrado_en ? 'CUADRE Y CIERRE DE CAJA' : 'CUADRE PARCIAL DE CAJA'} N° {r.numero}</div>
      <R a="Abrió" b={`${r.abierto_por} ${fechaLarga(r.abierto_en)}`} />
      {r.cerrado_en && <R a="Cerró" b={`${r.cerrado_por} ${fechaLarga(r.cerrado_en)}`} />}
      <hr />
      <div>Pagos recibidos</div>
      {Object.entries(r.pagos || {}).map(([m, v]) => <R key={m} a={`  ${metodoNombre[m]} (${r.pagos_n?.[m] ?? ''})`} b={pesos(v)} />)}
      <R className="g" a="Total recibido" b={pesos(r.total_pagos)} />
      <R a="  de eso, propinas" b={pesos(r.propinas)} />
      <R a="Descuentos dados" b={pesos(r.descuentos)} />
      <R a="Cuentas cerradas / anuladas" b={`${r.cuentas_cerradas} / ${r.cuentas_anuladas}`} />
      <hr />
      <div>Efectivo</div>
      <R a="  Base" b={pesos(r.base)} />
      <R a="  Ventas en efectivo" b={pesos(r.efectivo_ventas)} />
      <R a="  Entradas" b={pesos(r.entradas)} />
      <R a="  Salidas" b={`-${pesos(r.salidas)}`} />
      <R className="g" a="Esperado" b={pesos(r.efectivo_esperado)} />
      {r.efectivo_contado != null && <>
        <R a="Contado" b={pesos(r.efectivo_contado)} />
        <R className="g" a="Diferencia" b={pesos(r.diferencia)} />
      </>}
      {r.conteo && Object.keys(r.conteo).length > 0 && <>
        <hr />
        <div>Conteo de efectivo</div>
        {Object.entries(r.conteo).filter(([, q]) => Number(q) > 0).sort((a, b) => Number(b[0]) - Number(a[0]))
          .map(([d, q]) => <R key={d} a={`  ${q} x ${pesos(d)}`} b={pesos(Number(d) * Number(q))} />)}
      </>}
      {r.base_siguiente != null && <>
        <hr />
        <R a="Base siguiente caja" b={pesos(r.base_siguiente)} />
        <R className="g" a="Efectivo a retirar" b={pesos((r.efectivo_contado ?? 0) - r.base_siguiente)} />
      </>}
      {(r.movimientos || []).length > 0 && <><hr /><div>Movimientos</div>{r.movimientos.map((m, i) => <R key={i} a={`  ${m.tipo === 'entrada' ? '+' : '-'} ${m.motivo}`} b={pesos(m.monto)} />)}</>}
      {(r.cancelaciones || []).length > 0 && <>
        <hr />
        <div>Cancelaciones sin pagar y anulaciones</div>
        {r.cancelaciones.map((x, i) => (
          <div className="it" key={i}>
            <R a={`${hora(x.creado_en)} ${TIPO_TICKET[x.tipo]}`} b={pesos(x.valor)} />
            <div className="nota">{x.cuenta}{(x.items || []).length ? `: ${x.items.map((it) => `${num(it.cantidad)} ${it.nombre}`).join(', ')}` : ' (vacía)'}</div>
            {x.abonos > 0 && <div className="nota">Abonos devueltos {pesos(x.abonos)}</div>}
            <div className="nota">Motivo: {x.motivo} · {x.por}</div>
          </div>
        ))}
        <R className="g" a="Cancelado sin pagar" b={pesos(r.cancelaciones.filter((x) => x.tipo !== 'comprobante').reduce((a, x) => a + Number(x.valor), 0))} />
      </>}
      {(r.turnos || []).length > 0 && <>
        <hr />
        <div>Turnos de cajeros</div>
        {r.turnos.map((t) => (
          <div className="it" key={t.id}>
            <R a={`${t.cajero} ${hora(t.abierto_en)}–${t.cerrado_en ? hora(t.cerrado_en) : 'abierto'}`} b={pesos(t.total_cobrado)} />
            <div className="nota">Efectivo cobrado {pesos(t.efectivo_cobrado)}{t.efectivo_contado != null ? ` · entregó ${pesos(t.efectivo_contado)} (${t.diferencia === 0 ? 'cuadra' : t.diferencia < 0 ? `falta ${pesos(-t.diferencia)}` : `sobra ${pesos(t.diferencia)}`})` : ''}</div>
          </div>
        ))}
      </>}
      {r.notas && <><hr /><div>Notas: {r.notas}</div></>}
      <hr />
      <div className="c">Firma: ______________________</div>
    </div>
  );
}

/** Entrega de turno de un cajero: lo que cobró, el efectivo que debe haber y lo que contó. */
export function TicketTurno({ t, negocio, papel }) {
  return (
    <div className={`tk ${papel === '58' ? 'p58' : ''}`}>
      <Cabecera negocio={negocio} />
      <hr />
      <div className="c t">{t.cerrado_en ? 'ENTREGA DE TURNO' : 'TURNO EN CURSO'} N° {t.numero}</div>
      <R a="Cajero" b={t.cajero} />
      <R a="Caja" b={`N° ${t.caja}`} />
      <R a="Desde" b={fechaLarga(t.abierto_en)} />
      {t.cerrado_en && <R a="Hasta" b={fechaLarga(t.cerrado_en)} />}
      {t.cerrado_por && t.cerrado_por !== t.cajero && <R a="Cerró" b={t.cerrado_por} />}
      <hr />
      <div>Cobrado en el turno</div>
      {Object.entries(t.pagos || {}).map(([m, v]) => <R key={m} a={`  ${metodoNombre[m]} (${t.pagos_n?.[m] ?? ''})`} b={pesos(v)} />)}
      {Object.keys(t.pagos || {}).length === 0 && <R a="  Sin cobros" b="" />}
      <R className="g" a="Total cobrado" b={pesos(t.total_cobrado)} />
      <R a="Cuentas cerradas" b={t.cuentas_cerradas} />
      {t.propinas > 0 && <R a="Propinas" b={pesos(t.propinas)} />}
      {(t.entradas > 0 || t.salidas > 0) && <><R a="Entradas de efectivo" b={pesos(t.entradas)} /><R a="Salidas de efectivo" b={`-${pesos(t.salidas)}`} /></>}
      {t.precuentas_canceladas > 0 && <R a={`Pre-cuentas canceladas (${t.precuentas_canceladas})`} b={pesos(t.cancelado)} />}
      <hr />
      <div>Efectivo de la caja</div>
      {t.contado_inicial != null && <R a="  Recibió contado" b={pesos(t.contado_inicial)} />}
      <R className="g" a="Debe haber" b={pesos(t.efectivo_esperado)} />
      {t.efectivo_contado != null && <>
        <R a="Entregó" b={pesos(t.efectivo_contado)} />
        <R className="g" a={t.diferencia === 0 ? 'Cuadra' : t.diferencia < 0 ? 'Falta' : 'Sobra'} b={pesos(Math.abs(t.diferencia))} />
      </>}
      {t.conteo && Object.keys(t.conteo).length > 0 && <>
        <hr />
        <div>Conteo</div>
        {Object.entries(t.conteo).filter(([, q]) => Number(q) > 0).sort((a, b) => Number(b[0]) - Number(a[0]))
          .map(([d, q]) => <R key={d} a={`  ${q} x ${pesos(d)}`} b={pesos(Number(d) * Number(q))} />)}
      </>}
      {t.notas && <><hr /><div>Notas: {t.notas}</div></>}
      <hr />
      <div>Entrega: ________________________</div>
      <div>Recibe: _________________________</div>
    </div>
  );
}
