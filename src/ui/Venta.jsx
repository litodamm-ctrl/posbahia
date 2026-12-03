import { useEffect, useMemo, useRef, useState } from 'react';
import { usePos, Modal, Dinero, Campo, Seg, PedirTexto } from './comun.jsx';
import { pesos, num, hora, minutosDesde, duracion, metodoNombre } from '../lib/format.js';
import { horarios, horaSugerida, precioCancha } from '../lib/canchas.js';

/* ------------------------------------------------------------------ */
/* Venta: una pestaña por cliente con cuenta abierta                    */
/* ------------------------------------------------------------------ */
export default function Venta() {
  const { estado, cuentaSel, setCuentaSel, llamar, ponerCuenta } = usePos();
  const [nueva, setNueva] = useState(false);
  const cuenta = estado.cuentas.find((c) => c.id === cuentaSel);

  const ventaRapida = async () => {
    try {
      const c = await llamar('bpos_abrir_cuenta', {});
      ponerCuenta(c); setCuentaSel(c.id);
    } catch { /* aviso ya mostrado */ }
  };

  return (
    <div className="pagina">
      <Pestanas cuentas={estado.cuentas} sel={cuenta?.id} onSel={setCuentaSel} onNueva={() => setNueva(true)} onRapida={ventaRapida} />
      {cuenta
        ? <CuentaView key={cuenta.id} cuenta={cuenta} onCerrada={() => setCuentaSel(null)} />
        : <Resumen onSel={setCuentaSel} onNueva={() => setNueva(true)} onRapida={ventaRapida} />}
      {nueva && <NuevaCuenta onCerrar={() => setNueva(false)} onLista={(c) => { setNueva(false); setCuentaSel(c.id); }} />}
    </div>
  );
}

