import { useEffect, useState } from 'react';
import { usePos, Campo, Dinero, Seg, Confirmar } from './comun.jsx';
import { areaNombre } from '../lib/format.js';

export default function Ajustes() {
  const { config } = usePos();
  return (
    <div className="pagina">
      <h2>Ajustes</h2>
      <Impuestos />
      <Facturacion />
      <div className="rejilla2" style={{ alignItems: 'start' }}>
        <Negocio inicial={config.negocio || {}} />
        <Tarifas inicial={config.canchas || {}} />
      </div>
      <div className="rejilla2" style={{ alignItems: 'start' }}>
        <Generales />
        <Usuarios />
      </div>
      <Categorias />
    </div>
  );
}

const METODOS_FE = [['efectivo', 'Efectivo'], ['tarjeta', 'Datáfono (tarjeta)'], ['nequi', 'Nequi'], ['transferencia', 'Transferencia'], ['daviplata', 'Daviplata'], ['otro', 'Otro']];
const AREAS_FE = [['canchas', 'Canchas y clases'], ['bar', 'Bar'], ['cafeteria', 'Cafetería'], ['tienda', 'Pro shop'], ['otros', 'Otros']];

/** Selector de un ID de Siigo: lista si ya se conectó, número si no. */
function IdSiigo({ etiqueta, valor, opciones, onCambio, texto = (o) => o.nombre }) {
  return (
    <Campo etiqueta={etiqueta}>
      {opciones ? (
        <select value={valor ?? ''} onChange={(e) => onCambio(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Elegir…</option>
          {opciones.map((o) => <option key={o.id} value={o.id}>{texto(o)}</option>)}
          {valor && !opciones.some((o) => o.id === valor) && <option value={valor}>ID {valor} (guardado)</option>}
        </select>
      ) : (
        <input inputMode="numeric" value={valor ?? ''} placeholder="Conecta para elegir" onChange={(e) => onCambio(e.target.value.replace(/\D/g, '') ? Number(e.target.value.replace(/\D/g, '')) : null)} />
      )}
    </Campo>
  );
}

/** Interruptor y configuración de la factura electrónica con Siigo. */
function Facturacion() {
  const { config, catalogo, backend, avisar, refrescarCatalogo, llamar } = usePos();
  const [f, setF] = useState(() => ({ pagos: {}, impuestos: {}, codigos_area: {}, ...(config.facturacion || {}) }));
  const [cat, setCat] = useState(null);
  const [conexion, setConexion] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { backend.facturacion({ accion: 'estado' }).then(setConexion).catch((e) => setConexion({ error: e.message })); }, [backend]);
  const soloInc = config.impuestos?.solo_inc !== false;
  const claves = [...new Set([...(soloInc ? [] : ['IVA 19']), 'INC 8', ...catalogo.productos.filter((p) => p.activo && Number(p.impuesto_pct) > 0 && (!soloInc || p.impuesto === 'INC')).map((p) => `${p.impuesto} ${Number(p.impuesto_pct)}`)])];
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setDe = (grupo, k, v) => setF((x) => ({ ...x, [grupo]: { ...(x[grupo] || {}), [k]: v } }));
  // Lo que falta para poder encenderla: el datáfono siempre factura, así que su medio de pago en Siigo es obligatorio.
  const sinCodigo = catalogo.productos.filter((p) => p.activo && !String(p.codigo_siigo || '').trim()).length;
  const faltan = [
    !f.documento_id && 'tipo de documento',
    !f.vendedor_id && 'vendedor',
    !f.pagos?.efectivo && 'medio de pago Efectivo',
    !f.pagos?.tarjeta && 'medio de pago Datáfono',
    ...claves.filter((k) => !f.impuestos?.[k]).map((k) => `impuesto ${k}%`),
    sinCodigo > 0 && !f.codigo_generico && !Object.values(f.codigos_area || {}).some(Boolean)
      && `código de Siigo (${sinCodigo} producto${sinCodigo === 1 ? '' : 's'} sin código: pon uno genérico)`,
  ].filter(Boolean);
  const listo = faltan.length === 0;
  const guardar = async (cambios = {}) => {
    const nuevo = { ...f, ...cambios };
    await llamar('bpos_guardar_config', { p_clave: 'facturacion', p_valor: nuevo });
    setF(nuevo); await refrescarCatalogo();
    avisar(cambios.activa === true ? 'Facturación electrónica encendida' : cambios.activa === false ? 'Facturación electrónica apagada' : 'Configuración guardada');
  };
  const conectar = async () => {
    setOcupado(true);
    try { setCat(await backend.facturacion({ accion: 'catalogos' })); avisar('Conectado con Siigo'); }
    catch (e) { avisar(e.message, 'error'); } finally { setOcupado(false); }
  };
  return (
    <section className="tarjeta fe" style={{ display: 'grid', gap: 14 }}>
      <div className="fila entre">
        <div>
          <h3>Facturación electrónica (Siigo)</h3>
          <div className="peq suave">Con el módulo encendido, cada cuenta va <b>sin</b> factura electrónica por defecto: se emite cuando el cliente la pide (interruptor en la pre-cuenta o al cobrar) y siempre que se pague con datáfono. Se crea en Siigo y se envía a la DIAN. Apágalo para trabajar solo con comprobantes internos.</div>
        </div>
        <button className={`interruptor ${f.activa ? 'on' : ''}`} role="switch" aria-checked={Boolean(f.activa)} disabled={!f.activa && !listo}
          onClick={() => guardar({ activa: !f.activa }).catch(() => {})}>
          <i /><span>{f.activa ? 'Encendida' : 'Apagada'}</span>
        </button>
      </div>
      {!listo && <div className="etiqueta ambar" style={{ whiteSpace: 'normal', padding: '6px 10px' }}>
        {f.activa ? 'Revisa la configuración, falta: ' : 'Para encenderla conecta con Siigo, guarda la configuración y completa: '}{faltan.join(', ')}.</div>}
      <div className="fila entre conexion">
        <span className="peq">
          {conexion == null ? 'Revisando la conexión…'
            : conexion.error ? <span className="alerta-txt">{conexion.error}</span>
              : conexion.demo ? 'Modo demo: la conexión con Siigo es simulada.'
                : conexion.configurado ? <span className="ok-txt">Netlify tiene las credenciales de Siigo.</span>
                  : <span className="alerta-txt">Faltan en Netlify: {[!conexion.credenciales_siigo && 'SIIGO_USERNAME, SIIGO_ACCESS_KEY y SIIGO_PARTNER_ID', !conexion.clave_supabase && 'SUPABASE_SECRET_KEY'].filter(Boolean).join(' y ')}.</span>}
        </span>
        <button className="btn" disabled={ocupado} onClick={conectar}>{ocupado ? 'Conectando…' : cat ? 'Recargar listas de Siigo' : 'Conectar con Siigo'}</button>
      </div>
      <div className="rejilla2">
        <IdSiigo etiqueta="Tipo de documento (factura de venta)" valor={f.documento_id} opciones={cat?.documentos} onCambio={(v) => set('documento_id', v)}
          texto={(o) => `${o.nombre}${o.electronico ? ' · electrónica' : ''}`} />
        <IdSiigo etiqueta="Vendedor" valor={f.vendedor_id} opciones={cat?.vendedores} onCambio={(v) => set('vendedor_id', v)} />
      </div>
      <div>
        <b className="peq">Impuestos</b>
        <div className="rejilla3">
          {claves.map((k) => (
            <IdSiigo key={k} etiqueta={`${k}%`} valor={f.impuestos?.[k]} opciones={cat?.impuestos} onCambio={(v) => setDe('impuestos', k, v)}
              texto={(o) => `${o.nombre}${o.porcentaje != null ? ` (${o.porcentaje}%)` : ''}`} />
          ))}
        </div>
      </div>
      <div>
        <b className="peq">Medios de pago</b>
        <div className="rejilla3">
          {METODOS_FE.map(([k, n]) => <IdSiigo key={k} etiqueta={n} valor={f.pagos?.[k]} opciones={cat?.pagos} onCambio={(v) => setDe('pagos', k, v)} />)}
        </div>
      </div>
      <div>
        <b className="peq">Códigos de producto en Siigo</b>
        <p className="peq suave" style={{ margin: '2px 0 8px' }}>Cada producto usa su «Código en Siigo» (Inventario). Si no tiene, se usa el del área y, si no, el genérico.</p>
        <div className="rejilla3">
          {AREAS_FE.map(([k, n]) => <Campo key={k} etiqueta={n}><input value={f.codigos_area?.[k] || ''} onChange={(e) => setDe('codigos_area', k, e.target.value.trim())} placeholder="Código Siigo" /></Campo>)}
          <Campo etiqueta="Genérico"><input value={f.codigo_generico || ''} onChange={(e) => set('codigo_generico', e.target.value.trim())} placeholder="Código Siigo" /></Campo>
        </div>
      </div>
      <div className="rejilla2">
        <Campo etiqueta="Cliente sin documento (consumidor final)"><input value={f.consumidor_final || ''} onChange={(e) => set('consumidor_final', e.target.value.replace(/\D/g, ''))} placeholder="222222222222" /></Campo>
        <div style={{ display: 'grid', alignContent: 'end' }}>
          <label className="check"><input type="checkbox" checked={f.precios_con_impuesto !== false} onChange={(e) => set('precios_con_impuesto', e.target.checked)} /> Precios con impuesto incluido</label>
        </div>
      </div>
      <div className="fila">
        <label className="check"><input type="checkbox" checked={f.enviar_dian !== false} onChange={(e) => set('enviar_dian', e.target.checked)} /> Enviar a la DIAN al crearla</label>
        <label className="check"><input type="checkbox" checked={f.enviar_correo !== false} onChange={(e) => set('enviar_correo', e.target.checked)} /> Enviar por correo al cliente</label>
        <label className="check"><input type="checkbox" checked={f.crear_clientes !== false} onChange={(e) => set('crear_clientes', e.target.checked)} /> Crear en Siigo los clientes nuevos</label>
      </div>
      <div className="fila fin"><button className="btn primario" onClick={() => guardar().catch(() => {})}>Guardar configuración</button></div>
    </section>
  );
}

function useGuardarConfig() {
  const { llamar, refrescarCatalogo, avisar } = usePos();
  return async (clave, valor) => { await llamar('bpos_guardar_config', { p_clave: clave, p_valor: valor }); await refrescarCatalogo(); avisar('Ajuste guardado'); };
}

function Negocio({ inicial }) {
  const guardar = useGuardarConfig();
  const [f, setF] = useState({ nombre: '', nit: '', direccion: '', telefono: '', web: '', pie: '', ...inicial });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
      <h3>Datos del ticket</h3>
      <Campo etiqueta="Nombre"><input value={f.nombre} onChange={set('nombre')} /></Campo>
      <div className="rejilla2">
        <Campo etiqueta="NIT"><input value={f.nit} onChange={set('nit')} /></Campo>
        <Campo etiqueta="Teléfono"><input value={f.telefono} onChange={set('telefono')} /></Campo>
      </div>
      <div className="rejilla2">
        <Campo etiqueta="Dirección"><input value={f.direccion} onChange={set('direccion')} /></Campo>
        <Campo etiqueta="Página web"><input value={f.web} onChange={set('web')} placeholder="bahiapadel.com" /></Campo>
      </div>
      <Campo etiqueta="Pie del ticket"><input value={f.pie} onChange={set('pie')} /></Campo>
      <div className="fila fin"><button className="btn primario" onClick={() => guardar('negocio', f).catch(() => {})}>Guardar</button></div>
    </section>
  );
}

