// Venta sin internet. Las pre-cuentas que estaban abiertas siguen aquí con sus productos: se les puede
// sumar consumo, imprimir la pre-cuenta, cobrar (un medio o mixto) y cerrar. También cuentas y ventas
// rápidas nuevas. Todo queda en este equipo y se sube solo cuando vuelve la conexión.
import { useMemo, useState } from 'react';
import { usePos, Modal, Dinero, Campo, Seg, PedirTexto } from './comun.jsx';
import { Catalogo, Totales } from './Venta.jsx';
import { pesos, num, hora, metodoNombre } from '../lib/format.js';
import { nuevaCuenta, totales, importe, comoCuenta as comoCuentaBase, copiaCuenta, pagosDe } from '../lib/sinConexion.js';
import { correoValido } from './Clientes.jsx';

/** Para el ticket: con el módulo encendido avisa que la factura electrónica sale al volver el internet. */
const usarComoCuenta = () => {
  const { config, catalogo } = usePos();
  const fe = Boolean(config.facturacion?.activa);
  return (c) => comoCuentaBase(c, catalogo.productos, fe);
};

const METODOS = ['efectivo', 'tarjeta', 'nequi', 'transferencia', 'daviplata', 'otro'];
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export default function VentaSinConexion() {
  const { estado, catalogo, cola, cambiarCola, avisar, imprimir, desde, config } = usePos();
  const comoCuenta = usarComoCuenta();
  const [sel, setSel] = useState(null);
  const [modal, setModal] = useState(null);
  const yo = estado.yo?.nombre || '';
  const propinaPct = Number(config.propina_pct ?? 10);

  // Pre-cuentas del servidor (como estaban al quedar sin internet) y las nuevas de este equipo.
  const entradaDe = (srvId) => cola.cuentas.find((c) => c.cuenta_id === srvId);
  const delServidor = (estado.cuentas || []).filter((c) => !entradaDe(c.id)?.cobrada);
  const vistas = [
    ...delServidor.map((c) => entradaDe(c.id) || {
      id: null, cuenta_id: c.id, base: copiaCuenta(c), nombre: c.nombre, items: [], propina: null, cobrada: false, virtual: true,
    }),
    ...cola.cuentas.filter((c) => !c.cuenta_id && !c.cobrada),
  ];
  const claveDe = (v) => v.cuenta_id || v.id;
  const vista = vistas.find((v) => claveDe(v) === sel) || null;
  const cobradas = cola.cuentas.filter((c) => c.cobrada);
  const totalCobrado = cobradas.reduce((a, c) => a + totales(c).cobrado, 0);

  const cambiarEntrada = (id, fn) => cambiarCola((c) => ({ ...c, cuentas: c.cuentas.map((x) => (x.id === id ? fn(x) : x)) }));
  /** La entrada de la cola de esta vista (la crea si es una pre-cuenta del servidor sin tocar). */
  const asegurar = (v) => {
    if (!v.virtual) return v;
    const srv = (estado.cuentas || []).find((c) => c.id === v.cuenta_id);
    let creada;
    cambiarCola((c) => { const [n, x] = nuevaCuenta(c, null, yo, srv); creada = x; return n; });
    return creada;
  };
  const abrir = (nombre) => {
    const n = norm(nombre);
    const ya = n && vistas.find((v) => norm(v.nombre) === n);
    if (ya) { setSel(claveDe(ya)); return ya; }
    let creada;
    cambiarCola((c) => { const [x, y] = nuevaCuenta(c, nombre, yo); creada = y; return x; });
    setSel(creada.id);
    return creada;
  };
  const agregarA = (destino, p, precio) => {
    const e = asegurar(destino);
    cambiarEntrada(e.id, (x) => {
      const i = x.items.findIndex((l) => l.producto_id === p.id && l.precio === precio && !p.precio_libre);
      const items = i >= 0
        ? x.items.map((l, k) => (k === i ? { ...l, cantidad: l.cantidad + 1 } : l))
        : [...x.items, { producto_id: p.id, nombre: p.nombre, precio, cantidad: 1 }];
      return { ...x, items, error: null };
    });
  };
  const elegir = (p) => {
    if (p.es_cancha) { avisar('Las canchas se registran cuando vuelva la conexión.', 'error'); return; }
    if (!p.precio_libre && !(Number(p.precio) > 0)) { avisar(`${p.nombre} no tiene precio.`, 'error'); return; }
    const destino = vista || abrir(`Venta rápida ${hora(new Date().toISOString())}`);
    if (p.precio_libre) { setModal({ tipo: 'precio', p, destino }); return; }
    agregarA(destino, p, Number(p.precio));
  };
  const cantidad = (k, q) => cambiarEntrada(vista.id, (x) => ({
    ...x, items: q <= 0 ? x.items.filter((_, j) => j !== k) : x.items.map((l, j) => (j === k ? { ...l, cantidad: q } : l)),
  }));
  const cobrar = ({ pagos, propina, ticket, fe, cliente }) => {
    const e = asegurar(vista);
    const hecha = new Date().toISOString();
    let lista;
    cambiarCola((c) => {
      const n = { ...c, cuentas: c.cuentas.map((x) => (x.id === e.id ? { ...x, cobrada: true, pagos, pago: undefined, propina, fe, cliente, hecha_en: hecha, error: null } : x)) };
      lista = n.cuentas.find((x) => x.id === e.id);
      return n;
    });
    if (ticket) imprimir({ tipo: 'comprobante', datos: comoCuenta(lista) });
    const tl = totales(lista);
    avisar(tl.cobrado ? `Cobrado ${pesos(tl.cobrado)} · ${lista.nombre}` : `Cuenta cerrada · ${lista.nombre}`);
    setSel(null);
  };
  const t = vista ? totales(vista) : null;

  return (
    <div className="pagina">
      <section className="aviso-sin-red" role="status">
        <b>Sin internet{desde ? ` desde las ${hora(desde)}` : ''}.</b> Las pre-cuentas abiertas siguen aquí con sus productos: puedes sumarles consumo, cobrarlas y cerrarlas.
        Todo queda guardado en este equipo y se sube solo cuando vuelva la conexión. No cierres sesión ni borres los datos del navegador.
        {!estado.turno && <> <b>La caja estaba cerrada:</b> lo cobrado se sube cuando se abra.</>}
        {cobradas.length > 0 && <div className="peq">Cobrado sin conexión: {cobradas.length} cuenta{cobradas.length === 1 ? '' : 's'} por {pesos(totalCobrado)}.</div>}
      </section>

      <div className="pestanas-barra">
        <div className="pestanas" role="tablist" aria-label="Cuentas">
          <button role="tab" className="pestana inicio" aria-selected={!vista} onClick={() => setSel(null)}>
            <b>Todas</b><span className="num">{vistas.length} abiertas</span>
          </button>
          {vistas.map((v) => (
            <button key={claveDe(v)} role="tab" className="pestana" aria-selected={claveDe(v) === sel} onClick={() => setSel(claveDe(v))} title={v.nombre}>
              <b>{v.nombre}</b><span className="num">{pesos(totales(v).porCobrar)}</span>
            </button>
          ))}
        </div>
        <div className="fila pestanas-acciones">
          <button className="btn" onClick={() => abrir(`Venta rápida ${hora(new Date().toISOString())}`)}>Venta rápida</button>
          <button className="btn primario" onClick={() => setModal({ tipo: 'nueva' })}>+ Cuenta</button>
        </div>
      </div>

      {!vista && (
        <div className="rejilla2" style={{ alignItems: 'start' }}>
          <section className="tarjeta" style={{ display: 'grid', gap: 10 }}>
            <h3>Pre-cuentas abiertas</h3>
            {vistas.length === 0 && <div className="vacio peq">No hay cuentas abiertas. Abre una con «+ Cuenta» o toca un producto para una venta rápida.</div>}
            {vistas.map((v) => {
              const tv = totales(v);
              const n = (v.base?.items.length || 0) + v.items.length;
              return (
                <button key={claveDe(v)} className="btn fila entre" style={{ justifyContent: 'space-between', width: '100%' }} onClick={() => setSel(claveDe(v))}>
                  <span style={{ textAlign: 'left' }}><b>{v.nombre}</b> <span className="peq suave">
                    {n} producto{n === 1 ? '' : 's'}
                    {v.items.length && v.base ? ` · ${v.items.length} agregado${v.items.length === 1 ? '' : 's'} sin conexión` : ''}
                    {v.base ? '' : ' · nueva'}</span></span>
                  <b className="num">{pesos(tv.porCobrar)}</b>
                </button>
              );
            })}
          </section>
          <section className="tarjeta" style={{ display: 'grid', gap: 10 }}>
            <h3>Cobradas sin conexión</h3>
            {cobradas.length === 0 && <div className="vacio peq">Todavía ninguna.</div>}
            {cobradas.map((c) => (
              <div key={c.id} className="fila entre">
                <span><b>{c.nombre}</b> <span className="peq suave">{c.numero_local} · {hora(c.hecha_en)} · {pagosDe(c).map((x) => metodoNombre[x.metodo]).join(' + ') || 'sin pago'}</span></span>
                <span className="fila" style={{ gap: 8 }}>
                  <b className="num">{pesos(totales(c).cobrado)}</b>
                  <button className="btn chico" onClick={() => imprimir({ tipo: 'comprobante', datos: comoCuenta(c) })}>Reimprimir</button>
                </span>
              </div>
            ))}
          </section>
        </div>
      )}

      <div className="venta">
        <Catalogo catalogo={catalogo} onElegir={elegir} />
        {vista ? (
          <div className="ticket">
            <div className="tarjeta" style={{ display: 'grid', gap: 12 }}>
              <div className="fila entre">
                <div>
                  <h3>{vista.nombre}</h3>
                  <div className="peq suave">{vista.base ? `Abierta ${hora(vista.base.abierta_en)}${vista.base.abierta_por ? ` por ${vista.base.abierta_por}` : ''} · sin conexión` : `${vista.numero_local} · nueva sin conexión`}</div>
                </div>
                <button className="btn chico" disabled={!t.subtotal} onClick={() => imprimir({ tipo: 'precuenta', datos: comoCuenta(vista) })}>Imprimir pre-cuenta</button>
              </div>
              <div className="lineas">
                {!vista.base?.items.length && !vista.items.length && <div className="vacio peq">Toca productos para agregarlos.</div>}
                {(vista.base?.items || []).map((i) => (
                  <div className="linea fija" key={i.id}>
                    <div><div className="nom">{i.nombre}</div><div className="peq suave">{num(i.cantidad)} × {pesos(i.precio)}{i.nota ? ` · ${i.nota}` : ''}</div></div>
                    <div className="imp num">{pesos(i.importe)}</div>
                  </div>
                ))}
                {vista.items.map((i, k) => (
                  <div className="linea" key={`${i.producto_id}-${k}`}>
                    <div><div className="nom">{i.nombre}</div><div className="peq suave">{pesos(i.precio)} c/u{vista.base ? ' · agregado sin conexión' : ''}</div></div>
                    <div className="imp num">{pesos(importe(i))}</div>
                    <div className="fila" style={{ gap: 6 }}>
                      <div className="stepper" aria-label={`Cantidad de ${i.nombre}`}>
                        <button onClick={() => cantidad(k, i.cantidad - 1)} aria-label="Quitar uno">−</button>
                        <span className="num">{num(i.cantidad)}</span>
                        <button onClick={() => cantidad(k, i.cantidad + 1)} aria-label="Agregar uno">+</button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {vista.base?.items.length > 0 && <p className="peq suave" style={{ margin: 0 }}>Lo que ya tenía la cuenta no se puede cambiar sin conexión; lo nuevo sí.</p>}
              <Totales c={{ ...t, saldo: t.porCobrar, pagado: vista.base?.pagado || 0 }} />
              <button className="btn cobrar" disabled={!t.subtotal && !vista.base} onClick={() => setModal({ tipo: 'cobrar' })}>
                {t.porCobrar > 0 ? `Cobrar y cerrar ${pesos(t.porCobrar)}` : 'Cerrar cuenta'}
              </button>
              <div className="acciones">
                {!vista.base && <button className="btn" onClick={() => setModal({ tipo: 'nombre' })}>Cambiar nombre</button>}
                {!vista.base && <button className="btn peligro" onClick={() => setModal({ tipo: 'borrar' })}>Borrar cuenta</button>}
                {vista.base && vista.items.length > 0 && <button className="btn" onClick={() => setModal({ tipo: 'deshacer' })}>Quitar lo agregado sin conexión</button>}
              </div>
            </div>
          </div>
        ) : (
          <div className="ticket"><div className="tarjeta vacio">Elige una cuenta, ábrela con «+ Cuenta» o toca un producto para una venta rápida.</div></div>
        )}
      </div>

      {modal?.tipo === 'nueva' && (
        <PedirTexto titulo="Nueva cuenta sin conexión" etiqueta="Nombre del cliente o mesa" boton="Abrir" minimo={1}
          onCerrar={() => setModal(null)} onAceptar={(txt) => { abrir(txt); }} />
      )}
      {modal?.tipo === 'nombre' && vista && (
        <PedirTexto titulo="Cambiar nombre" etiqueta="Nombre del cliente o mesa" boton="Guardar" minimo={1} onCerrar={() => setModal(null)}
          onAceptar={(txt) => {
            if (vistas.some((v) => claveDe(v) !== claveDe(vista) && norm(v.nombre) === norm(txt))) {
              avisar('Ya hay otra cuenta con ese nombre.', 'error');
              throw new Error('repetido');
            }
            cambiarEntrada(vista.id, (x) => ({ ...x, nombre: txt.replace(/\s+/g, ' ').trim().slice(0, 80) }));
          }} />
      )}
      {(modal?.tipo === 'borrar' || modal?.tipo === 'deshacer') && vista && (
        <Modal titulo={modal.tipo === 'borrar' ? `Borrar ${vista.nombre}` : `Quitar lo agregado a ${vista.nombre}`} onCerrar={() => setModal(null)} pie={<>
          <button className="btn" onClick={() => setModal(null)}>Volver</button>
          <button className="btn peligro" onClick={() => {
            cambiarCola((c) => ({ ...c, cuentas: c.cuentas.filter((x) => x.id !== vista.id) }));
            if (modal.tipo === 'borrar') setSel(null);
            setModal(null);
          }}>{modal.tipo === 'borrar' ? 'Borrar' : 'Quitar'}</button>
        </>}>
          <p style={{ margin: 0 }}>
            {modal.tipo === 'borrar' ? 'Se borra de este equipo y no se sube.' : 'Se quitan los productos agregados sin conexión; lo que ya tenía la cuenta no cambia.'}
            {' '}{vista.items.length ? `${vista.items.length} producto${vista.items.length === 1 ? '' : 's'} por ${pesos(totales(vista).nuevos)}.` : ''}
          </p>
        </Modal>
      )}
      {modal?.tipo === 'precio' && (
        <PrecioLibre p={modal.p} onCerrar={() => setModal(null)} onListo={(v) => { agregarA(modal.destino, modal.p, v); setModal(null); }} />
      )}
      {modal?.tipo === 'cobrar' && vista && (
        <CobrarSinConexion cuenta={vista} propinaPct={propinaPct} feActiva={Boolean(config.facturacion?.activa)} onCerrar={() => setModal(null)} onCobrar={(x) => { cobrar(x); setModal(null); }} />
      )}
    </div>
  );
}

function PrecioLibre({ p, onCerrar, onListo }) {
  const [v, setV] = useState(Number(p.precio) || '');
  return (
    <Modal titulo={p.nombre} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!(v > 0)} onClick={() => onListo(Number(v))}>Agregar</button>
    </>}>
      <Dinero etiqueta="Valor" valor={v} onCambio={setV} autoFocus grande />
    </Modal>
  );
}

/** Dos líneas para empezar un pago mixto: efectivo y datáfono; la última se llena sola con lo que falta. */
const filasMixto = () => [{ metodo: 'efectivo', monto: '', ref: '', tocada: false }, { metodo: 'tarjeta', monto: '', ref: '', tocada: false }];
function rellenar(fs, total) {
  const u = fs[fs.length - 1];
  if (!u || u.tocada) return fs;
  const otros = fs.slice(0, -1).reduce((a, f) => a + (Number(f.monto) || 0), 0);
  return [...fs.slice(0, -1), { ...u, monto: otros > 0 && total - otros > 0 ? total - otros : '' }];
}

function CobrarSinConexion({ cuenta, propinaPct, feActiva, onCerrar, onCobrar }) {
  const base = cuenta.base;
  // Factura electrónica: apagada por defecto (o como la dejó el cliente en la pre-cuenta); con datáfono va siempre.
  const [pideFe, setPideFe] = useState(Boolean(base?.fe_solicitada));
  const [doc, setDoc] = useState(base?.cliente_doc || '');
  const [correo, setCorreo] = useState('');
  const [nombreFe, setNombreFe] = useState(base?.cliente_nombre && base.cliente_nombre !== cuenta.nombre ? base.cliente_nombre : '');
  const t0 = totales({ ...cuenta, propina: 0 });
  const [conPropina, setConPropina] = useState(() => Boolean(base && base.propina > 0));
  // Propina: la que ya tenía la cuenta si no se agregó nada; si no, el porcentaje sobre el subtotal.
  const pctValor = Math.round(t0.subtotal * propinaPct / 100);
  const propina = !conPropina ? 0 : base && base.propina > 0 && t0.nuevos === 0 ? base.propina : pctValor;
  const t = totales({ ...cuenta, propina });
  const total = t.porCobrar;
  const [modo, setModo] = useState('uno');
  const [metodo, setMetodo] = useState('efectivo');
  const [recibido, setRecibido] = useState('');
  const [referencia, setReferencia] = useState('');
  const [filas, setFilas] = useState(filasMixto);
  const [ticket, setTicket] = useState(true);
  const filasVis = rellenar(filas, total);
  const sumaMx = filasVis.reduce((a, f) => a + (Number(f.monto) || 0), 0);
  const faltaMx = total - sumaMx;
  const setFila = (k, cambio) => setFilas((fs) => fs.map((f, j) => (j === k ? { ...f, ...cambio, tocada: f.tocada || 'monto' in cambio } : f)));
  const efectivo = metodo === 'efectivo';
  const cambio = efectivo && recibido !== '' ? Number(recibido) - total : 0;
  const opciones = useMemo(() => METODOS.map((m) => ({ valor: m, texto: metodoNombre[m] })), []);

  let ok;
  let pagos;
  if (total <= 0) {
    ok = total === 0;
    pagos = [];
  } else if (modo === 'uno') {
    ok = !efectivo || recibido === '' || Number(recibido) >= total;
    pagos = [{ metodo, monto: total, recibido: efectivo ? Number(recibido || total) : null, referencia: efectivo ? null : referencia.trim() || null }];
  } else {
    const llenas = filasVis.filter((f) => Number(f.monto) > 0);
    ok = faltaMx === 0 && llenas.length > 0 && llenas.filter((f) => f.metodo === 'efectivo').length <= 1;
    pagos = llenas.map((f) => ({ metodo: f.metodo, monto: Number(f.monto), recibido: f.metodo === 'efectivo' ? Number(f.monto) : null, referencia: f.ref.trim() || null }));
  }

  const datafono = (base?.pagos || []).some((x) => x.metodo === 'tarjeta') || pagos.some((x) => x.metodo === 'tarjeta');
  const conFe = feActiva && (datafono || pideFe);
  if (conFe && !correoValido(correo)) ok = false;
  const enviar = () => onCobrar({
    pagos, propina, ticket,
    fe: feActiva ? (datafono ? true : pideFe) : null,
    cliente: conFe ? { nombre: nombreFe.trim(), documento: doc.trim(), email: correo.trim() } : null,
  });

  return (
    <Modal titulo={`${total > 0 ? 'Cobrar' : 'Cerrar'} sin conexión · ${cuenta.nombre}`} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn cobrar" disabled={!ok} onClick={enviar}>
        {total > 0 ? `Cobrar y cerrar ${pesos(total)}` : 'Cerrar cuenta'}
      </button>
    </>}>
      <div className="monto-grande">{pesos(Math.max(total, 0))}</div>
      {base?.pagado > 0 && <div className="peq suave">Ya tenía pagado {pesos(base.pagado)} de {pesos(t.total)}.</div>}
      {total < 0 && <div className="peq alerta-txt">Lo pagado supera el total sin propina: deja la propina.</div>}
      {propinaPct > 0 && (
        <label className="check"><input type="checkbox" checked={conPropina} onChange={(e) => setConPropina(e.target.checked)} />
          {' '}Propina voluntaria {base && base.propina > 0 && t0.nuevos === 0 ? `(la que tenía: ${pesos(base.propina)})` : `${propinaPct}% (${pesos(pctValor)})`}</label>
      )}
      {total > 0 && (
        <>
          <Seg etiqueta="Forma de pago" valor={modo} onCambio={setModo}
            opciones={[{ valor: 'uno', texto: 'Un medio' }, { valor: 'mixto', texto: 'Pago mixto (varios medios)' }]} />
          {modo === 'uno' ? (
            <>
              <Seg etiqueta="Medio de pago" valor={metodo} onCambio={setMetodo} opciones={opciones} />
              {efectivo ? (
                <>
                  <Dinero etiqueta="Recibido (opcional, para el cambio)" valor={recibido} onCambio={setRecibido} />
                  {recibido !== '' && <div className={cambio >= 0 ? 'ok-txt' : 'peq alerta-txt'}>{cambio >= 0 ? `Cambio: ${pesos(cambio)}` : 'El efectivo no alcanza.'}</div>}
                </>
              ) : (
                <Campo etiqueta="Referencia (opcional)"><input value={referencia} onChange={(e) => setReferencia(e.target.value)} maxLength={60} placeholder="Ej. últimos 4 dígitos, aprobación" /></Campo>
              )}
            </>
          ) : (
            <div className="mixto">
              {filasVis.map((f, k) => (
                <div className="mixto-fila" key={k}>
                  <select aria-label={`Medio de pago ${k + 1}`} value={f.metodo} onChange={(e) => setFila(k, { metodo: e.target.value })}>
                    {METODOS.map((m) => <option key={m} value={m}>{metodoNombre[m]}</option>)}
                  </select>
                  <Dinero valor={f.monto} onCambio={(v) => setFila(k, { monto: v })}
                    placeholder={k === filasVis.length - 1 && faltaMx > 0 ? new Intl.NumberFormat('es-CO').format(faltaMx) : '0'} />
                  <button type="button" className="btn chico fantasma peligro" disabled={filas.length <= 2} onClick={() => setFilas((fs) => fs.filter((_, j) => j !== k))} aria-label={`Quitar medio ${k + 1}`}>×</button>
                  {f.metodo !== 'efectivo' && (
                    <input className="mixto-ref" aria-label={`Referencia ${k + 1}`} value={f.ref} onChange={(e) => setFila(k, { ref: e.target.value })} maxLength={60}
                      placeholder={`Referencia ${metodoNombre[f.metodo].toLowerCase()} (opcional)`} />
                  )}
                </div>
              ))}
              <div className="fila entre">
                <button type="button" className="btn chico" disabled={filas.length >= 6}
                  onClick={() => setFilas((fs) => [...rellenar(fs, total).map((f) => ({ ...f, tocada: true })), { metodo: 'transferencia', monto: '', ref: '', tocada: false }])}>+ Otro medio</button>
                <span className={`peq ${faltaMx < 0 ? 'alerta-txt' : 'suave'}`}>
                  {faltaMx === 0 ? 'Cubre todo el saldo' : faltaMx > 0 ? `Quedan ${pesos(faltaMx)} por cobrar` : `Sobran ${pesos(-faltaMx)}`}
                </span>
              </div>
            </div>
          )}
        </>
      )}
      {feActiva && (
        <div className={`fe-switch ${conFe ? 'on' : ''}`}>
          <label className="check">
            <input type="checkbox" checked={conFe} disabled={datafono} onChange={(e) => setPideFe(e.target.checked)} />
            <span><b>Factura electrónica</b><br />
              <span className="peq suave">{datafono ? 'Pago con datáfono: siempre va con factura electrónica.' : 'Apagada por defecto. Préndela si el cliente la pide.'} Se emite cuando vuelva el internet.</span>
            </span>
          </label>
        </div>
      )}
      {conFe && (
        <div className="rejilla2">
          <Campo etiqueta="A nombre de (opcional)"><input value={nombreFe} onChange={(e) => setNombreFe(e.target.value)} maxLength={120} placeholder={cuenta.nombre} /></Campo>
          <Campo etiqueta="Cédula o NIT"><input value={doc} onChange={(e) => setDoc(e.target.value)} maxLength={30} placeholder="Vacío = consumidor final" inputMode="numeric" /></Campo>
          <Campo etiqueta="Correo para la factura (opcional)"><input type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} maxLength={120} placeholder="cliente@correo.com" /></Campo>
          {!correoValido(correo) && <div className="peq alerta-txt" style={{ alignSelf: 'end' }}>Revisa el correo.</div>}
        </div>
      )}
      <label className="check"><input type="checkbox" checked={ticket} onChange={(e) => setTicket(e.target.checked)} /> Imprimir comprobante</label>
      <p className="peq suave" style={{ margin: 0 }}>Queda guardado en este equipo y se cierra en la caja cuando vuelva el internet.{conFe ? ' La factura electrónica sale en ese momento.' : ''}</p>
    </Modal>
  );
}

