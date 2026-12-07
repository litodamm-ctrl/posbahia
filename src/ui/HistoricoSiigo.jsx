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
        <h3>Histórico de Siigo POS</h3>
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
            <button className="btn chico" onClick={() => setVista('importar')}>Importar el Excel de Siigo</button>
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
          <TablaMedios filas={r.por_mes} clave="mes" titulo="Mes" etiqueta={(x) => mes(x.mes)} />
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

function Importar({ ultima, onListo }) {
  const { llamar, avisar } = usePos();
  const [lecturas, setLecturas] = useState([]);
  const [error, setError] = useState('');
  const [leyendo, setLeyendo] = useState(false);
  const [mods, setMods] = useState(null);
  const [avance, setAvance] = useState(null);
  const [resultado, setResultado] = useState(null);
  const junto = useMemo(() => (mods && lecturas.length ? mods.juntarArchivos(lecturas.filter((l) => !l.error)) : null), [mods, lecturas]);
  const malos = lecturas.filter((l) => l.error || l.errores?.length);

  const leer = async (files) => {
    setError(''); setResultado(null);
    if (!files?.length) return;
    setLeyendo(true);
    try {
      const [h, s] = await Promise.all([import('../lib/hoja.js'), import('../lib/siigo.js')]);
      setMods(s);
      const nuevas = [];
      for (const file of files) {
        try {
          nuevas.push({ archivo: file.name, ...s.interpretarVentasSiigo(await h.leerHoja(file)) });
        } catch (e) { nuevas.push({ archivo: file.name, error: e.message }); }
      }
      setLecturas((v) => [...v.filter((x) => !nuevas.some((y) => y.archivo === x.archivo)), ...nuevas]);
    } finally { setLeyendo(false); }
  };

  const importar = async () => {
    const filas = junto.filas;
    const suma = { nuevas: 0, actualizadas: 0, sin_cambios: 0, clientes_nuevos: 0 };
    let ultimo = null;
    setAvance(0); setResultado(null);
    try {
      for (let i = 0; i < filas.length; i += POR_ENVIO) {
        ultimo = await llamar('bpos_siigo_importar', { p_filas: filas.slice(i, i + POR_ENVIO) });
        for (const k of Object.keys(suma)) suma[k] += ultimo[k] || 0;
        setAvance(Math.min(filas.length, i + POR_ENVIO));
      }
      setResultado({ ...suma, total_facturas: ultimo.total_facturas, total: ultimo.total });
      avisar(`Importadas ${n(filas.length)} facturas de Siigo.`);
      setLecturas([]);
      onListo();
    } catch {
      setError('Se cortó la importación. Lo que alcanzó a subir quedó guardado: vuelve a darle «Importar» y sigue sin duplicar.');
    } finally { setAvance(null); }
  };

  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
      <div>
        <h3 style={{ marginBottom: 6 }}>Importar ventas de Siigo POS</h3>
        <ol className="peq" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
          <li>En Siigo POS entra a <b>Reportes → Ventas e ingresos → Filtros</b>, elige el periodo <b>Personalizado</b> con las fechas y dale <b>Filtrar</b>.</li>
          <li>Dale <b>Descargar Excel</b>. Siigo exporta máximo 10.000 facturas por archivo: si el periodo tiene más, descárgalo en partes.</li>
          <li>Sube aquí uno o varios archivos. Si subes un archivo otra vez, no se duplica nada: solo se actualiza lo que cambió en Siigo.</li>
        </ol>
        {ultima && <p className="peq suave" style={{ marginBottom: 0 }}>La factura más reciente guardada es del {fechaHora(ultima)}: para ponerte al día, descarga desde ese día.</p>}
        <p className="peq suave" style={{ marginBottom: 0 }}>Los clientes con documento de esas facturas (no el consumidor final) se agregan a Clientes si no estaban.</p>
      </div>
      <label className="btn" style={{ justifySelf: 'start' }}>
        {leyendo ? 'Leyendo…' : lecturas.length ? 'Agregar otro archivo' : 'Elegir archivos de Siigo (.xlsx)'}
        <input type="file" hidden multiple accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => { leer([...(e.target.files || [])]); e.target.value = ''; }} />
      </label>
      {error && <div className="aviso-leida" role="alert"><b>{error}</b></div>}
      {lecturas.length > 0 && (
        <div className="tabla-wrap"><table className="apilar">
          <thead><tr><th>Archivo</th><th>Periodo de Siigo</th><th className="n">Facturas</th><th>Desde – hasta</th><th className="n">Total</th><th /></tr></thead>
          <tbody>{lecturas.map((l) => (
            <tr key={l.archivo}>
              <td data-l="Archivo"><b>{l.archivo}</b>{l.caja ? <div className="peq suave">{l.empresa} · {l.caja}</div> : null}</td>
              {l.error ? <td colSpan={4} style={{ color: 'var(--alerta)' }}>{l.error}</td> : <>
                <td data-l="Periodo">{l.periodo || '—'}</td>
                <td className="n" data-l="Facturas">{n(l.filas.length)}
                  {l.errores.length > 0 && <div className="peq" style={{ color: 'var(--alerta)' }}>{l.errores.length} sin leer</div>}</td>
                <td data-l="Fechas" style={{ whiteSpace: 'nowrap' }}>{l.desde ? `${fecha(l.desde)} – ${fecha(l.hasta)}` : '—'}</td>
                <td className="n" data-l="Total">{pesosC(l.total)}</td>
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
      {junto?.avisos?.length > 0 && (
        <div className="aviso-leida"><ul className="peq" style={{ margin: 0, paddingLeft: 18 }}>{junto.avisos.map((a) => <li key={a}>{a}</li>)}</ul></div>
      )}
      {junto && junto.filas.length > 0 && (
        <div className="rejilla2">
          <div>
            <p style={{ margin: '0 0 6px' }}><b>{n(junto.filas.length)} facturas</b> sin repetir, del {fecha(junto.desde)} al {fecha(junto.hasta)}.</p>
            <MediosTabla r={{ ...junto.porMedio, total: junto.total }} />
            <p className="peq suave" style={{ marginBottom: 0 }}>
              {Object.entries(junto.porEstado).map(([k, v]) => `${n(v)} ${k}`).join(' · ')}. Compáralo con el total que muestra Siigo para esas fechas.
            </p>
          </div>
          <div style={{ alignSelf: 'end', display: 'grid', gap: 8 }}>
            {avance != null && <div className="peq">Importando {n(avance)} de {n(junto.filas.length)}…</div>}
            <button className="btn primario" disabled={avance != null || malos.length > 0} onClick={importar}>
              Importar {n(junto.filas.length)} facturas · {pesos(junto.total)}
            </button>
            {malos.length > 0 && <span className="peq suave">Quita o arregla los archivos con problemas para importar.</span>}
          </div>
        </div>
      )}
      {resultado && (
        <div className="aviso-leida" role="status" style={{ background: '#eef6ef', borderColor: '#b7d8bd' }}>
          <b>Listo.</b> {n(resultado.nuevas)} facturas nuevas, {n(resultado.actualizadas)} actualizadas y {n(resultado.sin_cambios)} que ya estaban iguales.
          {resultado.clientes_nuevos > 0 ? ` ${n(resultado.clientes_nuevos)} clientes nuevos en Clientes.` : ''} Ahora hay {n(resultado.total_facturas)} facturas de Siigo guardadas por {pesosC(resultado.total)}.
        </div>
      )}
    </section>
  );
}
