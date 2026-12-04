import { useCallback, useEffect, useState } from 'react';
import { usePos, Campo, Seg } from './comun.jsx';
import { pesos, num, diaJornada, metodoNombre, areaNombre, fechaHora } from '../lib/format.js';
import { escribirCsv, descargar } from '../lib/csv.js';
import { TIPO_CANCEL } from './Caja.jsx';

function rango(preset, corte) {
  const hoy = diaJornada(corte);
  if (preset === 'hoy') return [hoy, hoy];
  if (preset === 'ayer') return [diaJornada(corte, -1), diaJornada(corte, -1)];
  if (preset === '7') return [diaJornada(corte, -6), hoy];
  if (preset === 'mes') return [`${hoy.slice(0, 8)}01`, hoy];
  return null;
}

function Barras({ filas, etiqueta, valor = 'total', extra }) {
  const max = Math.max(1, ...filas.map((f) => Number(f[valor]) || 0));
  if (!filas.length) return <div className="vacio peq">Sin datos.</div>;
  return (
    <div className="barras">
      {filas.map((f, i) => (
        <div className="b" key={i}>
          <span className="peq" title={etiqueta(f)} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{etiqueta(f)}</span>
          <div className="riel"><i style={{ width: `${(Number(f[valor]) / max) * 100}%` }} /></div>
          <b className="num peq">{pesos(f[valor])}{extra ? <span className="suave"> · {extra(f)}</span> : null}</b>
        </div>
      ))}
    </div>
  );
}