/** Las demás secciones necesitan internet. */
export function SinConexionAviso() {
  const { ir } = usePos();
  return (
    <div className="pagina">
      <section className="tarjeta vacio" style={{ display: 'grid', gap: 12, justifyItems: 'center' }}>
        <h2 style={{ margin: 0 }}>Sin conexión a internet</h2>
        <p style={{ margin: 0 }}>Esta sección vuelve sola cuando regrese la conexión. Mientras tanto se puede vender y cobrar en Venta: todo queda en este equipo y se sube después.</p>
        <button className="btn primario" onClick={() => ir('venta')}>Ir a Venta</button>
      </section>
    </div>
  );
}

/** Con internet: lo hecho sin conexión que sigue en este equipo (subiendo, con error o en conflicto). */
export function PendientesSinConexion() {
  const { cola, cambiarCola, subirPendientes, subiendo, esAdmin, imprimir } = usePos();
  const comoCuenta = usarComoCuenta();
  const [ver, setVer] = useState(false);
  const [descartar, setDescartar] = useState(null);
  const conError = cola.cuentas.filter((c) => c.error && !c.conflicto);
  const conflictos = cola.cuentas.filter((c) => c.conflicto);
  const reintentar = async () => {
    cambiarCola((c) => ({ ...c, cuentas: c.cuentas.map((x) => (x.conflicto ? x : { ...x, error: null })) }));
    await subirPendientes();
  };
  const aparte = async (id) => {
    cambiarCola((c) => ({ ...c, cuentas: c.cuentas.map((x) => (x.id === id ? { ...x, aparte: true } : x)) }));
    await subirPendientes();
  };
  const estadoDe = (c) => {
    if (c.cobrada) return `${c.cuenta_id ? 'Pre-cuenta cobrada y cerrada' : 'Venta cobrada'} · ${pagosDe(c).map((x) => metodoNombre[x.metodo]).join(' + ') || 'sin pago'}`;
    return c.cuenta_id ? 'Consumo agregado a su pre-cuenta' : 'Cuenta abierta sin cobrar';
  };
  return (
    <section className="aviso-sin-red" role="status" style={{ marginBottom: 12 }}>
      <div className="fila entre">
        <span>
          <b>{cola.cuentas.length} cuenta{cola.cuentas.length === 1 ? '' : 's'} hecha{cola.cuentas.length === 1 ? '' : 's'} sin conexión en este equipo</b>
          {subiendo ? ' · subiendo…' : conflictos.length ? ` · ${conflictos.length} necesita${conflictos.length === 1 ? '' : 'n'} revisión` : conError.length ? ` · ${conError.length} con problema` : ' · por subir'}
        </span>
        <span className="fila" style={{ gap: 8 }}>
          <button className="btn chico" onClick={() => setVer(true)}>Ver</button>
          <button className="btn chico primario" disabled={subiendo} onClick={reintentar}>Subir ahora</button>
        </span>
      </div>
      {ver && (
        <Modal titulo="Hecho sin conexión en este equipo" ancho onCerrar={() => setVer(false)} pie={<button className="btn" onClick={() => setVer(false)}>Cerrar</button>}>
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>N°</th><th>Cuenta</th><th>Estado</th><th className="n">Valor</th><th /></tr></thead>
            <tbody>{cola.cuentas.map((c) => {
              const tc = totales(c);
              return (
                <tr key={c.id}>
                  <td data-l="N°">{c.numero_local}<div className="peq suave">{hora(c.hecha_en || c.creada_en)} · {c.hecha_por}</div></td>
                  <td data-l="Cuenta">{c.nombre}<div className="peq suave">{c.items.length} producto{c.items.length === 1 ? '' : 's'} nuevo{c.items.length === 1 ? '' : 's'}</div></td>
                  <td data-l="Estado">{estadoDe(c)}
                    {c.error && <div className="peq" style={{ color: 'var(--alerta)' }}>{c.error}</div>}
                    {c.conflicto && <div className="peq suave">{esAdmin ? 'Revisa esa cuenta en la caja y decide: registrar lo cobrado aquí como venta aparte o descartarlo.' : 'Un administrador debe revisarla.'}</div>}</td>
                  <td className="n" data-l="Valor">{pesos(c.cobrada ? tc.cobrado : tc.nuevos)}</td>
                  <td data-l="">
                    <span className="fila" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <button className="btn chico" onClick={() => imprimir({ tipo: c.cobrada ? 'comprobante' : 'precuenta', datos: comoCuenta(c) })}>Imprimir</button>
                      {esAdmin && c.conflicto && <button className="btn chico primario" disabled={subiendo} onClick={() => aparte(c.id)}>Registrar como venta aparte</button>}
                      {esAdmin && <button className="btn chico peligro" onClick={() => setDescartar(c)}>Descartar</button>}
                    </span>
                  </td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </Modal>
      )}
      {descartar && (
        <PedirTexto titulo={`Descartar ${descartar.numero_local}`} peligro boton="Descartar" minimo={10} multilinea
          mensaje={`${descartar.nombre} · ${pesos(descartar.cobrada ? totales(descartar).cobrado : totales(descartar).nuevos)}. ${descartar.cobrada ? 'Ya se cobró: si la descartas, ese dinero no queda en ninguna caja.' : ''} Se borra de este equipo y no se sube.`}
          onCerrar={() => setDescartar(null)}
          onAceptar={() => { cambiarCola((c) => ({ ...c, cuentas: c.cuentas.filter((x) => x.id !== descartar.id) })); }} />
      )}
    </section>
  );
}