function Pestanas({ cuentas, sel, onSel, onNueva, onRapida }) {
  const [q, setQ] = useState('');
  const ref = useRef(null);
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const lista = q ? cuentas.filter((c) => norm(c.nombre).includes(norm(q))) : cuentas;
  useEffect(() => { ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [sel]);
  return (
    <div className="pestanas-barra">
      <div className="pestanas" role="tablist" aria-label="Cuentas abiertas por cliente" ref={ref}>
        <button role="tab" className="pestana inicio" aria-selected={!sel} onClick={() => onSel(null)}>
          <b>Todas</b><span className="num">{cuentas.length} abiertas</span>
        </button>
        {lista.map((c) => (
          <button key={c.id} role="tab" className="pestana" aria-selected={c.id === sel} onClick={() => onSel(c.id)} title={c.nombre}>
            <b>{c.nombre}</b>
            <span className="num">{pesos(c.saldo)}{c.precuentas.length > 0 && <i className="n-pre">{c.precuentas.length}</i>}</span>
          </button>
        ))}
      </div>
      <div className="fila pestanas-acciones">
        {cuentas.length > 6 && <input type="search" placeholder="Buscar cliente…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar cliente" style={{ width: 170 }} />}
        <button className="btn" onClick={onRapida} title="Cuenta sin nombre para cobrar de una vez">Venta rápida</button>
        <button className="btn primario" onClick={onNueva}>+ Cliente</button>
      </div>
    </div>
  );
}

function Resumen({ onSel, onNueva, onRapida }) {
  const { estado } = usePos();
  const pendiente = estado.cuentas.reduce((a, c) => a + c.saldo, 0);
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="kpis">
        <div className="tarjeta"><span>Cuentas abiertas</span><b>{estado.cuentas.length}</b></div>
        <div className="tarjeta"><span>Por cobrar</span><b>{pesos(pendiente)}</b></div>
        <div className="tarjeta"><span>Caja</span><b style={{ fontSize: 20 }}>{estado.turno ? `N° ${estado.turno.numero} abierta` : 'Cerrada'}</b>
          {estado.turno && <span className="peq">desde {hora(estado.turno.abierto_en)} · {duracion(minutosDesde(estado.turno.abierto_en, estado.ahora))}</span>}</div>
      </div>
      {!estado.turno && <div className="etiqueta ambar" style={{ whiteSpace: 'normal', padding: '8px 12px' }}>La caja está cerrada: puedes abrir cuentas y guardar pre-cuentas, pero para cobrar hay que abrir la caja.</div>}
      {estado.cuentas.length === 0 ? (
        <div className="tarjeta vacio" style={{ display: 'grid', gap: 14, justifyItems: 'center' }}>
          <b style={{ fontSize: 18, color: 'var(--tinta)' }}>No hay cuentas abiertas</b>
          <span>Abre una cuenta con el nombre del cliente para ir sumando consumos y pre-cuentas.</span>
          <div className="fila"><button className="btn" onClick={onRapida}>Venta rápida</button><button className="btn cobrar" onClick={onNueva}>+ Abrir cuenta a un cliente</button></div>
        </div>
      ) : (
        <div className="clientes">
          {estado.cuentas.map((c) => (
            <button key={c.id} className="cliente" onClick={() => onSel(c.id)}>
              <div className="fila entre"><b>{c.nombre}</b><span className="precio">{pesos(c.saldo)}</span></div>
              <span className="peq suave">
                {c.precuentas.length ? `${c.precuentas.length} pre-cuenta${c.precuentas.length === 1 ? '' : 's'}` : 'Sin pre-cuentas'}
                {c.items.some((i) => !i.precuenta_id) ? ' · con productos sin guardar' : ''}
              </span>
              <span className="peq suave">Desde {hora(c.abierta_en)} · hace {duracion(minutosDesde(c.abierta_en, estado.ahora))}{c.pagado > 0 ? ` · abonó ${pesos(c.pagado)}` : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function NuevaCuenta({ onCerrar, onLista }) {
  const { estado, llamar, ponerCuenta, setCuentaSel } = usePos();
  const [nombre, setNombre] = useState('');
  const [doc, setDoc] = useState('');
  const [notas, setNotas] = useState('');
  const [recientes, setRecientes] = useState([]);
  useEffect(() => { llamar('bpos_clientes_recientes', {}, { silencioso: true }).then(setRecientes).catch(() => {}); }, [llamar]);
  const limpio = nombre.trim().replace(/\s+/g, ' ');
  const yaAbierta = estado.cuentas.find((c) => c.nombre.toLowerCase() === limpio.toLowerCase());
  const elegirReciente = (v) => {
    setNombre(v);
    const r = recientes.find((x) => x.nombre === v);
    if (r?.doc && !doc) setDoc(r.doc);
  };
  const crear = async () => {
    if (!limpio) return;
    if (yaAbierta) { setCuentaSel(yaAbierta.id); onCerrar(); return; }
    const c = await llamar('bpos_abrir_cuenta', { p_nombre: limpio, p_doc: doc || null, p_notas: notas || null });
    ponerCuenta(c); onLista(c);
  };
  return (
    <Modal titulo="Abrir cuenta a un cliente" onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!limpio} onClick={() => crear().catch(() => {})}>{yaAbierta ? 'Ir a su cuenta' : 'Abrir cuenta'}</button>
    </>}>
      <Campo etiqueta="Nombre del cliente">
        <input value={nombre} onChange={(e) => elegirReciente(e.target.value)} list="clientes-recientes" maxLength={80}
          placeholder="Ej. Juan Pérez" autoComplete="off" onKeyDown={(e) => e.key === 'Enter' && crear().catch(() => {})} />
        <datalist id="clientes-recientes">{recientes.map((r) => <option key={r.nombre} value={r.nombre} />)}</datalist>
      </Campo>
      {yaAbierta && <div className="etiqueta ambar" style={{ whiteSpace: 'normal' }}>{yaAbierta.nombre} ya tiene una cuenta abierta ({pesos(yaAbierta.saldo)}).</div>}
      <div className="rejilla2">
        <Campo etiqueta="Cédula o NIT (para la factura, opcional)"><input value={doc} onChange={(e) => setDoc(e.target.value)} maxLength={30} inputMode="numeric" /></Campo>
        <Campo etiqueta="Nota (opcional)"><input value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={120} placeholder="Ej. reserva 6 pm, cancha 1" /></Campo>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Cuenta del cliente: catálogo + pre-cuentas                           */
/* ------------------------------------------------------------------ */
function CuentaView({ cuenta, onCerrada }) {
  const { catalogo, llamar, ponerCuenta, avisar, imprimir } = usePos();
  const [modal, setModal] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const cola = useRef(Promise.resolve());
  const ticketRef = useRef(null);

  // Los toques rápidos se encolan para que ninguno se pierda.
  const agregar = (p) => {
    if (p.es_cancha) return setModal({ tipo: 'cancha', producto: p });
    if (p.precio_libre) return setModal({ tipo: 'libre', producto: p });
    cola.current = cola.current.then(async () => {
      try { ponerCuenta(await llamar('bpos_agregar_item', { p_cuenta: cuenta.id, p_producto: p.id, p_cantidad: 1 })); } catch { /* aviso ya mostrado */ }
    });
  };
  const cambiarCantidad = async (item, q) => {
    if (q <= 0) return setModal({ tipo: 'quitar', item });
    try { ponerCuenta(await llamar('bpos_cantidad_item', { p_item: item.id, p_cantidad: q })); } catch { /* aviso */ }
  };
  const guardarPre = async (conImpresion) => {
    setGuardando(true);
    try {
      await cola.current;
      const r = await llamar('bpos_guardar_precuenta', { p_cuenta: cuenta.id });
      ponerCuenta(r.cuenta);
      avisar(`Pre-cuenta ${r.numero} guardada`);
      if (conImpresion) imprimir({ tipo: 'precuenta', datos: r.cuenta, precuenta: r.precuenta_id });
    } catch { /* aviso */ } finally { setGuardando(false); }
  };

  const nuevos = cuenta.items.filter((i) => !i.precuenta_id);
  const porPre = (id) => cuenta.items.filter((i) => i.precuenta_id === id);
  const totalNuevos = nuevos.reduce((a, i) => a + i.importe, 0);

  return (
    <>
      <div className="cab-cuenta">
        <h2>{cuenta.nombre}</h2>
        {cuenta.cliente_doc && <span className="etiqueta">CC/NIT {cuenta.cliente_doc}</span>}
        <span className="peq suave">Abierta {hora(cuenta.abierta_en)} por {cuenta.abierta_por}{cuenta.notas ? ` · ${cuenta.notas}` : ''}</span>
        <button className="btn chico fantasma" onClick={() => setModal({ tipo: 'editar' })}>Editar</button>
      </div>

      <div className="venta">
        <Catalogo catalogo={catalogo} onElegir={agregar} />
        <div className="ticket" ref={ticketRef}>
          <div className="tarjeta" style={{ display: 'grid', gap: 12 }}>
            <div className="fila entre"><h3>Nuevo{nuevos.length ? ` · ${pesos(totalNuevos)}` : ''}</h3>{nuevos.length > 0 && <span className="etiqueta ambar">sin guardar</span>}</div>
            <div className="lineas">
              {nuevos.length === 0 && <div className="vacio peq">Toca productos para agregarlos. Luego guárdalos como pre-cuenta.</div>}
              {nuevos.map((i) => (
                <div className="linea" key={i.id}>
                  <div><div className="nom">{i.nombre}</div><div className="peq suave">{pesos(i.precio)} c/u</div></div>
                  <div className="imp num">{pesos(i.importe)}</div>
                  <div className="stepper" aria-label={`Cantidad de ${i.nombre}`}>
                    <button onClick={() => cambiarCantidad(i, Number(i.cantidad) - 1)} aria-label="Quitar uno">−</button>
                    <span className="num">{num(i.cantidad)}</span>
                    <button onClick={() => cambiarCantidad(i, Number(i.cantidad) + 1)} aria-label="Agregar uno">+</button>
                  </div>
                  <button className="btn chico fantasma peligro" onClick={() => setModal({ tipo: 'quitar', item: i })} style={{ justifySelf: 'end' }}>Quitar</button>
                </div>
              ))}
            </div>
            {nuevos.length > 0 && (
              <div className="rejilla2" style={{ gap: 8 }}>
                <button className="btn" disabled={guardando} onClick={() => guardarPre(false)}>Guardar pre-cuenta</button>
                <button className="btn primario" disabled={guardando} onClick={() => guardarPre(true)}>Guardar e imprimir</button>
              </div>
            )}

            {cuenta.precuentas.length > 0 && (
              <div className="precuentas">
                {cuenta.precuentas.map((p, k) => (
                  <details key={p.id} open={k === cuenta.precuentas.length - 1 && nuevos.length === 0}>
                    <summary>
                      <span><b>Pre-cuenta {p.numero}</b> <span className="peq suave">· {hora(p.creado_en)} · {p.creado_por}</span></span>
                      <b className="num">{pesos(p.subtotal)}</b>
                    </summary>
                    {porPre(p.id).map((i) => (
                      <div className="linea" key={i.id}>
                        <div><div className="nom">{num(i.cantidad)} × {i.nombre}</div><div className="peq suave">{pesos(i.precio)} c/u</div></div>
                        <div className="imp num">{pesos(i.importe)}</div>
                        <span />
                        <button className="btn chico fantasma peligro" onClick={() => setModal({ tipo: 'quitar', item: i })} style={{ justifySelf: 'end' }}>Quitar</button>
                      </div>
                    ))}
                    <div className="fila fin" style={{ padding: '8px 0 4px' }}>
                      <button className="btn chico" onClick={() => imprimir({ tipo: 'precuenta', datos: cuenta, precuenta: p.id })}>Reimprimir pre-cuenta {p.numero}</button>
                    </div>
                  </details>
                ))}
              </div>
            )}

            <Totales c={cuenta} />
            {cuenta.pagos.length > 0 && (
              <div className="caja-pagos">
                {cuenta.pagos.map((p) => (
                  <div className="p" key={p.id}><span>Abono {metodoNombre[p.metodo]}{p.referencia ? ` · ${p.referencia}` : ''} <span className="peq suave">{hora(p.creado_en)}</span></span><b className="num">{pesos(p.monto)}</b></div>
                ))}
              </div>
            )}
            <button className="btn cobrar" disabled={cuenta.items.length === 0} onClick={() => setModal({ tipo: 'cobrar' })}>
              {cuenta.saldo > 0 ? `Facturar y cobrar ${pesos(cuenta.saldo)}` : 'Facturar y cerrar cuenta'}
            </button>
            <div className="acciones">
              <button className="btn" onClick={() => setModal({ tipo: 'cancha', producto: catalogo.productos.find((p) => p.es_cancha && p.activo) })}>Cancha</button>
              <button className="btn" disabled={!cuenta.items.length} onClick={() => imprimir({ tipo: 'estado', datos: cuenta })}>Estado de cuenta</button>
              <button className="btn" disabled={!cuenta.items.length} onClick={() => setModal({ tipo: 'mover' })}>Dividir</button>
              <button className="btn" disabled={!cuenta.items.length} onClick={() => setModal({ tipo: 'descuento' })}>Descuento</button>
              <button className="btn" disabled={!cuenta.items.length} onClick={() => setModal({ tipo: 'propina' })}>Propina</button>
              <button className="btn peligro" onClick={() => setModal({ tipo: 'anular' })}>Anular</button>
            </div>
          </div>
        </div>
      </div>

      <div className="barra-movil">
        <div className="info"><span className="peq suave">{cuenta.nombre}</span><b>{pesos(cuenta.saldo)}</b></div>
        <button className="btn" onClick={() => ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Ver cuenta</button>
        <button className="btn cobrar" disabled={cuenta.items.length === 0} onClick={() => setModal({ tipo: 'cobrar' })}>Cobrar</button>
      </div>

      {modal?.tipo === 'cancha' && (modal.producto
        ? <CanchaModal cuenta={cuenta} producto={modal.producto} onCerrar={() => setModal(null)} />
        : <Modal titulo="Falta el producto de cancha" onCerrar={() => setModal(null)}><p>Activa en Inventario un producto marcado como «es cancha».</p></Modal>)}
      {modal?.tipo === 'libre' && <PrecioLibre cuenta={cuenta} producto={modal.producto} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'cobrar' && <CobroModal cuenta={cuenta} onCerrar={() => setModal(null)} onCerrada={onCerrada} />}
      {modal?.tipo === 'mover' && <MoverModal cuenta={cuenta} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'descuento' && <DescuentoModal cuenta={cuenta} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'propina' && <PropinaModal cuenta={cuenta} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'editar' && <EditarCuenta cuenta={cuenta} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'quitar' && (
        <PedirTexto titulo={`Quitar ${modal.item.nombre}`} mensaje="Queda registrado quién lo quitó y por qué." boton="Quitar" peligro
          onCerrar={() => setModal(null)}
          onAceptar={async (m) => ponerCuenta(await llamar('bpos_quitar_item', { p_item: modal.item.id, p_motivo: m }))} />
      )}
      {modal?.tipo === 'anular' && (
        <PedirTexto titulo={`Anular la cuenta de ${cuenta.nombre}`} boton="Anular cuenta" peligro
          mensaje={cuenta.items.length ? 'La cuenta tiene productos. Se anulará completa y quedará en el registro.' : 'La cuenta está vacía.'}
          onCerrar={() => setModal(null)}
          onAceptar={async (m) => { ponerCuenta(await llamar('bpos_anular_cuenta', { p_cuenta: cuenta.id, p_motivo: m })); avisar('Cuenta anulada'); onCerrada(); }} />
      )}
    </>
  );
}

function Totales({ c }) {
  return (
    <div className="totales num">
      <div><span>Subtotal</span><span>{pesos(c.subtotal)}</span></div>
      {c.descuento > 0 && <div className="ok-txt"><span>Descuento{c.descuento_motivo ? ` · ${c.descuento_motivo}` : ''}</span><span>−{pesos(c.descuento)}</span></div>}
      {c.propina > 0 && <div><span>Propina</span><span>{pesos(c.propina)}</span></div>}
      <div className="grande"><span>Total</span><span>{pesos(c.total)}</span></div>
      {c.pagado > 0 && <div><span>Pagado</span><span>{pesos(c.pagado)}</span></div>}
      {c.pagado > 0 && <div className="saldo"><span>Saldo</span><span>{pesos(c.saldo)}</span></div>}
    </div>
  );
}

function Catalogo({ catalogo, onElegir }) {
  const [cat, setCat] = useState('todo');
  const [q, setQ] = useState('');
  const cats = catalogo.categorias.filter((c) => c.activo);
  const colorDe = useMemo(() => Object.fromEntries(catalogo.categorias.map((c) => [c.id, c.color])), [catalogo.categorias]);
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const ordenCat = useMemo(() => Object.fromEntries(catalogo.categorias.map((c) => [c.id, c.orden ?? 0])), [catalogo.categorias]);
  const lista = catalogo.productos.filter((p) => p.activo
    && (cat === 'todo' || p.categoria_id === cat)
    && (!q || norm(p.nombre).includes(norm(q)) || (p.codigo && norm(p.codigo).includes(norm(q)))))
    .sort((a, b) => (ordenCat[a.categoria_id] ?? 99) - (ordenCat[b.categoria_id] ?? 99) || a.orden - b.orden || a.nombre.localeCompare(b.nombre));
  return (
    <section style={{ display: 'grid', gap: 12, alignContent: 'start' }} aria-label="Productos">
      <input type="search" placeholder="Buscar producto o código…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar producto" />
      <div className="chips" role="group" aria-label="Categorías">
        <button className="chip" aria-pressed={cat === 'todo'} onClick={() => setCat('todo')}>Todo</button>
        {cats.map((c) => (
          <button key={c.id} className="chip" aria-pressed={cat === c.id} onClick={() => setCat(c.id)}><i style={{ background: c.color }} />{c.nombre}</button>
        ))}
      </div>
      <div className="productos">
        {lista.map((p) => {
          const bajo = p.controla_stock && Number(p.stock) <= Number(p.stock_minimo);
          return (
            <button key={p.id} className={`prod ${p.es_cancha ? 'especial' : ''}`} style={{ '--c': colorDe[p.categoria_id] || '#0C3B45' }} onClick={() => onElegir(p)}>
              <b>{p.nombre}</b>
              <span className="pie">
                <span className="precio">{p.es_cancha ? 'Por franja' : p.precio_libre ? 'Precio libre' : pesos(p.precio)}</span>
                {p.controla_stock && <span className={`etiqueta ${Number(p.stock) <= 0 ? 'roja' : bajo ? 'ambar' : ''}`} title="Unidades en inventario">{num(p.stock)}</span>}
              </span>
            </button>
          );
        })}
        {lista.length === 0 && <div className="vacio">Sin productos{q ? ` para «${q}»` : ''}.</div>}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Modales de la cuenta                                                 */
/* ------------------------------------------------------------------ */
function CanchaModal({ cuenta, producto, onCerrar }) {
  const { config, llamar, ponerCuenta, avisar } = usePos();
  const cfg = config.canchas || {};
  const nombres = cfg.nombres?.length ? cfg.nombres : ['Cancha 1', 'Cancha 2'];
  const sugerida = nombres.find((n) => (cuenta.notas || '').toLowerCase().includes(n.toLowerCase())) || nombres[0];
  const [cancha, setCancha] = useState(sugerida);
  const [inicio, setInicio] = useState(() => horaSugerida(cfg));
  const [dur, setDur] = useState(90);
  const calc = precioCancha(cfg.franjas || [], inicio, dur);
  const [precio, setPrecio] = useState(null);
  const valor = precio ?? calc.total;
  const nombre = `${cancha} · ${inicio}–${calc.fin}`;
  const agregar = async () => {
    const c = await llamar('bpos_agregar_item', { p_cuenta: cuenta.id, p_producto: producto.id, p_cantidad: 1, p_precio: valor, p_nombre: nombre });
    ponerCuenta(c); avisar(`${nombre} agregada`); onCerrar();
  };
  return (
    <Modal titulo="Alquiler de cancha" onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!valor} onClick={() => agregar().catch(() => {})}>Agregar {pesos(valor)}</button>
    </>}>
      <Seg etiqueta="Cancha" opciones={nombres.map((n) => ({ valor: n, texto: n }))} valor={cancha} onCambio={setCancha} />
      <div className="rejilla2">
        <Campo etiqueta="Empieza">
          <select value={inicio} onChange={(e) => { setInicio(e.target.value); setPrecio(null); }}>
            {horarios(cfg).map((h) => <option key={h}>{h}</option>)}
          </select>
        </Campo>
        <div className="campo"><span>Duración</span>
          <Seg etiqueta="Duración" opciones={[{ valor: 60, texto: '1 h' }, { valor: 90, texto: '1 h 30' }, { valor: 120, texto: '2 h' }]} valor={dur} onCambio={(v) => { setDur(v); setPrecio(null); }} />
        </div>
      </div>
      <div className="tarjeta" style={{ background: 'var(--arena)', boxShadow: 'none' }}>
        <div className="fila entre"><b>{nombre}</b><span className="monto-grande">{pesos(calc.total)}</span></div>
        {calc.detalle.map((d, i) => (
          <div key={i} className="peq suave">{d.desde} · {d.min} min {d.hora ? `a ${pesos(d.hora)}/hora = ${pesos(d.precio)}` : 'fuera de las franjas configuradas'}</div>
        ))}
        {calc.fuera && <div className="peq alerta-txt">Parte del horario no tiene tarifa: escribe el precio.</div>}
      </div>
      <Dinero etiqueta="Precio a cobrar (puedes ajustarlo)" valor={valor} onCambio={(v) => setPrecio(v === '' ? 0 : v)} />
    </Modal>
  );
}

function PrecioLibre({ cuenta, producto, onCerrar }) {
  const { llamar, ponerCuenta } = usePos();
  const [nombre, setNombre] = useState('');
  const [precio, setPrecio] = useState('');
  const ok = Number(precio) > 0;
  const agregar = async () => {
    ponerCuenta(await llamar('bpos_agregar_item', { p_cuenta: cuenta.id, p_producto: producto.id, p_precio: Number(precio), p_nombre: nombre.trim() || producto.nombre }));
    onCerrar();
  };
  return (
    <Modal titulo={producto.nombre} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!ok} onClick={() => agregar().catch(() => {})}>Agregar</button>
    </>}>
      <Campo etiqueta="Descripción"><input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder={producto.nombre} maxLength={120} /></Campo>
      <Dinero etiqueta="Precio" valor={precio} onCambio={setPrecio} />
    </Modal>
  );
}

function EditarCuenta({ cuenta, onCerrar }) {
  const { llamar, ponerCuenta } = usePos();
  const [nombre, setNombre] = useState(cuenta.nombre);
  const [doc, setDoc] = useState(cuenta.cliente_doc || '');
  const [notas, setNotas] = useState(cuenta.notas || '');
  const guardar = async () => {
    ponerCuenta(await llamar('bpos_editar_cuenta', { p_cuenta: cuenta.id, p_nombre: nombre, p_doc: doc || null, p_notas: notas || null }));
    onCerrar();
  };
  return (
    <Modal titulo="Datos del cliente" onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!nombre.trim()} onClick={() => guardar().catch(() => {})}>Guardar</button>
    </>}>
      <Campo etiqueta="Nombre del cliente"><input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} /></Campo>
      <Campo etiqueta="Cédula o NIT"><input value={doc} onChange={(e) => setDoc(e.target.value)} maxLength={30} /></Campo>
      <Campo etiqueta="Nota"><textarea value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={300} /></Campo>
    </Modal>
  );
}

function DescuentoModal({ cuenta, onCerrar }) {
  const { llamar, ponerCuenta, esAdmin, config } = usePos();
  const max = Number(config.descuento_max_cajero_pct ?? 10);
  const [monto, setMonto] = useState(cuenta.descuento || '');
  const [motivo, setMotivo] = useState(cuenta.descuento_motivo || '');
  const pct = (p, m) => { setMonto(Math.round(cuenta.subtotal * p / 100)); if (m) setMotivo(m); };
  const guardar = async (v) => {
    ponerCuenta(await llamar('bpos_descuento', { p_cuenta: cuenta.id, p_monto: v, p_motivo: motivo }));
    onCerrar();
  };
  return (
    <Modal titulo="Descuento" onCerrar={onCerrar} pie={<>
      {cuenta.descuento > 0 && <button className="btn peligro" onClick={() => guardar(0).catch(() => {})} style={{ marginRight: 'auto' }}>Quitar descuento</button>}
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!monto || !motivo.trim()} onClick={() => guardar(Number(monto)).catch(() => {})}>Aplicar</button>
    </>}>
      <p className="peq suave" style={{ margin: 0 }}>Subtotal {pesos(cuenta.subtotal)}.{!esAdmin && ` Sin administrador puedes dar hasta ${max}%.`}</p>
      <div className="seg">
        <button type="button" onClick={() => pct(10, 'Miembro Elite 10%')}>Miembro Elite 10%</button>
        <button type="button" onClick={() => pct(5)}>5%</button>
        <button type="button" onClick={() => pct(10)}>10%</button>
        <button type="button" onClick={() => pct(15)}>15%</button>
        <button type="button" onClick={() => pct(100, 'Cortesía')}>Cortesía 100%</button>
      </div>
      <Dinero etiqueta="Valor del descuento" valor={monto} onCambio={setMonto} />
      <Campo etiqueta="Motivo"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={120} placeholder="Ej. Miembro Elite, cortesía, cliente frecuente" /></Campo>
    </Modal>
  );
}

function PropinaModal({ cuenta, onCerrar }) {
  const { llamar, ponerCuenta, config } = usePos();
  const pctCfg = Number(config.propina_pct ?? 10);
  const base = cuenta.subtotal - cuenta.descuento;
  const [monto, setMonto] = useState(cuenta.propina || Math.round(base * pctCfg / 100));
  const guardar = async (v) => { ponerCuenta(await llamar('bpos_propina', { p_cuenta: cuenta.id, p_monto: v })); onCerrar(); };
  return (
    <Modal titulo="Propina voluntaria" onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={() => guardar(0).catch(() => {})} style={{ marginRight: 'auto' }}>Sin propina</button>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" onClick={() => guardar(Number(monto) || 0).catch(() => {})}>Guardar</button>
    </>}>
      <div className="seg">
        {[5, pctCfg, 15].filter((v, i, a) => a.indexOf(v) === i).map((p) => (
          <button type="button" key={p} onClick={() => setMonto(Math.round(base * p / 100))}>{p}% · {pesos(base * p / 100)}</button>
        ))}
      </div>
      <Dinero etiqueta="Valor de la propina" valor={monto} onCambio={setMonto} />
      <p className="peq suave" style={{ margin: 0 }}>Se suma al total y aparece aparte en el cierre de caja.</p>
    </Modal>
  );
}

function MoverModal({ cuenta, onCerrar }) {
  const { estado, llamar, ponerCuenta, avisar } = usePos();
  const [cant, setCant] = useState({});
  const [destino, setDestino] = useState('');
  const [nombre, setNombre] = useState('');
  const otras = estado.cuentas.filter((c) => c.id !== cuenta.id);
  const elegidos = Object.entries(cant).filter(([, q]) => q > 0);
  const valor = elegidos.reduce((a, [id, q]) => a + (cuenta.items.find((i) => i.id === id)?.precio || 0) * q, 0);
  const mover = async () => {
    const r = await llamar('bpos_mover_items', {
      p_origen: cuenta.id, p_items: elegidos.map(([id, q]) => ({ id, cantidad: q })),
      p_destino: destino || null, p_nombre: destino ? null : nombre.trim(),
    });
    ponerCuenta(r.origen); ponerCuenta(r.destino);
    avisar(`Movido a ${r.destino.nombre}`); onCerrar();
  };
  return (
    <Modal titulo="Dividir cuenta" ancho onCerrar={onCerrar} pie={<>
      <span className="suave" style={{ marginRight: 'auto' }}>Pasa {pesos(valor)}</span>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!elegidos.length || (!destino && !nombre.trim())} onClick={() => mover().catch(() => {})}>Mover</button>
    </>}>
      <p className="peq suave" style={{ margin: 0 }}>Elige qué consumos pasan a la cuenta de otro cliente. Para repartir el valor en partes iguales usa «Dividir el saldo» al cobrar.</p>
      <div className="lineas" style={{ maxHeight: 320, margin: 0, border: '1px solid var(--linea)', borderRadius: 10 }}>
        {cuenta.items.map((i) => {
          const q = cant[i.id] || 0;
          return (
            <div className="linea" key={i.id}>
              <div><div className="nom">{i.nombre}</div><div className="peq suave">{num(i.cantidad)} × {pesos(i.precio)}</div></div>
              <div className="stepper">
                <button onClick={() => setCant({ ...cant, [i.id]: Math.max(0, q - 1) })} aria-label="Menos">−</button>
                <span className="num">{q}</span>
                <button onClick={() => setCant({ ...cant, [i.id]: Math.min(Number(i.cantidad), q + 1) })} aria-label="Más">+</button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="rejilla2">
        <Campo etiqueta="Pasar a">
          <select value={destino} onChange={(e) => setDestino(e.target.value)}>
            <option value="">Cuenta nueva de otro cliente</option>
            {otras.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </Campo>
        {!destino && <Campo etiqueta="Nombre del cliente"><input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. Pedro Ruiz" maxLength={80} /></Campo>}
      </div>
    </Modal>
  );
}

const METODOS = ['efectivo', 'tarjeta', 'nequi', 'transferencia', 'daviplata', 'otro'];

/** Billetes con los que probablemente paguen: siguiente múltiplo de 10, 50 y 100 mil. */
function billetes(m) {
  if (!m) return [20000, 50000, 100000];
  const s = new Set([10000, 20000, 50000, 100000].map((u) => Math.ceil(m / u) * u).filter((v) => v > m));
  return [...s].sort((a, b) => a - b).slice(0, 3);
}

function CobroModal({ cuenta, onCerrar, onCerrada }) {
  const { estado, llamar, ponerCuenta, avisar, imprimir, refrescarCatalogo, ir, config } = usePos();
  const [metodo, setMetodo] = useState('efectivo');
  const [monto, setMonto] = useState(cuenta.saldo);
  const [recibido, setRecibido] = useState('');
  const [ref, setRef] = useState('');
  const [partes, setPartes] = useState(1);
  const [cliente, setCliente] = useState(/^Venta rápida/.test(cuenta.nombre) ? '' : cuenta.nombre);
  const [doc, setDoc] = useState(cuenta.cliente_doc || '');
  const [factura, setFactura] = useState('');
  const [ticket, setTicket] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const pctCfg = Number(config.propina_pct ?? 10);
  const base = cuenta.subtotal - cuenta.descuento;

  if (!estado.turno) {
    return (
      <Modal titulo="La caja está cerrada" onCerrar={onCerrar} pie={<>
        <button className="btn" onClick={onCerrar}>Cancelar</button>
        <button className="btn primario" onClick={() => ir('caja')}>Ir a abrir la caja</button>
      </>}>
        <p style={{ margin: 0 }}>Para registrar pagos primero abre la caja con la base de efectivo.</p>
      </Modal>
    );
  }

  const montoN = Number(monto) || 0;
  const recibidoN = recibido === '' ? montoN : Number(recibido);
  const cambio = metodo === 'efectivo' ? Math.max(0, recibidoN - montoN) : 0;
  const puedePagar = montoN > 0 && montoN <= cuenta.saldo && (metodo !== 'efectivo' || recibidoN >= montoN);

  const pagar = async () => {
    setOcupado(true);
    try {
      const c = await llamar('bpos_pagar', { p_cuenta: cuenta.id, p_metodo: metodo, p_monto: montoN, p_recibido: metodo === 'efectivo' ? recibidoN : null, p_referencia: ref || null });
      ponerCuenta(c);
      if (cambio > 0) avisar(`Cambio: ${pesos(cambio)}`);
      setRef(''); setRecibido('');
      const resto = Math.max(1, partes - 1);
      setPartes(resto);
      setMonto(Math.ceil(c.saldo / resto));
    } catch { /* aviso */ } finally { setOcupado(false); }
  };
  const quitarPago = async (p) => { try { const c = await llamar('bpos_quitar_pago', { p_pago: p.id }); ponerCuenta(c); setMonto(c.saldo); } catch { /* aviso */ } };
  const propina = async (v) => { try { const c = await llamar('bpos_propina', { p_cuenta: cuenta.id, p_monto: v }); ponerCuenta(c); setMonto(c.saldo); } catch { /* aviso */ } };
  const cerrar = async () => {
    setOcupado(true);
    try {
      const c = await llamar('bpos_cerrar_cuenta', { p_cuenta: cuenta.id, p_cliente_nombre: cliente.trim() || 'Consumidor final', p_cliente_doc: doc || null, p_ref_factura: factura || null });
      ponerCuenta(c);
      refrescarCatalogo().catch(() => {});
      avisar(`Cuenta cerrada · comprobante ${c.numero}`);
      if (ticket) imprimir({ tipo: 'comprobante', datos: c });
      onCerrar(); onCerrada();
    } catch { setOcupado(false); }
  };
  const dividir = (n) => { setPartes(n); setMonto(Math.ceil(cuenta.saldo / n)); };

  return (
    <Modal titulo={`Facturar y cobrar · ${cuenta.nombre}`} ancho onCerrar={onCerrar}>
      <div className="rejilla2">
        <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
          <Totales c={cuenta} />
          <div className="campo"><span>Propina voluntaria</span>
            <div className="seg">
              <button type="button" aria-pressed={cuenta.propina === 0} onClick={() => propina(0)}>Sin propina</button>
              <button type="button" aria-pressed={cuenta.propina > 0 && cuenta.propina === Math.round(base * pctCfg / 100)} onClick={() => propina(Math.round(base * pctCfg / 100))}>{pctCfg}% · {pesos(base * pctCfg / 100)}</button>
            </div>
          </div>
          {cuenta.pagos.length > 0 && (
            <div className="caja-pagos">
              {cuenta.pagos.map((p) => (
                <div className="p" key={p.id}>
                  <span>{metodoNombre[p.metodo]} <b className="num">{pesos(p.monto)}</b>{p.cambio > 0 && <span className="peq suave"> · cambio {pesos(p.cambio)}</span>}</span>
                  <button className="btn chico fantasma peligro" onClick={() => quitarPago(p)}>Quitar</button>
                </div>
              ))}
            </div>
          )}
        </div>

        {cuenta.saldo > 0 ? (
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <div className="fila entre"><span className="suave">Saldo</span><span className="monto-grande">{pesos(cuenta.saldo)}</span></div>
            <div className="campo"><span>{partes > 1 ? `Dividir el saldo entre ${partes}` : 'Dividir el saldo entre'}</span>
              <Seg etiqueta="Dividir entre" opciones={[1, 2, 3, 4, 5, 6].map((n) => ({ valor: n, texto: n === 1 ? 'Todo' : String(n) }))} valor={partes} onCambio={dividir} />
            </div>
            <div className="metodos" role="group" aria-label="Medio de pago">
              {METODOS.map((m) => <button key={m} type="button" aria-pressed={metodo === m} onClick={() => setMetodo(m)}>{metodoNombre[m]}</button>)}
            </div>
            <Dinero etiqueta={partes > 1 ? `Valor de esta parte (quedan ${partes})` : 'Valor de este pago'} valor={monto} onCambio={setMonto} grande />
            {metodo === 'efectivo' ? (
              <>
                <Dinero etiqueta="Recibido" valor={recibido} onCambio={setRecibido} placeholder={new Intl.NumberFormat('es-CO').format(montoN)} />
                <div className="seg">
                  {billetes(montoN).map((b) => <button type="button" key={b} onClick={() => setRecibido(b)}>{pesos(b)}</button>)}
                  <button type="button" onClick={() => setRecibido('')}>Exacto</button>
                </div>
                {cambio > 0 && <div className="fila entre"><b>Cambio</b><span className="monto-grande ok-txt">{pesos(cambio)}</span></div>}
              </>
            ) : (
              <Campo etiqueta="Referencia o comprobante (opcional)"><input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={60} placeholder="Últimos dígitos, aprobación…" /></Campo>
            )}
            <button className="btn cobrar" disabled={!puedePagar || ocupado} onClick={pagar}>Registrar pago {pesos(montoN)}</button>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <div className="tarjeta" style={{ background: '#eef6d6', boxShadow: 'none', borderColor: '#d4e59a' }}><b>Cuenta pagada.</b> Ciérrala para descontar inventario y sacar el comprobante.</div>
            <div className="rejilla2">
              <Campo etiqueta="Factura a nombre de"><input value={cliente} onChange={(e) => setCliente(e.target.value)} maxLength={80} placeholder="Consumidor final" /></Campo>
              <Campo etiqueta="Cédula o NIT"><input value={doc} onChange={(e) => setDoc(e.target.value)} maxLength={30} placeholder="Opcional" /></Campo>
            </div>
            <Campo etiqueta="N° de factura o POS en Siigo (opcional)"><input value={factura} onChange={(e) => setFactura(e.target.value)} maxLength={40} placeholder="Para cuadrar con Siigo" /></Campo>
            <label className="check"><input type="checkbox" checked={ticket} onChange={(e) => setTicket(e.target.checked)} /> Imprimir comprobante</label>
            <button className="btn cobrar" disabled={ocupado} onClick={cerrar}>Facturar y cerrar cuenta</button>
          </div>
        )}
      </div>
    </Modal>
  );
}

export { Totales };
