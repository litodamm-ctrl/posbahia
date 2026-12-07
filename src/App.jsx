import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { iniciarBackend } from './api.js';
import { PosCtx, Cargando, Campo, Modal } from './ui/comun.jsx';
import { TicketCuenta, TicketCierre, TicketTurno } from './ui/Ticket.jsx';
import Venta from './ui/Venta.jsx';
import Caja from './ui/Caja.jsx';
import Inventario from './ui/Inventario.jsx';
import Clientes from './ui/Clientes.jsx';
import Ajustes from './ui/Ajustes.jsx';
import Administracion from './ui/Admin.jsx';
import VentaSinConexion, { SinConexionAviso, PendientesSinConexion } from './ui/VentaSinConexion.jsx';
import {
  esSinConexion, guardarCatalogo, leerCatalogo, guardarEstado, leerEstado, leerCola, guardarCola, subirCola,
} from './lib/sinConexion.js';

const VISTAS = [
  { id: 'venta', texto: 'Venta' },
  { id: 'caja', texto: 'Caja' },
  { id: 'clientes', texto: 'Clientes' },
  { id: 'inventario', texto: 'Inventario' },
  { id: 'admin', texto: 'Administración', admin: true },
  { id: 'ajustes', texto: 'Ajustes', admin: true },
];

function vistaDelHash() {
  const h = (typeof location !== 'undefined' ? location.hash : '').replace('#', '');
  if (h === 'reportes') return 'admin';
  return VISTAS.some((v) => v.id === h) ? h : 'venta';
}

export default function App() {
  const [backend, setBackend] = useState(null);
  const [progreso, setProgreso] = useState('Conectando…');
  const [fallo, setFallo] = useState(null);
  const [sesion, setSesion] = useState(undefined);

  useEffect(() => {
    let vivo = true;
    iniciarBackend((t) => vivo && setProgreso(t))
      .then(async (b) => { if (!vivo) return; setBackend(b); setSesion(await b.sesionActual()); })
      .catch((e) => vivo && setFallo(e.message || String(e)));
    return () => { vivo = false; };
  }, []);

  if (fallo) return <div className="cargando"><h2>No pudimos iniciar el POS</h2><p>{fallo}</p></div>;
  if (!backend || sesion === undefined) return <Cargando texto={progreso} />;
  if (!sesion) return <Ingreso backend={backend} onIngreso={async () => setSesion(await backend.sesionActual())} />;
  return <Pos backend={backend} onSalir={async () => { await backend.salir(); setSesion(null); }} />;
}

function ArteCancha() {
  return (
    <svg viewBox="0 0 600 600" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="agua" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0C3B45" /><stop offset="1" stopColor="#0a2f37" /></linearGradient>
        <radialGradient id="bola" cx=".35" cy=".3" r=".7"><stop offset="0" stopColor="#f2ff9a" /><stop offset=".55" stopColor="#C6E23A" /><stop offset="1" stopColor="#8aa11a" /></radialGradient>
      </defs>
      <rect width="600" height="600" fill="url(#agua)" />
      <g transform="translate(300 250) skewX(-18)" opacity=".9">
        <rect x="-170" y="-150" width="340" height="300" fill="#12525f" stroke="#2c7b89" strokeWidth="3" />
        <line x1="-170" y1="0" x2="170" y2="0" stroke="#cfe3e6" strokeWidth="5" />
        <line x1="0" y1="-105" x2="0" y2="105" stroke="#2c7b89" strokeWidth="3" />
        <line x1="-170" y1="-105" x2="170" y2="-105" stroke="#2c7b89" strokeWidth="3" />
        <line x1="-170" y1="105" x2="170" y2="105" stroke="#2c7b89" strokeWidth="3" />
      </g>
      <ellipse cx="420" cy="430" rx="34" ry="8" fill="#000" opacity=".25" />
      <circle cx="420" cy="380" r="30" fill="url(#bola)" />
      <path d="M394 366 q26 18 52 0" stroke="#fff" strokeWidth="3" fill="none" opacity=".7" />
      <path d="M0 520 q150 -30 300 0 t300 0 v80 h-600z" fill="#0a2f37" opacity=".8" />
    </svg>
  );
}

const tituloTirilla = (d) => (d.tipo === 'cierre'
  ? (d.datos.cerrado_en ? `Cuadre y cierre de caja N° ${d.datos.numero}` : `Cuadre parcial · caja N° ${d.datos.numero}`)
  : d.datos.cerrado_en ? `Entrega de turno N° ${d.datos.numero} · ${d.datos.cajero}` : `Turno N° ${d.datos.numero} · ${d.datos.cajero}`);

