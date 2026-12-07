import { useEffect, useMemo, useState } from 'react';
import { usePos, Campo, Seg } from './comun.jsx';
import { pesos, TZ } from '../lib/format.js';
import { escribirCsv, descargar } from '../lib/csv.js';

/* ------------------------------------------------------------------ */
/* Histórico de Siigo POS: las facturas de antes de la app nueva,      */
/* importadas de los Excel «Ventas e ingresos» de Siigo. Siigo no      */
/* exporta los productos de cada factura: hay totales, medios de pago, */
/* turnos, vendedores y clientes.                                      */
/* ------------------------------------------------------------------ */

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MEDIOS = [
  { k: 'efectivo', t: 'Efectivo' }, { k: 'tarjetas', t: 'Tarjetas' }, { k: 'pagos_linea', t: 'Pagos en línea' },
  { k: 'otros', t: 'Otros' }, { k: 'credito', t: 'Crédito' },
];
const POR_ENVIO = 1000;

const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const iso = (d) => d.toISOString().slice(0, 10);
function rango(preset) {
  const h = hoy();
  const [y, m] = h.split('-').map(Number);
  if (preset === 'mes') return [`${h.slice(0, 8)}01`, h];
  if (preset === 'pasado') return [iso(new Date(Date.UTC(y, m - 2, 1))), iso(new Date(Date.UTC(y, m - 1, 0)))];
  if (preset === 'anio') return [`${y}-01-01`, h];
  return null;
}
// Fechas cortas de Bogotá: «6 dic 2026» y «6 dic 2026 22:11».
const FP = new Intl.DateTimeFormat('es-CO', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const partes = (t) => Object.fromEntries(FP.formatToParts(new Date(t)).map((p) => [p.type, p.value]));
const fecha = (t) => { if (!t) return ''; const p = partes(t); return `${p.day} ${p.month.replace(/\./g, '')} ${p.year}`; };
const fechaHora = (t) => { if (!t) return ''; const p = partes(t); return `${fecha(t)} ${p.hour}:${p.minute}`; };
const dia = (d) => (d ? fecha(`${d}T12:00:00-05:00`) : '');
const hora = (t) => (t ? (({ hour, minute }) => `${hour}:${minute}`)(partes(t)) : '');
const mes = (d) => `${MESES[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
/** Fecha y hora de Bogotá para Excel: 2026-12-06 22:11. */
const fechaExcel = (t) => (t ? new Date(t).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16) : '');
const dec = (n) => String(Math.round((Number(n) || 0) * 100) / 100).replace('.', ',');
const n = (x) => new Intl.NumberFormat('es-CO').format(x || 0);
/** Pesos con centavos solo si los hay (Siigo los usa en algunas facturas). */
const pesosC = (v) => {
  const x = Number(v) || 0;
  return Number.isInteger(Math.round(x * 100) / 100) ? pesos(x)
    : new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x).replace(/\s/g, ' ');
};
const mediosDe = (f) => MEDIOS.filter((m) => Number(f[m.k])).map((m) => m.t).join(' + ') || '—';

export default function HistoricoSiigo() {
  const { llamar } = usePos();
  const [vista, setVista] = useState('resumen');
  const [preset, setPreset] = useState('todo');
  const [desde, setDesde] = useState(() => rango('anio')[0]);
  const [hasta, setHasta] = useState(hoy);
  const [r, setR] = useState(null);
  const [version, setVersion] = useState(0);
  const [turno, setTurno] = useState(null);

  const args = preset === 'todo' ? {} : { p_desde: desde, p_hasta: hasta };
  const clave = JSON.stringify(args);
  useEffect(() => {
    setR(null);
    llamar('bpos_siigo_reporte', args).then(setR).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [llamar, clave, version]);
  const elegir = (p) => { setPreset(p); const x = rango(p); if (x) { setDesde(x[0]); setHasta(x[1]); } };
  const verTurno = (t) => { setTurno(t); setVista('facturas'); };
  const sufijo = preset === 'todo' ? 'todo' : `${desde}_${hasta}`;

  return (
    <div className="incrustado" style={{ display: 'grid', gap: 12 }}>
      <div className="fila entre">
        <h3>Histórico Siigo</h3>
        <Seg etiqueta="Vista" valor={vista} onCambio={(v) => { setVista(v); if (v !== 'facturas') setTurno(null); }} opciones={[
          { valor: 'resumen', texto: 'Resumen' }, { valor: 'dias', texto: 'Por día' }, { valor: 'turnos', texto: 'Por turno' },
          { valor: 'facturas', texto: 'Facturas' }, { valor: 'importar', texto: 'Importar' },
        ]} />
      </div>
      {vista !== 'importar' && (
        <div className="fila">
          <Seg etiqueta="Periodo" valor={preset} onCambio={elegir} opciones={[
            { valor: 'todo', texto: 'Todo' }, { valor: 'mes', texto: 'Este mes' }, { valor: 'pasado', texto: 'Mes pasado' },
            { valor: 'anio', texto: 'Este año' }, { valor: 'otro', texto: 'Fechas' },
          ]} />
          {preset === 'otro' && <>
            <Campo etiqueta="Desde"><input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></Campo>
            <Campo etiqueta="Hasta"><input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></Campo>
          </>}
        </div>
      )}
      {r?.hay_datos && vista !== 'importar' && (
        <p className="peq suave" style={{ margin: 0 }}>
          Guardadas: {n(r.total_facturas)} facturas de Siigo, del {fecha(r.primera)} al {fecha(r.ultima)} (última importación: {fechaHora(r.importado_en)}).
          Siigo no exporta los productos de cada factura: aquí están los totales, medios de pago, turnos, vendedores y clientes.
        </p>
      )}
      {vista === 'importar' ? <Importar ultima={r?.ultima} onListo={() => setVersion((v) => v + 1)} />
        : !r ? <div className="vacio">Cargando…</div>
        : !r.hay_datos ? (
          <div className="vacio">
            Todavía no hay facturas de Siigo.{' '}
            <button className="btn chico" onClick={() => setVista('importar')}>Importar desde Siigo</button>
          </div>
        )
        : preset === 'otro' && !(desde && hasta && desde <= hasta) ? <div className="vacio">Revisa las fechas.</div>
        : vista === 'resumen' ? <Resumen r={r} sufijo={sufijo} />
        : vista === 'dias' ? <PorDia r={r} sufijo={sufijo} />
        : vista === 'turnos' ? <PorTurno r={r} sufijo={sufijo} onVer={verTurno} />
        : <Facturas args={args} turno={turno} onQuitarTurno={() => setTurno(null)} sufijo={sufijo} />}
    </div>
  );
}

function MediosTabla({ r }) {
  return (
    <table><tbody>
      {MEDIOS.filter((m) => Number(r[m.k])).map((m) => <tr key={m.k}><td>{m.t}</td><td className="n">{pesosC(r[m.k])}</td></tr>)}
      {Number(r.devoluciones) > 0 && <tr><td>Devoluciones</td><td className="n">{pesosC(r.devoluciones)}</td></tr>}
      <tr><td><b>Total</b></td><td className="n"><b>{pesosC(r.total)}</b></td></tr>
    </tbody></table>
  );
}

const colsMedios = () => [
  ...MEDIOS.map((m) => ({ titulo: m.k === 'pagos_linea' ? 'pagos_en_linea' : m.k, valor: (x) => dec(x[m.k]) })),
  { titulo: 'total', valor: (x) => dec(x.total) },
];

function Resumen({ r, sufijo }) {
  const avisos = r.por_tipo.filter((t) => t.estado !== 'Aprobado' || t.tipo !== 'Factura de venta');
  return (
    <>
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <div className="tarjeta"><span>Ventas en Siigo</span><b>{pesos(r.total)}</b><span className="peq">{n(r.facturas)} documentos</span></div>
        <div className="tarjeta"><span>Ticket promedio</span><b>{pesos(r.facturas ? r.total / r.facturas : 0)}</b></div>
        <div className="tarjeta"><span>Turnos con ventas</span><b>{n(r.turnos)}</b><span className="peq">{r.desde ? `${fecha(r.desde)} – ${fecha(r.hasta)}` : 'sin ventas en el periodo'}</span></div>
        <div className="tarjeta"><span>Venta promedio por turno</span><b>{pesos(r.turnos ? r.total / r.turnos : 0)}</b></div>
      </div>
      {r.con_contable > 0 && (
        <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <div className="tarjeta"><span>Propinas (dentro del total)</span><b>{pesos(r.propinas)}</b></div>
          <div className="tarjeta"><span>Impuestos</span><b>{pesos(Number(r.inc) + Number(r.iva))}</b><span className="peq">INC {pesos(r.inc)}{Number(r.iva) ? ` · IVA ${pesos(r.iva)}` : ''}</span></div>
          <div className="tarjeta"><span>Ventas sin propina ni impuestos</span><b>{pesos(r.sin_impuestos)}</b>
            <span className="peq">es la cifra de «Ventas» de Siigo Nube</span></div>
          {r.con_contable < r.facturas && <div className="tarjeta"><span>Sin datos contables</span><b>{n(r.facturas - r.con_contable)}</b><span className="peq">facturas sin el libro auxiliar</span></div>}
        </div>
      )}
      <div className="rejilla2">
        <section className="tarjeta">
          <h3 style={{ marginBottom: 10 }}>Por medio de pago</h3>
          <MediosTabla r={r} />
          {avisos.length > 0 && (
            <p className="peq suave" style={{ marginBottom: 0 }}>
              Incluye, como en Siigo: {avisos.map((t) => `${t.tipo} en estado «${t.estado}»: ${n(t.facturas)} por ${pesosC(t.total)}`).join(' · ')}.
            </p>
          )}
        </section>
        <section className="tarjeta">
          <div className="fila entre" style={{ marginBottom: 10 }}>
            <h3>Por vendedor</h3>
          </div>
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>Vendedor</th><th className="n">Facturas</th><th className="n">Turnos</th><th className="n">Total</th></tr></thead>
            <tbody>{r.por_vendedor.map((v) => (
              <tr key={v.vendedor}>
                <td data-l="Vendedor">{v.vendedor}<div className="peq suave">{fecha(v.desde)} – {fecha(v.hasta)}</div></td>
                <td className="n" data-l="Facturas">{n(v.facturas)}</td><td className="n" data-l="Turnos">{n(v.turnos)}</td>
                <td className="n" data-l="Total"><b>{pesos(v.total)}</b></td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      </div>
      {r.por_mes.length > 0 && (
        <section className="tarjeta">
          <div className="fila entre" style={{ marginBottom: 10 }}>
            <h3>Mes a mes</h3>
            <button className="btn chico" onClick={() => descargar(`siigo-mes-a-mes-${sufijo}.csv`, escribirCsv(r.por_mes, [
              { titulo: 'mes', valor: (x) => x.mes.slice(0, 7) }, { titulo: 'facturas', valor: 'facturas' }, { titulo: 'turnos', valor: 'turnos' }, ...colsMedios(),
            ]))}>Descargar (Excel)</button>
          </div>
          <TablaMedios filas={r.por_mes} clave="mes" titulo="Mes" etiqueta={(x) => mes(x.mes)}
            extra={r.con_contable > 0 ? {
              cabeza: <th className="n" title="Total sin propinas ni impuestos: la cifra de «Ventas» de Siigo Nube">Sin impuestos ni propina</th>,
              celda: (f) => <td className="n" data-l="Sin impuestos ni propina">{f.sin_impuestos != null ? pesos(f.sin_impuestos) : <span className="suave">—</span>}</td>,
            } : undefined} />
          {r.con_contable > 0 && <p className="peq suave" style={{ marginBottom: 0 }}>«Sin impuestos ni propina» es lo que Siigo Nube muestra como «Ventas» (Inicio → Indicadores). El total trae impuestos y propinas.</p>}
        </section>
      )}
    </>
  );
}

function TablaMedios({ filas, clave, titulo, etiqueta, extra, onFila }) {
  const usados = MEDIOS.filter((m) => filas.some((f) => Number(f[m.k])));
  return (
    <div className="tabla-wrap"><table className="apilar">
      <thead><tr>
        <th>{titulo}</th>{extra?.cabeza}<th className="n">Facturas</th>
        {usados.map((m) => <th key={m.k} className="n">{m.t}</th>)}<th className="n">Total</th>
      </tr></thead>
      <tbody>{filas.map((f) => (
        <tr key={f[clave] ?? 'x'} onClick={onFila ? () => onFila(f) : undefined} style={onFila ? { cursor: 'pointer' } : undefined}>
          <td data-l={titulo}>{etiqueta(f)}</td>{extra?.celda(f)}
          <td className="n" data-l="Facturas">{n(f.facturas)}</td>
          {usados.map((m) => <td key={m.k} className="n" data-l={m.t}>{Number(f[m.k]) ? pesos(f[m.k]) : <span className="suave">—</span>}</td>)}
          <td className="n" data-l="Total"><b>{pesos(f.total)}</b></td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

function PorDia({ r, sufijo }) {
  if (!r.por_dia.length) return <div className="vacio">Sin ventas en el periodo.</div>;
  return (
    <section className="tarjeta">
      <div className="fila entre" style={{ marginBottom: 10 }}>
        <h3>{n(r.por_dia.length)} días con ventas</h3>
        <button className="btn chico" onClick={() => descargar(`siigo-por-dia-${sufijo}.csv`, escribirCsv(r.por_dia, [
          { titulo: 'dia', valor: 'dia' }, { titulo: 'facturas', valor: 'facturas' }, ...colsMedios(),
        ]))}>Descargar (Excel)</button>
      </div>
      <TablaMedios filas={r.por_dia} clave="dia" titulo="Día" etiqueta={(x) => dia(x.dia)} />
    </section>
  );
}

function PorTurno({ r, sufijo, onVer }) {
  if (!r.por_turno.length) return <div className="vacio">Sin turnos en el periodo.</div>;
  return (
    <section className="tarjeta">
      <div className="fila entre" style={{ marginBottom: 10 }}>
        <h3>{n(r.por_turno.length)} turnos con ventas</h3>
        <button className="btn chico" onClick={() => descargar(`siigo-por-turno-${sufijo}.csv`, escribirCsv(r.por_turno, [
          { titulo: 'turno', valor: 'turno' }, { titulo: 'vendedores', valor: (x) => (x.vendedores || []).join(', ') },
          { titulo: 'primera_venta', valor: (x) => fechaExcel(x.desde) }, { titulo: 'ultima_venta', valor: (x) => fechaExcel(x.hasta) },
          { titulo: 'facturas', valor: 'facturas' }, ...colsMedios(),
        ]))}>Descargar (Excel)</button>
      </div>
      <p className="peq suave" style={{ marginTop: 0 }}>
        Armados con las facturas de cada turno: la hora es la de la primera y la última venta. Siigo no exporta aquí la base ni el conteo de caja.
        Toca un turno para ver sus facturas.
      </p>
      <TablaMedios filas={r.por_turno} clave="turno" titulo="Turno" onFila={(f) => onVer(f.turno)}
        etiqueta={(x) => <><b>{x.turno ?? '—'}</b><div className="peq suave" style={{ whiteSpace: 'nowrap' }}>{fecha(x.desde)} · {hora(x.desde)}–{hora(x.hasta)}</div></>}
        extra={{ cabeza: <th>Vendedores</th>, celda: (x) => <td data-l="Vendedores">{(x.vendedores || []).join(', ')}</td> }} />
    </section>
  );
}

function Facturas({ args, turno, onQuitarTurno, sufijo }) {
  const { llamar, avisar } = usePos();
  const [q, setQ] = useState('');
  const [buscar, setBuscar] = useState('');
  const [d, setD] = useState(null);
  const [bajando, setBajando] = useState(false);
  useEffect(() => { const t = setTimeout(() => setBuscar(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const filtro = { ...args, p_q: buscar || null, p_turno: turno ?? null };
  const clave = JSON.stringify(filtro);
  useEffect(() => {
    let vivo = true;
    setD(null);
    llamar('bpos_siigo_facturas', { ...filtro, p_limite: 200 }).then((x) => { if (vivo) setD(x); }).catch(() => {});
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [llamar, clave]);
  const bajar = async () => {
    setBajando(true);
    try {
      const x = await llamar('bpos_siigo_facturas', { ...filtro, p_limite: 20000 });
      if (!x.filas.length) { avisar('No hay facturas con ese filtro.'); return; }
      descargar(`siigo-facturas-${turno ? `turno-${turno}` : sufijo}.csv`, escribirCsv(x.filas, [
        { titulo: 'comprobante', valor: 'comprobante' }, { titulo: 'fecha', valor: (f) => fechaExcel(f.fecha) }, { titulo: 'turno', valor: 'turno' },
        { titulo: 'tipo', valor: 'tipo' }, { titulo: 'estado', valor: 'estado' }, { titulo: 'documento', valor: 'cliente_doc' },
        { titulo: 'cliente', valor: 'cliente_nombre' }, { titulo: 'vendedor', valor: 'vendedor' }, ...colsMedios(),
        { titulo: 'devoluciones', valor: (f) => dec(f.devoluciones) },
      ]));
    } catch { /* ya avisó */ } finally { setBajando(false); }
  };
  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 10 }}>
      <div className="fila entre">
        <div className="fila">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Número (12993), cliente, documento o vendedor"
            aria-label="Buscar factura" style={{ minWidth: 300 }} />
          {turno != null && <button className="chip" onClick={onQuitarTurno} aria-label="Quitar filtro de turno">Turno {turno} ×</button>}
        </div>
        <button className="btn chico" disabled={bajando || !d?.encontradas} onClick={bajar}>{bajando ? 'Preparando…' : 'Descargar estas facturas (Excel)'}</button>
      </div>
      {!d ? <div className="vacio">Buscando…</div> : !d.filas.length ? <div className="vacio">No hay facturas con ese filtro.</div> : <>
        <p className="peq suave" style={{ margin: 0 }}>
          {d.encontradas > d.filas.length ? `Las ${n(d.filas.length)} más recientes de ${n(d.encontradas)}` : `${n(d.encontradas)} factura${d.encontradas === 1 ? '' : 's'}`} · suman {pesosC(d.total)}
        </p>
        <div className="tabla-wrap"><table className="apilar">
          <thead><tr><th>Factura</th><th>Fecha</th><th className="n">Turno</th><th>Cliente</th><th>Vendedor</th><th>Pago</th><th className="n">Total</th></tr></thead>
          <tbody>{d.filas.map((f) => (
            <tr key={f.comprobante}>
              <td data-l="Factura"><b>{f.comprobante}</b>
                {(f.estado !== 'Aprobado' || f.tipo !== 'Factura de venta') && <div className="peq" style={{ color: f.estado === 'Rechazado' ? 'var(--alerta)' : undefined }}>{f.tipo} · {f.estado}</div>}
              </td>
              <td data-l="Fecha" style={{ whiteSpace: 'nowrap' }}>{fechaHora(f.fecha)}</td>
              <td className="n" data-l="Turno">{f.turno ?? '—'}</td>
              <td data-l="Cliente">{f.cliente_nombre || '—'}{f.cliente_doc && f.cliente_doc !== '222222222222' ? <div className="peq suave">{f.cliente_doc}</div> : null}</td>
              <td data-l="Vendedor">{f.vendedor || '—'}</td>
              <td data-l="Pago">{mediosDe(f)}</td>
              <td className="n" data-l="Total"><b>{pesosC(f.total)}</b></td>
            </tr>
          ))}</tbody>
        </table></div>
      </>}
    </section>
  );
}

const NOMBRE_TIPO = {
  ventas_pos: 'Ventas de Siigo POS', auxiliar: 'Libro auxiliar (Siigo Nube)', cxp: 'Cuentas por pagar', compras: 'Listado de compras',
  productos: 'Productos y servicios', saldos: 'Saldos de inventario', terceros: 'Terceros',
};
const CATEGORIA_GASTO = { nomina: 'Nómina', arriendo: 'Arriendo', servicios: 'Servicios públicos', mantenimiento: 'Mantenimiento',
  impuestos: 'Impuestos y trámites', publicidad: 'Publicidad', otros: 'Otros', proveedores: 'Proveedores' };

// Contadores de cada envío que se suman; los demás (totales guardados, por pagar) son del último envío.
const SUMABLES = ['recibidas', 'recibidos', 'nuevas', 'nuevos', 'actualizadas', 'actualizados', 'sin_cambios', 'clientes_nuevos',
  'guardadas', 'creados', 'ya_estaban'];
/** Envía filas en partes y suma los contadores que devuelve el servidor. */
async function enPartes(llamar, fn, filas, tam, extra, alAvanzar) {
  const suma = {};
  let ultimo = {};
  for (let i = 0; i < filas.length; i += tam) {
    ultimo = await llamar(fn, { p_filas: filas.slice(i, i + tam), ...extra });
    for (const k of SUMABLES) if (typeof ultimo[k] === 'number') suma[k] = (suma[k] || 0) + ultimo[k];
    alAvanzar(Math.min(filas.length, i + tam));
  }
  return { ...ultimo, ...suma };
}

function Importar({ ultima, onListo }) {
  const { llamar, avisar } = usePos();
  const [lecturas, setLecturas] = useState([]);
  const [error, setError] = useState('');
  const [leyendo, setLeyendo] = useState(false);
  const [mods, setMods] = useState(null);
  const [avance, setAvance] = useState(null);
  const [resultado, setResultado] = useState(null);
  const [desactivar, setDesactivar] = useState(true);
  const ventasPos = lecturas.filter((l) => l.tipo === 'ventas_pos' && !l.error);
  const junto = useMemo(() => (mods && ventasPos.length ? mods.siigo.juntarArchivos(ventasPos) : null), [mods, lecturas]); // eslint-disable-line react-hooks/exhaustive-deps
  const nube = useMemo(() => {
    const ls = lecturas.filter((l) => l.rep && !l.error);
    return mods && ls.length ? mods.nube.planNube(ls) : null;
  }, [mods, lecturas]);
  const malos = lecturas.filter((l) => l.error || l.errores?.length);
  const c = nube?.contable;
  const ventasNube = useMemo(() => {
    if (!c) return [];
    const yaPos = new Set(junto?.filas.map((f) => f.comprobante) || []);
    return c.ventas.filter((v) => !yaPos.has(v.comprobante));
  }, [c, junto]);
  const hayAlgo = (junto?.filas.length || 0) + (c ? c.ventas.length + c.compras.length + c.gastos.length : 0)
    + (nube?.productos.length || 0) + (nube?.clientes.length || 0) > 0;

  const leer = async (files) => {
    setError(''); setResultado(null);
    if (!files?.length) return;
    setLeyendo(true);
    try {
      const [h, siigo, nubeMod] = await Promise.all([import('../lib/hoja.js'), import('../lib/siigo.js'), import('../lib/siigoNube.js')]);
      setMods({ siigo, nube: nubeMod });
      const nuevas = [];
      for (const file of files) {
        try {
          const hojas = await h.leerHoja(file, { maxFilas: 300000 });
          const rep = nubeMod.detectarReporte(hojas);
          if (!rep || rep.tipo === 'ventas_pos') {
            const v = siigo.interpretarVentasSiigo(hojas);
            if (v.error && !rep) throw new Error('No reconozco este archivo. Sube los reportes de Siigo tal como se descargan (lista arriba).');
            nuevas.push({ archivo: file.name, tipo: 'ventas_pos', ...v });
          } else {
            nuevas.push({ archivo: file.name, tipo: rep.tipo, rep, filasLeidas: rep.hoja.filas.length - rep.fila - 1 });
          }
        } catch (e) { nuevas.push({ archivo: file.name, error: e.message }); }
      }
      setLecturas((v) => [...v.filter((x) => !nuevas.some((y) => y.archivo === x.archivo)), ...nuevas]);
    } finally { setLeyendo(false); }
  };

  const importar = async () => {
    const res = {};
    setResultado(null); setError('');
    const paso = (texto, total) => (hechas) => setAvance({ texto, hechas, total });
    try {
      if (junto?.filas.length) {
        res.ventas = await enPartes(llamar, 'bpos_siigo_importar', junto.filas, POR_ENVIO, {}, paso('Ventas de Siigo POS', junto.filas.length));
      }
      if (c) {
        if (ventasNube.length) {
          res.ventasNube = await enPartes(llamar, 'bpos_siigo_importar', ventasNube, POR_ENVIO, { p_solo_nuevas: true },
            paso('Facturas de Siigo Nube', ventasNube.length));
        }
        if (c.contable.length) {
          res.contable = await enPartes(llamar, 'bpos_siigo_importar_contable', c.contable, 2000, {}, paso('Impuestos y propinas por factura', c.contable.length));
        }
      }
      if (nube?.productos.length) {
        res.productos = await enPartes(llamar, 'bpos_importar_productos', nube.productos, 500, {}, paso('Productos', nube.productos.length));
        if (desactivar) res.ejemplo = await llamar('bpos_siigo_desactivar_ejemplo');
      }
      if (nube?.clientes.length) {
        res.clientes = await enPartes(llamar, 'bpos_siigo_importar_clientes', nube.clientes, 1000, {}, paso('Clientes', nube.clientes.length));
      }
      if (c?.compras.length) {
        res.compras = await enPartes(llamar, 'bpos_siigo_importar_compras', c.compras, 100, {}, paso('Compras', c.compras.length));
      }
      if (c?.gastos.length) {
        res.gastos = await enPartes(llamar, 'bpos_siigo_importar_gastos', c.gastos, 500, {}, paso('Gastos y nómina', c.gastos.length));
      }
      setResultado(res);
      avisar('Importación de Siigo lista.');
      setLecturas([]);
      onListo();
    } catch (e) {
      setResultado(Object.keys(res).length ? res : null);
      setError(`Se cortó la importación${e?.message ? ` (${e.message})` : ''}. Lo que alcanzó a subir quedó guardado: vuelve a darle «Importar» y sigue sin duplicar.`);
    } finally { setAvance(null); }
  };

  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
      <div>
        <h3 style={{ marginBottom: 6 }}>Importar desde Siigo</h3>
        <p className="peq" style={{ margin: '0 0 6px' }}>Sube los archivos tal como los descarga Siigo, todos juntos o de a uno. Cada archivo se reconoce solo:</p>
        <ul className="peq" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
          <li><b>Siigo POS → Reportes → Ventas e ingresos</b> (Descargar Excel): facturas con turno, vendedor y medio de pago. Máximo 10.000 facturas por archivo: si hay más, descárgalo en partes.</li>
          <li><b>Siigo Nube → Contabilidad → Movimiento auxiliar por tercero y cuenta contable</b> (Excel): de aquí salen los impuestos y propinas de cada factura, las facturas electrónicas y notas crédito de Siigo Nube, las compras, los gastos y la nómina.</li>
          <li><b>Cuentas por pagar detallada por documento</b>: para dejar en «Por pagar» las compras que Siigo tiene pendientes. <b>Compras, gastos y documento soporte</b>: el número de factura del proveedor.</li>
          <li><b>Listado de productos / servicios</b> y <b>Saldos de inventario</b>: catálogo, precios, impuesto y existencias. <b>Búsqueda de terceros</b>: los clientes con documento.</li>
        </ul>
        {ultima && <p className="peq suave" style={{ marginBottom: 0 }}>La factura más reciente guardada es del {fechaHora(ultima)}: para ponerte al día, descarga desde ese día.</p>}
        <p className="peq suave" style={{ marginBottom: 0 }}>Subir un archivo otra vez no duplica nada: solo se actualiza lo que cambió en Siigo. Las compras viejas no mueven el inventario ni la caja.</p>
      </div>
      <label className="btn" style={{ justifySelf: 'start' }}>
        {leyendo ? 'Leyendo…' : lecturas.length ? 'Agregar otro archivo' : 'Elegir archivos de Siigo (.xlsx)'}
        <input type="file" hidden multiple accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => { leer([...(e.target.files || [])]); e.target.value = ''; }} />
      </label>
      {error && <div className="aviso-leida" role="alert"><b>{error}</b></div>}
      {lecturas.length > 0 && (
        <div className="tabla-wrap"><table className="apilar">
          <thead><tr><th>Archivo</th><th>Reporte</th><th>Contenido</th><th /></tr></thead>
          <tbody>{lecturas.map((l) => (
            <tr key={l.archivo}>
              <td data-l="Archivo"><b>{l.archivo}</b>{l.caja ? <div className="peq suave">{l.empresa} · {l.caja}</div> : null}</td>
              {l.error ? <td colSpan={2} style={{ color: 'var(--alerta)' }}>{l.error}</td> : <>
                <td data-l="Reporte">{NOMBRE_TIPO[l.tipo]}</td>
                <td data-l="Contenido">{l.tipo === 'ventas_pos'
                  ? <>{n(l.filas.length)} facturas{l.desde ? `, ${fecha(l.desde)} – ${fecha(l.hasta)}` : ''} · {pesosC(l.total)}
                    {l.errores.length > 0 && <div className="peq" style={{ color: 'var(--alerta)' }}>{l.errores.length} sin leer</div>}</>
                  : `${n(l.filasLeidas)} filas`}</td>
              </>}
              <td><button className="btn chico fantasma" onClick={() => setLecturas((v) => v.filter((x) => x !== l))} aria-label={`Quitar ${l.archivo}`}>Quitar</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {malos.some((l) => l.errores?.length) && (
        <div className="aviso-leida" role="alert">
          <b>Hay filas que no pude leer; arregla el archivo o descárgalo de nuevo:</b>
          <ul className="peq" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {malos.flatMap((l) => (l.errores || []).slice(0, 5).map((e) => <li key={l.archivo + e}>{l.archivo}: {e}</li>))}
          </ul>
        </div>
      )}
      {[...(junto?.avisos || []), ...(nube?.avisos || [])].length > 0 && (
        <div className="aviso-leida"><ul className="peq" style={{ margin: 0, paddingLeft: 18 }}>
          {[...(junto?.avisos || []), ...(nube?.avisos || [])].map((a) => <li key={a}>{a}</li>)}
        </ul></div>
      )}
      {hayAlgo && (
        <div style={{ display: 'grid', gap: 10 }}>
          <h3>Esto se va a importar</h3>
          <div className="rejilla2">
            {junto && junto.filas.length > 0 && (
              <div className="tarjeta">
                <b>Ventas de Siigo POS</b>
                <p className="peq" style={{ margin: '4px 0 6px' }}>{n(junto.filas.length)} facturas sin repetir, del {fecha(junto.desde)} al {fecha(junto.hasta)}.</p>
                <MediosTabla r={{ ...junto.porMedio, total: junto.total }} />
                <p className="peq suave" style={{ marginBottom: 0 }}>
                  {Object.entries(junto.porEstado).map(([k, v]) => `${n(v)} ${k}`).join(' · ')}. Compáralo con el total que muestra Siigo para esas fechas.
                </p>
              </div>
            )}
            {c && (
              <div className="tarjeta">
                <b>Del libro auxiliar ({dia(c.resumen.desde)} – {dia(c.resumen.hasta)})</b>
                <table style={{ marginTop: 6 }}><tbody>
                  <tr><td>Impuestos y propinas de {n(c.contable.length)} facturas</td>
                    <td className="n">INC {pesos(c.resumen.inc)}{c.resumen.iva ? ` · IVA ${pesos(c.resumen.iva)}` : ''} · propinas {pesos(c.resumen.propinas)}</td></tr>
                  {ventasNube.length > 0 && <tr><td>Facturas y notas que no están en el Excel de Siigo POS</td>
                    <td className="n">{n(ventasNube.length)} · {pesosC(ventasNube.reduce((a, v) => a + v.total, 0))}</td></tr>}
                  <tr><td>Compras (proveedores, mercancía y activos)</td><td className="n">{n(c.compras.length)} · {pesos(c.resumen.total_compras)}</td></tr>
                  <tr><td>&nbsp;&nbsp;de ellas, quedan por pagar</td><td className="n">{n(c.resumen.por_pagar)} · {pesos(c.resumen.total_por_pagar)}</td></tr>
                  {c.resumen.inversiones > 0 && <tr><td>&nbsp;&nbsp;de ellas, inversiones (activos: no restan en el Resultado)</td><td className="n">{n(c.resumen.inversiones)} · {pesos(c.resumen.total_inversiones)}</td></tr>}
                  {Object.entries(c.resumen.por_categoria).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                    <tr key={k}><td>Gastos: {CATEGORIA_GASTO[k] || k}</td><td className="n">{pesos(v)}</td></tr>
                  ))}
                </tbody></table>
                {c.resumen.sin_asignar.length > 0 && (
                  <p className="peq suave" style={{ marginBottom: 0 }}>
                    En cuentas por pagar de Siigo quedan saldos que no corresponden a una compra de este periodo
                    ({c.resumen.sin_asignar.slice(0, 4).map((x) => `${x.nombre} ${pesos(x.valor)}`).join(', ')}{c.resumen.sin_asignar.length > 4 ? '…' : ''}):
                    no se importan; revísalos en Siigo.
                  </p>
                )}
              </div>
            )}
            {nube?.productos.length > 0 && (
              <div className="tarjeta">
                <b>Productos</b>
                <p className="peq" style={{ margin: '4px 0 6px' }}>
                  {n(nube.productos.length)} productos y servicios con precio e impuesto de Siigo
                  ({Object.entries(nube.productos.reduce((a, p) => ({ ...a, [p.categoria]: (a[p.categoria] || 0) + 1 }), {})).map(([k, v]) => `${k} ${v}`).join(', ')}).
                  {' '}{n(nube.productos.filter((p) => p.stock).length)} con existencias según Siigo; los demás quedan en 0 para contarlos.
                </p>
                <label className="fila peq"><input type="checkbox" checked={desactivar} onChange={(e) => setDesactivar(e.target.checked)} />
                  Desactivar los productos de ejemplo de la app que nunca se usaron</label>
              </div>
            )}
            {nube?.clientes.length > 0 && (
              <div className="tarjeta">
                <b>Clientes</b>
                <p className="peq" style={{ margin: '4px 0 0' }}>{n(nube.clientes.length)} terceros de Siigo que compraron con su documento. Los que ya estén (mismo documento) no se repiten.</p>
              </div>
            )}
          </div>
          <div className="fila" style={{ alignItems: 'center' }}>
            <button className="btn primario" disabled={avance != null || malos.length > 0} onClick={importar}>Importar todo</button>
            {avance && <span className="peq">{avance.texto}: {n(avance.hechas)} de {n(avance.total)}…</span>}
            {malos.length > 0 && <span className="peq suave">Quita o arregla los archivos con problemas para importar.</span>}
          </div>
        </div>
      )}
      {resultado && (
        <div className="aviso-leida" role="status" style={{ background: '#eef6ef', borderColor: '#b7d8bd' }}>
          <b>{error ? 'Alcanzó a quedar guardado:' : 'Listo.'}</b>
          <ul className="peq" style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {resultado.ventas && <li>Ventas de Siigo POS: {n(resultado.ventas.nuevas)} nuevas, {n(resultado.ventas.actualizadas)} actualizadas, {n(resultado.ventas.sin_cambios)} iguales.{resultado.ventas.clientes_nuevos ? ` ${n(resultado.ventas.clientes_nuevos)} clientes nuevos.` : ''}</li>}
            {resultado.ventasNube && <li>Facturas de Siigo Nube: {n(resultado.ventasNube.nuevas)} nuevas.</li>}
            {resultado.contable && <li>Impuestos y propinas de {n(resultado.contable.guardadas)} facturas.</li>}
            {resultado.productos && <li>Productos: {n(resultado.productos.creados)} nuevos y {n(resultado.productos.actualizados)} actualizados{resultado.ejemplo?.desactivados ? `; ${n(resultado.ejemplo.desactivados)} de ejemplo desactivados` : ''}.</li>}
            {resultado.clientes && <li>Clientes: {n(resultado.clientes.nuevos)} nuevos ({n(resultado.clientes.ya_estaban)} ya estaban).</li>}
            {resultado.compras && <li>Compras: {n(resultado.compras.nuevas)} nuevas, {n(resultado.compras.actualizadas)} actualizadas; {n(resultado.compras.por_pagar)} por pagar.</li>}
            {resultado.gastos && <li>Gastos y nómina: {n(resultado.gastos.nuevos)} nuevos, {n(resultado.gastos.actualizados)} actualizados.</li>}
          </ul>
        </div>
      )}
    </section>
  );
}
