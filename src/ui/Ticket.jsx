import { pesos, fechaLarga, metodoNombre, num, hora } from '../lib/format.js';

const TIPO_TICKET = { precuenta: 'Pre-cuenta cancelada', producto: 'Producto quitado', comprobante: 'Comprobante anulado' };
import { impuestosIncluidos } from '../lib/totales.js';

const R = ({ a, b, className }) => {
  const sub = typeof a === 'string' && a.startsWith('  ');
  return <div className={`r ${className || ''} ${sub ? 'sub' : ''}`}><span>{sub ? a.trimStart() : a}</span><span>{b}</span></div>;
};

function Cabecera({ negocio }) {
  return (
    <>
      <div className="c t">{negocio?.nombre || 'Bahía Pádel'}</div>
      {negocio?.nit && <div className="c">NIT {negocio.nit}</div>}
      {negocio?.direccion && <div className="c">{negocio.direccion}</div>}
      {negocio?.telefono && <div className="c">Tel. {negocio.telefono}</div>}
      <hr />
    </>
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

function Lineas({ items }) {
  return consolidar(items).map((i) => (
    <div className="it" key={i.id}>
      {i.importe_manual != null ? (
        <>
          <div>{i.nombre}</div>
          <R a={`  ${i.nota?.startsWith('Compartido') || i.nota?.includes('Dividido') ? 'parte compartida' : 'valor convenido'}`} b={pesos(i.importe)} />
        </>
      ) : (
        <>
          <div>{num(i.cantidad)} x {i.nombre}</div>
          <R a={`  @ ${pesos(i.precio)}`} b={pesos(i.importe)} />
        </>
      )}
    </div>
  ));
}

/** tipo: 'precuenta' (la cuenta abierta del cliente) o 'comprobante' (cuenta cerrada). */
export function TicketCuenta({ cuenta, negocio, tipo, papel, propinaPct }) {
  const cerrada = tipo === 'comprobante';
  const imp = impuestosIncluidos(cuenta.items, cuenta.descuento);
  const sugerida = Math.round((cuenta.subtotal - cuenta.descuento) * (propinaPct || 0) / 100);
  const cliente = cerrada ? (cuenta.cliente_nombre || cuenta.nombre) : cuenta.nombre;
  const mostrarPropina = !cerrada && cuenta.propina === 0 && sugerida > 0;
  return (
    <div className={`tk ${papel === '58' ? 'p58' : ''}`}>
      <Cabecera negocio={negocio} />
      <div className="c t">{cerrada ? `COMPROBANTE N° ${String(cuenta.numero ?? '').padStart(6, '0')}` : 'PRE-CUENTA'}</div>
      <div className="c">{fechaLarga(cerrada ? cuenta.cerrada_en : undefined)}</div>
      <R a="Cliente" b={cliente} />
      {cuenta.cliente_doc && <R a="CC/NIT" b={cuenta.cliente_doc} />}
      <R a="Atendió" b={(cerrada ? cuenta.cerrada_por : cuenta.abierta_por) || ''} />
      <hr />
      <Lineas items={cuenta.items} />
      <hr />
      <R a="Subtotal" b={pesos(cuenta.subtotal)} />
      {cuenta.descuento > 0 && <R a={`Descuento${cuenta.descuento_motivo ? ` (${cuenta.descuento_motivo})` : ''}`} b={`-${pesos(cuenta.descuento)}`} />}
      {cuenta.propina > 0 && <R a="Propina voluntaria" b={pesos(cuenta.propina)} />}
      <R className="g" a="TOTAL" b={pesos(cuenta.total)} />
      {mostrarPropina && (
        <>
          <R a={`Propina sugerida ${propinaPct}%`} b={pesos(sugerida)} />
          <R a="Total con propina" b={pesos(cuenta.total + sugerida)} />
          <div className="c peq">La propina es voluntaria. Puede aceptarla, rechazarla o cambiar el valor.</div>
        </>
      )}
      {cuenta.pagos.length > 0 && <hr />}
      {cuenta.pagos.map((p) => (
        <div key={p.id}>
          <R a={(cerrada ? '' : 'Abono ') + metodoNombre[p.metodo] + (p.referencia ? ` ${p.referencia}` : '')} b={pesos(p.monto)} />
          {p.metodo === 'efectivo' && p.cambio > 0 && <R a="  Recibido / cambio" b={`${pesos(p.recibido)} / ${pesos(p.cambio)}`} />}
        </div>
      ))}
      {!cerrada && cuenta.pagado > 0 && <R className="g" a="SALDO" b={pesos(cuenta.saldo)} />}
      {imp.length > 0 && (
        <>
          <hr />
          <div>Impuestos incluidos:</div>
          {imp.map((g) => <R key={g.impuesto + g.pct} a={`${g.impuesto} ${num(g.pct)}% s/ ${pesos(g.bruto - g.valor)}`} b={pesos(g.valor)} />)}
        </>
      )}
      {cuenta.fe_numero ? (
        <>
          <hr />
          <R className="g" a="Factura electrónica" b={cuenta.fe_numero} />
          {cuenta.fe_cufe && <div className="cufe">CUFE: {cuenta.fe_cufe}</div>}
        </>
      ) : cuenta.ref_factura && <R a="Factura" b={cuenta.ref_factura} />}
      {cerrada && !cuenta.fe_numero && ['pendiente', 'enviando', 'error', 'rechazada'].includes(cuenta.fe_estado) && (
        <div className="c">Factura electrónica en trámite.</div>
      )}
      <hr />
      <div className="c">
        {!cerrada ? 'Pre-cuenta: no es documento de pago.'
          : cuenta.fe_numero ? 'Soporte de la factura electrónica. La factura oficial llega al correo del cliente o se consulta en Siigo.'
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
      <div className="c t">{r.cerrado_en ? 'CIERRE DE CAJA' : 'CORTE PARCIAL'} N° {r.numero}</div>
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
      {r.notas && <><hr /><div>Notas: {r.notas}</div></>}
      <hr />
      <div className="c">Firma: ______________________</div>
    </div>
  );
}