function Tarifas({ inicial }) {
  const guardar = useGuardarConfig();
  const [nombres, setNombres] = useState((inicial.nombres || ['Cancha 1', 'Cancha 2']).join(', '));
  const [primera, setPrimera] = useState(inicial.primera || '06:00');
  const [ultima, setUltima] = useState(inicial.ultima || '23:00');
  const [franjas, setFranjas] = useState(inicial.franjas || []);
  const setFr = (i, k, v) => setFranjas(franjas.map((f, j) => (j === i ? { ...f, [k]: v } : f)));
  const valido = franjas.every((f) => /^\d{2}:\d{2}$/.test(f.desde) && /^\d{2}:\d{2}$/.test(f.hasta) && f.desde < f.hasta && Number(f.hora) > 0);
  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
      <h3>Canchas y tarifas por franja</h3>
      <p className="peq suave" style={{ margin: 0 }}>El precio se calcula por bloques de 30 minutos según la franja en que empieza cada bloque.</p>
      <Campo etiqueta="Canchas (separadas por coma)"><input value={nombres} onChange={(e) => setNombres(e.target.value)} /></Campo>
      <div className="rejilla2">
        <Campo etiqueta="Primer turno"><input value={primera} onChange={(e) => setPrimera(e.target.value)} placeholder="06:00" /></Campo>
        <Campo etiqueta="Último inicio"><input value={ultima} onChange={(e) => setUltima(e.target.value)} placeholder="23:00" /></Campo>
      </div>
      <table>
        <thead><tr><th>Desde</th><th>Hasta</th><th className="n">Precio por hora</th><th /></tr></thead>
        <tbody>{franjas.map((f, i) => (
          <tr key={i}>
            <td><input value={f.desde} onChange={(e) => setFr(i, 'desde', e.target.value)} aria-label="Desde" /></td>
            <td><input value={f.hasta} onChange={(e) => setFr(i, 'hasta', e.target.value)} aria-label="Hasta" /></td>
            <td><Dinero valor={f.hora} onCambio={(v) => setFr(i, 'hora', v)} /></td>
            <td><button className="btn chico fantasma peligro" onClick={() => setFranjas(franjas.filter((_, j) => j !== i))} aria-label="Quitar franja">×</button></td>
          </tr>
        ))}</tbody>
      </table>
      <div className="fila entre">
        <button className="btn chico" onClick={() => setFranjas([...franjas, { desde: '00:00', hasta: '00:00', hora: 0 }])}>+ Franja</button>
        <button className="btn primario" disabled={!valido} onClick={() => guardar('canchas', {
          nombres: nombres.split(',').map((s) => s.trim()).filter(Boolean), primera, ultima,
          franjas: franjas.map((f) => ({ ...f, hora: Number(f.hora) })).sort((a, b) => a.desde.localeCompare(b.desde)),
        }).catch(() => {})}>Guardar tarifas</button>
      </div>
      {!valido && <div className="peq alerta-txt">Revisa las franjas: usa HH:MM, «desde» antes de «hasta» y un precio mayor que 0.</div>}
    </section>
  );
}