function Ingreso({ backend, onIngreso }) {
  const [usuario, setUsuario] = useState(backend.modo === 'demo' ? 'caja' : '');
  const [clave, setClave] = useState('');
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const enviar = async (e) => {
    e.preventDefault(); setError(''); setOcupado(true);
    try { await backend.ingresar(usuario, clave); await onIngreso(); } catch (err) { setError(err.message); setOcupado(false); }
  };
  return (
    <div className="ingreso">
      <div className="arte">
        <ArteCancha />
        <h1>Bahía Pádel · Punto de venta</h1>
        <p>Bar, cafetería y canchas en una sola caja.</p>
      </div>
      <div className="form">
        <form onSubmit={enviar}>
          <h2>Ingresar</h2>
          {backend.modo === 'demo' && (
            <p className="peq suave" style={{ margin: 0 }}>
              Modo demo: los datos son de ejemplo y quedan solo en este navegador. Entra como <b>caja</b> (cajero) o <b>david</b> (administrador); cualquier clave sirve.
            </p>
          )}
          <Campo etiqueta="Usuario"><input value={usuario} onChange={(e) => setUsuario(e.target.value)} autoCapitalize="none" autoComplete="username" required /></Campo>
          <Campo etiqueta="Clave"><input type="password" value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="current-password" required={backend.modo !== 'demo'} /></Campo>
          {error && <div className="alerta-txt" role="alert">{error}</div>}
          <button className="btn primario bloque" disabled={ocupado}>{ocupado ? 'Ingresando…' : 'Ingresar'}</button>
        </form>
      </div>
    </div>
  );
}

function CambiarClave({ backend, onListo, onCancelar }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [error, setError] = useState('');
  const enviar = async (e) => {
    e.preventDefault();
    if (a.length < 8) return setError('Usa al menos 8 caracteres.');
    if (a !== b) return setError('Las dos claves no coinciden.');
    try { await backend.cambiarClave(a); onListo(); } catch (err) { setError(err.message); }
  };
  return (
    <div className="ingreso">
      <div className="arte"><ArteCancha /><h1>{onCancelar ? 'Cambiar mi clave' : 'Crea tu clave'}</h1><p>{onCancelar ? 'Escribe tu nueva clave dos veces.' : 'Es tu primer ingreso. Cambia la clave temporal por una tuya.'}</p></div>
      <div className="form">
        <form onSubmit={enviar}>
          <Campo etiqueta="Nueva clave"><input type="password" value={a} onChange={(e) => setA(e.target.value)} autoComplete="new-password" /></Campo>
          <Campo etiqueta="Repítela"><input type="password" value={b} onChange={(e) => setB(e.target.value)} autoComplete="new-password" /></Campo>
          {error && <div className="alerta-txt" role="alert">{error}</div>}
          <button className="btn primario bloque">Guardar clave</button>
          {onCancelar && <button type="button" className="btn bloque" onClick={onCancelar}>Cancelar</button>}
        </form>
      </div>
    </div>
  );
}

