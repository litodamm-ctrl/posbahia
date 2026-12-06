import { useEffect, useMemo, useRef, useState } from 'react';
import { usePos, Modal, Dinero, Campo, Seg, PedirTexto, Confirmar } from './comun.jsx';
import { pesos, num, hora, minutosDesde, duracion, metodoNombre } from '../lib/format.js';
import { horarios, horaSugerida, precioCancha } from '../lib/canchas.js';
import { BuscarCliente, FichaCliente, CamposCliente, nombreCliente, partirNombre, clienteEditable, correoValido, telVisible } from './Clientes.jsx';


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
            <span className="num">{pesos(c.saldo)}</span>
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
      {!estado.turno && <div className="etiqueta ambar" style={{ whiteSpace: 'normal', padding: '8px 12px' }}>La caja está cerrada: puedes abrir cuentas y sumar consumos, pero para cobrar hay que abrir la caja.</div>}
      {estado.cuentas.length === 0 ? (
        <div className="tarjeta vacio" style={{ display: 'grid', gap: 14, justifyItems: 'center' }}>
          <b style={{ fontSize: 18, color: 'var(--tinta)' }}>No hay cuentas abiertas</b>
          <span>Abre una cuenta con el nombre del cliente para ir sumando sus consumos en su pre-cuenta.</span>
          <div className="fila"><button className="btn" onClick={onRapida}>Venta rápida</button><button className="btn cobrar" onClick={onNueva}>+ Abrir cuenta a un cliente</button></div>
        </div>
      ) : (
        <div className="clientes">
          {estado.cuentas.map((c) => (
            <button key={c.id} className="cliente" onClick={() => onSel(c.id)}>
              <div className="fila entre"><b>{c.nombre}</b><span className="precio">{pesos(c.saldo)}</span></div>
              <span className="peq suave">{c.items.length ? `${c.items.length} producto${c.items.length === 1 ? '' : 's'} en la pre-cuenta` : 'Pre-cuenta vacía'}</span>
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
  const [cliente, setCliente] = useState(null);
  const [doc, setDoc] = useState('');
  const [notas, setNotas] = useState('');
  const limpio = nombre.trim().replace(/\s+/g, ' ');
  const yaAbierta = estado.cuentas.find((c) => c.nombre.toLowerCase() === limpio.toLowerCase()
    || (cliente && c.cliente_id === cliente.id));
  const elegir = (k) => { setCliente(k); setNombre(nombreCliente(k)); setDoc(k.documento || ''); };
  const crear = async () => {
    if (!limpio) return;
    if (yaAbierta) { setCuentaSel(yaAbierta.id); onCerrar(); return; }
    const c = await llamar('bpos_abrir_cuenta', { p_nombre: limpio, p_doc: doc || null, p_notas: notas || null, p_cliente: cliente?.id ?? null });
    ponerCuenta(c); onLista(c);
  };
  return (
    <Modal titulo="Abrir cuenta a un cliente" onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!limpio} onClick={() => crear().catch(() => {})}>{yaAbierta ? 'Ir a su cuenta' : 'Abrir cuenta'}</button>
    </>}>
      <BuscarCliente etiqueta="Cliente" valor={nombre} autoFocus placeholder="Busca en la base o escribe el nombre"
        onCambio={(t) => { setNombre(t); if (cliente && t.trim() !== nombreCliente(cliente)) setCliente(null); }}
        onElegir={elegir} onEnter={() => crear().catch(() => {})} />
      {cliente
        ? <FichaCliente k={cliente} textoQuitar="Quitar" onQuitar={() => { setCliente(null); setDoc(''); }} />
        : limpio && <div className="peq suave">No está en la base de clientes: sus datos (cédula, teléfono, correo, nacimiento) se piden al facturar.</div>}
      {yaAbierta && <div className="etiqueta ambar" style={{ whiteSpace: 'normal' }}>{yaAbierta.nombre} ya tiene una cuenta abierta ({pesos(yaAbierta.saldo)}).</div>}
      <div className="rejilla2">
        {!cliente && <Campo etiqueta="Cédula o NIT (opcional)"><input value={doc} onChange={(e) => setDoc(e.target.value)} maxLength={30} inputMode="numeric" /></Campo>}
        <Campo etiqueta="Nota (opcional)"><input value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={120} placeholder="Ej. reserva 6 pm, cancha 1" /></Campo>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Cuenta del cliente: catálogo + pre-cuentas                           */
/* ------------------------------------------------------------------ */
function CuentaView({ cuenta, onCerrada }) {
  const { estado, catalogo, llamar, ponerCuenta, avisar, imprimir } = usePos();
  const [modal, setModal] = useState(null);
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
  // Quitar productos o bajar cantidades no pide motivo ni deja rastro.
  const quitar = (item) => setModal({ tipo: 'quitar', item });
  const cambiarCantidad = async (item, q) => {
    if (q <= 0) return quitar(item);
    try { ponerCuenta(await llamar('bpos_cantidad_item', { p_item: item.id, p_cantidad: q })); } catch { /* aviso ya mostrado */ }
  };
  const imprimirPre = async () => { await cola.current; imprimir({ tipo: 'precuenta', datos: cuenta }); };

  return (
    <>
      <div className="cab-cuenta">
        <h2>{cuenta.nombre}</h2>
        {cuenta.cliente && <span className="etiqueta verde" title="Cliente de la base">{telVisible(cuenta.cliente.telefono) || 'Cliente registrado'}</span>}
        {cuenta.cliente_doc && <span className="etiqueta">CC/NIT {cuenta.cliente_doc}</span>}
        <span className="peq suave">Abierta {hora(cuenta.abierta_en)} por {cuenta.abierta_por}{cuenta.notas ? ` · ${cuenta.notas}` : ''}</span>
        <button className="btn chico fantasma" onClick={() => setModal({ tipo: 'editar' })}>Editar</button>
      </div>

      <div className="venta">
        <Catalogo catalogo={catalogo} onElegir={agregar} />
        <div className="ticket" ref={ticketRef}>
          <div className="tarjeta" style={{ display: 'grid', gap: 12 }}>
            <div className="fila entre"><h3>Pre-cuenta</h3><button className="btn chico" disabled={!cuenta.items.length} onClick={() => imprimirPre()}>Imprimir pre-cuenta</button></div>
            <div className="lineas">
              {cuenta.items.length === 0 && <div className="vacio peq">Toca productos para agregarlos a la pre-cuenta de {cuenta.nombre}.</div>}
              {cuenta.items.map((i) => {
                const manual = i.importe_manual != null;
                const compartido = esCompartido(i);
                return (
                  <div className="linea" key={i.id}>
                    <div>
                      <div className="nom">{i.nombre}</div>
                      <div className="peq suave">
                        {manual ? (i.nota || 'Valor modificado') : `${pesos(i.precio)} c/u${i.nota ? ` · ${i.nota}` : ''}`}
                      </div>
                    </div>
                    <div className="imp num">
                      {pesos(i.importe)}
                      {manual && !compartido && i.importe_lista !== i.importe && <div className="peq suave tachado">{pesos(i.importe_lista)}</div>}
                    </div>
                    <div className="fila" style={{ gap: 6 }}>
                      {manual
                        ? <span className="etiqueta">{compartido ? 'Compartido' : 'Valor a mano'}</span>
                        : (
                          <div className="stepper" aria-label={`Cantidad de ${i.nombre}`}>
                            <button onClick={() => cambiarCantidad(i, Number(i.cantidad) - 1)} aria-label="Quitar uno">−</button>
                            <span className="num">{num(i.cantidad)}</span>
                            <button onClick={() => cambiarCantidad(i, Number(i.cantidad) + 1)} aria-label="Agregar uno">+</button>
                          </div>
                        )}
                    </div>
                    <div className="fila linea-acc">
                      <button className="btn chico fantasma" onClick={() => setModal({ tipo: 'valor', item: i })}>Valor</button>
                      <button className="btn chico fantasma" onClick={() => setModal({ tipo: 'dividir', item: i })}>Dividir</button>
                      <button className="btn chico fantasma peligro" onClick={() => quitar(i)}>Quitar</button>
                    </div>
                  </div>
                );
              })}
            </div>

            <Totales c={cuenta} />
            <FacturaElectronica cuenta={cuenta} />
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
              <button className="btn" disabled={!cuenta.items.length} onClick={() => setModal({ tipo: 'mover' })}>Pasar a otro</button>
              <button className="btn" disabled={!cuenta.items.length} onClick={() => setModal({ tipo: 'descuento' })}>Descuento</button>
              <button className="btn" disabled={!cuenta.items.length} onClick={() => setModal({ tipo: 'propina' })}>Propina</button>
              <button className="btn peligro" onClick={() => setModal({ tipo: 'anular' })}>Cancelar cuenta</button>
            </div>
          </div>
        </div>
      </div>

      <div className="barra-movil">
        <div className="info"><span className="peq suave">{cuenta.nombre}</span><b>{pesos(cuenta.saldo)}</b></div>
        <button className="btn" onClick={() => ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Pre-cuenta</button>
        <button className="btn cobrar" disabled={cuenta.items.length === 0} onClick={() => setModal({ tipo: 'cobrar' })}>Cobrar</button>
      </div>

      {modal?.tipo === 'cancha' && (modal.producto
        ? <CanchaModal cuenta={cuenta} producto={modal.producto} onCerrar={() => setModal(null)} onRepartir={(item) => setModal({ tipo: 'dividir', item })} />
        : <Modal titulo="Falta el producto de cancha" onCerrar={() => setModal(null)}><p>Activa en Inventario un producto marcado como «es cancha».</p></Modal>)}
      {modal?.tipo === 'libre' && <PrecioLibre cuenta={cuenta} producto={modal.producto} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'cobrar' && <CobroModal cuenta={cuenta} onCerrar={() => setModal(null)} onCerrada={onCerrada} />}
      {modal?.tipo === 'mover' && <MoverModal cuenta={cuenta} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'descuento' && <DescuentoModal cuenta={cuenta} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'propina' && <PropinaModal cuenta={cuenta} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'editar' && <EditarCuenta cuenta={cuenta} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'valor' && <ValorModal item={modal.item} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'dividir' && <DividirModal cuenta={cuenta} item={modal.item} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'quitar' && (
        <Confirmar titulo={`Quitar ${modal.item.nombre}`} boton={`Quitar ${pesos(modal.item.importe)}`} peligro
          mensaje={`Se quita de la pre-cuenta de ${cuenta.nombre}.`}
          onCerrar={() => setModal(null)}
          onAceptar={async () => ponerCuenta(await llamar('bpos_quitar_item', { p_item: modal.item.id }))} />
      )}
      {modal?.tipo === 'anular' && (
        <PedirTexto titulo={`Cancelar la pre-cuenta de ${cuenta.nombre}`} boton="Cancelar pre-cuenta" peligro minimo={10} multilinea
          etiqueta="¿Por qué se cancela sin pagar?" placeholder="Ej. el cliente se fue sin consumir; cuenta abierta dos veces"
          mensaje={`Queda en el historial de cancelaciones con lo que tenía, tu nombre y la hora, y sale en el cierre de ${estado.turno ? `la caja ${estado.turno.numero}` : 'la próxima caja que se abra'}.`}
          onCerrar={() => setModal(null)}
          onAceptar={async (m) => { ponerCuenta(await llamar('bpos_anular_cuenta', { p_cuenta: cuenta.id, p_motivo: m })); avisar('Pre-cuenta cancelada y guardada en el historial'); onCerrada(); }}>
          {cuenta.items.length > 0 ? (
            <div className="tarjeta" style={{ boxShadow: 'none', display: 'grid', gap: 6 }}>
              <ul className="cancel-items">
                {cuenta.items.slice(0, 8).map((i) => <li key={i.id}>{num(i.cantidad)} × {i.nombre} <span className="suave">· {pesos(i.importe)}</span></li>)}
                {cuenta.items.length > 8 && <li className="suave">y {cuenta.items.length - 8} más</li>}
              </ul>
              <div className="fila entre"><b>Valor que se cancela</b><b className="num">{pesos(cuenta.total)}</b></div>
              {cuenta.pagado > 0 && <div className="peq alerta-txt">Tiene abonos por {pesos(cuenta.pagado)}: solo un administrador la puede cancelar y los abonos salen de la caja.</div>}
            </div>
          ) : <div className="peq suave">La pre-cuenta está vacía.</div>}
        </PedirTexto>
      )}
    </>
  );
}

/** Línea que es parte de un valor repartido entre clientes. */
const esCompartido = (i) => i.importe_manual != null && /Compartido|Dividido/.test(i.nota || '');

/** Cambiar el valor total de una línea de la pre-cuenta. */
function ValorModal({ item, onCerrar }) {
  const { llamar, ponerCuenta, avisar } = usePos();
  const [valor, setValor] = useState(item.importe);
  const [motivo, setMotivo] = useState('');
  const baja = Number(valor) < item.importe;
  const ok = valor !== '' && (!baja || motivo.trim().length >= 3);
  const guardar = async (v) => {
    ponerCuenta(await llamar('bpos_valor_item', { p_item: item.id, p_importe: v, p_motivo: motivo || null }));
    avisar('Valor actualizado'); onCerrar();
  };
  return (
    <Modal titulo={`Valor de ${item.nombre}`} onCerrar={onCerrar} pie={<>
      {item.importe_manual != null && !esCompartido(item) && <button className="btn" style={{ marginRight: 'auto' }} onClick={() => guardar(item.importe_lista).catch(() => {})}>Volver a {pesos(item.importe_lista)}</button>}
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!ok} onClick={() => guardar(Number(valor)).catch(() => {})}>Guardar</button>
    </>}>
      <p className="peq suave" style={{ margin: 0 }}>
        {esCompartido(item) ? `Parte compartida (${item.nota}).` : `${num(item.cantidad)} × ${pesos(item.precio)} = ${pesos(item.importe_lista)} de lista.`} Para repartirlo entre varios clientes usa «Dividir».
      </p>
      <Dinero etiqueta="Valor de esta línea en la pre-cuenta" valor={valor} onCambio={setValor} grande />
      {baja && <Campo etiqueta="Motivo (obligatorio al bajar el valor)"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={120} placeholder="Ej. paquete de clases, precio convenido" /></Campo>}
    </Modal>
  );
}

/** Reparte el valor de una línea entre la pre-cuenta de este cliente y las de otros clientes. */
function DividirModal({ cuenta, item, onCerrar }) {
  const { estado, llamar, ponerCuenta, avisar } = usePos();
  const otras = estado.cuentas.filter((c) => c.id !== cuenta.id);
  const [elegidas, setElegidas] = useState([]);
  const [nuevos, setNuevos] = useState([]);
  const [nombreNuevo, setNombreNuevo] = useState('');
  const [manual, setManual] = useState(false);
  const [montos, setMontos] = useState({});
  const [ocupado, setOcupado] = useState(false);
  const total = item.importe;
  const participantes = [
    ...elegidas.map((id) => ({ clave: id, cuenta_id: id, nombre: otras.find((c) => c.id === id)?.nombre })),
    ...nuevos.map((n) => ({ clave: `n:${n}`, nombre: n })),
  ];
  const n = participantes.length + 1;
  const igual = Math.floor(total / n);
  const montoDe = (p) => (manual ? Number(montos[p.clave]) || 0 : igual);
  const sumaOtros = participantes.reduce((a, p) => a + montoDe(p), 0);
  const resto = total - sumaOtros;
  const valido = participantes.length > 0 && resto > 0 && participantes.every((p) => montoDe(p) > 0);

  const alternar = (id) => setElegidas((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const agregarNuevo = () => {
    const v = nombreNuevo.trim().replace(/\s+/g, ' ');
    if (!v) return;
    const abierta = otras.find((c) => c.nombre.toLowerCase() === v.toLowerCase());
    if (abierta) { if (!elegidas.includes(abierta.id)) setElegidas([...elegidas, abierta.id]); }
    else if (v.toLowerCase() !== cuenta.nombre.toLowerCase() && !nuevos.some((x) => x.toLowerCase() === v.toLowerCase())) setNuevos([...nuevos, v]);
    setNombreNuevo('');
  };
  const dividir = async () => {
    setOcupado(true);
    try {
      const r = await llamar('bpos_dividir_item', {
        p_item: item.id,
        p_partes: participantes.map((p) => (p.cuenta_id ? { cuenta_id: p.cuenta_id, monto: montoDe(p) } : { nombre: p.nombre, monto: montoDe(p) })),
      });
      ponerCuenta(r.origen);
      for (const d of r.destinos) ponerCuenta(d);
      avisar(`${item.nombre} dividido entre ${n} clientes`); onCerrar();
    } catch { setOcupado(false); }
  };

  return (
    <Modal titulo={`Dividir ${item.nombre}`} ancho onCerrar={onCerrar} pie={<>
      <span className="suave" style={{ marginRight: 'auto' }}>{n} clientes · total {pesos(total)}</span>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!valido || ocupado} onClick={dividir}>Dividir</button>
    </>}>
      <p className="peq suave" style={{ margin: 0 }}>Cada cliente recibe su parte en su propia pre-cuenta. Si el cliente no tiene cuenta abierta, se le abre con su nombre.</p>
      <div className="rejilla2" style={{ alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 10 }}>
          <h3>¿Entre quiénes?</h3>
          <label className="check"><input type="checkbox" checked disabled /> <b>{cuenta.nombre}</b> <span className="peq suave">(esta cuenta)</span></label>
          {otras.map((c) => (
            <label key={c.id} className="check"><input type="checkbox" checked={elegidas.includes(c.id)} onChange={() => alternar(c.id)} /> {c.nombre}</label>
          ))}
          {nuevos.map((v) => (
            <label key={v} className="check"><input type="checkbox" checked onChange={() => setNuevos(nuevos.filter((x) => x !== v))} /> {v} <span className="etiqueta verde">cuenta nueva</span></label>
          ))}
          <div className="fila">
            <input value={nombreNuevo} onChange={(e) => setNombreNuevo(e.target.value)} placeholder="Otro cliente (nombre)" maxLength={80}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarNuevo(); } }} style={{ flex: 1 }} />
            <button className="btn" onClick={agregarNuevo} disabled={!nombreNuevo.trim()}>Agregar</button>
          </div>
        </div>
        <div style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
          <div className="fila entre">
            <h3>Valor de cada uno</h3>
            <Seg etiqueta="Forma de dividir" valor={manual} onCambio={(v) => { setManual(v); if (v) setMontos(Object.fromEntries(participantes.map((p) => [p.clave, igual]))); }}
              opciones={[{ valor: false, texto: 'Iguales' }, { valor: true, texto: 'A mano' }]} />
          </div>
          {participantes.length === 0 && <div className="vacio peq">Elige al menos otro cliente.</div>}
          {participantes.map((p) => (
            <div key={p.clave} className="fila entre">
              <span>{p.nombre}</span>
              {manual
                ? <div style={{ width: 150 }}><Dinero valor={montos[p.clave] ?? ''} onCambio={(v) => setMontos({ ...montos, [p.clave]: v })} /></div>
                : <b className="num">{pesos(igual)}</b>}
            </div>
          ))}
          {participantes.length > 0 && (
            <div className={`fila entre resultado ${resto > 0 ? 'cuadra' : 'falta'}`} style={{ padding: '10px 12px' }}>
              <span>{cuenta.nombre} (el resto)</span><b className="num" style={{ fontSize: 20 }}>{pesos(resto)}</b>
            </div>
          )}
          {participantes.length > 0 && resto <= 0 && <div className="peq alerta-txt">A {cuenta.nombre} le debe quedar una parte mayor que 0.</div>}
        </div>
      </div>
    </Modal>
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
  const top = catalogo.mas_vendidos || [];
  // Arranca en «Más vendidos» si ya hay ventas; si no, en «Todo».
  const [cat, setCat] = useState(() => (top.length ? 'top' : 'todo'));
  const [q, setQ] = useState('');
  const cats = catalogo.categorias.filter((c) => c.activo);
  const colorDe = useMemo(() => Object.fromEntries(catalogo.categorias.map((c) => [c.id, c.color])), [catalogo.categorias]);
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const ordenCat = useMemo(() => Object.fromEntries(catalogo.categorias.map((c) => [c.id, c.orden ?? 0])), [catalogo.categorias]);
  const porId = useMemo(() => Object.fromEntries(catalogo.productos.map((p) => [p.id, p])), [catalogo.productos]);
  const lista = cat === 'top' && !q
    ? top.map((t) => porId[t.id]).filter((p) => p?.activo)
    : catalogo.productos.filter((p) => p.activo
      && (q || cat === 'todo' || cat === 'top' || p.categoria_id === cat)
      && (!q || norm(p.nombre).includes(norm(q)) || (p.codigo && norm(p.codigo).includes(norm(q)))))
      .sort((a, b) => (ordenCat[a.categoria_id] ?? 99) - (ordenCat[b.categoria_id] ?? 99) || a.orden - b.orden || a.nombre.localeCompare(b.nombre));
  return (
    <section style={{ display: 'grid', gap: 12, alignContent: 'start' }} aria-label="Productos">
      <input type="search" placeholder="Buscar producto o código…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar producto" />
      <div className="chips" role="group" aria-label="Categorías">
        <button className="chip" aria-pressed={cat === 'top'} onClick={() => setCat('top')} title="Los que más se piden en los últimos 30 días">★ Más vendidos</button>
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
        {lista.length === 0 && (cat === 'top' && !q
          ? <div className="vacio">Todavía no hay ventas cobradas. Aquí salen los 15 productos que más se piden: se arma solo con cada cuenta que se cobra.</div>
          : <div className="vacio">Sin productos{q ? ` para «${q}»` : ''}.</div>)}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Modales de la cuenta                                                 */
/* ------------------------------------------------------------------ */
function CanchaModal({ cuenta, producto, onCerrar, onRepartir }) {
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
  const [repartir, setRepartir] = useState(false);
  const agregar = async () => {
    const c = await llamar('bpos_agregar_item', { p_cuenta: cuenta.id, p_producto: producto.id, p_cantidad: 1, p_precio: valor, p_nombre: nombre });
    ponerCuenta(c); avisar(`${nombre} agregada`);
    const nueva = [...c.items].reverse().find((i) => i.nombre === nombre);
    if (repartir && nueva) onRepartir(nueva); else onCerrar();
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
      <label className="check"><input type="checkbox" checked={repartir} onChange={(e) => setRepartir(e.target.checked)} /> Repartir el valor entre varios clientes</label>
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
  const [cliente, setCliente] = useState(cuenta.cliente || null);
  const [doc, setDoc] = useState(cuenta.cliente_doc || '');
  const [notas, setNotas] = useState(cuenta.notas || '');
  const guardar = async () => {
    ponerCuenta(await llamar('bpos_editar_cuenta', { p_cuenta: cuenta.id, p_nombre: nombre, p_doc: doc || null, p_notas: notas || null, p_cliente: cliente?.id ?? null }));
    onCerrar();
  };
  return (
    <Modal titulo="Datos de la cuenta" onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!nombre.trim()} onClick={() => guardar().catch(() => {})}>Guardar</button>
    </>}>
      <BuscarCliente etiqueta="Nombre del cliente" valor={nombre} placeholder="Busca en la base o escribe el nombre"
        onCambio={(t) => { setNombre(t); if (cliente && t.trim() !== nombreCliente(cliente)) setCliente(null); }}
        onElegir={(k) => { setCliente(k); setNombre(nombreCliente(k)); setDoc(k.documento || ''); }} />
      {cliente && <FichaCliente k={cliente} textoQuitar="Quitar" onQuitar={() => setCliente(null)} />}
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
  const valor = elegidos.reduce((a, [id, q]) => {
    const i = cuenta.items.find((x) => x.id === id);
    if (!i) return a;
    return a + (i.importe_manual != null ? i.importe : Math.round(i.precio * q));
  }, 0);
  const mover = async () => {
    const r = await llamar('bpos_mover_items', {
      p_origen: cuenta.id, p_items: elegidos.map(([id, q]) => ({ id, cantidad: q })),
      p_destino: destino || null, p_nombre: destino ? null : nombre.trim(),
    });
    ponerCuenta(r.origen); ponerCuenta(r.destino);
    avisar(`Movido a ${r.destino.nombre}`); onCerrar();
  };
  return (
    <Modal titulo="Pasar productos a otro cliente" ancho onCerrar={onCerrar} pie={<>
      <span className="suave" style={{ marginRight: 'auto' }}>Pasa {pesos(valor)}</span>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!elegidos.length || (!destino && !nombre.trim())} onClick={() => mover().catch(() => {})}>Mover</button>
    </>}>
      <p className="peq suave" style={{ margin: 0 }}>Elige qué consumos pasan a la pre-cuenta de otro cliente. Para repartir el valor de un producto entre varios, usa «Dividir» en esa línea.</p>
      <div className="lineas" style={{ maxHeight: 320, margin: 0, border: '1px solid var(--linea)', borderRadius: 10 }}>
        {cuenta.items.map((i) => {
          const q = cant[i.id] || 0;
          const manual = i.importe_manual != null;
          return (
            <div className="linea" key={i.id}>
              <div><div className="nom">{i.nombre}</div><div className="peq suave">{manual ? `${pesos(i.importe)} · se pasa completo` : `${num(i.cantidad)} × ${pesos(i.precio)}`}</div></div>
              {manual ? (
                <label className="check"><input type="checkbox" checked={q > 0} onChange={(e) => setCant({ ...cant, [i.id]: e.target.checked ? Number(i.cantidad) : 0 })} /> Pasar</label>
              ) : (
                <div className="stepper">
                  <button onClick={() => setCant({ ...cant, [i.id]: Math.max(0, q - 1) })} aria-label="Menos">−</button>
                  <span className="num">{q}</span>
                  <button onClick={() => setCant({ ...cant, [i.id]: Math.min(Number(i.cantidad), q + 1) })} aria-label="Más">+</button>
                </div>
              )}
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
  const { estado, llamar, ponerCuenta, avisar, imprimir, refrescarCatalogo, ir, config, backend } = usePos();
  const fe = Boolean(config.facturacion?.activa);
  const [modo, setModo] = useState('uno');
  const [metodo, setMetodo] = useState('efectivo');
  const [monto, setMonto] = useState(cuenta.saldo);
  const [recibido, setRecibido] = useState('');
  const [ref, setRef] = useState('');
  const [partes, setPartes] = useState(1);
  // Pago mixto: varias líneas (medio, valor, referencia); la última se llena sola con lo que falta.
  const [filas, setFilas] = useState(() => filasMixto(cuenta.saldo));
  const [recibidoMx, setRecibidoMx] = useState('');
  // Datos del cliente para la factura; con cédula, teléfono o correo queda en la base de clientes.
  const [cli, setCli] = useState(() => (cuenta.cliente
    ? clienteEditable(cuenta.cliente)
    : { ...clienteEditable(null), ...(/^Venta rápida/.test(cuenta.nombre) ? {} : partirNombre(cuenta.nombre)),
        documento: cuenta.cliente_doc || '', email: cuenta.cliente_email || '' }));
  const [buscar, setBuscar] = useState('');
  const [factura, setFactura] = useState('');
  const [pideFe, setPideFe] = useState(Boolean(cuenta.fe_solicitada));
  const [ticket, setTicket] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const emailOk = correoValido(cli.email);
  const identificado = Boolean(cli.id || cli.documento.trim() || cli.telefono.trim() || cli.email.trim());
  const pctCfg = Number(config.propina_pct ?? 10);
  const base = cuenta.subtotal - cuenta.descuento;
  // Factura electrónica: apagada por defecto; va siempre que haya un pago con datáfono, o si el cliente la pide.
  const datafono = cuenta.pagos.some((p) => p.metodo === 'tarjeta');
  const conFe = fe && (datafono || pideFe);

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

  // Mixto
  const sumaMx = filas.reduce((a, f) => a + (Number(f.monto) || 0), 0);
  const faltaMx = cuenta.saldo - sumaMx;
  const efectivoMx = filas.find((f) => f.metodo === 'efectivo');
  const efectivoN = Number(efectivoMx?.monto) || 0;
  const recibidoMxN = recibidoMx === '' ? efectivoN : Number(recibidoMx);
  const cambioMx = efectivoMx ? Math.max(0, recibidoMxN - efectivoN) : 0;
  const errorMx = filas.filter((f) => f.metodo === 'efectivo').length > 1 ? 'El efectivo va en una sola línea.'
    : filas.some((f) => !(Number(f.monto) > 0)) ? 'Cada medio necesita un valor.'
    : faltaMx < 0 ? `Los pagos pasan el saldo por ${pesos(-faltaMx)}.`
    : efectivoMx && recibidoMxN < efectivoN ? 'Lo recibido en efectivo es menos que su valor.' : '';
  const setFila = (k, cambios) => setFilas((fs) => rellenarUltima(fs.map((f, i) => (i === k ? { ...f, ...cambios, tocada: true } : f)), cuenta.saldo));
  const quitarFila = (k) => setFilas((fs) => rellenarUltima(fs.filter((_, i) => i !== k), cuenta.saldo));
  const agregarFila = () => setFilas((fs) => rellenarUltima([...fs.map((f) => ({ ...f, tocada: true })),
    { metodo: METODOS.find((m) => !fs.some((f) => f.metodo === m) && m !== 'efectivo') || 'otro', monto: '', ref: '' }], cuenta.saldo));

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
      setFilas(filasMixto(c.saldo));
    } catch { /* aviso */ } finally { setOcupado(false); }
  };
  const pagarMixto = async () => {
    setOcupado(true);
    try {
      const c = await llamar('bpos_pagar_mixto', { p_cuenta: cuenta.id, p_pagos: filas.map((f) => ({
        metodo: f.metodo, monto: Number(f.monto), referencia: f.ref.trim() || null,
        ...(f.metodo === 'efectivo' ? { recibido: recibidoMxN } : {}),
      })) });
      ponerCuenta(c);
      avisar(cambioMx > 0 ? `${filas.length} pagos registrados · cambio ${pesos(cambioMx)}` : `${filas.length} pagos registrados`);
      setRecibidoMx(''); setFilas(filasMixto(c.saldo)); setMonto(c.saldo); setPartes(1);
    } catch { /* aviso */ } finally { setOcupado(false); }
  };
  const quitarPago = async (p) => { try { const c = await llamar('bpos_quitar_pago', { p_pago: p.id }); ponerCuenta(c); setMonto(c.saldo); setFilas(filasMixto(c.saldo)); } catch { /* aviso */ } };
  const propina = async (v) => { try { const c = await llamar('bpos_propina', { p_cuenta: cuenta.id, p_monto: v }); ponerCuenta(c); setMonto(c.saldo); setFilas(filasMixto(c.saldo)); } catch { /* aviso */ } };
  const cerrar = async () => {
    setOcupado(true);
    try {
      // Guarda o completa el cliente en la base (no se duplica: mismo documento o teléfono = mismo cliente).
      let clienteId = cli.id || null;
      if (cli.nombre.trim() && identificado) {
        const k = await llamar('bpos_guardar_cliente', { p: { ...cli, id: clienteId, completar: true } });
        clienteId = k.id;
      }
      let c = await llamar('bpos_cerrar_cuenta', {
        p_cuenta: cuenta.id, p_cliente_nombre: `${cli.nombre} ${cli.apellido}`.trim() || 'Consumidor final',
        p_cliente_doc: cli.documento.trim() || null, p_ref_factura: factura || null,
        p_cliente_email: cli.email.trim() || null, p_cliente: clienteId,
        // Solo se envía con el módulo encendido (así también funciona con una base sin actualizar).
        ...(fe ? { p_fe: pideFe } : {}),
      });
      ponerCuenta(c);
      refrescarCatalogo().catch(() => {});
      if (c.fe_estado === 'pendiente') {
        // Factura electrónica: se crea en Siigo y se envía a la DIAN antes de imprimir.
        setEnviando(true);
        try {
          const r = await backend.facturacion({ accion: 'enviar', cuenta_id: c.id });
          c = r.cuenta || c;
          avisar(r.aviso || `Factura electrónica ${c.fe_numero || ''} ${c.fe_estado === 'aceptada' ? 'aceptada por la DIAN' : 'enviada'}`.trim());
        } catch (e) {
          c = e.cuenta || c;
          avisar(`Cuenta cerrada, pero la factura electrónica quedó pendiente: ${e.message} Reintenta desde Caja.`, 'error');
        }
      } else {
        avisar(`Cuenta cerrada · comprobante ${c.numero}`);
      }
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
                  <span>{metodoNombre[p.metodo]} <b className="num">{pesos(p.monto)}</b>{p.cambio > 0 && <span className="peq suave"> · cambio {pesos(p.cambio)}</span>}{p.referencia ? <span className="peq suave"> · {p.referencia}</span> : null}</span>
                  <button className="btn chico fantasma peligro" onClick={() => quitarPago(p)}>Quitar</button>
                </div>
              ))}
            </div>
          )}
        </div>

        {cuenta.saldo > 0 ? (
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <div className="fila entre"><span className="suave">Saldo</span><span className="monto-grande">{pesos(cuenta.saldo)}</span></div>
            <Seg etiqueta="Forma de pago" valor={modo} onCambio={(m) => { setModo(m); if (m === 'mixto') setFilas(filasMixto(cuenta.saldo)); }}
              opciones={[{ valor: 'uno', texto: 'Un medio' }, { valor: 'mixto', texto: 'Pago mixto (varios medios)' }]} />
            {modo === 'uno' ? (
              <>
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
                {fe && metodo === 'tarjeta' && <div className="peq suave">Pago con datáfono: la cuenta sale con factura electrónica.</div>}
                <button className="btn cobrar" disabled={!puedePagar || ocupado} onClick={pagar}>Registrar pago {pesos(montoN)}</button>
              </>
            ) : (
              <>
                <div className="mixto">
                  {filas.map((f, k) => (
                    <div className="mixto-fila" key={k}>
                      <select aria-label={`Medio de pago ${k + 1}`} value={f.metodo} onChange={(e) => setFila(k, { metodo: e.target.value })}>
                        {METODOS.map((m) => <option key={m} value={m}>{metodoNombre[m]}</option>)}
                      </select>
                      <Dinero valor={f.monto} onCambio={(v) => setFila(k, { monto: v })}
                        placeholder={k === filas.length - 1 && faltaMx > 0 ? new Intl.NumberFormat('es-CO').format(faltaMx) : '0'} />
                      <button type="button" className="btn chico fantasma peligro" disabled={filas.length <= 2} onClick={() => quitarFila(k)} aria-label={`Quitar medio ${k + 1}`}>×</button>
                      {f.metodo !== 'efectivo' && (
                        <input className="mixto-ref" aria-label={`Referencia ${k + 1}`} value={f.ref} onChange={(e) => setFila(k, { ref: e.target.value })} maxLength={60}
                          placeholder={`Referencia ${metodoNombre[f.metodo].toLowerCase()} (opcional)`} />
                      )}
                    </div>
                  ))}
                  <div className="fila entre">
                    <button type="button" className="btn chico" disabled={filas.length >= 6} onClick={agregarFila}>+ Otro medio</button>
                    <span className={`peq ${faltaMx < 0 ? 'alerta-txt' : 'suave'}`}>
                      {faltaMx === 0 ? 'Cubre todo el saldo' : faltaMx > 0 ? `Quedan ${pesos(faltaMx)} por cobrar` : `Sobran ${pesos(-faltaMx)}`}
                    </span>
                  </div>
                </div>
                {efectivoMx && efectivoN > 0 && (
                  <>
                    <Dinero etiqueta={`Recibido en efectivo (de ${pesos(efectivoN)})`} valor={recibidoMx} onCambio={setRecibidoMx} placeholder={new Intl.NumberFormat('es-CO').format(efectivoN)} />
                    <div className="seg">
                      {billetes(efectivoN).map((b) => <button type="button" key={b} onClick={() => setRecibidoMx(b)}>{pesos(b)}</button>)}
                      <button type="button" onClick={() => setRecibidoMx('')}>Exacto</button>
                    </div>
                    {cambioMx > 0 && <div className="fila entre"><b>Cambio</b><span className="monto-grande ok-txt">{pesos(cambioMx)}</span></div>}
                  </>
                )}
                {fe && filas.some((f) => f.metodo === 'tarjeta') && <div className="peq suave">Hay pago con datáfono: la cuenta sale con factura electrónica.</div>}
                {errorMx && sumaMx > 0 && <div className="peq alerta-txt">{errorMx}</div>}
                <button className="btn cobrar" disabled={Boolean(errorMx) || ocupado} onClick={pagarMixto}>{sumaMx > 0 ? `Registrar ${filas.length} pagos · ${pesos(sumaMx)}` : 'Escribe el valor de cada medio'}</button>
              </>
            )}
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
            <div className="tarjeta" style={{ background: '#eef6d6', boxShadow: 'none', borderColor: '#d4e59a' }}>
              <b>Cuenta pagada.</b> {conFe
                ? 'Al cerrarla se crea la factura electrónica en Siigo y se envía a la DIAN.'
                : 'Ciérrala para descontar inventario y sacar el comprobante.'}
            </div>
            {fe && (
              <div className={`fe-switch ${conFe ? 'on' : ''}`}>
                <label className="check">
                  <input type="checkbox" checked={conFe} disabled={datafono} onChange={(e) => setPideFe(e.target.checked)} />
                  <span><b>Factura electrónica</b><br />
                    <span className="peq suave">{datafono ? 'Se pagó con datáfono: siempre va con factura electrónica.' : 'Apagada por defecto. Préndela si el cliente la pide.'}</span>
                  </span>
                </label>
              </div>
            )}
            <h3>{conFe ? 'Factura a nombre de' : 'Comprobante a nombre de'}</h3>
            {cli.id
              ? <FichaCliente k={cli} onQuitar={() => setCli(clienteEditable(null))} />
              : <BuscarCliente valor={buscar} onCambio={setBuscar} placeholder="Buscar en la base de clientes (nombre, teléfono, cédula)"
                  onElegir={(k) => { setCli(clienteEditable(k)); setBuscar(''); }} />}
            <CamposCliente d={cli} set={setCli} docPlaceholder={conFe ? 'Vacío = consumidor final' : 'Opcional'} />
            <div className="peq suave">
              {identificado ? 'Queda guardado en la base de clientes.' : 'Con cédula, teléfono o correo queda guardado en la base de clientes. Sin datos: consumidor final.'}
              {conFe && cli.email.trim() ? ' Siigo le envía la factura a ese correo.' : ''}
            </div>
            {!conFe && (
              <Campo etiqueta="N° de factura o POS en Siigo (opcional)"><input value={factura} onChange={(e) => setFactura(e.target.value)} maxLength={40} placeholder="Para cuadrar con Siigo" /></Campo>
            )}
            {!emailOk && <div className="peq alerta-txt">Revisa el correo.</div>}
            <label className="check"><input type="checkbox" checked={ticket} onChange={(e) => setTicket(e.target.checked)} /> Imprimir comprobante</label>
            <button className="btn cobrar" disabled={ocupado || !emailOk} onClick={cerrar}>
              {enviando ? 'Enviando factura a Siigo…' : conFe ? 'Facturar electrónicamente y cerrar' : 'Cerrar cuenta y sacar comprobante'}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Dos líneas para empezar un pago mixto: efectivo y datáfono. */
function filasMixto(saldo) {
  return rellenarUltima([{ metodo: 'efectivo', monto: '', ref: '', tocada: false }, { metodo: 'tarjeta', monto: '', ref: '', tocada: false }], saldo);
}
/** La última línea, si no la han tocado, se llena con lo que falta. */
function rellenarUltima(fs, saldo) {
  if (!fs.length) return fs;
  const u = fs[fs.length - 1];
  if (u.tocada) return fs;
  const otros = fs.slice(0, -1).reduce((a, f) => a + (Number(f.monto) || 0), 0);
  const falta = saldo - otros;
  return [...fs.slice(0, -1), { ...u, monto: otros > 0 && falta > 0 ? falta : '' }];
}

/** En la pre-cuenta: el cliente pide factura electrónica (apagada por defecto; con datáfono va siempre). */
function FacturaElectronica({ cuenta }) {
  const { llamar, ponerCuenta, config } = usePos();
  if (!config.facturacion?.activa) return null;
  const datafono = cuenta.pagos.some((p) => p.metodo === 'tarjeta');
  const on = datafono || cuenta.fe_solicitada;
  const cambiar = async (v) => { try { ponerCuenta(await llamar('bpos_cuenta_fe', { p_cuenta: cuenta.id, p_fe: v })); } catch { /* aviso */ } };
  return (
    <label className={`check fe-switch ${on ? 'on' : ''}`} title="Apagada por defecto. Con pago por datáfono va siempre.">
      <input type="checkbox" checked={on} disabled={datafono} onChange={(e) => cambiar(e.target.checked)} />
      <span>Factura electrónica {datafono ? '· pago con datáfono' : on ? '· la pidió el cliente' : '· apagada'}</span>
    </label>
  );
}

export { Totales, Catalogo };
