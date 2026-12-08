import { useMemo, useState } from 'react';
import { usePos, Modal, Campo } from './comun.jsx';
import { pesos, num, CATEGORIAS_GASTO } from '../lib/format.js';

// Facturas que le emitieron a Bahía, desde el listado de «Documentos recibidos» de la DIAN.
// Se revisan contra lo ya registrado (Siigo, compras y gastos hechos a mano) y solo se guarda lo que se elija.
const CATS = CATEGORIAS_GASTO.filter((c) => c.valor !== 'nomina');
const MEDIOS = [
  { valor: 'transferencia', texto: 'Transferencia' },
  { valor: 'efectivo', texto: 'Efectivo (fuera de la caja)' },
  { valor: 'tarjeta', texto: 'Tarjeta' },
  { valor: 'otro', texto: 'Otro' },
];
const ESTADO = {
  nueva: { t: 'Nueva', c: 'verde' },
  posible: { t: '¿Ya está?', c: 'ambar' },
  registrada: { t: 'Ya registrada', c: '' },
  ignorada: { t: 'No se registra', c: '' },
  nota: { t: 'Nota crédito', c: 'roja' },
  error: { t: 'Con error', c: 'roja' },
};
const ACCIONES = {
  vincular: 'Ya está (no guardar)',
  gasto: 'Registrar gasto',
  compra: 'Registrar compra',
  ignorar: 'No registrar nunca',
  '': 'Dejar para después',
};
const MAX_FILAS = 300;
const fecha = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}` : '');

export default function FacturasDian({ onCerrar, onListo }) {
  const { llamar, avisar } = usePos();
  const [lectura, setLectura] = useState(null);
  const [rev, setRev] = useState(null);
  const [eleccion, setEleccion] = useState({});
  const [opc, setOpc] = useState({ medio: 'transferencia', porPagar: false });
  const [ver, setVer] = useState('pendientes');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [mods, setMods] = useState(null);

  const leer = async (file) => {
    setError(''); setLectura(null); setRev(null); setEleccion({});
    if (!file) return;
    setOcupado(true);
    try {
      const [h, d] = await Promise.all([import('../lib/hoja.js'), import('../lib/dian.js')]);
      setMods(d);
      const l = d.leerListadoDian(await h.leerHoja(file));
      if (!l.docs.length) throw new Error('Ese archivo no trae facturas recibidas por Bahía. ¿Lo descargaste de «Recibidos»?');
      if (l.docs.length > 3000) throw new Error(`Son ${num(l.docs.length)} documentos: descarga el listado de la DIAN por meses (máximo 3.000).`);
      const r = await llamar('bpos_dian_revisar', { p_docs: l.docs.map(d.paraServidor) }, { silencioso: true });
      const el = {};
      l.docs.forEach((doc, i) => {
        const x = r.docs[i];
        const categoria = x.categoria || d.categoriaSugerida(doc.nombre);
        if (x.estado === 'nueva') el[doc.cufe] = { accion: x.destino || 'gasto', categoria };
        else if (x.estado === 'posible') el[doc.cufe] = { accion: 'vincular', categoria };
        // Ya estaba con el mismo número: se deja vinculada para reconocerla al instante la próxima vez.
        else if (x.estado === 'registrada' && x.coincide) el[doc.cufe] = { accion: 'vincular', auto: true };
      });
      setLectura({ nombre: file.name, ...l });
      setRev(r.docs);
      setEleccion(el);
    } catch (e) { setError(e.message); } finally { setOcupado(false); }
  };

  const filas = useMemo(() => (lectura && rev ? lectura.docs.map((doc, i) => ({ doc, r: rev[i] })) : []), [lectura, rev]);
  const cuenta = useMemo(() => {
    const c = {};
    for (const { doc, r } of filas) {
      c[r.estado] = c[r.estado] || { n: 0, v: 0 };
      c[r.estado].n += 1; c[r.estado].v += doc.total;
    }
    return c;
  }, [filas]);
  const elegidas = filas.filter(({ doc }) => eleccion[doc.cufe]?.accion);
  const suma = (accion) => elegidas.filter(({ doc }) => eleccion[doc.cufe].accion === accion);
  const gastos = suma('gasto');
  const compras = suma('compra');
  const vincular = suma('vincular').filter(({ doc }) => !eleccion[doc.cufe].auto);
  const ignorar = suma('ignorar');
  const valor = [...gastos, ...compras].reduce((a, { doc }) => a + doc.total, 0);
  const visibles = filas.filter(({ r }) => ver === 'todas' || r.estado === 'nueva' || r.estado === 'posible');

  const poner = (cufe, cambio) => setEleccion((e) => ({ ...e, [cufe]: { ...e[cufe], ...cambio, auto: false } }));

  const registrar = async () => {
    const docs = elegidas.map(({ doc, r }) => {
      const e = eleccion[doc.cufe];
      return { ...mods.paraServidor(doc), accion: e.accion, categoria: e.accion === 'gasto' ? e.categoria : null,
        ids: e.accion === 'vincular' ? r.coincide?.ids || [] : undefined };
    });
    setOcupado(true);
    try {
      const r = await llamar('bpos_dian_registrar', { p_docs: docs, p_medio: opc.medio, p_por_pagar: opc.porPagar });
      const partes = [];
      if (r.gastos) partes.push(`${r.gastos} gasto${r.gastos === 1 ? '' : 's'}`);
      if (r.compras) partes.push(`${r.compras} compra${r.compras === 1 ? '' : 's'}`);
      avisar(`${partes.length ? `Registradas ${partes.join(' y ')} por ${pesos(r.valor)}` : 'Listo'}`
        + `${r.vinculadas + r.ya_estaban ? ` · ${r.vinculadas + r.ya_estaban} ya estaban y no se repitieron` : ''}`
        + `${r.ignoradas ? ` · ${r.ignoradas} no se registran` : ''}.`);
      await onListo?.();
      onCerrar();
    } catch { setOcupado(false); }
  };

  const nRegistrar = gastos.length + compras.length;
  const boton = nRegistrar
    ? `Registrar ${nRegistrar} factura${nRegistrar === 1 ? '' : 's'} · ${pesos(valor)}`
    : elegidas.length ? 'Guardar' : null;

  return (
    <Modal titulo="Facturas recibidas en la DIAN" ancho onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      {boton && <button className="btn primario" disabled={ocupado} onClick={registrar}>{boton}</button>}
    </>}>
      <details open={!lectura}>
        <summary className="peq"><b>Cómo bajar el listado de la DIAN</b></summary>
        <ol className="peq" style={{ margin: '6px 0 0', paddingLeft: 20, display: 'grid', gap: 4 }}>
          <li>Entra a <a href="https://catalogo-vpfe.dian.gov.co/User/Login" target="_blank" rel="noreferrer">catalogo-vpfe.dian.gov.co</a>,
            pestaña «Empresa», como representante legal (documento del representante y NIT 902005901).</li>
          <li>La DIAN manda un enlace al correo del RUT. Ábrelo: dura 60 minutos y sirve una sola vez.</li>
          <li>En los documentos <b>recibidos</b> (o «Descarga de listados»), elige las fechas y exporta a Excel.</li>
          <li>Sube ese Excel aquí. Nada se guarda hasta que pulses «Registrar».</li>
        </ol>
      </details>
      <label className="btn" style={{ alignSelf: 'flex-start' }}>
        {ocupado && !lectura ? 'Revisando…' : lectura ? 'Cambiar archivo' : 'Elegir el Excel de la DIAN'}
        <input type="file" hidden disabled={ocupado} accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={(e) => { leer(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {error && <div className="aviso-leida" role="alert"><b>{error}</b></div>}

      {lectura && rev && (
        <>
          <p className="peq" style={{ margin: 0 }}>
            <b>{lectura.nombre}</b>: {num(lectura.docs.length)} documento{lectura.docs.length === 1 ? '' : 's'} recibido{lectura.docs.length === 1 ? '' : 's'}
            {lectura.omitidos.emitidos ? ` · ${num(lectura.omitidos.emitidos)} emitidos por Bahía (no van)` : ''}
            {lectura.omitidos.otros_tipos ? ` · ${num(lectura.omitidos.otros_tipos)} de nómina, soporte o eventos (no van)` : ''}
            {lectura.omitidos.rechazados ? ` · ${num(lectura.omitidos.rechazados)} rechazados` : ''}
            {lectura.omitidos.repetidos ? ` · ${num(lectura.omitidos.repetidos)} repetidos` : ''}
            {lectura.omitidos.sin_datos ? ` · ${num(lectura.omitidos.sin_datos)} sin CUFE o fecha` : ''}.
          </p>
          <div className="kpis">
            {['nueva', 'posible', 'registrada', 'ignorada', 'nota'].filter((k) => cuenta[k]).map((k) => (
              <div className="tarjeta" key={k}>
                <span>{{ nueva: 'Nuevas', posible: 'Por confirmar', registrada: 'Ya registradas', ignorada: 'No se registran', nota: 'Notas crédito' }[k]}</span>
                <b>{num(cuenta[k].n)}</b><span className="peq">{pesos(cuenta[k].v)}</span>
              </div>
            ))}
          </div>
          {cuenta.posible && (
            <p className="peq suave" style={{ margin: 0 }}>
              «Por confirmar»: hay algo registrado del mismo proveedor y valor (o del mismo valor y fecha). Quedan como «Ya está (no guardar)»;
              cámbialas si son otra factura.
            </p>
          )}
          {(gastos.length > 0 || compras.length > 0) && (
            <div className="rejilla2">
              <Campo etiqueta="¿Cómo se pagaron?">
                <select value={opc.medio} onChange={(e) => setOpc((o) => ({ ...o, medio: e.target.value }))}>
                  {MEDIOS.map((m) => <option key={m.valor} value={m.valor}>{m.texto}</option>)}
                </select>
              </Campo>
              {compras.length > 0 && (
                <label className="fila peq" style={{ alignSelf: 'end', minHeight: 44, flexWrap: 'nowrap' }}>
                  <input type="checkbox" checked={opc.porPagar} onChange={(e) => setOpc((o) => ({ ...o, porPagar: e.target.checked }))} />
                  Las compras quedan por pagar (los gastos van como pagados)
                </label>
              )}
            </div>
          )}
          <div className="chips">
            <button type="button" className="chip" aria-pressed={ver === 'pendientes'} onClick={() => setVer('pendientes')}>
              Por decidir ({num((cuenta.nueva?.n || 0) + (cuenta.posible?.n || 0))})
            </button>
            <button type="button" className="chip" aria-pressed={ver === 'todas'} onClick={() => setVer('todas')}>Todas ({num(filas.length)})</button>
          </div>
          {visibles.length === 0 ? (
            <div className="vacio">No hay facturas nuevas: todo lo de este listado ya está registrado.</div>
          ) : (
            <div className="tabla-wrap"><table className="apilar">
              <thead><tr><th>Fecha</th><th>Proveedor</th><th>Factura</th><th className="n">Valor</th><th>Estado</th><th>Qué hacer</th></tr></thead>
              <tbody>{visibles.slice(0, MAX_FILAS).map(({ doc, r }) => {
                const e = eleccion[doc.cufe] || {};
                const decidible = r.estado === 'nueva' || r.estado === 'posible';
                const opciones = r.coincide ? ['vincular', 'gasto', 'compra', 'ignorar', ''] : ['gasto', 'compra', 'ignorar', ''];
                return (
                  <tr key={doc.cufe}>
                    <td data-l="Fecha">{fecha(doc.fecha)}</td>
                    <td data-l="Proveedor">{doc.nombre || '—'}<div className="peq suave">NIT {doc.nit || '—'}</div></td>
                    <td data-l="Factura">{doc.numero || '—'}<div className="peq suave">{doc.tipo_texto}</div></td>
                    <td className="n" data-l="Valor"><b>{pesos(doc.total)}</b>{doc.iva ? <div className="peq suave">IVA {pesos(doc.iva)}</div> : null}</td>
                    <td data-l="Estado">
                      <span className={`etiqueta ${ESTADO[r.estado]?.c || ''}`}>{ESTADO[r.estado]?.t || r.estado}</span>
                      {r.motivo ? <div className="peq suave">{r.motivo}</div> : null}
                      {r.coincide ? (
                        <div className="peq">{r.coincide.etiqueta} · {fecha(r.coincide.fecha)} · {pesos(r.coincide.total)}</div>
                      ) : null}
                    </td>
                    <td data-l="Qué hacer">
                      {decidible ? (
                        <div style={{ display: 'grid', gap: 6, minWidth: 190 }}>
                          <select value={e.accion || ''} onChange={(ev) => poner(doc.cufe, { accion: ev.target.value })} aria-label="Qué hacer con la factura">
                            {opciones.map((a) => <option key={a} value={a}>{ACCIONES[a]}</option>)}
                          </select>
                          {e.accion === 'gasto' && (
                            <select value={e.categoria || 'otros'} onChange={(ev) => poner(doc.cufe, { categoria: ev.target.value })} aria-label="Categoría del gasto">
                              {CATS.map((c) => <option key={c.valor} value={c.valor}>{c.texto}</option>)}
                            </select>
                          )}
                        </div>
                      ) : <span className="peq suave">—</span>}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          )}
          {visibles.length > MAX_FILAS && (
            <p className="peq suave" style={{ margin: 0 }}>Se ven las primeras {MAX_FILAS} de {num(visibles.length)}; las demás se guardan igual con lo sugerido.</p>
          )}
          {elegidas.length > 0 && (
            <p className="peq" style={{ margin: 0 }}>
              Al guardar: {[
                gastos.length && `${gastos.length} gasto${gastos.length === 1 ? '' : 's'}`,
                compras.length && `${compras.length} compra${compras.length === 1 ? '' : 's'}${opc.porPagar ? ' por pagar' : ''}`,
                vincular.length && `${vincular.length} se marcan como ya registradas`,
                ignorar.length && `${ignorar.length} no se registran nunca`,
              ].filter(Boolean).join(' · ') || 'las ya registradas quedan marcadas para reconocerlas al instante'}. Nada sale de la caja ni mueve inventario.
            </p>
          )}
        </>
      )}
    </Modal>
  );
}