export default function Reportes() {
  const { llamar, avisar, config } = usePos();
  const corte = config.jornada_corte || '06:00';
  const [preset, setPreset] = useState('hoy');
  const [desde, setDesde] = useState(() => diaJornada(corte));
  const [hasta, setHasta] = useState(() => diaJornada(corte));
  const [turnos, setTurnos] = useState([]);
  const [turno, setTurno] = useState('');
  const [r, setR] = useState(null);
  const [canc, setCanc] = useState([]);

  useEffect(() => { llamar('bpos_turnos', { p_limite: 40 }, { silencioso: true }).then((t) => { setTurnos(t); if (t[0]) setTurno((x) => x || t[0].id); }).catch(() => {}); }, [llamar]);
  const filtro = preset === 'caja' ? (turno ? { p_turno: turno } : null) : { p_desde: desde, p_hasta: hasta };
  const clave = JSON.stringify(filtro);
  useEffect(() => {
    if (!filtro) return;
    llamar('bpos_reporte', filtro).then(setR).catch(() => {});
    llamar('bpos_cancelaciones', filtro, { silencioso: true }).then(setCanc).catch(() => setCanc([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [llamar, clave]);

  const elegir = (p) => { setPreset(p); const x = rango(p, corte); if (x) { setDesde(x[0]); setHasta(x[1]); } };
  const exportar = async () => {
    const filas = await llamar('bpos_ventas_detalle', filtro);
    if (!filas.length) return avisar('No hay ventas en ese periodo.');
    const nombre = preset === 'caja' ? `caja-${turnos.find((t) => t.id === turno)?.numero}` : `${desde}_${hasta}`;
    descargar(`ventas-bahia-${nombre}.csv`, escribirCsv(filas, [
      { titulo: 'fecha', valor: 'fecha' }, { titulo: 'jornada', valor: 'jornada' }, { titulo: 'comprobante', valor: 'comprobante' },
      { titulo: 'cliente', valor: 'cliente' }, { titulo: 'documento', valor: 'cliente_doc' },
      { titulo: 'factura_siigo', valor: 'ref_factura' }, { titulo: 'codigo', valor: 'codigo' }, { titulo: 'producto', valor: 'producto' },
      { titulo: 'categoria', valor: 'categoria' }, { titulo: 'area', valor: 'area' }, { titulo: 'cantidad', valor: 'cantidad' },
      { titulo: 'precio', valor: 'precio' }, { titulo: 'importe', valor: 'importe' }, { titulo: 'impuesto', valor: 'impuesto' },
      { titulo: 'impuesto_pct', valor: 'impuesto_pct' },
    ]));
  };

  const exportarCancelaciones = () => {
    if (!canc.length) return avisar('No hay cancelaciones en ese periodo.');
    const nombre = preset === 'caja' ? `caja-${turnos.find((t) => t.id === turno)?.numero}` : `${desde}_${hasta}`;
    descargar(`cancelaciones-bahia-${nombre}.csv`, escribirCsv(canc, [
      { titulo: 'fecha', valor: (x) => fechaHora(x.creado_en) }, { titulo: 'caja', valor: 'caja' },
      { titulo: 'tipo', valor: (x) => TIPO_CANCEL[x.tipo] }, { titulo: 'cuenta', valor: 'cuenta' },
      { titulo: 'productos', valor: (x) => (x.items || []).map((i) => `${num(i.cantidad)} ${i.nombre}`).join(', ') },
      { titulo: 'valor', valor: 'valor' }, { titulo: 'abonos_devueltos', valor: 'abonos' },
      { titulo: 'usuario', valor: 'por' }, { titulo: 'motivo', valor: 'motivo' },
    ]));
  };

  const totalAreas = r ? r.por_area.reduce((a, x) => a + Number(x.total), 0) : 0;
  const maxHora = r ? Math.max(1, ...r.por_hora.map((h) => Number(h.total))) : 1;
  const horas = r ? Array.from({ length: 24 }, (_, h) => Number(r.por_hora.find((x) => x.hora === h)?.total || 0)) : [];

  return (
    <div className="pagina">
      <div className="fila entre">
        <h2>Reportes de ventas</h2>
        <button className="btn" onClick={() => exportar().catch(() => {})}>Exportar detalle CSV</button>
      </div>
      <div className="fila">
        <Seg etiqueta="Periodo" valor={preset} onCambio={elegir} opciones={[
          { valor: 'hoy', texto: 'Hoy' }, { valor: 'ayer', texto: 'Ayer' }, { valor: '7', texto: '7 días' }, { valor: 'mes', texto: 'Este mes' },
          { valor: 'caja', texto: 'Por caja' }, { valor: 'otro', texto: 'Fechas' },
        ]} />
        {preset === 'otro' && <>
          <Campo etiqueta="Desde"><input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></Campo>
          <Campo etiqueta="Hasta"><input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></Campo>
        </>}
        {preset === 'caja' && (
          <Campo etiqueta="Caja">
            <select value={turno} onChange={(e) => setTurno(e.target.value)} style={{ minWidth: 280 }}>
              {turnos.map((t) => <option key={t.id} value={t.id}>Caja {t.numero} · {fechaHora(t.abierto_en)} → {t.cerrado_en ? fechaHora(t.cerrado_en) : 'abierta'}</option>)}
            </select>
          </Campo>
        )}
      </div>
      <p className="peq suave" style={{ margin: 0 }}>
        {preset === 'caja' ? 'Todo lo cobrado en esa caja, aunque haya pasado la medianoche.' : `Cada día va de ${corte} a ${corte}: lo que se vende de madrugada cuenta para el día anterior.`}
      </p>
      {!r ? <div className="vacio">Cargando…</div> : (
        <>
          <div className="kpis">
            <div className="tarjeta"><span>Ventas netas</span><b>{pesos(r.ventas_netas)}</b><span className="peq">sin propinas, con impuestos</span></div>
            <div className="tarjeta"><span>Cuentas cerradas</span><b>{r.cuentas}</b><span className="peq">ticket promedio {pesos(r.cuentas ? r.ventas_netas / r.cuentas : 0)}</span></div>
            <div className="tarjeta"><span>Propinas</span><b>{pesos(r.propinas)}</b></div>
            <div className="tarjeta"><span>Descuentos</span><b>{pesos(r.descuentos)}</b></div>
          </div>
          <div className="rejilla2">
            <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
              <h3>Por área</h3>
              <Barras filas={r.por_area} etiqueta={(f) => areaNombre[f.area] || f.area} extra={(f) => `${Math.round((Number(f.total) / Math.max(totalAreas, 1)) * 100)}%`} />
            </section>
            <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
              <h3>Por medio de pago</h3>
              <Barras filas={Object.entries(r.por_metodo).map(([m, t]) => ({ m, total: t })).sort((a, b) => b.total - a.total)} etiqueta={(f) => metodoNombre[f.m]} />
              <p className="peq suave" style={{ margin: 0 }}>Incluye propinas.</p>
            </section>
          </div>
          <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
            <h3>Productos más vendidos</h3>
            <Barras filas={r.top_productos} etiqueta={(f) => f.producto} extra={(f) => `${num(f.unidades)} u.`} />
          </section>
          <div className="rejilla2">
            <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
              <h3>Por categoría</h3>
              <Barras filas={r.por_categoria} etiqueta={(f) => f.categoria} extra={(f) => `${num(f.unidades)} u.`} />
            </section>
            <section className="tarjeta" style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
              <h3>Ventas por hora</h3>
              <div className="horas" role="img" aria-label="Ventas por hora del día">
                {horas.map((v, h) => <div key={h} title={`${h}:00 · ${pesos(v)}`} style={{ height: `${(v / maxHora) * 100}%`, opacity: v ? 1 : 0.25 }} />)}
              </div>
              <div className="horas-eje">{horas.map((_, h) => <span key={h}>{h % 3 === 0 ? h : ''}</span>)}</div>
            </section>
          </div>
          <div className="rejilla2">
            <section className="tarjeta">
              <h3 style={{ marginBottom: 8 }}>Impuestos incluidos</h3>
              <table className="apilar">
                <thead><tr><th>Impuesto</th><th className="n">Ventas</th><th className="n">Base</th><th className="n">Impuesto</th></tr></thead>
                <tbody>{r.impuestos.map((i, k) => (
                  <tr key={k}><td data-l="Impuesto">{i.impuesto === 'EXENTO' ? 'Sin impuesto' : `${i.impuesto} ${num(i.impuesto_pct)}%`}</td><td className="n" data-l="Ventas">{pesos(i.bruto)}</td><td className="n" data-l="Base">{pesos(i.bruto - i.valor)}</td><td className="n" data-l="Impuesto">{pesos(i.valor)}</td></tr>
                ))}</tbody>
              </table>
              <p className="peq suave">Calculado sobre el precio antes de descuentos. Es una guía para cuadrar con Siigo, no reemplaza la contabilidad.</p>
            </section>
            <section className="tarjeta">
              <h3 style={{ marginBottom: 8 }}>Control</h3>
              <table className="apilar"><tbody>
                <tr><td>Pre-cuentas canceladas sin pagar</td><td className="n">{r.cancelaciones?.precuenta.n ?? 0} · {pesos(r.cancelaciones?.precuenta.valor ?? 0)}</td></tr>
                <tr><td>Productos quitados con motivo</td><td className="n">{r.cancelaciones?.producto.n ?? 0} · {pesos(r.cancelaciones?.producto.valor ?? 0)}</td></tr>
                <tr><td className="suave">Líneas quitadas en total (con correcciones al digitar)</td><td className="n suave">{r.items_anulados.n} · {pesos(r.items_anulados.total)}</td></tr>
                <tr><td>Valores bajados a mano</td><td className="n">{r.valores_bajados?.n ?? 0} · {pesos(r.valores_bajados?.total ?? 0)}</td></tr>
                <tr><td>Comprobantes anulados</td><td className="n">{r.cancelaciones?.comprobante.n ?? 0} · {pesos(r.cancelaciones?.comprobante.valor ?? 0)}</td></tr>
                <tr><td>Descuentos dados</td><td className="n">{pesos(r.descuentos)}</td></tr>
              </tbody></table>
            </section>
          </div>
          <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
            <div className="fila entre">
              <h3>Historial de cancelaciones</h3>
              <button className="btn chico" disabled={!canc.length} onClick={exportarCancelaciones}>Exportar CSV</button>
            </div>
            {canc.length === 0 ? <div className="vacio peq">Nada cancelado ni anulado en este periodo.</div> : (
              <div className="tabla-wrap"><table className="apilar">
                <thead><tr><th>Fecha</th><th>Caja</th><th>Qué</th><th>Cuenta</th><th>Detalle</th><th>Por</th><th>Motivo</th><th className="n">Valor</th></tr></thead>
                <tbody>{canc.map((x) => (
                  <tr key={x.id}>
                    <td data-l="Fecha">{fechaHora(x.creado_en)}</td>
                    <td data-l="Caja">{x.caja ?? '—'}</td>
                    <td data-l="Qué"><span className={`etiqueta ${x.tipo === 'producto' ? 'ambar' : 'roja'}`}>{TIPO_CANCEL[x.tipo]}</span></td>
                    <td data-l="Cuenta">{x.cuenta}</td>
                    <td data-l="Detalle" className="peq">{(x.items || []).map((i) => `${num(i.cantidad)} ${i.nombre}`).join(', ') || 'Vacía'}</td>
                    <td data-l="Por">{x.por}</td>
                    <td data-l="Motivo" className="cancel-motivo">{x.motivo}</td>
                    <td className="n" data-l="Valor">{pesos(x.valor)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
          {r.por_dia.length > 1 && (
            <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
              <h3>Por día</h3>
              <Barras filas={r.por_dia.map((d) => ({ ...d, total: d.ventas }))} etiqueta={(f) => f.dia} extra={(f) => `${f.cuentas} cuentas`} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
