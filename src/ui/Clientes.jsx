import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePos, Modal, Campo, Seg } from './comun.jsx';
import { pesos, TZ } from '../lib/format.js';
import { escribirCsv, descargar } from '../lib/csv.js';

/* ------------------------------------------------------------------ */
/* Utilidades                                                           */
/* ------------------------------------------------------------------ */
export const nombreCliente = (k) => (k ? `${k.nombre || ''}${k.apellido ? ` ${k.apellido}` : ''}`.trim() : '');

/** 573001234567 → 300 123 4567; otros números con +. */
export function telVisible(t) {
  const d = String(t || '');
  if (!d || !/^\d+$/.test(d)) return d;
  if (d.length === 12 && d.startsWith('57')) return `${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  return `+${d}`;
}

/** Fecha corta: '2026-05-12' (día) o un instante ISO (en Bogotá). */
export function fechaCorta(x, conAnio = true) {
  if (!x) return '';
  const dia = String(x).length === 10;
  const d = new Date(dia ? `${x}T12:00:00Z` : x);
  return new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', ...(conAnio ? { year: 'numeric' } : {}), timeZone: dia ? 'UTC' : TZ }).format(d);
}

const hoyBogota = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });

function edad(nac) {
  if (!nac) return null;
  const [y, m, d] = nac.split('-').map(Number);
  const [hy, hm, hd] = hoyBogota().split('-').map(Number);
  return hy - y - (hm < m || (hm === m && hd < d) ? 1 : 0);
}

/** Separa "Juan Carlos Pérez Gómez" en nombres y apellidos (mitad y mitad), como sugerencia editable. */
export function partirNombre(completo) {
  const p = String(completo || '').trim().split(/\s+/).filter(Boolean);
  if (p.length < 2) return { nombre: p[0] || '', apellido: '' };
  const mitad = Math.ceil(p.length / 2);
  return { nombre: p.slice(0, mitad).join(' '), apellido: p.slice(mitad).join(' ') };
}

export const clienteVacio = () => ({ id: null, nombre: '', apellido: '', documento: '', telefono: '', email: '', fecha_nacimiento: '', notas: '' });
export const clienteEditable = (k) => ({
  ...clienteVacio(), ...Object.fromEntries(Object.entries(k || {}).filter(([, v]) => v != null)),
  telefono: k?.telefono ? telVisible(k.telefono) : '',
});

/* ------------------------------------------------------------------ */
/* Buscador: escribe un nombre, teléfono o cédula y elige de la base    */
/* ------------------------------------------------------------------ */
export function BuscarCliente({ valor, onCambio, onElegir, onEnter, placeholder = 'Nombre, teléfono o cédula', autoFocus, etiqueta }) {
  const { llamar } = usePos();
  const [res, setRes] = useState([]);
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(0);

  useEffect(() => {
    const q = String(valor || '').trim();
    if (q.length < 2) { setRes([]); return undefined; }
    let vivo = true;
    const h = setTimeout(() => {
      llamar('bpos_clientes_buscar', { p_q: q, p_limite: 8 }, { silencioso: true })
        .then((r) => { if (vivo) { setRes(r || []); setActivo(0); } })
        .catch(() => {});
    }, 180);
    return () => { vivo = false; clearTimeout(h); };
  }, [valor, llamar]);

  const elegir = (k) => { setAbierto(false); setRes([]); onElegir(k); };
  const tecla = (e) => {
    const lista = abierto ? res : [];
    if (e.key === 'ArrowDown' && lista.length) { e.preventDefault(); setActivo((a) => (a + 1) % lista.length); }
    else if (e.key === 'ArrowUp' && lista.length) { e.preventDefault(); setActivo((a) => (a - 1 + lista.length) % lista.length); }
    else if (e.key === 'Escape' && abierto) { e.stopPropagation(); setAbierto(false); }
    else if (e.key === 'Enter') {
      if (lista.length) { e.preventDefault(); elegir(lista[activo]); } else onEnter?.();
    }
  };
  const input = (
    <input value={valor} autoFocus={autoFocus} autoComplete="off" placeholder={placeholder} maxLength={80}
      role="combobox" aria-expanded={abierto && res.length > 0} aria-autocomplete="list"
      onChange={(e) => { onCambio(e.target.value); setAbierto(true); }}
      onFocus={() => setAbierto(true)} onBlur={() => setTimeout(() => setAbierto(false), 150)} onKeyDown={tecla} />
  );
  return (
    <div className="buscador">
      {etiqueta ? <Campo etiqueta={etiqueta}>{input}</Campo> : input}
      {abierto && res.length > 0 && (
        <div className="sugerencias" role="listbox">
          {res.map((k, i) => (
            <button type="button" role="option" key={k.id} aria-selected={i === activo}
              onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(k)}>
              <b>{nombreCliente(k)}</b>
              <span className="peq suave">
                {[telVisible(k.telefono), k.documento && `CC/NIT ${k.documento}`, k.email].filter(Boolean).join(' · ') || 'Sin datos de contacto'}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Tarjeta corta del cliente elegido. */
export function FichaCliente({ k, onQuitar, textoQuitar = 'Cambiar' }) {
  const e = edad(k.fecha_nacimiento);
  return (
    <div className="ficha-cliente">
      <div>
        <b>{nombreCliente(k)}</b> <span className="etiqueta verde">En la base</span>
        <div className="peq suave">
          {[telVisible(k.telefono), k.documento && `CC/NIT ${k.documento}`, k.email,
            k.fecha_nacimiento && `cumple ${fechaCorta(k.fecha_nacimiento, false)}${e != null ? ` (${e} años)` : ''}`].filter(Boolean).join(' · ') || 'Sin datos de contacto'}
        </div>
      </div>
      {onQuitar && <button type="button" className="btn chico fantasma" onClick={onQuitar}>{textoQuitar}</button>}
    </div>
  );
}

/** Campos del cliente (nombre, apellido, cédula, teléfono, correo, nacimiento). */
export function CamposCliente({ d, set, docPlaceholder = 'Opcional' }) {
  const campo = (k) => (e) => set({ ...d, [k]: e.target.value });
  return (
    <div className="rejilla2">
      <Campo etiqueta="Nombre"><input value={d.nombre} onChange={campo('nombre')} maxLength={60} autoComplete="off" /></Campo>
      <Campo etiqueta="Apellido"><input value={d.apellido} onChange={campo('apellido')} maxLength={60} autoComplete="off" /></Campo>
      <Campo etiqueta="Cédula o NIT"><input value={d.documento} onChange={campo('documento')} maxLength={30} placeholder={docPlaceholder} autoComplete="off" /></Campo>
      <Campo etiqueta="Teléfono"><input value={d.telefono} onChange={campo('telefono')} maxLength={20} inputMode="tel" placeholder="300 123 4567" autoComplete="off" /></Campo>
      <Campo etiqueta="Correo"><input type="email" value={d.email} onChange={campo('email')} maxLength={120} placeholder="cliente@correo.com" autoComplete="off" /></Campo>
      <Campo etiqueta="Fecha de nacimiento"><input type="date" value={d.fecha_nacimiento} onChange={campo('fecha_nacimiento')} max={hoyBogota()} min="1900-01-01" /></Campo>
    </div>
  );
}

export const correoValido = (x) => !String(x || '').trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(x).trim());

/** Crear o editar un cliente. */
export function ClienteModal({ cliente, onCerrar, onGuardado }) {
  const { llamar, avisar } = usePos();
  const [d, setD] = useState(() => clienteEditable(cliente));
  const [ocupado, setOcupado] = useState(false);
  const ok = d.nombre.trim() && correoValido(d.email);
  const guardar = async () => {
    setOcupado(true);
    try {
      const k = await llamar('bpos_guardar_cliente', { p: { ...d, id: cliente?.id || null } });
      avisar(!cliente?.id && k.existia ? `Ya estaba en la base: se actualizó ${nombreCliente(k)}` : 'Cliente guardado');
      onGuardado?.(k); onCerrar();
    } catch { setOcupado(false); }
  };
  return (
    <Modal titulo={cliente?.id ? nombreCliente(cliente) : 'Nuevo cliente'} ancho onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!ok || ocupado} onClick={guardar}>Guardar</button>
    </>}>
      <CamposCliente d={d} set={setD} />
      {!correoValido(d.email) && <div className="peq alerta-txt">Revisa el correo.</div>}
      <Campo etiqueta="Notas (opcional)"><textarea value={d.notas} onChange={(e) => setD({ ...d, notas: e.target.value })} maxLength={300} rows={2} placeholder="Ej. juega los martes, prefiere cancha 2" /></Campo>
      {cliente?.id && (
        <div className="kpis">
          <div className="kpi"><span>Compras en el POS</span><b>{cliente.pos_compras ?? 0} · {pesos(cliente.pos_total)}</b></div>
          <div className="kpi"><span>Reservas (Padel Manager)</span><b>{cliente.pm_reservas} · {pesos(cliente.pm_facturado)}</b></div>
          <div className="kpi"><span>Última visita</span><b>{fechaCorta(ultimaVisita(cliente)) || '—'}</b></div>
        </div>
      )}
    </Modal>
  );
}

function ultimaVisita(k) {
  const pos = k.pos_ultima ? new Date(k.pos_ultima).toLocaleDateString('en-CA', { timeZone: TZ }) : '';
  const pm = k.pm_ultima || '';
  return pos > pm ? pos : pm;
}

const ORIGEN = { padel_manager: 'Padel Manager', reserva: 'Reservas', pos: 'POS', siigo: 'Siigo POS' };

/* ------------------------------------------------------------------ */
/* Pantalla de clientes                                                 */
/* ------------------------------------------------------------------ */
export default function Clientes() {
  const { llamar, avisar, esAdmin } = usePos();
  const [datos, setDatos] = useState(null);
  const [q, setQ] = useState('');
  const [filtro, setFiltro] = useState('todos');
  const [orden, setOrden] = useState('facturado');
  const [ver, setVer] = useState(150);
  const [modal, setModal] = useState(null);
  const [importando, setImportando] = useState(false);

  const cargar = useCallback(async () => setDatos(await llamar('bpos_clientes', {}, { silencioso: true })), [llamar]);
  useEffect(() => { cargar().catch((e) => { avisar(e.message, 'error'); setDatos({ clientes: [] }); }); }, [cargar, avisar]);

  const mes = hoyBogota().slice(5, 7);
  const todos = useMemo(() => (datos?.clientes || []).map((k) => ({
    ...k,
    total: Number(k.pos_total || 0) + Number(k.pm_facturado || 0),
    ultima: ultimaVisita(k),
    texto: `${nombreCliente(k)} ${k.documento || ''} ${k.telefono || ''} ${k.email || ''}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(),
  })), [datos]);

  const lista = useMemo(() => {
    const palabras = q.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s+/).filter(Boolean);
    const digitos = q.replace(/\D/g, '');
    let l = todos.filter((k) => palabras.every((w) => k.texto.includes(w)) || (digitos.length >= 4 && (k.telefono || '').includes(digitos)));
    if (filtro === 'cumple') l = l.filter((k) => k.fecha_nacimiento?.slice(5, 7) === mes);
    if (filtro === 'sin_nacimiento') l = l.filter((k) => !k.fecha_nacimiento);
    if (filtro === 'sin_correo') l = l.filter((k) => !k.email);
    const por = {
      facturado: (a, b) => b.total - a.total,
      nombre: (a, b) => nombreCliente(a).localeCompare(nombreCliente(b), 'es'),
      reciente: (a, b) => (b.ultima || '').localeCompare(a.ultima || ''),
      cumple: (a, b) => (a.fecha_nacimiento?.slice(5) || '99').localeCompare(b.fecha_nacimiento?.slice(5) || '99'),
    }[filtro === 'cumple' ? 'cumple' : orden];
    return [...l].sort(por);
  }, [todos, q, filtro, orden, mes]);

  const importar = async () => {
    setImportando(true);
    try {
      const r = await llamar('bpos_clientes_importar_pm');
      avisar(`Padel Manager: ${r.nuevos} clientes nuevos y ${r.actualizados} actualizados (${r.total} en la base)`);
      await cargar();
    } catch { /* aviso ya mostrado */ } finally { setImportando(false); }
  };
  const exportar = () => {
    if (!lista.length) return avisar('No hay clientes para exportar.');
    descargar(`clientes-bahia-${hoyBogota()}.csv`, escribirCsv(lista, [
      { titulo: 'nombre', valor: 'nombre' }, { titulo: 'apellido', valor: 'apellido' }, { titulo: 'documento', valor: 'documento' },
      { titulo: 'telefono', valor: (k) => k.telefono || '' }, { titulo: 'correo', valor: 'email' },
      { titulo: 'fecha_nacimiento', valor: 'fecha_nacimiento' }, { titulo: 'origen', valor: (k) => ORIGEN[k.origen] || k.origen },
      { titulo: 'compras_pos', valor: 'pos_compras' }, { titulo: 'facturado_pos', valor: 'pos_total' },
      { titulo: 'reservas_padel_manager', valor: 'pm_reservas' }, { titulo: 'facturado_padel_manager', valor: 'pm_facturado' },
      { titulo: 'ultima_visita', valor: 'ultima' },
    ]));
  };

  const cumplen = todos.filter((k) => k.fecha_nacimiento?.slice(5, 7) === mes).length;
  const conNac = todos.filter((k) => k.fecha_nacimiento).length;
  const imp = datos?.importacion;

  return (
    <div className="pagina">
      <div className="fila entre">
        <h2>Clientes</h2>
        <div className="fila">
          {esAdmin && <button className="btn" disabled={importando} onClick={importar}>{importando ? 'Trayendo…' : 'Traer del Padel Manager'}</button>}
          {esAdmin && <button className="btn" onClick={exportar}>Exportar CSV</button>}
          <button className="btn primario" onClick={() => setModal({})}>+ Nuevo cliente</button>
        </div>
      </div>
      {!datos ? <div className="vacio">Cargando clientes…</div> : (
        <>
          <div className="kpis">
            <div className="tarjeta"><span>Clientes</span><b>{todos.length}</b>
              <span className="peq">{imp ? `Padel Manager: ${fechaCorta(imp.fecha)}` : esAdmin ? 'Trae los del Padel Manager' : ''}</span></div>
            <div className="tarjeta"><span>Con fecha de nacimiento</span><b>{conNac}</b><span className="peq">se completa al facturar</span></div>
            <div className="tarjeta"><span>Cumplen este mes</span><b>{cumplen}</b></div>
            <div className="tarjeta"><span>Facturado (POS + reservas)</span><b>{pesos(todos.reduce((a, k) => a + k.total, 0))}</b></div>
          </div>
          <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
            <div className="fila entre">
              <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setVer(150); }} placeholder="Buscar por nombre, teléfono, cédula o correo"
                aria-label="Buscar cliente" style={{ flex: '1 1 260px', maxWidth: 420 }} />
              <Seg etiqueta="Filtro" valor={filtro} onCambio={(v) => { setFiltro(v); setVer(150); }} opciones={[
                { valor: 'todos', texto: 'Todos' }, { valor: 'cumple', texto: 'Cumplen este mes' },
                { valor: 'sin_nacimiento', texto: 'Sin nacimiento' }, { valor: 'sin_correo', texto: 'Sin correo' },
              ]} />
            </div>
            {filtro !== 'cumple' && (
              <div className="fila">
                <span className="peq suave">Ordenar:</span>
                <Seg etiqueta="Orden" valor={orden} onCambio={setOrden} opciones={[
                  { valor: 'facturado', texto: 'Más facturación' }, { valor: 'reciente', texto: 'Visita reciente' }, { valor: 'nombre', texto: 'Nombre' },
                ]} />
              </div>
            )}
            {lista.length === 0 ? (
              <div className="vacio">{todos.length ? 'Ningún cliente coincide.' : esAdmin ? 'La base está vacía. Usa «Traer del Padel Manager» o crea clientes al facturar.' : 'La base está vacía. Los clientes se crean al facturar.'}</div>
            ) : (
              <div className="tabla-wrap"><table className="apilar">
                <thead><tr><th>Cliente</th><th>Teléfono</th><th>Correo</th><th>Nacimiento</th><th className="n">POS</th><th className="n">Reservas</th><th>Última visita</th><th /></tr></thead>
                <tbody>{lista.slice(0, ver).map((k) => (
                  <tr key={k.id}>
                    <td data-l="Cliente"><b>{nombreCliente(k)}</b>{k.documento && <div className="peq suave">CC/NIT {k.documento}</div>}</td>
                    <td data-l="Teléfono">{k.telefono ? <a href={`https://wa.me/${k.telefono}`} target="_blank" rel="noopener noreferrer">{telVisible(k.telefono)}</a> : '—'}</td>
                    <td data-l="Correo" className="peq">{k.email || '—'}</td>
                    <td data-l="Nacimiento">{k.fecha_nacimiento ? `${fechaCorta(k.fecha_nacimiento)}${edad(k.fecha_nacimiento) != null ? ` · ${edad(k.fecha_nacimiento)}` : ''}` : <span className="suave">—</span>}</td>
                    <td className="n" data-l="POS">{k.pos_compras ? `${k.pos_compras} · ${pesos(k.pos_total)}` : '—'}</td>
                    <td className="n" data-l="Reservas">{k.pm_reservas || k.pm_facturado ? `${k.pm_reservas} · ${pesos(k.pm_facturado)}` : '—'}</td>
                    <td data-l="Última visita">{fechaCorta(k.ultima) || '—'}</td>
                    <td data-l=""><button className="btn chico" onClick={() => setModal(k)}>Editar</button></td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
            {lista.length > ver && <button className="btn" onClick={() => setVer(ver + 300)}>Mostrar más ({lista.length - ver})</button>}
            <p className="peq suave" style={{ margin: 0 }}>
              Reservas: lo pagado en el Padel Manager. POS: lo facturado en el bar y la cafetería. La fecha de nacimiento no está en el Padel Manager: se pide al facturar o se edita aquí.
            </p>
          </section>
        </>
      )}
      {modal && <ClienteModal cliente={modal.id ? modal : null} onCerrar={() => setModal(null)} onGuardado={() => cargar().catch(() => {})} />}
    </div>
  );
}