function Generales() {
  const { config } = usePos();
  const guardar = useGuardarConfig();
  const [propina, setPropina] = useState(Number(config.propina_pct ?? 10));
  const [desc, setDesc] = useState(Number(config.descuento_max_cajero_pct ?? 10));
  const [papel, setPapel] = useState(config.papel || '80');
  const [corte, setCorte] = useState(config.jornada_corte || '06:00');
  const corteOk = /^([01]\d|2[0-3]):[0-5]\d$/.test(corte);
  const todo = async () => {
    await guardar('propina_pct', Number(propina) || 0);
    await guardar('descuento_max_cajero_pct', Number(desc) || 0);
    await guardar('papel', papel);
    await guardar('jornada_corte', corte);
  };
  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
      <h3>Caja e impresión</h3>
      <div className="rejilla2">
        <Campo etiqueta="Propina sugerida (%)"><input inputMode="numeric" value={propina} onChange={(e) => setPropina(e.target.value.replace(/\D/g, ''))} /></Campo>
        <Campo etiqueta="Descuento máximo del cajero (%)"><input inputMode="numeric" value={desc} onChange={(e) => setDesc(e.target.value.replace(/\D/g, ''))} /></Campo>
      </div>
      <div className="campo"><span>Papel de la impresora térmica</span>
        <Seg etiqueta="Papel" valor={papel} onCambio={setPapel} opciones={[{ valor: '80', texto: '80 mm' }, { valor: '58', texto: '58 mm' }]} />
      </div>
      <Campo etiqueta="Hora en que cambia el día (para reportes)"><input value={corte} onChange={(e) => setCorte(e.target.value)} placeholder="06:00" style={{ maxWidth: 140 }} /></Campo>
      <p className="peq suave" style={{ margin: 0 }}>La caja nunca se cierra sola. Lo que se venda después de medianoche y antes de esta hora cuenta para el día anterior.</p>
      <div className="fila fin"><button className="btn primario" disabled={!corteOk} onClick={() => todo().catch(() => {})}>Guardar</button></div>
    </section>
  );
}