function Pos({ backend, onSalir }) {
  const [estado, setEstado] = useState(null);
  const [catalogo, setCatalogo] = useState(null);
  const [vista, setVista] = useState(vistaDelHash);
  const [toast, setToast] = useState(null);
  const [doc, setDoc] = useState(null);
  // Tirilla de cuadre, cierre o entrega de turno que queda en pantalla con su botón de imprimir.
  const [tirilla, setTirilla] = useState(null);
  const [errorCarga, setErrorCarga] = useState(null);
  const [cambiandoClave, setCambiandoClave] = useState(false);
  // Sin internet: se vende en este equipo y se sube al volver la conexión.
  const [sinConexion, setSinConexion] = useState(false);
  const [desde, setDesde] = useState(null);
  const [cola, setColaEstado] = useState(leerCola);
  const [subiendo, setSubiendo] = useState(false);
  const cambiarCola = useCallback((fn) => {
    const nueva = fn(leerCola());
    guardarCola(nueva);
    setColaEstado(nueva);
    return nueva;
  }, []);
  const marcarSinConexion = useCallback((v) => {
    setSinConexion(v);
    setDesde((d) => (v ? d || new Date().toISOString() : null));
  }, []);
  // Pestaña de cliente abierta (se recuerda en este equipo).
  const [cuentaSel, setCuentaSelEstado] = useState(() => { try { return localStorage.getItem('bahia-pos-cuenta'); } catch { return null; } });
  const setCuentaSel = useCallback((id) => {
    setCuentaSelEstado(id);
    try { id ? localStorage.setItem('bahia-pos-cuenta', id) : localStorage.removeItem('bahia-pos-cuenta'); } catch { /* sin almacenamiento */ }
  }, []);
  const timerToast = useRef(null);

  const avisar = useCallback((texto, tipo = 'ok') => {
    setToast({ texto, tipo });
    clearTimeout(timerToast.current);
    timerToast.current = setTimeout(() => setToast(null), tipo === 'error' ? 6000 : 2600);
  }, []);

  const refrescar = useCallback(async () => {
    try {
      const e = await backend.rpc('bpos_estado');
      setEstado(e);
      guardarEstado(e);
      marcarSinConexion(false);
      return e;
    } catch (err) {
      if (esSinConexion(err)) marcarSinConexion(true);
      throw err;
    }
  }, [backend, marcarSinConexion]);
  const refrescarCatalogo = useCallback(async () => {
    const c = await backend.rpc('bpos_catalogo');
    setCatalogo(c);
    guardarCatalogo(c);
    return c;
  }, [backend]);

  // Llama una función del POS y muestra el error si falla.
  const llamar = useCallback(async (nombre, args, { silencioso } = {}) => {
    try {
      return await backend.rpc(nombre, args);
    } catch (e) {
      if (!silencioso) avisar(e.message, 'error');
      if (/sesión del POS no es válida/.test(e.message)) setTimeout(onSalir, 1500);
      throw e;
    }
  }, [backend, avisar, onSalir]);

  /** Reemplaza una cuenta abierta en el estado local con la versión que devolvió el servidor. */
  const ponerCuenta = useCallback((c) => {
    setEstado((e) => {
      if (!e || !c) return e;
      const otras = e.cuentas.filter((x) => x.id !== c.id);
      return { ...e, cuentas: c.estado === 'abierta' ? [...otras, c].sort((a, b) => a.abierta_en.localeCompare(b.abierta_en)) : otras };
    });
  }, []);

  useEffect(() => {
    Promise.all([refrescar(), refrescarCatalogo()]).catch((e) => {
      // Sin internet al abrir: se trabaja con lo último que se guardó en este equipo.
      const [ce, cc] = [leerEstado(), leerCatalogo()];
      if (esSinConexion(e) && ce?.yo && cc?.productos) {
        setEstado((x) => x || { ...ce, ahora: new Date().toISOString() });
        setCatalogo((x) => x || cc);
        marcarSinConexion(true);
      } else if (esSinConexion(e)) {
        setErrorCarga('No hay conexión a internet y este equipo todavía no tiene el catálogo guardado. Conéctate una vez para poder vender sin internet.');
      } else setErrorCarga(e.message);
    });
  }, [refrescar, refrescarCatalogo, marcarSinConexion]);

  // El navegador avisa cuando se cae o vuelve la red: se revisa de una vez.
  useEffect(() => {
    const caida = () => marcarSinConexion(true);
    const vuelta = () => { refrescar().catch(() => {}); };
    window.addEventListener('offline', caida);
    window.addEventListener('online', vuelta);
    return () => { window.removeEventListener('offline', caida); window.removeEventListener('online', vuelta); };
  }, [refrescar, marcarSinConexion]);

  // Al volver la conexión se suben las ventas hechas sin internet (las que quedaron con error esperan «Reintentar»).
  const porSubir = cola.cuentas.filter((c) => !c.error && !c.conflicto && (c.cobrada || c.items.length > 0)).length;
  const subirPendientes = useCallback(async () => {
    setSubiendo(true);
    try {
      const r = await subirCola((p) => backend.rpc('bpos_venta_sin_conexion', { p }));
      setColaEstado(leerCola());
      if (r.subidas) avisar(`Se subieron ${r.subidas} cuenta${r.subidas === 1 ? '' : 's'} hecha${r.subidas === 1 ? '' : 's'} sin conexión`);
      for (const x of r.abiertas || []) avisar(`«${x.nombre}» quedó abierta con ${new Intl.NumberFormat('es-CO').format(x.saldo)} pesos por cobrar: en otro equipo le sumaron consumo.`, 'error');
      if (r.conflictos) avisar(`${r.conflictos} cuenta${r.conflictos === 1 ? '' : 's'} sin conexión cambió en otro equipo: un administrador debe revisarla en Venta.`, 'error');
      if (r.errores) avisar(`${r.errores} cuenta${r.errores === 1 ? '' : 's'} sin conexión no se pudo subir: revísala en Venta.`, 'error');
      if (r.sinConexion) marcarSinConexion(true);
      if (r.espera) avisar(`Ventas sin conexión por subir: ${r.espera}`, 'error');
      // Factura electrónica de lo cobrado sin conexión (pidió factura o pagó con datáfono): se emite ahora.
      let fe = 0;
      for (const id of r.facturar || []) {
        try {
          const x = await backend.facturacion({ accion: 'enviar', cuenta_id: id });
          if (['aceptada', 'enviada'].includes(x.cuenta?.fe_estado)) fe += 1;
        } catch { /* queda pendiente en Caja para reintentar */ }
      }
      if (fe) avisar(`${fe} factura${fe === 1 ? '' : 's'} electrónica${fe === 1 ? '' : 's'} de ventas sin conexión emitida${fe === 1 ? '' : 's'}`);
      if ((r.facturar || []).length > fe) avisar(`${r.facturar.length - fe} factura${r.facturar.length - fe === 1 ? '' : 's'} electrónica${r.facturar.length - fe === 1 ? '' : 's'} de ventas sin conexión quedó pendiente: reintenta desde Caja.`, 'error');
      if (r.subidas) refrescar().catch(() => {});
    } finally { setSubiendo(false); }
  }, [backend, avisar, refrescar, marcarSinConexion]);
  useEffect(() => {
    if (!sinConexion && estado && porSubir > 0 && !subiendo) subirPendientes();
  }, [sinConexion, estado?.turno?.id, porSubir]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sincroniza con los otros equipos (tablet, PC de caja) cada pocos segundos.
  useEffect(() => {
    let enCurso = false;
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible' || enCurso) return;
      enCurso = true;
      refrescar().catch(() => {}).finally(() => { enCurso = false; });
    }, 5000);
    const c = setInterval(() => { if (document.visibilityState === 'visible') refrescarCatalogo().catch(() => {}); }, 60000);
    return () => { clearInterval(t); clearInterval(c); };
  }, [refrescar, refrescarCatalogo]);

  useEffect(() => {
    const h = () => setVista(vistaDelHash());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  const ir = (v) => { setVista(v); try { history.replaceState(null, '', `#${v}`); } catch { /* vista previa */ } };

  const lanzarImpresion = useCallback(() => {
    try { window.print(); } catch { avisar('La impresión no está disponible aquí. Ábrelo desde el POS publicado.', 'error'); }
  }, [avisar]);
  /**
   * Imprime un documento. Con { ver: true } (cuadre, cierre y entrega de turno) además deja la tirilla en
   * pantalla con «Imprimir tirilla»: si el navegador no deja imprimir solo (iPad, iPhone) o se canceló el
   * diálogo, se imprime con un toque.
   */
  const imprimir = useCallback((d, { ver = false } = {}) => {
    setDoc(d);
    if (ver) setTirilla(d);
    setTimeout(lanzarImpresion, 60);
  }, [lanzarImpresion]);
  const imprimirTirilla = useCallback(() => {
    if (!tirilla) return;
    flushSync(() => setDoc(tirilla));
    lanzarImpresion();
  }, [tirilla, lanzarImpresion]);

  const ctx = useMemo(() => ({
    backend, estado, catalogo, refrescar, refrescarCatalogo, llamar, ponerCuenta, avisar, imprimir, ir, cuentaSel, setCuentaSel,
    esAdmin: estado?.yo?.rol === 'admin',
    config: catalogo?.config || {},
    sinConexion, desde, cola, cambiarCola, subirPendientes, subiendo,
  }), [backend, estado, catalogo, refrescar, refrescarCatalogo, llamar, ponerCuenta, avisar, imprimir, cuentaSel, setCuentaSel,
    sinConexion, desde, cola, cambiarCola, subirPendientes, subiendo]);

  if (errorCarga) {
    return (
      <div className="cargando">
        <h2>No pudimos cargar el POS</h2>
        <p style={{ maxWidth: 480 }}>{errorCarga}</p>
        <button className="btn" onClick={onSalir}>Volver a ingresar</button>
      </div>
    );
  }
  if (!estado || !catalogo) return <Cargando texto="Cargando cuentas y productos…" />;
  if (estado.yo?.debe_cambiar && backend.modo !== 'demo') return <CambiarClave backend={backend} onListo={refrescar} />;
  if (cambiandoClave) return <CambiarClave backend={backend} onListo={() => { setCambiandoClave(false); avisar('Clave actualizada'); }} onCancelar={() => setCambiandoClave(false)} />;

  const visibles = VISTAS.filter((v) => !v.admin || ctx.esAdmin);
  const actual = visibles.some((v) => v.id === vista) ? vista : 'venta';
  const papel = ctx.config.papel || '80';
  const ticketDe = (d) => (d.tipo === 'cierre'
    ? <TicketCierre r={d.datos} negocio={ctx.config.negocio} papel={papel} />
    : d.tipo === 'turno' ? <TicketTurno t={d.datos} negocio={ctx.config.negocio} papel={papel} />
    : <TicketCuenta cuenta={d.datos} tipo={d.tipo} negocio={ctx.config.negocio} papel={papel} propinaPct={Number(ctx.config.propina_pct ?? 10)}
        consumidorFinal={ctx.config.facturacion?.consumidor_final || '222222222222'} />);

  return (
    <PosCtx.Provider value={ctx}>
      <div className="app">
        <div>
          <header className="barra">
            <div className="marca">Bahía <b>Pádel</b> <small>POS</small></div>
            <nav className="tabs" aria-label="Secciones">
              {visibles.map((v) => (
                <button key={v.id} className="tab" aria-current={actual === v.id ? 'page' : undefined} onClick={() => ir(v.id)}>{v.texto}</button>
              ))}
            </nav>
            {ctx.config.facturacion?.activa && <span className="fe-pill" title="Facturación electrónica encendida">FE</span>}
            {sinConexion && <button className="sin-red-pill" onClick={() => ir('venta')} title="Las ventas se guardan en este equipo y se suben al volver el internet">Sin conexión{porSubir ? ` · ${porSubir} por subir` : ''}</button>}
            {!sinConexion && cola.cuentas.length > 0 && <button className="sin-red-pill subiendo" onClick={() => ir('venta')}>{subiendo ? 'Subiendo ventas…' : `${cola.cuentas.length} venta${cola.cuentas.length === 1 ? '' : 's'} sin subir`}</button>}
            <button className={`estado-caja ${estado.turno ? '' : 'cerrada'}`} onClick={() => ir('caja')}>
              <i />{estado.turno ? `Caja ${estado.turno.numero} abierta` : 'Caja cerrada'}
            </button>
            {estado.turno && (
              <button className={`turno-pill ${estado.mi_turno ? '' : 'sin'}`} onClick={() => ir('caja')} title={estado.mi_turno ? 'Tu turno está abierto' : 'No has abierto tu turno'}>
                {estado.mi_turno ? `Mi turno ${estado.mi_turno.numero}` : 'Sin turno'}
              </button>
            )}
            <div className="usuario">
              <button className="btn chico" title="Cambiar mi clave" disabled={backend.modo === 'demo'} onClick={() => setCambiandoClave(true)}>{estado.yo.nombre}{ctx.esAdmin ? ' · admin' : ''}</button>
              <button className="btn chico" onClick={onSalir}>Salir</button>
            </div>
          </header>
          {backend.modo === 'demo' && (
            <div className="demo-aviso">
              Modo demo con datos de ejemplo{backend.persistente ? ', guardados solo en este navegador' : ''}. Al conectar Supabase se usa la base real del club.
            </div>
          )}
        </div>
        <main className="contenido">
          {!sinConexion && cola.cuentas.length > 0 && actual === 'venta' && <PendientesSinConexion />}
          {sinConexion ? (actual === 'venta' ? <VentaSinConexion /> : <SinConexionAviso />) : (
            <>
              {actual === 'venta' && <Venta />}
              {actual === 'caja' && <Caja />}
              {actual === 'clientes' && <Clientes />}
              {actual === 'inventario' && <Inventario />}
              {actual === 'admin' && <Administracion />}
              {actual === 'ajustes' && <Ajustes />}
            </>
          )}
        </main>
      </div>
      {toast && <div className={`toast ${toast.tipo === 'error' ? 'error' : ''}`} role="status">{toast.texto}</div>}
      {tirilla && (
        <Modal titulo={tituloTirilla(tirilla)} onCerrar={() => setTirilla(null)} pie={<>
          <span className="suave peq" style={{ marginRight: 'auto' }}>¿No salió? Toca «Imprimir tirilla».</span>
          <button className="btn" onClick={() => setTirilla(null)}>Listo</button>
          <button className="btn primario foco" onClick={imprimirTirilla}>Imprimir tirilla</button>
        </>}>
          <div className="tirilla-papel">{ticketDe(tirilla)}</div>
        </Modal>
      )}
      {createPortal(doc ? ticketDe(doc) : null, document.getElementById('print-root'))}
      <style>{`@page { size: ${papel === '58' ? '58mm' : '80mm'} auto; margin: 0; }`}</style>
    </PosCtx.Provider>
  );
}
