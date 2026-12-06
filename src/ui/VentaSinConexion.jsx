// Venta sin internet: cuentas guardadas en este equipo, cobro e impresión. Se suben solas al volver la conexión.
import { useMemo, useState } from 'react';
import { usePos, Modal, Dinero, Campo, Seg, PedirTexto } from './comun.jsx';
import { Catalogo, Totales } from './Venta.jsx';
import { pesos, num, hora, metodoNombre } from '../lib/format.js';
import { nuevaCuenta, totales, importe, comoCuenta } from '../lib/sinConexion.js';

const METODOS = ['efectivo', 'tarjeta', 'nequi', 'transferencia', 'daviplata', 'otro'];
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export default function VentaSinConexion() {
  const { estado, catalogo, cola, cambiarCola, avisar, imprimir, desde, config } = usePos();
  const [sel, setSel] = useState(() => cola.cuentas.find((c) => !c.cobrada)?.id || null);
  const [modal, setModal] = useState(null);
  const yo = estado.yo?.nombre || '';
  const abiertas = cola.cuentas.filter((c) => !c.cobrada);
  const cobradas = cola.cuentas.filter((c) => c.cobrada);
  const cuenta = abiertas.find((c) => c.id === sel) || null;
  const delServidor = estado.cuentas || [];
  const propinaPct = Number(config.propina_pct ?? 10);
  const totalCobrado = cobradas.reduce((a, c) => a + totales(c).total, 0);

  const abrir = (nombre) => {
    const ya = abiertas.find((c) => norm(c.nombre) === norm(nombre) && nombre);
    if (ya) { setSel(ya.id); return ya; }
    let creada;
    cambiarCola((c) => { const [n, x] = nuevaCuenta(c, nombre, yo); creada = x; return n; });
    setSel(creada.id);
    return creada;
  };
  const cambiarCuenta = (id, fn) => cambiarCola((c) => ({ ...c, cuentas: c.cuentas.map((x) => (x.id === id ? fn(x) : x)) }));
  const agregarA = (destino, p, precio) => cambiarCuenta(destino.id, (x) => {
    const i = x.items.findIndex((l) => l.producto_id === p.id && l.precio === precio && !p.precio_libre);
    const items = i >= 0
      ? x.items.map((l, k) => (k === i ? { ...l, cantidad: l.cantidad + 1 } : l))
      : [...x.items, { producto_id: p.id, nombre: p.nombre, precio, cantidad: 1 }];
    return { ...x, items, error: null };
  });
  const elegir = (p) => {
    if (p.es_cancha) { avisar('Las canchas se registran cuando vuelva la conexión.', 'error'); return; }
    if (!p.precio_libre && !(Number(p.precio) > 0)) { avisar(`${p.nombre} no tiene precio.`, 'error'); return; }
    const destino = cuenta || abrir(`Venta rápida ${hora(new Date().toISOString())}`);
    if (p.precio_libre) { setModal({ tipo: 'precio', p, destino }); return; }
    agregarA(destino, p, Number(p.precio));
  };
  const cantidad = (k, q) => cambiarCuenta(cuenta.id, (x) => ({
    ...x, items: q <= 0 ? x.items.filter((_, j) => j !== k) : x.items.map((l, j) => (j === k ? { ...l, cantidad: q } : l)),
  }));
  const cobrar = ({ pago, propina, ticket }) => {
    const hecha = new Date().toISOString();
    let lista;
    cambiarCola((c) => {
      const n = { ...c, cuentas: c.cuentas.map((x) => (x.id === cuenta.id ? { ...x, cobrada: true, pago, propina, hecha_en: hecha, error: null } : x)) };
      lista = n.cuentas.find((x) => x.id === cuenta.id);
      return n;
    });
    if (ticket) imprimir({ tipo: 'comprobante', datos: comoCuenta(lista, catalogo.productos) });
    avisar(`Cobrado ${pesos(pago.monto)} · ${lista.numero_local}`);
    setSel(null);
  };
  const cuentaServidor = cuenta && delServidor.find((c) => norm(c.nombre) === norm(cuenta.nombre));

  return (
    <div className="pagina">
      <section className="aviso-sin-red" role="status">
        <b>Sin internet{desde ? ` desde las ${hora(desde)}` : ''}.</b> Las ventas quedan guardadas en este equipo y se suben solas cuando vuelva la conexión.
        No cierres sesión ni borres los datos del navegador.
        {!estado.turno && <> <b>La caja estaba cerrada:</b> las ventas se suben cuando se abra.</>}
        {cobradas.length > 0 && <div className="peq">Cobrado sin conexión: {cobradas.length} venta{cobradas.length === 1 ? '' : 's'} por {pesos(totalCobrado)}.</div>}
      </section>

      <div className="pestanas-barra">
        <div className="pestanas" role="tablist" aria-label="Cuentas sin conexión">
          <button role="tab" className="pestana inicio" aria-selected={!cuenta} onClick={() => setSel(null)}>
            <b>Todas</b><span className="num">{abiertas.length} abiertas</span>
          </button>
          {abiertas.map((c) => (
            <button key={c.id} role="tab" className="pestana" aria-selected={c.id === cuenta?.id} onClick={() => setSel(c.id)} title={c.nombre}>
              <b>{c.nombre}</b><span className="num">{pesos(totales(c).total)}</span>
            </button>
          ))}
        </div>
        <div className="fila pestanas-acciones">
          <button className="btn" onClick={() => abrir(`Venta rápida ${hora(new Date().toISOString())}`)}>Venta rápida</button>
          <button className="btn primario" onClick={() => setModal({ tipo: 'nueva' })}>+ Cuenta</button>
        </div>
      </div>

      {!cuenta && (
        <div className="rejilla2" style={{ alignItems: 'start' }}>
          <section className="tarjeta" style={{ display: 'grid', gap: 10 }}>
            <h3>Cuentas abiertas antes de quedar sin internet</h3>
            {delServidor.length === 0 && <div className="vacio peq">No había cuentas abiertas.</div>}
            {delServidor.map((c) => (
              <div key={c.id} className="fila entre">
                <span><b>{c.nombre}</b> <span className="peq suave">{pesos(c.saldo)} por cobrar</span></span>
                <button className="btn chico" onClick={() => abrir(c.nombre)}>Sumarle consumo</button>
              </div>
            ))}
            {delServidor.length > 0 && <p className="peq suave" style={{ margin: 0 }}>Lo que les sumes ahora se agrega a su cuenta cuando vuelva la conexión. Esas cuentas se cobran con internet.</p>}
          </section>
          <section className="tarjeta" style={{ display: 'grid', gap: 10 }}>
            <h3>Cobradas sin conexión</h3>
            {cobradas.length === 0 && <div className="vacio peq">Todavía ninguna.</div>}
            {cobradas.map((c) => (
              <div key={c.id} className="fila entre">
                <span><b>{c.nombre}</b> <span className="peq suave">{c.numero_local} · {hora(c.hecha_en)} · {metodoNombre[c.pago?.metodo]}</span></span>
                <span className="fila" style={{ gap: 8 }}>
                  <b className="num">{pesos(totales(c).total)}</b>
                  <button className="btn chico" onClick={() => imprimir({ tipo: 'comprobante', datos: comoCuenta(c, catalogo.productos) })}>Reimprimir</button>
                </span>
              </div>
            ))}
          </section>
        </div>
      )}

      <div className="venta">
        <Catalogo catalogo={catalogo} onElegir={elegir} />
        {cuenta ? (
          <div className="ticket">
            <div className="tarjeta" style={{ display: 'grid', gap: 12 }}>
              <div className="fila entre">
                <div><h3>{cuenta.nombre}</h3><div className="peq suave">{cuenta.numero_local} · sin conexión</div></div>
                <button className="btn chico" disabled={!cuenta.items.length} onClick={() => imprimir({ tipo: 'precuenta', datos: comoCuenta(cuenta, catalogo.productos) })}>Imprimir pre-cuenta</button>
              </div>
              {cuentaServidor && (
                <p className="peq" style={{ margin: 0 }}>
                  {cuenta.nombre} ya tenía cuenta abierta ({pesos(cuentaServidor.saldo)}). Lo de aquí se le suma al volver la conexión; si lo cobras ahora, sale como venta aparte.
                </p>
              )}
              <div className="lineas">
                {cuenta.items.length === 0 && <div className="vacio peq">Toca productos para agregarlos.</div>}
                {cuenta.items.map((i, k) => (
                  <div className="linea" key={`${i.producto_id}-${k}`}>
                    <div><div className="nom">{i.nombre}</div><div className="peq suave">{pesos(i.precio)} c/u</div></div>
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
              <Totales c={{ ...totales(cuenta), descuento: 0, pagado: 0, saldo: totales(cuenta).total }} />
              <button className="btn cobrar" disabled={!cuenta.items.length} onClick={() => setModal({ tipo: 'cobrar' })}>Cobrar {pesos(totales(cuenta).total)}</button>
              <div className="acciones">
                <button className="btn" onClick={() => setModal({ tipo: 'nombre' })}>Cambiar nombre</button>
                <button className="btn peligro" onClick={() => setModal({ tipo: 'borrar' })}>Borrar cuenta</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="ticket"><div className="tarjeta vacio">Elige una cuenta, ábrela con «+ Cuenta» o toca un producto para una venta rápida.</div></div>
        )}
      </div>

      {modal?.tipo === 'nueva' && (
        <PedirTexto titulo="Nueva cuenta sin conexión" etiqueta="Nombre del cliente o mesa" boton="Abrir" minimo={1}
          sugerencias={delServidor.map((c) => c.nombre)} onCerrar={() => setModal(null)} onAceptar={(t) => { abrir(t); }} />
      )}
      {modal?.tipo === 'nombre' && cuenta && (
        <PedirTexto titulo="Cambiar nombre" etiqueta="Nombre del cliente o mesa" boton="Guardar" minimo={1} onCerrar={() => setModal(null)}
          onAceptar={(t) => {
            if (abiertas.some((c) => c.id !== cuenta.id && norm(c.nombre) === norm(t))) {
              avisar('Ya hay otra cuenta con ese nombre.', 'error');
              throw new Error('repetido');
            }
            cambiarCuenta(cuenta.id, (x) => ({ ...x, nombre: t.replace(/\s+/g, ' ').trim().slice(0, 80) }));
          }} />
      )}
      {modal?.tipo === 'borrar' && cuenta && (
        <Modal titulo={`Borrar ${cuenta.nombre}`} onCerrar={() => setModal(null)} pie={<>
          <button className="btn" onClick={() => setModal(null)}>Volver</button>
          <button className="btn peligro" onClick={() => { cambiarCola((c) => ({ ...c, cuentas: c.cuentas.filter((x) => x.id !== cuenta.id) })); setSel(null); setModal(null); }}>Borrar</button>
        </>}>
          <p style={{ margin: 0 }}>Se borra de este equipo y no se sube. {cuenta.items.length ? `Tiene ${cuenta.items.length} producto${cuenta.items.length === 1 ? '' : 's'} por ${pesos(totales(cuenta).total)}.` : ''}</p>
        </Modal>
      )}
      {modal?.tipo === 'precio' && (
        <PrecioLibre p={modal.p} onCerrar={() => setModal(null)} onListo={(v) => { agregarA(modal.destino, modal.p, v); setModal(null); }} />
      )}
      {modal?.tipo === 'cobrar' && cuenta && (
        <CobrarSinConexion cuenta={cuenta} propinaPct={propinaPct} onCerrar={() => setModal(null)} onCobrar={(x) => { cobrar(x); setModal(null); }} />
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

function CobrarSinConexion({ cuenta, propinaPct, onCerrar, onCobrar }) {
  const { subtotal } = totales(cuenta);
  const [metodo, setMetodo] = useState('efectivo');
  const [conPropina, setConPropina] = useState(false);
  const [recibido, setRecibido] = useState('');
  const [referencia, setReferencia] = useState('');
  const [ticket, setTicket] = useState(true);
  const propina = conPropina ? Math.round(subtotal * propinaPct / 100) : 0;
  const total = subtotal + propina;
  const efectivo = metodo === 'efectivo';
  const cambio = efectivo && recibido !== '' ? Number(recibido) - total : 0;
  const ok = !efectivo || recibido === '' || Number(recibido) >= total;
  const opciones = useMemo(() => METODOS.map((m) => ({ valor: m, texto: metodoNombre[m] })), []);
  return (
    <Modal titulo={`Cobrar sin conexión · ${cuenta.nombre}`} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn cobrar" disabled={!ok} onClick={() => onCobrar({
        propina, ticket,
        pago: { metodo, monto: total, recibido: efectivo ? Number(recibido || total) : null, referencia: efectivo ? null : referencia.trim() || null },
      })}>Cobrar {pesos(total)}</button>
    </>}>
      <div className="monto-grande">{pesos(total)}</div>
      <Seg etiqueta="Medio de pago" valor={metodo} onCambio={setMetodo} opciones={opciones} />
      {propinaPct > 0 && (
        <label className="check"><input type="checkbox" checked={conPropina} onChange={(e) => setConPropina(e.target.checked)} /> Propina voluntaria {propinaPct}% ({pesos(Math.round(subtotal * propinaPct / 100))})</label>
      )}
      {efectivo ? (
        <>
          <Dinero etiqueta="Recibido (opcional, para el cambio)" valor={recibido} onCambio={setRecibido} />
          {recibido !== '' && <div className={cambio >= 0 ? 'ok-txt' : 'peq alerta-txt'}>{cambio >= 0 ? `Cambio: ${pesos(cambio)}` : 'El efectivo no alcanza.'}</div>}
        </>
      ) : (
        <Campo etiqueta="Referencia (opcional)"><input value={referencia} onChange={(e) => setReferencia(e.target.value)} maxLength={60} placeholder="Ej. últimos 4 dígitos, aprobación" /></Campo>
      )}
      <label className="check"><input type="checkbox" checked={ticket} onChange={(e) => setTicket(e.target.checked)} /> Imprimir comprobante</label>
      <p className="peq suave" style={{ margin: 0 }}>Un solo medio de pago sin conexión. Queda guardado en este equipo y se sube a la caja al volver el internet.</p>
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
        <p style={{ margin: 0 }}>Esta sección vuelve sola cuando regrese la conexión. Mientras tanto se puede vender: las ventas quedan en este equipo y se suben después.</p>
        <button className="btn primario" onClick={() => ir('venta')}>Ir a Venta</button>
      </section>
    </div>
  );
}

/** Con internet: ventas hechas sin conexión que siguen en este equipo (subiendo o con error). */
export function PendientesSinConexion() {
  const { cola, cambiarCola, subirPendientes, subiendo, esAdmin, imprimir, catalogo } = usePos();
  const [ver, setVer] = useState(false);
  const [descartar, setDescartar] = useState(null);
  const conError = cola.cuentas.filter((c) => c.error);
  const reintentar = async () => {
    cambiarCola((c) => ({ ...c, cuentas: c.cuentas.map((x) => ({ ...x, error: null })) }));
    await subirPendientes();
  };
  return (
    <section className="aviso-sin-red" role="status" style={{ marginBottom: 12 }}>
      <div className="fila entre">
        <span>
          <b>{cola.cuentas.length} venta{cola.cuentas.length === 1 ? '' : 's'} hecha{cola.cuentas.length === 1 ? '' : 's'} sin conexión en este equipo</b>
          {subiendo ? ' · subiendo…' : conError.length ? ` · ${conError.length} con problema` : ' · por subir'}
        </span>
        <span className="fila" style={{ gap: 8 }}>
          <button className="btn chico" onClick={() => setVer(true)}>Ver</button>
          <button className="btn chico primario" disabled={subiendo} onClick={reintentar}>Subir ahora</button>
        </span>
      </div>
      {ver && (
        <Modal titulo="Ventas sin conexión en este equipo" ancho onCerrar={() => setVer(false)} pie={<button className="btn" onClick={() => setVer(false)}>Cerrar</button>}>
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>N°</th><th>Cuenta</th><th>Estado</th><th className="n">Total</th><th /></tr></thead>
            <tbody>{cola.cuentas.map((c) => (
              <tr key={c.id}>
                <td data-l="N°">{c.numero_local}<div className="peq suave">{hora(c.hecha_en || c.creada_en)} · {c.hecha_por}</div></td>
                <td data-l="Cuenta">{c.nombre}<div className="peq suave">{c.items.length} producto{c.items.length === 1 ? '' : 's'}</div></td>
                <td data-l="Estado">{c.cobrada ? `Cobrada · ${metodoNombre[c.pago?.metodo]}` : 'Sin cobrar (se suma a su cuenta)'}
                  {c.error && <div className="peq" style={{ color: 'var(--alerta)' }}>{c.error}</div>}</td>
                <td className="n" data-l="Total">{pesos(totales(c).total)}</td>
                <td data-l="">
                  <span className="fila" style={{ gap: 6 }}>
                    <button className="btn chico" onClick={() => imprimir({ tipo: c.cobrada ? 'comprobante' : 'precuenta', datos: comoCuenta(c, catalogo.productos) })}>Imprimir</button>
                    {esAdmin && <button className="btn chico peligro" onClick={() => setDescartar(c)}>Descartar</button>}
                  </span>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        </Modal>
      )}
      {descartar && (
        <PedirTexto titulo={`Descartar ${descartar.numero_local}`} peligro boton="Descartar" minimo={10} multilinea
          mensaje={`${descartar.nombre} · ${pesos(totales(descartar).total)}. ${descartar.cobrada ? 'Ya se cobró: si la descartas, ese dinero no queda en ninguna caja.' : ''} Se borra de este equipo y no se sube.`}
          onCerrar={() => setDescartar(null)}
          onAceptar={() => { cambiarCola((c) => ({ ...c, cuentas: c.cuentas.filter((x) => x.id !== descartar.id) })); }} />
      )}
    </section>
  );
}