function Usuarios() {
  const { llamar, estado, avisar, backend } = usePos();
  const [lista, setLista] = useState([]);
  const [nuevo, setNuevo] = useState({ usuario: '', nombre: '', rol: 'cajero' });
  const [clave, setClave] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const recargar = () => llamar('bpos_usuarios_lista').then(setLista).catch(() => {});
  useEffect(() => { recargar(); }, [llamar]); // eslint-disable-line react-hooks/exhaustive-deps
  const guardar = async (u, cambios) => {
    const n = { ...u, ...cambios };
    setLista(await llamar('bpos_guardar_usuario', { p_user: u.user_id, p_nombre: n.nombre, p_rol: n.rol, p_activo: n.activo }));
    avisar('Usuario actualizado');
  };
  const gestionar = async (datos, titulo) => {
    setOcupado(true);
    try {
      const r = await backend.gestionUsuarios(datos);
      setClave({ titulo, usuario: datos.usuario, clave: r.clave_temporal });
      await recargar();
      if (datos.accion === 'crear') setNuevo({ usuario: '', nombre: '', rol: 'cajero' });
    } catch (e) { avisar(e.message, 'error'); } finally { setOcupado(false); }
  };
  const copiar = async () => { try { await navigator.clipboard.writeText(clave.clave); avisar('Clave copiada'); } catch { /* sin portapapeles */ } };
  const usuarioOk = /^[a-z0-9._-]{2,40}$/.test(nuevo.usuario.trim().toLowerCase());
  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
      <h3>Usuarios del POS</h3>
      <table className="apilar">
        <thead><tr><th>Usuario</th><th>Rol</th><th>Acceso</th><th /></tr></thead>
        <tbody>{lista.map((u) => (
          <tr key={u.user_id} className={u.activo ? '' : 'inactivo'}>
            <td data-l="Usuario"><b>{u.usuario}</b> <span className="suave peq">{u.nombre}</span>{u.debe_cambiar && <span className="etiqueta ambar" style={{ marginLeft: 6 }}>clave temporal</span>}</td>
            <td data-l="Rol">
              <select value={u.rol} disabled={u.user_id === estado.yo.user_id} onChange={(e) => guardar(u, { rol: e.target.value }).catch(() => {})} style={{ width: 'auto' }}>
                <option value="cajero">Cajero</option><option value="admin">Administrador</option>
              </select>
            </td>
            <td data-l="Acceso">
              <label className="check"><input type="checkbox" checked={u.activo} disabled={u.user_id === estado.yo.user_id} onChange={(e) => guardar(u, { activo: e.target.checked }).catch(() => {})} /> Activo</label>
            </td>
            <td data-l="">{u.user_id !== estado.yo.user_id && (
              <button className="btn chico" disabled={ocupado} onClick={() => gestionar({ accion: 'clave', usuario: u.usuario, user_id: u.user_id }, `Clave temporal de ${u.usuario}`)}>Restablecer clave</button>
            )}</td>
          </tr>
        ))}</tbody>
      </table>
      <div className="tarjeta" style={{ background: 'var(--arena)', boxShadow: 'none', display: 'grid', gap: 10 }}>
        <b>Crear usuario</b>
        <div className="rejilla3">
          <Campo etiqueta="Usuario (para ingresar)"><input value={nuevo.usuario} onChange={(e) => setNuevo({ ...nuevo, usuario: e.target.value.toLowerCase() })} placeholder="ej. mesero1" autoCapitalize="none" maxLength={40} /></Campo>
          <Campo etiqueta="Nombre"><input value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} placeholder="ej. Carlos" maxLength={60} /></Campo>
          <Campo etiqueta="Rol">
            <select value={nuevo.rol} onChange={(e) => setNuevo({ ...nuevo, rol: e.target.value })}><option value="cajero">Cajero</option><option value="admin">Administrador</option></select>
          </Campo>
        </div>
        <div className="fila entre">
          <span className="peq suave">Se genera una clave temporal; la persona la cambia en su primer ingreso.</span>
          <button className="btn primario" disabled={!usuarioOk || ocupado} onClick={() => gestionar({ accion: 'crear', ...nuevo, usuario: nuevo.usuario.trim() }, `Usuario ${nuevo.usuario.trim()} creado`)}>Crear usuario</button>
        </div>
        {backend.modo === 'demo' && <span className="peq suave">En la demo hay dos usuarios fijos (david y caja).</span>}
      </div>
      {clave && (
        <div className="tarjeta" style={{ background: '#eef6d6', boxShadow: 'none', borderColor: '#d4e59a', display: 'grid', gap: 8 }}>
          <b>{clave.titulo}</b>
          <div className="fila entre"><span>Usuario <b>{clave.usuario}</b> · clave temporal</span><code style={{ fontSize: 20, fontWeight: 800 }}>{clave.clave}</code></div>
          <div className="fila fin"><button className="btn chico" onClick={copiar}>Copiar clave</button><button className="btn chico fantasma" onClick={() => setClave(null)}>Listo</button></div>
          <span className="peq suave">Entrégasela a la persona; no se vuelve a mostrar.</span>
        </div>
      )}
    </section>
  );
}

function Categorias() {
  const { catalogo, llamar, refrescarCatalogo, avisar } = usePos();
  const [nueva, setNueva] = useState({ nombre: '', area: 'bar', color: '#0C3B45' });
  const guardar = async (c) => { await llamar('bpos_guardar_categoria', { p: c }); await refrescarCatalogo(); avisar('Guardado'); };
  const conteo = (id) => catalogo.productos.filter((p) => p.categoria_id === id && p.activo).length;
  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
      <h3>Categorías</h3>
      <table className="apilar">
        <thead><tr><th>Color</th><th>Nombre</th><th>Área en reportes</th><th>Activa</th></tr></thead>
        <tbody>{catalogo.categorias.map((c) => (
          <tr key={c.id} className={c.activo ? '' : 'inactivo'}>
            <td data-l="Color"><input type="color" defaultValue={c.color} onBlur={(e) => e.target.value !== c.color && guardar({ ...c, color: e.target.value }).catch(() => {})} aria-label="Color" style={{ width: 44, height: 36, padding: 2 }} /></td>
            <td data-l="Nombre"><input defaultValue={c.nombre} onBlur={(e) => e.target.value !== c.nombre && guardar({ ...c, nombre: e.target.value }).catch(() => {})} aria-label="Nombre" /> <span className="peq suave">{conteo(c.id)} productos</span></td>
            <td data-l="Área">
              <select value={c.area} onChange={(e) => guardar({ ...c, area: e.target.value }).catch(() => {})} aria-label="Área">
                {Object.entries(areaNombre).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </td>
            <td data-l="Activa"><input type="checkbox" checked={c.activo} onChange={(e) => guardar({ ...c, activo: e.target.checked }).catch(() => {})} aria-label="Activa" /></td>
          </tr>
        ))}</tbody>
      </table>
      <div className="fila">
        <input placeholder="Nueva categoría" value={nueva.nombre} onChange={(e) => setNueva({ ...nueva, nombre: e.target.value })} style={{ flex: 2 }} />
        <select value={nueva.area} onChange={(e) => setNueva({ ...nueva, area: e.target.value })} style={{ flex: 1 }} aria-label="Área">
          {Object.entries(areaNombre).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn" disabled={!nueva.nombre.trim()} onClick={() => guardar({ ...nueva, orden: catalogo.categorias.length + 1 }).then(() => setNueva({ ...nueva, nombre: '' })).catch(() => {})}>Agregar</button>
      </div>
      <p className="peq suave" style={{ margin: 0 }}>El área agrupa las ventas en los reportes: bar, cafetería, canchas y pro shop.</p>
    </section>
  );
}

/** El negocio solo cobra impoconsumo (INC 8 %), incluido en los precios. */
function Impuestos() {
  const { config, catalogo, refrescarCatalogo, avisar } = usePos();
  const guardar = useGuardarConfig();
  const [confirmar, setConfirmar] = useState(false);
  const soloInc = config.impuestos?.solo_inc !== false;
  const conIva = catalogo.productos.filter((p) => p.impuesto === 'IVA');
  const cambiar = async () => {
    try {
      await guardar('impuestos', { ...(config.impuestos || {}), solo_inc: !soloInc });
      if (!soloInc && conIva.length) { await refrescarCatalogo(); avisar(`${conIva.length} producto${conIva.length === 1 ? '' : 's'} pasaron a INC 8 %`); }
    } catch { /* aviso */ }
  };
  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 10 }}>
      <div className="fila entre">
        <div>
          <h3>Impuestos</h3>
          <div className="peq suave">
            {soloInc
              ? 'Solo impoconsumo (INC 8 %), incluido en los precios. No se cobra IVA: los productos se crean con INC 8 % o sin impuesto, y en el comprobante sale el INC desglosado.'
              : 'Se permiten productos con IVA además del impoconsumo.'}
          </div>
        </div>
        <button className={`interruptor ${soloInc ? 'on' : ''}`} role="switch" aria-checked={soloInc}
          onClick={() => (!soloInc && conIva.length ? setConfirmar(true) : cambiar())}>
          <i /><span>{soloInc ? 'Solo INC' : 'INC e IVA'}</span>
        </button>
      </div>
      {!soloInc && conIva.length > 0 && (
        <div className="peq suave">Con IVA: {conIva.map((p) => p.nombre).join(', ')}.</div>
      )}
      {confirmar && (
        <Confirmar titulo="Cobrar solo impoconsumo" boton={`Pasar ${conIva.length} a INC 8 %`}
          mensaje={`Estos productos tienen IVA y pasan a INC 8 % (el precio no cambia): ${conIva.map((p) => p.nombre).join(', ')}.`}
          onCerrar={() => setConfirmar(false)} onAceptar={async () => { setConfirmar(false); await cambiar(); }} />
      )}
    </section>
  );
}
