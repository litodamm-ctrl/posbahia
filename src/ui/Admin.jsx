import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePos, Modal, Dinero, Campo, Seg, PedirTexto } from './comun.jsx';
import { pesos, num, fechaHora, metodoNombre, areaNombre, CATEGORIAS_GASTO } from '../lib/format.js';
import { escribirCsv, descargar } from '../lib/csv.js';
import { TIPO_CANCEL } from './Caja.jsx';
import Reportes from './Reportes.jsx';
import HistoricoSiigo from './HistoricoSiigo.jsx';
import { LeerFactura, AvisoLeida } from './LeerFactura.jsx';
import FacturasDian from './FacturasDian.jsx';

/* ------------------------------------------------------------------ */
/* Administración: resumen del periodo, compras, gastos, nómina e      */
/* informes para descargar (abren en Excel).                           */
/* ------------------------------------------------------------------ */

const CATEGORIAS = CATEGORIAS_GASTO;
const CAT = Object.fromEntries(CATEGORIAS.map((c) => [c.valor, c.texto]));
const MEDIOS = [
  { valor: 'transferencia', texto: 'Transferencia' },
  { valor: 'caja', texto: 'Efectivo de la caja' },
  { valor: 'efectivo', texto: 'Efectivo (fuera de la caja)' },
  { valor: 'tarjeta', texto: 'Tarjeta' },
  { valor: 'otro', texto: 'Otro' },
];
const MEDIOS_COMPRA = [...MEDIOS, { valor: 'credito', texto: 'A crédito (queda por pagar)' }];
const MEDIO = Object.fromEntries(MEDIOS_COMPRA.map((m) => [m.valor, m.texto]));
const TIPO_NOMINA = [
  { valor: 'pago', texto: 'Pago de nómina' },
  { valor: 'seguridad_social', texto: 'Seguridad social (PILA)' },
  { valor: 'prestaciones', texto: 'Prestaciones (prima, cesantías, vacaciones)' },
  { valor: 'liquidacion', texto: 'Liquidación' },
];
const TIPO_NOM = Object.fromEntries(TIPO_NOMINA.map((t) => [t.valor, t.texto]));
const MEDIO_SIIGO = { efectivo: 'Efectivo', tarjetas: 'Tarjetas', pagos_linea: 'Pagos en línea', otros: 'Otros', credito: 'Crédito' };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
const iso = (d) => d.toISOString().slice(0, 10);
function rango(preset) {
  const h = hoy();
  const [y, m] = h.split('-').map(Number);
  if (preset === 'mes') return [`${h.slice(0, 8)}01`, h];
  if (preset === 'pasado') return [iso(new Date(Date.UTC(y, m - 2, 1))), iso(new Date(Date.UTC(y, m - 1, 0)))];
  if (preset === 'bimestre') { const b = Math.floor((m - 1) / 2) * 2; return [iso(new Date(Date.UTC(y, b, 1))), h]; }
  if (preset === 'anio') return [`${y}-01-01`, h];
  return null;
}
const fechaCorta = (d) => (d ? d.split('-').reverse().join('/') : '');
/** Fecha y hora de Bogotá para Excel: 2026-12-04 18:30. */
const fechaExcel = (t) => (t ? new Date(t).toLocaleString('sv-SE', { timeZone: 'America/Bogota' }).slice(0, 16) : '');
const dec = (n) => String(Number(n) || 0).replace('.', ',');

export default function Administracion() {
  const [tab, setTab] = useState('resumen');
  const [preset, setPreset] = useState('mes');
  const [desde, setDesde] = useState(() => rango('mes')[0]);
  const [hasta, setHasta] = useState(() => rango('mes')[1]);
  const elegir = (p) => { setPreset(p); const r = rango(p); if (r) { setDesde(r[0]); setHasta(r[1]); } };
  const valido = desde && hasta && desde <= hasta;
  const props = { desde, hasta };

  return (
    <div className="pagina">
      <div className="fila entre">
        <h2>Administración</h2>
        <Seg etiqueta="Sección" valor={tab} onCambio={setTab} opciones={[
          { valor: 'resumen', texto: 'Resumen' }, { valor: 'ventas', texto: 'Ventas' }, { valor: 'compras', texto: 'Compras' }, { valor: 'gastos', texto: 'Gastos' },
          { valor: 'nomina', texto: 'Nómina' }, { valor: 'informes', texto: 'Informes' }, { valor: 'siigo', texto: 'Histórico Siigo' },
        ]} />
      </div>
      {tab === 'siigo' ? <HistoricoSiigo /> : tab === 'ventas' ? <Reportes incrustado /> : <div className="fila">
        <Seg etiqueta="Periodo" valor={preset} onCambio={elegir} opciones={[
          { valor: 'mes', texto: 'Este mes' }, { valor: 'pasado', texto: 'Mes pasado' }, { valor: 'bimestre', texto: 'Bimestre' },
          { valor: 'anio', texto: 'Este año' }, { valor: 'otro', texto: 'Fechas' },
        ]} />
        {preset === 'otro' && <>
          <Campo etiqueta="Desde"><input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></Campo>
          <Campo etiqueta="Hasta"><input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></Campo>
        </>}
        {preset !== 'otro' && <span className="peq suave">{fechaCorta(desde)} – {fechaCorta(hasta)}</span>}
      </div>}
      {tab === 'ventas' || tab === 'siigo' ? null : !valido ? <div className="vacio">Revisa las fechas.</div> : <>
        {tab === 'resumen' && <Resumen {...props} irA={setTab} />}
        {tab === 'compras' && <Compras {...props} />}
        {tab === 'gastos' && <Gastos {...props} />}
        {tab === 'nomina' && <Nomina {...props} />}
        {tab === 'informes' && <Informes {...props} />}
      </>}
    </div>
  );
}

/* ---------------------------- Resumen ------------------------------ */
function Resumen({ desde, hasta, irA }) {
  const { llamar } = usePos();
  const [r, setR] = useState(null);
  useEffect(() => { setR(null); llamar('bpos_resultado', { p_desde: desde, p_hasta: hasta }).then(setR).catch(() => {}); }, [llamar, desde, hasta]);
  if (!r) return <div className="vacio">Calculando…</div>;
  // Con productos con IVA, los impuestos incluidos son INC + IVA.
  const hayIva = r.impuestos > r.impoconsumo || r.por_mes.some((m) => m.impuestos > m.impoconsumo);
  const cats = Object.entries(r.gastos_por_categoria).sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...cats.map(([, v]) => v));
  return (
    <>
      <div className="kpis seis">
        <div className="tarjeta"><span>Ventas con impuestos</span><b>{pesos(r.ventas)}</b><span className="peq">{r.siigo?.facturas
          ? `${r.cuentas} cuentas + ${r.siigo.facturas} facturas de Siigo POS (${pesos(r.siigo.ventas)})`
          : `${r.cuentas} cuentas`} · con impoconsumo, sin propinas</span></div>
        {hayIva
          ? <div className="tarjeta"><span>Impuestos incluidos</span><b>{pesos(r.impuestos)}</b><span className="peq">INC {pesos(r.impoconsumo)} · IVA {pesos(r.impuestos - r.impoconsumo)} · se declaran a la DIAN</span></div>
          : <div className="tarjeta"><span>Impoconsumo (INC)</span><b>{pesos(r.impoconsumo)}</b><span className="peq">incluido en los precios · se declara a la DIAN</span></div>}
        <div className="tarjeta"><span>Ventas sin impuestos</span><b>{pesos(r.ventas_sin_impuestos)}</b><span className="peq">{r.siigo?.facturas ? 'se compara con «Ventas» de Siigo Nube' : 'lo que queda para el negocio'}</span></div>
        <div className="tarjeta"><span>Compras</span><b>{pesos(r.compras)}</b>{r.inversiones > 0 && <span className="peq">+ {pesos(r.inversiones)} en inversiones (no restan)</span>}<button className="btn chico fantasma" onClick={() => irA('compras')}>Ver compras</button></div>
        <div className="tarjeta"><span>Gastos</span><b>{pesos(r.gastos)}</b><span className="peq">nómina {pesos(r.gastos_por_categoria.nomina || 0)}</span></div>
        <div className="tarjeta"><span>Resultado</span><b className={r.resultado < 0 ? 'alerta-txt' : 'ok-txt'}>{pesos(r.resultado)}</b><span className="peq">ventas sin impuestos − compras − gastos</span></div>
      </div>
      <div className="rejilla2">
        <section className="tarjeta">
          <h3 style={{ marginBottom: 10 }}>Gastos por categoría</h3>
          {cats.length === 0 ? <div className="vacio peq">Sin gastos en el periodo.</div> : (
            <div className="barras">
              {cats.map(([k, v]) => (
                <div className="b" key={k}><span className="peq">{CAT[k] || k}</span><div className="riel"><i style={{ width: `${(v / maxCat) * 100}%` }} /></div><b className="num peq">{pesos(v)}</b></div>
              ))}
            </div>
          )}
        </section>
        <section className="tarjeta">
          <h3 style={{ marginBottom: 10 }}>Cobros por medio de pago</h3>
          <table><tbody>
            {Object.entries(r.por_metodo || {}).sort((a, b) => b[1] - a[1]).map(([m, v]) => <tr key={m}><td>{metodoNombre[m] || m}</td><td className="n">{pesos(v)}</td></tr>)}
            {Object.entries(r.siigo?.por_metodo || {}).sort((a, b) => b[1] - a[1]).map(([m, v]) => <tr key={`siigo-${m}`}><td>{MEDIO_SIIGO[m] || m} <span className="suave">· Siigo POS</span></td><td className="n">{pesos(v)}</td></tr>)}
            {Object.keys(r.por_metodo || {}).length === 0 && !r.siigo?.facturas && <tr><td className="suave">Sin ventas en el periodo.</td></tr>}
            {r.propinas > 0 && <tr><td className="suave">De eso, propinas (para el equipo)</td><td className="n">{pesos(r.propinas)}</td></tr>}
            {r.descuentos > 0 && <tr><td className="suave">Descuentos dados</td><td className="n">{pesos(r.descuentos)}</td></tr>}
          </tbody></table>
          {r.por_pagar_total > 0 && <p className="peq" style={{ marginBottom: 0 }}>Cuentas por pagar a proveedores: <b>{pesos(r.por_pagar_total)}</b></p>}
        </section>
      </div>
      {r.por_mes.length > 0 && (
        <section className="tarjeta">
          <h3 style={{ marginBottom: 10 }}>Mes a mes</h3>
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>Mes</th><th className="n">Ventas</th><th className="n">{hayIva ? 'Impuestos' : 'Impoconsumo'}</th><th className="n">Compras</th><th className="n">Gastos</th><th className="n">Resultado</th></tr></thead>
            <tbody>{r.por_mes.map((m) => (
              <tr key={m.desde}>
                <td data-l="Mes">{MESES[Number(m.desde.slice(5, 7)) - 1]} {m.desde.slice(0, 4)}</td>
                <td className="n" data-l="Ventas">{pesos(m.ventas)}</td><td className="n" data-l={hayIva ? 'Impuestos' : 'Impoconsumo'}>{pesos(hayIva ? m.impuestos : m.impoconsumo)}</td>
                <td className="n" data-l="Compras">{pesos(m.compras)}</td><td className="n" data-l="Gastos">{pesos(m.gastos)}</td>
                <td className={`n ${m.resultado < 0 ? 'alerta-txt' : ''}`} data-l="Resultado"><b>{pesos(m.resultado)}</b></td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      )}
      {r.siigo?.facturas > 0 && <p className="peq suave" style={{ margin: 0 }}>
        Incluye {r.siigo.facturas} facturas de Siigo (Histórico Siigo), sin sus propinas ({pesos(r.siigo.propinas)}); impuestos de Siigo: INC {pesos(r.siigo.impoconsumo)}{r.siigo.iva ? ` e IVA ${pesos(r.siigo.iva)}` : ''}, del libro auxiliar.
        {r.siigo.sin_contable > 0 && <b> {r.siigo.sin_contable} de esas facturas no tienen los impuestos: importa el libro auxiliar de Siigo Nube en Histórico Siigo → Importar.</b>}
      </p>}
      <p className="peq suave" style={{ margin: 0 }}>Es un resultado de caja para orientarte: las compras cuentan en la fecha de la factura y los gastos en la fecha de pago. Los estados financieros los hace el contador.</p>
    </>
  );
}

/* ---------------------------- Compras ------------------------------ */
function Compras({ desde, hasta }) {
  const { llamar, avisar } = usePos();
  const [d, setD] = useState(null);
  const [modal, setModal] = useState(null);
  const cargar = useCallback(() => llamar('bpos_compras', { p_desde: desde, p_hasta: hasta }).then(setD), [llamar, desde, hasta]);
  useEffect(() => { cargar().catch(() => {}); }, [cargar]);
  if (!d) return <div className="vacio">Cargando compras…</div>;
  const activas = d.compras.filter((c) => !c.anulado);
  return (
    <>
      <div className="fila entre">
        <div className="kpis" style={{ flex: 1 }}>
          <div className="tarjeta"><span>Compras del periodo</span><b>{pesos(d.total)}</b><span className="peq">{activas.length} factura{activas.length === 1 ? '' : 's'}{d.inversiones ? ' · sin inversiones' : ''}</span></div>
          {d.inversiones > 0 && <div className="tarjeta"><span>Inversiones</span><b>{pesos(d.inversiones)}</b><span className="peq">activos (cancha, equipos…): no restan en el Resultado</span></div>}
          <div className="tarjeta"><span>Impuestos pagados en compras</span><b>{pesos(d.impuestos)}</b><span className="peq">IVA de los proveedores (va al costo)</span></div>
          <div className="tarjeta"><span>Por pagar</span><b className={d.por_pagar_total ? 'alerta-txt' : ''}>{pesos(d.por_pagar_total)}</b><span className="peq">{d.por_pagar.length} a crédito</span></div>
        </div>
      </div>
      <div className="fila">
        <button className="btn primario" onClick={() => setModal({ tipo: 'nueva' })}>+ Registrar factura de compra</button>
        <button className="btn" onClick={() => setModal({ tipo: 'dian' })} title="Sube el listado de facturas recibidas de la DIAN: solo se guardan las que no estén registradas">Facturas de la DIAN</button>
      </div>

      {d.por_pagar.length > 0 && (
        <section className="tarjeta">
          <h3 style={{ marginBottom: 10 }}>Por pagar a proveedores</h3>
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>Proveedor</th><th>Factura</th><th>Fecha</th><th>Vence</th><th className="n">Total</th><th /></tr></thead>
            <tbody>{d.por_pagar.map((c) => (
              <tr key={c.id}>
                <td data-l="Proveedor">{c.proveedor}</td><td data-l="Factura">{c.factura || '—'}</td><td data-l="Fecha">{fechaCorta(c.fecha)}</td>
                <td data-l="Vence" className={c.vence && c.vence < hoy() ? 'alerta-txt' : ''}>{c.vence ? fechaCorta(c.vence) : '—'}</td>
                <td className="n" data-l="Total"><b>{pesos(c.total)}</b></td>
                <td data-l=""><div className="fila fin"><button className="btn chico primario" onClick={() => setModal({ tipo: 'pagar', c })}>Pagar</button></div></td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      <section className="tarjeta">
        <h3 style={{ marginBottom: 10 }}>Facturas de compra del periodo</h3>
        {d.compras.length === 0 ? <div className="vacio">No hay compras registradas en estas fechas.</div> : (
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>N°</th><th>Fecha</th><th>Proveedor</th><th>Factura</th><th>Pago</th><th className="n">Total</th><th /></tr></thead>
            <tbody>{d.compras.map((c) => (
              <tr key={c.id} className={c.anulado ? 'inactivo' : ''}>
                <td data-l="N°">{c.numero}</td>
                <td data-l="Fecha">{fechaCorta(c.fecha)}</td>
                <td data-l="Proveedor">{c.proveedor}{c.proveedor_nit ? <span className="peq suave"> · {c.proveedor_nit}</span> : null}<div className="peq suave">{c.items.length} renglón{c.items.length === 1 ? '' : 'es'}</div></td>
                <td data-l="Factura">{c.factura || '—'}</td>
                <td data-l="Pago">{c.anulado ? <span className="etiqueta roja">Anulada</span> : c.pagada ? MEDIO[c.pago_medio || c.medio] : <span className="etiqueta ambar">Por pagar</span>}
                  {c.inversion && !c.anulado && <span className="etiqueta" style={{ marginLeft: 6 }}>Inversión</span>}</td>
                <td className="n" data-l="Total"><b>{pesos(c.total)}</b></td>
                <td data-l="">
                  <div className="fila fin">
                    <button className="btn chico" onClick={() => setModal({ tipo: 'ver', c })}>Ver</button>
                    {!c.anulado && <button className="btn chico" onClick={() => setModal({ tipo: 'editar', c })}>Editar</button>}
                    {!c.anulado && <button className="btn chico peligro" onClick={() => setModal({ tipo: 'anular', c })}>Anular</button>}
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      {d.por_proveedor.length > 0 && (
        <section className="tarjeta">
          <h3 style={{ marginBottom: 10 }}>Por proveedor</h3>
          <table><tbody>{d.por_proveedor.map((p) => (
            <tr key={p.proveedor}><td>{p.proveedor}{p.nit ? <span className="peq suave"> · {p.nit}</span> : null}</td><td className="n peq suave">{p.facturas} fact.</td><td className="n"><b>{pesos(p.total)}</b></td></tr>
          ))}</tbody></table>
        </section>
      )}

      {(modal?.tipo === 'nueva' || modal?.tipo === 'editar') && (
        <CompraModal compra={modal.c} proveedores={d.proveedores} onCerrar={() => setModal(null)}
          onListo={async (c) => { avisar(modal.c ? 'Compra actualizada' : `Compra N° ${c.numero} registrada`); await cargar(); }} />
      )}
      {modal?.tipo === 'ver' && <VerCompra c={modal.c} onCerrar={() => setModal(null)} />}
      {modal?.tipo === 'dian' && <FacturasDian onCerrar={() => setModal(null)} onListo={cargar} />}
      {modal?.tipo === 'pagar' && <PagarCompra c={modal.c} onCerrar={() => setModal(null)} onListo={async () => { avisar('Compra pagada'); await cargar(); }} />}
      {modal?.tipo === 'anular' && (
        <PedirTexto titulo={`Anular compra N° ${modal.c.numero}`} peligro boton="Anular compra" minimo={5}
          mensaje={`Se devuelven las existencias que entraron con esta factura${modal.c.caja_abierta ? ' y el dinero vuelve a la caja' : ''}.`}
          onCerrar={() => setModal(null)}
          onAceptar={async (m) => { await llamar('bpos_anular_compra', { p_compra: modal.c.id, p_motivo: m }); avisar('Compra anulada'); await cargar(); }} />
      )}
    </>
  );
}

const renglonVacio = () => ({ texto: '', producto_id: null, cantidad: '1', empaque: '1', costo: '' });

function CompraModal({ compra, proveedores, onCerrar, onListo }) {
  const { llamar, catalogo } = usePos();
  const editar = Boolean(compra);
  const productos = useMemo(() => catalogo.productos.filter((p) => p.activo && !p.es_cancha), [catalogo]);
  const [f, setF] = useState(() => ({
    proveedor: compra?.proveedor || '', proveedor_nit: compra?.proveedor_nit || '', factura: compra?.factura || '',
    fecha: compra?.fecha || hoy(), medio: compra?.medio || 'transferencia', vence: compra?.vence || '',
    referencia: compra?.referencia || '', notas: compra?.notas || '', descuento: '', impuestos: '',
    inversion: compra?.inversion || false, pagada_en: compra?.pagada_en || '',
  }));
  const pagoEditable = editar && compra.pagada && !compra.caja;
  const [items, setItems] = useState(() => [renglonVacio()]);
  const [leida, setLeida] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const setItem = (i, cambios) => setItems((xs) => xs.map((x, k) => (k === i ? { ...x, ...cambios } : x)));
  // Lo leído de la foto llena el formulario; el administrador lo revisa antes de registrar.
  const aplicarLeida = (x) => {
    setLeida(x);
    const conocido = proveedores.find((p) => (x.proveedor_nit && p.nit && p.nit.replace(/\D/g, '').slice(0, 9) === x.proveedor_nit.replace(/\D/g, '').slice(0, 9))
      || (x.proveedor && p.nombre.toLowerCase() === x.proveedor.toLowerCase()));
    setF((v) => ({
      ...v,
      proveedor: conocido?.nombre || x.proveedor || v.proveedor,
      proveedor_nit: x.proveedor_nit || conocido?.nit || v.proveedor_nit,
      factura: x.factura || v.factura,
      fecha: x.fecha || v.fecha,
      medio: x.forma_pago === 'credito' ? 'credito' : v.medio === 'credito' ? 'transferencia' : v.medio,
      vence: x.vence || v.vence,
      descuento: x.descuento || '',
      impuestos: x.impuestos || '',
    }));
    if (x.items.length) {
      setItems(x.items.map((i) => {
        const p = i.codigo_producto ? productos.find((q) => q.codigo === i.codigo_producto) : null;
        return { texto: p ? p.nombre : i.descripcion, producto_id: p?.id || null, cantidad: String(i.cantidad), empaque: String(p ? i.empaque : 1), costo: i.costo_unit, leido: i.descripcion };
      }));
    }
  };
  const elegirTexto = (i, t) => {
    const p = productos.find((x) => x.nombre.toLowerCase() === t.trim().toLowerCase() || (x.codigo && x.codigo.toLowerCase() === t.trim().toLowerCase()));
    setItem(i, { texto: p ? p.nombre : t, producto_id: p?.id || null, costo: p && !items[i].costo && p.costo ? p.costo : items[i].costo });
  };
  const elegirProveedor = (t) => {
    const p = proveedores.find((x) => x.nombre.toLowerCase() === t.trim().toLowerCase());
    setF((x) => ({ ...x, proveedor: t, proveedor_nit: p?.nit && !x.proveedor_nit ? p.nit : x.proveedor_nit }));
  };
  const lineas = items.map((x) => ({ ...x, total: Math.round((Number(String(x.cantidad).replace(',', '.')) || 0) * (Number(x.costo) || 0)) }));
  const subtotal = lineas.reduce((a, x) => a + x.total, 0);
  const desc = Number(f.descuento) || 0;
  const imp = Number(f.impuestos) || 0;
  const total = subtotal - desc + imp;
  const lineasOk = lineas.every((x) => x.texto.trim() && Number(String(x.cantidad).replace(',', '.')) > 0 && x.costo !== '' && Number(String(x.empaque).replace(',', '.')) > 0);
  const ok = f.proveedor.trim() && (editar || (lineasOk && total > 0 && desc <= subtotal));

  const guardar = async () => {
    setOcupado(true);
    try {
      const c = await llamar('bpos_guardar_compra', { p: editar ? { ...f, id: compra.id, pagada_en: pagoEditable ? f.pagada_en : null } : {
        ...f, descuento: desc, impuestos: imp,
        items: lineas.map((x) => ({
          producto_id: x.producto_id, descripcion: x.texto.trim(), cantidad: Number(String(x.cantidad).replace(',', '.')),
          empaque: x.producto_id ? Number(String(x.empaque).replace(',', '.')) || 1 : 1, costo_unit: Number(x.costo) || 0,
        })),
      } });
      await onListo(c); onCerrar();
    } catch { setOcupado(false); }
  };

  return (
    <Modal titulo={editar ? `Compra N° ${compra.numero} · datos de la factura` : 'Registrar factura de compra'} ancho onCerrar={onCerrar} pie={<>
      {!editar && <span style={{ marginRight: 'auto' }}>Total <b className="num">{pesos(total)}</b></span>}
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!ok || ocupado} onClick={guardar}>{editar ? 'Guardar' : 'Registrar compra'}</button>
    </>}>
      <datalist id="lista-proveedores">{proveedores.map((p) => <option key={p.nombre} value={p.nombre}>{p.nit || ''}</option>)}</datalist>
      <datalist id="lista-productos-compra">{productos.map((p) => <option key={p.id} value={p.nombre}>{p.codigo || ''}</option>)}</datalist>
      {!editar && (
        <>
          <LeerFactura destino="compra" onLeida={aplicarLeida} />
          <AvisoLeida leida={leida} total={total}
            otroTipo={leida?.tipo === 'gasto' && !leida.items.some((i) => i.codigo_producto)
              ? 'Parece un gasto (un servicio), no una compra de productos: si es así, regístralo en Gastos.' : null} />
        </>
      )}
      <div className="rejilla2">
        <Campo etiqueta="Proveedor"><input list="lista-proveedores" value={f.proveedor} onChange={(e) => elegirProveedor(e.target.value)} maxLength={120} placeholder="Ej. Bavaria, Postobón, Makro" autoFocus /></Campo>
        <Campo etiqueta="NIT del proveedor"><input value={f.proveedor_nit} onChange={set('proveedor_nit')} maxLength={30} placeholder="Opcional" /></Campo>
        <Campo etiqueta="N° de la factura"><input value={f.factura} onChange={set('factura')} maxLength={40} placeholder="Ej. FE-12345" /></Campo>
        <Campo etiqueta="Fecha de la factura"><input type="date" value={f.fecha} max={hoy()} onChange={set('fecha')} /></Campo>
      </div>

      {editar ? (
        <>
          <VerItems c={compra} />
          <p className="peq suave" style={{ margin: 0 }}>Los productos y valores no se cambian: si hay un error, anula la compra y regístrala de nuevo.</p>
        </>
      ) : (
        <>
          <div className="compra-items">
            <div className="ci enc"><span>Producto o concepto</span><span>Cantidad</span><span>Und./empaque</span><span>Costo unitario</span><span className="n">Total</span><span /></div>
            {lineas.map((x, i) => (
              <div className="ci" key={i}>
                <div>
                  <input list="lista-productos-compra" aria-label={`Producto ${i + 1}`} value={x.texto} onChange={(e) => elegirTexto(i, e.target.value)} placeholder="Busca un producto o escribe el concepto" maxLength={160} />
                  <div className="peq suave">
                    {x.leido && x.leido !== x.texto ? <>Leído: «{x.leido}» · </> : null}
                    {x.producto_id ? 'Suma al inventario' : x.texto.trim() ? 'Concepto (no suma inventario)' : ''}
                  </div>
                </div>
                <input aria-label={`Cantidad ${i + 1}`} inputMode="decimal" value={x.cantidad} onChange={(e) => setItem(i, { cantidad: e.target.value.replace(/[^\d.,]/g, '') })} />
                <input aria-label={`Unidades por empaque ${i + 1}`} inputMode="decimal" value={x.producto_id ? x.empaque : ''} disabled={!x.producto_id} placeholder="1"
                  title="Si compras por caja o canasta: cuántas unidades de venta trae cada una" onChange={(e) => setItem(i, { empaque: e.target.value.replace(/[^\d.,]/g, '') })} />
                <Dinero valor={x.costo} onCambio={(v) => setItem(i, { costo: v })} />
                <span className="n num">{pesos(x.total)}</span>
                <button type="button" className="btn chico fantasma peligro" disabled={items.length === 1} onClick={() => setItems((xs) => xs.filter((_, k) => k !== i))} aria-label={`Quitar renglón ${i + 1}`}>×</button>
              </div>
            ))}
            <button type="button" className="btn chico" style={{ justifySelf: 'start' }} disabled={items.length >= 200} onClick={() => setItems((xs) => [...xs, renglonVacio()])}>+ Agregar renglón</button>
          </div>
          <p className="peq suave" style={{ margin: 0 }}>Costo unitario antes de impuestos, como viene en la factura (por empaque si compras por caja). El costo de cada producto queda con el IVA y el descuento repartidos.</p>
          <div className="rejilla2">
            <div style={{ display: 'grid', gap: 8 }}>
              <Dinero etiqueta="Descuento de la factura" valor={f.descuento} onCambio={set('descuento')} />
              <div style={{ display: 'grid', gap: 4 }}>
                <Dinero etiqueta="IVA / impuestos de la factura" valor={f.impuestos} onCambio={set('impuestos')} />
                <div className="seg">
                  <button type="button" onClick={() => set('impuestos')(Math.round((subtotal - desc) * 0.19))}>IVA 19 %</button>
                  <button type="button" onClick={() => set('impuestos')(Math.round((subtotal - desc) * 0.05))}>IVA 5 %</button>
                  <button type="button" onClick={() => set('impuestos')('')}>Sin impuestos</button>
                </div>
              </div>
            </div>
            <table className="totales-compra"><tbody>
              <tr><td>Subtotal</td><td className="n">{pesos(subtotal)}</td></tr>
              {desc > 0 && <tr><td>Descuento</td><td className="n">−{pesos(desc)}</td></tr>}
              {imp > 0 && <tr><td>Impuestos</td><td className="n">{pesos(imp)}</td></tr>}
              <tr><td><b>Total de la factura</b></td><td className="n"><b className="monto-grande">{pesos(total)}</b></td></tr>
            </tbody></table>
          </div>
          <Campo etiqueta="¿Cómo se pagó?">
            <select value={f.medio} onChange={set('medio')}>{MEDIOS_COMPRA.map((m) => <option key={m.valor} value={m.valor}>{m.texto}</option>)}</select>
          </Campo>
          {f.medio === 'caja' && <div className="peq suave">Sale como salida de efectivo de la caja abierta.</div>}
        </>
      )}
      <div className="rejilla2">
        {(editar ? !compra.pagada : f.medio === 'credito') && <Campo etiqueta="Vence"><input type="date" value={f.vence} onChange={set('vence')} /></Campo>}
        {pagoEditable && <Campo etiqueta="Fecha del pago"><input type="date" value={f.pagada_en} min={f.fecha} max={hoy()} onChange={set('pagada_en')} /></Campo>}
        <Campo etiqueta="Referencia del pago (opcional)"><input value={f.referencia} onChange={set('referencia')} maxLength={80} placeholder="Banco, n° de transferencia…" /></Campo>
      </div>
      <Campo etiqueta="Notas (opcional)"><input value={f.notas} onChange={set('notas')} maxLength={300} /></Campo>
      <label className="fila" style={{ alignItems: 'flex-start', gap: 8 }}>
        <input type="checkbox" checked={f.inversion} onChange={(e) => set('inversion')(e.target.checked)} style={{ marginTop: 3 }} />
        <span><b>Es una inversión</b><span className="peq suave" style={{ display: 'block' }}>Activos que duran años (canchas, obras, muebles, equipos): se guardan aparte y no restan en el Resultado del periodo.</span></span>
      </label>
    </Modal>
  );
}

function VerItems({ c }) {
  return (
    <div className="tabla-wrap"><table>
      <thead><tr><th>Producto o concepto</th><th className="n">Cant.</th><th className="n">Unidades</th><th className="n">Costo</th><th className="n">Total</th></tr></thead>
      <tbody>{c.items.map((i) => (
        <tr key={i.id}><td>{i.descripcion}{i.producto_id ? '' : <span className="peq suave"> · concepto</span>}</td><td className="n">{num(i.cantidad)}{Number(i.empaque) !== 1 ? ` × ${num(i.empaque)}` : ''}</td>
          <td className="n">{i.producto_id ? num(i.unidades) : '—'}</td><td className="n">{pesos(i.costo_unit)}</td><td className="n">{pesos(i.total)}</td></tr>
      ))}</tbody>
    </table></div>
  );
}

function VerCompra({ c, onCerrar }) {
  return (
    <Modal titulo={`Compra N° ${c.numero} · ${c.proveedor}`} ancho onCerrar={onCerrar} pie={<button className="btn" onClick={onCerrar}>Cerrar</button>}>
      <div className="peq suave">
        Factura {c.factura || 'sin número'} del {fechaCorta(c.fecha)}{c.proveedor_nit ? ` · NIT ${c.proveedor_nit}` : ''} · registrada por {c.por} el {fechaHora(c.creado_en)}
      </div>
      {c.inversion && <div><span className="etiqueta">Inversión</span> <span className="peq suave">no resta en el Resultado</span></div>}
      {c.anulado && <div className="etiqueta roja" style={{ whiteSpace: 'normal', padding: '6px 10px' }}>Anulada por {c.anulado_por_nombre} el {fechaHora(c.anulado_en)}: {c.anulado_motivo}</div>}
      <VerItems c={c} />
      <table className="totales-compra" style={{ justifySelf: 'end' }}><tbody>
        <tr><td>Subtotal</td><td className="n">{pesos(c.subtotal)}</td></tr>
        {c.descuento > 0 && <tr><td>Descuento</td><td className="n">−{pesos(c.descuento)}</td></tr>}
        {c.impuestos > 0 && <tr><td>Impuestos</td><td className="n">{pesos(c.impuestos)}</td></tr>}
        <tr><td><b>Total</b></td><td className="n"><b>{pesos(c.total)}</b></td></tr>
      </tbody></table>
      <div>
        {c.pagada
          ? <>Pagada el {fechaCorta(c.pagada_en)} · {MEDIO[c.pago_medio || c.medio]}{c.caja ? ` (caja ${c.caja})` : ''}{c.referencia ? ` · ${c.referencia}` : ''}</>
          : <>Por pagar{c.vence ? ` · vence ${fechaCorta(c.vence)}` : ''}</>}
      </div>
      {c.notas && <div className="peq">Notas: {c.notas}</div>}
    </Modal>
  );
}

function PagarCompra({ c, onCerrar, onListo }) {
  const { llamar } = usePos();
  const [medio, setMedio] = useState('transferencia');
  const [ref, setRef] = useState('');
  const [fecha, setFecha] = useState(hoy());
  const [ocupado, setOcupado] = useState(false);
  const pagar = async () => {
    setOcupado(true);
    try { await llamar('bpos_pagar_compra', { p_compra: c.id, p_medio: medio, p_referencia: ref || null, p_fecha: fecha }); await onListo(); onCerrar(); } catch { setOcupado(false); }
  };
  return (
    <Modal titulo={`Pagar ${pesos(c.total)} a ${c.proveedor}`} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={ocupado} onClick={pagar}>Registrar pago</button>
    </>}>
      <p className="peq suave" style={{ margin: 0 }}>Factura {c.factura || 'sin número'} del {fechaCorta(c.fecha)}.</p>
      <Campo etiqueta="Medio"><select value={medio} onChange={(e) => setMedio(e.target.value)}>{MEDIOS.map((m) => <option key={m.valor} value={m.valor}>{m.texto}</option>)}</select></Campo>
      <Campo etiqueta="Fecha del pago"><input type="date" value={fecha} min={c.fecha} max={hoy()} onChange={(e) => setFecha(e.target.value)} /></Campo>
      <Campo etiqueta="Referencia (opcional)"><input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} /></Campo>
    </Modal>
  );
}

/* ----------------------------- Gastos ------------------------------ */
function useGastos(desde, hasta) {
  const { llamar } = usePos();
  const [d, setD] = useState(null);
  const cargar = useCallback(() => llamar('bpos_gastos', { p_desde: desde, p_hasta: hasta }).then(setD), [llamar, desde, hasta]);
  useEffect(() => { cargar().catch(() => {}); }, [cargar]);
  return [d, cargar];
}

function Gastos({ desde, hasta }) {
  const { llamar, avisar } = usePos();
  const [d, cargar] = useGastos(desde, hasta);
  const [cat, setCat] = useState('todas');
  const [modal, setModal] = useState(null);
  if (!d) return <div className="vacio">Cargando gastos…</div>;
  const lista = d.gastos.filter((g) => cat === 'todas' || g.categoria === cat);
  const cats = Object.entries(d.por_categoria).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...cats.map(([, v]) => v));
  return (
    <>
      <div className="kpis">
        <div className="tarjeta"><span>Gastos del periodo</span><b>{pesos(d.total)}</b><span className="peq">{d.gastos.filter((g) => !g.anulado).length} registros</span></div>
        <div className="tarjeta"><span>Ventas del periodo</span><b>{pesos(d.ventas_netas)}</b><span className="peq">con impoconsumo</span></div>
        <div className="tarjeta"><span>Ventas − gastos</span><b className={d.ventas_netas - d.total < 0 ? 'alerta-txt' : ''}>{pesos(d.ventas_netas - d.total)}</b><span className="peq">sin contar compras</span></div>
      </div>
      <div className="fila">
        <button className="btn primario" onClick={() => setModal({ tipo: 'nuevo' })}>+ Registrar gasto</button>
        <button className="btn" onClick={() => setModal({ tipo: 'dian' })} title="Sube el listado de facturas recibidas de la DIAN: solo se guardan las que no estén registradas">Facturas de la DIAN</button>
      </div>
      {cats.length > 0 && (
        <section className="tarjeta">
          <div className="barras">
            {cats.map(([k, v]) => <div className="b" key={k}><span className="peq">{CAT[k]}</span><div className="riel"><i style={{ width: `${(v / max) * 100}%` }} /></div><b className="num peq">{pesos(v)}</b></div>)}
          </div>
        </section>
      )}
      <section className="tarjeta">
        <div className="chips" style={{ marginBottom: 10 }}>
          <button type="button" className="chip" aria-pressed={cat === 'todas'} onClick={() => setCat('todas')}>Todas</button>
          {CATEGORIAS.map((c) => <button type="button" className="chip" key={c.valor} aria-pressed={cat === c.valor} onClick={() => setCat(c.valor)}>{c.texto}</button>)}
        </div>
        <TablaGastos lista={lista} onModal={setModal} />
      </section>
      <ModalesGasto modal={modal} setModal={setModal} cargar={cargar} llamar={llamar} avisar={avisar} gastos={d.gastos} />
      {modal?.tipo === 'dian' && <FacturasDian onCerrar={() => setModal(null)} onListo={cargar} />}
    </>
  );
}

function TablaGastos({ lista, onModal, nomina = false }) {
  if (lista.length === 0) return <div className="vacio">No hay {nomina ? 'pagos de nómina' : 'gastos'} en estas fechas.</div>;
  return (
    <div className="tabla-wrap"><table className="apilar">
      <thead><tr><th>Fecha</th>{nomina ? <><th>Empleado</th><th>Concepto</th><th className="n">Devengado</th><th className="n">Deducciones</th></> : <><th>Categoría</th><th>Descripción</th><th>Pagado a</th></>}<th>Medio</th><th className="n">{nomina ? 'Pagado' : 'Valor'}</th><th /></tr></thead>
      <tbody>{lista.map((g) => (
        <tr key={g.id} className={g.anulado ? 'inactivo' : ''}>
          <td data-l="Fecha">{fechaCorta(g.fecha)}</td>
          {nomina ? <>
            <td data-l="Empleado">{g.detalle?.empleado || g.beneficiario || '—'}{g.detalle?.cargo ? <span className="peq suave"> · {g.detalle.cargo}</span> : null}</td>
            <td data-l="Concepto">{TIPO_NOM[g.detalle?.tipo || 'pago']}{g.detalle?.periodo ? ` · ${g.detalle.periodo}` : ''}{g.anulado && <span className="etiqueta roja" style={{ marginLeft: 6 }}>Anulado</span>}</td>
            <td className="n" data-l="Devengado">{g.detalle?.devengado != null ? pesos(g.detalle.devengado) : '—'}</td>
            <td className="n" data-l="Deducciones">{g.detalle?.deducciones != null ? pesos(g.detalle.deducciones) : '—'}</td>
          </> : <>
            <td data-l="Categoría">{g.categoria_nombre}</td>
            <td data-l="Descripción">{g.descripcion}{g.anulado && <span className="etiqueta roja" style={{ marginLeft: 6 }} title={g.anulado_motivo}>Anulado</span>}{g.referencia ? <div className="peq suave">{g.referencia}</div> : null}</td>
            <td data-l="Pagado a">{g.beneficiario || '—'}</td>
          </>}
          <td data-l="Medio">{MEDIO[g.medio]}{g.caja ? <span className="peq suave"> · caja {g.caja}</span> : null}</td>
          <td className="n" data-l={nomina ? 'Pagado' : 'Valor'}><b>{pesos(g.valor)}</b></td>
          <td data-l="">
            <div className="fila fin">
              {!g.anulado && <button className="btn chico" onClick={() => onModal({ tipo: 'editar', g })}>Editar</button>}
              <button className="btn chico" onClick={() => onModal({ tipo: 'copiar', g })} title="Registrar otro igual (por ejemplo, el del mes siguiente)">Copiar</button>
              {!g.anulado && <button className="btn chico peligro" onClick={() => onModal({ tipo: 'anular', g })}>Anular</button>}
            </div>
          </td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

function ModalesGasto({ modal, setModal, cargar, llamar, avisar, gastos, nomina }) {
  if (!modal || modal.tipo === 'excel' || modal.tipo === 'dian') return null;
  if (modal.tipo === 'anular') {
    return (
      <PedirTexto titulo={`Anular ${modal.g.categoria === 'nomina' ? 'pago de nómina' : 'gasto'}`} peligro boton="Anular" minimo={5}
        mensaje={`${modal.g.descripcion} · ${pesos(modal.g.valor)}${modal.g.caja_abierta ? '. Salió de la caja abierta: el dinero vuelve a la caja.' : '.'}`}
        onCerrar={() => setModal(null)}
        onAceptar={async (m) => { await llamar('bpos_anular_gasto', { p_gasto: modal.g.id, p_motivo: m }); avisar('Anulado'); await cargar(); }} />
    );
  }
  const base = modal.tipo === 'copiar' ? { ...modal.g, id: null, fecha: hoy(), medio: modal.g.medio === 'caja' ? 'transferencia' : modal.g.medio } : modal.g;
  return <GastoModal gasto={base} nomina={nomina} gastos={gastos} onCerrar={() => setModal(null)} onListo={async () => { avisar('Guardado'); await cargar(); }} />;
}

function periodosSugeridos() {
  const [y, m] = hoy().split('-').map(Number);
  const fin = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mes = MESES[m - 1];
  const ant = MESES[(m + 10) % 12];
  return [`1–15 ${mes}`, `16–${fin} ${mes}`, `${mes} ${y}`, `16–${new Date(Date.UTC(y, m - 1, 0)).getUTCDate()} ${ant}`];
}

function GastoModal({ gasto, nomina, gastos = [], onCerrar, onListo }) {
  const { llamar } = usePos();
  const editar = Boolean(gasto?.id);
  const det = gasto?.detalle || {};
  const [f, setF] = useState(() => ({
    fecha: gasto?.fecha || hoy(), categoria: gasto?.categoria || (nomina ? 'nomina' : 'servicios'),
    descripcion: gasto?.descripcion || '', beneficiario: gasto?.beneficiario || '', valor: gasto?.valor ?? '',
    medio: gasto?.medio || 'transferencia', referencia: gasto?.referencia || '',
  }));
  const [n, setN] = useState(() => ({
    tipo: det.tipo || 'pago', empleado: det.empleado || '', cargo: det.cargo || '', periodo: det.periodo || '',
    dias: det.dias ?? '', devengado: det.devengado ?? '', deducciones: det.deducciones ?? '',
  }));
  const [valorTocado, setValorTocado] = useState(editar);
  const [leida, setLeida] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const esNomina = f.categoria === 'nomina';
  // Lo leído de la foto llena el formulario; el administrador lo revisa antes de guardar.
  const aplicarLeida = (x) => {
    setLeida(x);
    setValorTocado(true);
    setF((v) => ({
      ...v,
      fecha: x.fecha || v.fecha,
      categoria: nomina ? v.categoria : x.categoria_gasto || v.categoria,
      descripcion: x.descripcion_gasto || x.items[0]?.descripcion || v.descripcion,
      beneficiario: x.proveedor || v.beneficiario,
      valor: x.total || v.valor,
      referencia: x.factura ? `Fact. ${x.factura}` : v.referencia,
    }));
  };
  const conDetalle = esNomina && n.tipo !== 'seguridad_social';
  const neto = Math.max(0, (Number(n.devengado) || 0) - (Number(n.deducciones) || 0));
  const valor = conDetalle && !valorTocado && n.devengado !== '' ? neto : f.valor;
  const empleados = useMemo(() => [...new Set(gastos.filter((g) => g.categoria === 'nomina').map((g) => g.detalle?.empleado).filter(Boolean))], [gastos]);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const setD = (k) => (v) => setN((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  const cajaBloqueada = editar && gasto.medio === 'caja';
  const descripcionAuto = esNomina
    ? `${TIPO_NOM[n.tipo]}${n.periodo ? ` ${n.periodo}` : ''}${n.empleado && n.tipo !== 'seguridad_social' ? ` · ${n.empleado}` : ''}`
    : '';
  const ok = Number(valor) > 0 && (f.descripcion.trim() || descripcionAuto) && (!conDetalle || n.empleado.trim());

  const guardar = async () => {
    setOcupado(true);
    try {
      await llamar('bpos_guardar_gasto', { p: {
        ...f, id: gasto?.id || null, valor: Number(valor), descripcion: f.descripcion.trim() || descripcionAuto,
        ...(esNomina ? { detalle: { ...n, empleado: n.empleado.trim() || null } } : {}),
      } });
      await onListo(); onCerrar();
    } catch { setOcupado(false); }
  };

  return (
    <Modal titulo={editar ? 'Editar' : esNomina ? 'Registrar pago de nómina' : 'Registrar gasto'} ancho={esNomina} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className="btn primario" disabled={!ok || ocupado} onClick={guardar}>Guardar {Number(valor) > 0 ? pesos(valor) : ''}</button>
    </>}>
      {!editar && !nomina && (
        <>
          <LeerFactura destino="gasto" onLeida={aplicarLeida} />
          <AvisoLeida leida={leida} total={Number(valor) || 0}
            otroTipo={leida?.tipo === 'compra' && leida.items.some((i) => i.codigo_producto)
              ? 'Trae productos del inventario: si es una compra para vender, regístrala en Compras para que sumen existencias.' : null} />
        </>
      )}
      {!nomina && (
        <Campo etiqueta="Categoría">
          <select value={f.categoria} onChange={set('categoria')}>{CATEGORIAS.map((c) => <option key={c.valor} value={c.valor}>{c.texto}</option>)}</select>
        </Campo>
      )}
      {esNomina && (
        <>
          <Seg etiqueta="Tipo de pago" valor={n.tipo} onCambio={setD('tipo')} opciones={TIPO_NOMINA} />
          <datalist id="lista-empleados">{empleados.map((e) => <option key={e} value={e} />)}</datalist>
          <div className="rejilla2">
            <Campo etiqueta={n.tipo === 'seguridad_social' ? 'Empleado (opcional)' : 'Empleado'}><input list="lista-empleados" value={n.empleado} onChange={setD('empleado')} maxLength={120} placeholder="Nombre y apellido" /></Campo>
            <Campo etiqueta="Cargo (opcional)"><input value={n.cargo} onChange={setD('cargo')} maxLength={80} placeholder="Ej. cajera, entrenador" /></Campo>
            <Campo etiqueta="Periodo"><input value={n.periodo} onChange={setD('periodo')} maxLength={80} placeholder="Ej. 1–15 diciembre" /></Campo>
            {conDetalle && <Campo etiqueta="Días trabajados (opcional)"><input inputMode="numeric" value={n.dias} onChange={(e) => setD('dias')(e.target.value.replace(/\D/g, ''))} /></Campo>}
          </div>
          <div className="seg">{periodosSugeridos().map((p) => <button type="button" key={p} aria-pressed={n.periodo === p} onClick={() => setD('periodo')(p)}>{p}</button>)}</div>
          {conDetalle && (
            <div className="rejilla2" style={{ alignItems: 'start' }}>
              <Dinero etiqueta="Devengado (salario, extras, auxilio)" valor={n.devengado} onCambio={setD('devengado')} />
              <div style={{ display: 'grid', gap: 4 }}>
                <Dinero etiqueta="Deducciones (salud, pensión, préstamos)" valor={n.deducciones} onCambio={setD('deducciones')} />
                <div className="seg"><button type="button" onClick={() => setD('deducciones')(Math.round((Number(n.devengado) || 0) * 0.08))}>Salud y pensión 8 %</button></div>
              </div>
            </div>
          )}
        </>
      )}
      <div className="rejilla2">
        <Dinero etiqueta={conDetalle ? 'Neto pagado' : 'Valor'} valor={valor} onCambio={(v) => { setValorTocado(true); set('valor')(v); }} grande />
        <Campo etiqueta="Fecha del pago"><input type="date" value={f.fecha} onChange={set('fecha')} /></Campo>
      </div>
      {conDetalle && !valorTocado && n.devengado !== '' && <div className="peq suave">Neto = devengado − deducciones. Puedes cambiarlo si pagaste otro valor.</div>}
      {!esNomina && (
        <div className="rejilla2">
          <Campo etiqueta="Qué se pagó"><input value={f.descripcion} onChange={set('descripcion')} maxLength={200} placeholder="Ej. Arriendo diciembre, recibo de luz" /></Campo>
          <Campo etiqueta="Pagado a (opcional)"><input value={f.beneficiario} onChange={set('beneficiario')} maxLength={120} placeholder="Ej. Inmobiliaria, Afinia" /></Campo>
        </div>
      )}
      {esNomina && <Campo etiqueta="Descripción (opcional)"><input value={f.descripcion} onChange={set('descripcion')} maxLength={200} placeholder={descripcionAuto} /></Campo>}
      <div className="rejilla2">
        <Campo etiqueta="Medio de pago">
          <select value={f.medio} disabled={cajaBloqueada} onChange={set('medio')}>{MEDIOS.map((m) => <option key={m.valor} value={m.valor}>{m.texto}</option>)}</select>
        </Campo>
        <Campo etiqueta="Referencia (opcional)"><input value={f.referencia} onChange={set('referencia')} maxLength={80} placeholder="Banco, n° de comprobante…" /></Campo>
      </div>
      {f.medio === 'caja' && <div className="peq suave">{cajaBloqueada ? 'Salió del efectivo de la caja: el valor no se cambia (anúlalo y regístralo de nuevo).' : 'Sale como salida de efectivo de la caja abierta.'}</div>}
    </Modal>
  );
}

/* ----------------------------- Nómina ------------------------------ */
function Nomina({ desde, hasta }) {
  const { llamar, avisar } = usePos();
  const [d, cargar] = useGastos(desde, hasta);
  const [modal, setModal] = useState(null);
  if (!d) return <div className="vacio">Cargando nómina…</div>;
  const lista = d.gastos.filter((g) => g.categoria === 'nomina');
  const activos = lista.filter((g) => !g.anulado);
  const porEmpleado = Object.values(activos.reduce((a, g) => {
    const k = g.detalle?.empleado || g.beneficiario || (g.detalle?.tipo === 'seguridad_social' ? 'Seguridad social' : 'Sin nombre');
    a[k] = a[k] || { empleado: k, pagos: 0, devengado: 0, deducciones: 0, pagado: 0 };
    a[k].pagos += 1; a[k].devengado += Number(g.detalle?.devengado) || 0; a[k].deducciones += Number(g.detalle?.deducciones) || 0; a[k].pagado += g.valor;
    return a;
  }, {})).sort((a, b) => b.pagado - a.pagado);
  return (
    <>
      <div className="kpis">
        <div className="tarjeta"><span>Nómina pagada</span><b>{pesos(activos.reduce((a, g) => a + g.valor, 0))}</b><span className="peq">{activos.length} pagos</span></div>
        <div className="tarjeta"><span>Seguridad social y prestaciones</span><b>{pesos(activos.filter((g) => ['seguridad_social', 'prestaciones'].includes(g.detalle?.tipo)).reduce((a, g) => a + g.valor, 0))}</b></div>
        <div className="tarjeta"><span>Empleados con pagos</span><b>{porEmpleado.filter((e) => e.devengado > 0).length}</b></div>
      </div>
      <div className="fila">
        <button className="btn primario" onClick={() => setModal({ tipo: 'nuevo', g: { categoria: 'nomina' } })}>+ Registrar pago de nómina</button>
        <button className="btn" onClick={() => setModal({ tipo: 'excel' })}>Cargar nómina desde Excel</button>
        <a className="btn" href="/plantilla-nomina.xlsx" download="plantilla-nomina-bahia.xlsx">Descargar plantilla</a>
      </div>
      {porEmpleado.length > 0 && (
        <section className="tarjeta">
          <h3 style={{ marginBottom: 10 }}>Por empleado</h3>
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>Empleado</th><th className="n">Pagos</th><th className="n">Devengado</th><th className="n">Deducciones</th><th className="n">Pagado</th></tr></thead>
            <tbody>{porEmpleado.map((e) => (
              <tr key={e.empleado}><td data-l="Empleado">{e.empleado}</td><td className="n" data-l="Pagos">{e.pagos}</td><td className="n" data-l="Devengado">{pesos(e.devengado)}</td><td className="n" data-l="Deducciones">{pesos(e.deducciones)}</td><td className="n" data-l="Pagado"><b>{pesos(e.pagado)}</b></td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}
      <section className="tarjeta"><TablaGastos lista={lista} onModal={setModal} nomina /></section>
      <ModalesGasto modal={modal} setModal={setModal} cargar={cargar} llamar={llamar} avisar={avisar} gastos={d.gastos} nomina />
      {modal?.tipo === 'excel' && <NominaExcel desde={desde} hasta={hasta} onCerrar={() => setModal(null)} onListo={cargar} />}
    </>
  );
}

// Mismo formato que al registrar un pago a mano («1–15 diciembre»), para que los repetidos se reconozcan.
const periodoSugerido = () => periodosSugeridos()[Number(hoy().slice(8)) <= 15 ? 0 : 1];

/** Nómina desde un Excel o CSV: se revisa fila por fila (también contra lo ya registrado) y se registra todo junto. */
function NominaExcel({ desde, hasta, onCerrar, onListo }) {
  const { llamar, avisar } = usePos();
  const [opc, setOpc] = useState(() => ({ fecha: hoy(), periodo: periodoSugerido(), medio: 'transferencia' }));
  const [hojas, setHojas] = useState(null);
  const [nombre, setNombre] = useState('');
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [mods, setMods] = useState(null);
  const res = useMemo(() => (hojas && mods ? mods.interpretarNomina(hojas, { hoy: hoy(), ...opc }) : null), [hojas, mods, opc]);

  // Revisión en el servidor (repetidos, caja cerrada…) cada vez que cambia lo leído.
  useEffect(() => {
    setRevision(null);
    if (!res?.pagos) return undefined;
    const validos = res.pagos.filter((p) => !p.error);
    if (!validos.length) return undefined;
    let vivo = true;
    const t = setTimeout(() => {
      llamar('bpos_guardar_nomina_lote', { p_filas: mods.paraRegistrar(validos), p_registrar: false }, { silencioso: true })
        .then((r) => { if (vivo) setRevision(Object.fromEntries(r.filas.map((f) => [f.fila, f]))); })
        .catch((e) => { if (vivo) setError(e.message); });
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [res, mods, llamar]);

  const leer = async (file) => {
    setError(''); setHojas(null); setRevision(null);
    if (!file) return;
    try {
      const [h, n] = await Promise.all([import('../lib/hoja.js'), import('../lib/nomina.js')]);
      setMods({ ...n });
      setNombre(file.name);
      setHojas(await h.leerHoja(file));
    } catch (e) { setError(e.message); }
  };
  const pagos = res?.pagos || [];
  const errorDe = (p) => p.error || (revision?.[p.fila] && !revision[p.fila].ok ? revision[p.fila].error : null);
  const buenos = pagos.filter((p) => !errorDe(p));
  const malos = pagos.length - buenos.length;
  const listo = revision && buenos.length > 0 && buenos.every((p) => revision[p.fila]?.ok);
  const total = buenos.reduce((a, p) => a + p.valor, 0);
  const registrar = async () => {
    setOcupado(true);
    try {
      const r = await llamar('bpos_guardar_nomina_lote', { p_filas: mods.paraRegistrar(buenos), p_registrar: true });
      if (!r.registrado) {
        setRevision(Object.fromEntries(r.filas.map((f) => [f.fila, f])));
        avisar('Algo cambió: revisa las filas marcadas.', 'error');
        setOcupado(false);
        return;
      }
      const fuera = buenos.filter((p) => p.fecha < desde || p.fecha > hasta).length;
      avisar(`Nómina registrada: ${r.pagos} pago${r.pagos === 1 ? '' : 's'} por ${pesos(r.total)}${fuera ? `. ${fuera} con fecha de pago fuera de las fechas que estás viendo` : ''}`);
      await onListo(); onCerrar();
    } catch { setOcupado(false); }
  };
  const set = (k) => (e) => setOpc((o) => ({ ...o, [k]: e.target.value }));

  return (
    <Modal titulo="Cargar nómina desde Excel" ancho onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      {buenos.length > 0 && (
        <button className="btn primario" disabled={!listo || ocupado} onClick={registrar}>
          {malos > 0 ? `Registrar solo las ${buenos.length} correctas` : `Registrar ${buenos.length} pago${buenos.length === 1 ? '' : 's'}`} · {pesos(total)}
        </button>
      )}
    </>}>
      <p className="peq suave" style={{ marginTop: 0 }}>
        Sube tu archivo de Excel (.xlsx) o CSV con una fila por pago. Se reconocen columnas como Empleado o Nombre, Cédula, Cargo,
        Periodo, Tipo, Días, Devengado o Salario, Deducciones y Neto a pagar. ¿Dudas? <a href="/plantilla-nomina.xlsx" download="plantilla-nomina-bahia.xlsx">Descarga la plantilla</a>.
      </p>
      <div className="rejilla2">
        <Campo etiqueta="Periodo (si el archivo no lo trae)"><input value={opc.periodo} onChange={set('periodo')} maxLength={80} /></Campo>
        <Campo etiqueta="Fecha de pago (si el archivo no la trae)"><input type="date" value={opc.fecha} max={hoy()} onChange={set('fecha')} /></Campo>
      </div>
      <Campo etiqueta="Medio de pago (si el archivo no lo trae)">
        <select value={opc.medio} onChange={set('medio')}>{MEDIOS.map((m) => <option key={m.valor} value={m.valor}>{m.texto}</option>)}</select>
      </Campo>
      <label className="btn" style={{ alignSelf: 'flex-start' }}>
        {hojas ? 'Cambiar archivo' : 'Elegir archivo (.xlsx o .csv)'}
        <input type="file" hidden accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={(e) => { leer(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {error && <div className="aviso-leida" role="alert"><b>{error}</b></div>}
      {res?.error && <div className="aviso-leida" role="alert"><b>{nombre}:</b> {res.error}</div>}
      {pagos.length > 0 && (
        <>
          <p className="peq" style={{ margin: 0 }}>
            <b>{nombre}</b>{hojas.length > 1 ? ` · hoja «${res.hoja}»` : ''}: {pagos.length} pago{pagos.length === 1 ? '' : 's'}
            {malos > 0 ? `, ${malos} con problemas (no se registran)` : ''}. Columnas: {Object.entries(res.columnas).map(([k, v]) => `${mods.COLUMNAS[k]} ← «${v}»`).join(' · ')}
          </p>
          {!revision && <p className="peq suave" style={{ margin: 0 }}>Revisando contra lo ya registrado…</p>}
          <div className="tabla-wrap"><table className="apilar">
            <thead><tr><th>Fila</th><th>Empleado</th><th>Tipo · periodo</th><th className="n">Devengado</th><th className="n">Deducciones</th><th className="n">Neto</th><th>Fecha · medio</th><th>Estado</th></tr></thead>
            <tbody>{pagos.map((p) => {
              const e = errorDe(p);
              return (
                <tr key={p.fila} style={e ? { background: '#fdf0ec' } : undefined}>
                  <td data-l="Fila">{p.fila}</td>
                  <td data-l="Empleado">{p.empleado || '—'}{p.cargo ? <div className="peq suave">{p.cargo}</div> : null}</td>
                  <td data-l="Tipo">{mods.TIPOS_NOMINA[p.tipo]}{p.periodo ? <div className="peq suave">{p.periodo}</div> : null}</td>
                  <td className="n" data-l="Devengado">{p.devengado != null ? pesos(p.devengado) : '—'}</td>
                  <td className="n" data-l="Deducciones">{p.deducciones != null ? pesos(p.deducciones) : '—'}</td>
                  <td className="n" data-l="Neto"><b>{p.valor > 0 ? pesos(p.valor) : '—'}</b></td>
                  <td data-l="Fecha">{p.fecha ? fechaCorta(p.fecha) : '—'}<div className="peq suave">{MEDIO[p.medio]}</div></td>
                  <td data-l="Estado">{e ? <span style={{ color: 'var(--alerta)' }}>{e}</span>
                    : revision?.[p.fila]?.ok ? <span>✓ Lista{p.avisos.length ? <div className="peq suave">{p.avisos.join(' ')}</div> : null}</span>
                    : '…'}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </>
      )}
    </Modal>
  );
}

/* ---------------------------- Informes ----------------------------- */
// Cada informe se puede ver antes de descargarlo: cifras clave, una gráfica cuando ayuda y la tabla
// tal como sale en el CSV. Descargar desde la vista usa los mismos datos (no vuelve a consultar).
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const mesCorto = (d) => `${MESES_CORTOS[Number(d.slice(5, 7)) - 1]} ${d.slice(2, 4)}`;
const diaCorto = (d) => `${Number(d.slice(8, 10))} ${MESES_CORTOS[Number(d.slice(5, 7)) - 1]}`;
const suma = (filas, f) => filas.reduce((a, x) => a + (Number(typeof f === 'function' ? f(x) : x[f]) || 0), 0);
const contar = (filas, f) => filas.filter(f).length;
// Columnas del CSV que son plata (se muestran como pesos en la vista previa).
const ES_DINERO = /^(valor|total|ventas|base|impuesto|impuestos_factura|precio|precio_venta|costo|costo_unitario|propina|propinas|descuento|subtotal|importe|abonos|efectivo|datáfono|nequi|transferencia|daviplata|otro|pagado|devengado|deducciones|diferencia|entradas|salidas)(_|$)/;
const NO_DINERO = /pct|empaque|cantidad|cuentas|dias|existencias|minimo/;
const FILAS_VISTA = 50;

/** Columnas verticales para una serie en el tiempo (un solo color, valor al pasar el dedo o el mouse). */
function Columnas({ filas, formato = pesos }) {
  const [sel, setSel] = useState(null);
  const max = Math.max(1, ...filas.map((f) => f.valor));
  const muchas = filas.length > 60;
  const ver = sel ?? filas.reduce((m, f, i) => (f.valor > filas[m].valor ? i : m), 0);
  return (
    <div className="columnas" onMouseLeave={() => setSel(null)}>
      <div className="peq col-dato" aria-live="polite">
        <b>{filas[ver].etiqueta}</b> · {formato(filas[ver].valor)}{sel == null && filas.length > 1 ? <span className="suave"> (el más alto)</span> : null}
      </div>
      <div className={`col-area${muchas ? ' muchas' : ''}`} role="list">
        {filas.map((f, i) => (
          <div key={i} role="listitem" tabIndex={0} className={`col${sel === i ? ' on' : ''}`} aria-label={`${f.etiqueta}: ${formato(f.valor)}`}
            onMouseEnter={() => setSel(i)} onFocus={() => setSel(i)} onClick={() => setSel(i)}>
            <i style={{ height: `${(Math.max(0, f.valor) / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="col-eje"><span>{filas[0].etiqueta}</span>{filas.length > 2 && <span>{filas[Math.floor(filas.length / 2)].etiqueta}</span>}<span>{filas.at(-1).etiqueta}</span></div>
    </div>
  );
}

/** Barras horizontales para un ranking (los más vendidos, gastos por categoría…). */
function Ranking({ filas, formato = pesos }) {
  const max = Math.max(1, ...filas.map((f) => f.valor));
  return (
    <div className="barras">
      {filas.map((f, i) => (
        <div className="b" key={i}>
          <span className="peq" title={f.etiqueta} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.etiqueta}</span>
          <div className="riel"><i style={{ width: `${(Math.max(0, f.valor) / max) * 100}%` }} /></div>
          <b className="num peq">{formato(f.valor)}{f.nota ? <span className="suave"> · {f.nota}</span> : null}</b>
        </div>
      ))}
    </div>
  );
}

const agrupar = (filas, clave, valor, tope = 12) => {
  const m = new Map();
  for (const x of filas) { const k = clave(x) || 'Sin dato'; m.set(k, (m.get(k) || 0) + (Number(valor(x)) || 0)); }
  const todo = [...m].sort((a, b) => b[1] - a[1]);
  const top = todo.slice(0, tope).map(([etiqueta, v]) => ({ etiqueta, valor: v }));
  const resto = todo.slice(tope).reduce((a, [, v]) => a + v, 0);
  return resto ? [...top, { etiqueta: `Otros (${todo.length - tope})`, valor: resto }] : top;
};

function VistaInforme({ inf, datos, desde, hasta, onDescargar, onCerrar }) {
  const [todas, setTodas] = useState(false);
  const { filas, cols, kpis = [], grafica } = datos;
  const visibles = todas ? filas.slice(0, 1000) : filas.slice(0, FILAS_VISTA);
  const celda = (c, x) => (typeof c.valor === 'function' ? c.valor(x) : x[c.valor]);
  const dinero = (c) => ES_DINERO.test(c.titulo) && !NO_DINERO.test(c.titulo);
  const mostrar = (c, v) => {
    if (v == null || v === '') return '';
    if (dinero(c) && v !== '' && !Number.isNaN(Number(v))) return pesos(v);
    if (typeof v === 'number') return num(v);
    return String(v);
  };
  const titulo = (t) => t.replace(/_/g, ' ').replace(/^./, (l) => l.toUpperCase());
  const numerica = (c) => !/nit|documento|codigo|telefono|factura|referencia/.test(c.titulo)
    && filas.slice(0, 20).some((x) => { const v = celda(c, x); return typeof v === 'number' || /^-?\d+(,\d+)?$/.test(String(v ?? '')); });
  return (
    <section className="tarjeta vista-informe" aria-label={`Vista previa: ${inf.titulo}`}>
      <div className="fila entre" style={{ alignItems: 'flex-start', marginBottom: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>{inf.titulo}</h3>
          <div className="peq suave">{inf.sinRango ? 'Al día de hoy' : `${fechaCorta(desde)} – ${fechaCorta(hasta)}`} · {num(filas.length)} {filas.length === 1 ? 'fila' : 'filas'} en el archivo</div>
        </div>
        <div className="fila">
          <button className="btn chico primario" disabled={!filas.length} onClick={onDescargar}>Descargar CSV</button>
          <button className="btn chico fantasma" onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
      {!filas.length ? <div className="vacio">No hay datos en ese periodo. Cambia las fechas de arriba.</div> : <>
        {kpis.length > 0 && (
          <div className="kpis" style={{ marginBottom: 12 }}>
            {kpis.map((k) => (
              <div className="tarjeta" key={k.t}><span>{k.t}</span><b className={k.mal ? 'alerta-txt' : undefined}>{k.v}</b>{k.nota && <span className="peq">{k.nota}</span>}</div>
            ))}
          </div>
        )}
        {grafica && grafica.filas.length > 1 && (
          <div style={{ marginBottom: 14 }}>
            <h4 style={{ margin: '0 0 8px' }}>{grafica.titulo}</h4>
            {grafica.tipo === 'tiempo' ? <Columnas filas={grafica.filas} formato={grafica.formato} /> : <Ranking filas={grafica.filas} formato={grafica.formato} />}
          </div>
        )}
        <div className="tabla-wrap vista-tabla">
          <table>
            <thead><tr>{cols.map((c) => <th key={c.titulo} className={numerica(c) ? 'n' : undefined}>{titulo(c.titulo)}</th>)}</tr></thead>
            <tbody>{visibles.map((x, i) => (
              <tr key={i}>{cols.map((c) => <td key={c.titulo} className={numerica(c) ? 'n' : undefined}>{mostrar(c, celda(c, x))}</td>)}</tr>
            ))}</tbody>
          </table>
        </div>
        {filas.length > FILAS_VISTA && (
          <p className="peq suave" style={{ marginBottom: 0 }}>
            Mostrando {num(visibles.length)} de {num(filas.length)} filas.{' '}
            {!todas && <button className="btn chico fantasma" onClick={() => setTodas(true)}>Ver {filas.length > 1000 ? 'las primeras 1.000' : 'todas'}</button>}
            {todas && filas.length > 1000 && ' El archivo trae todas.'}
          </p>
        )}
      </>}
    </section>
  );
}

function Informes({ desde, hasta }) {
  const { llamar, avisar, catalogo, config } = usePos();
  const soloInc = config.impuestos?.solo_inc !== false;
  const [ocupado, setOcupado] = useState(null);
  const [vista, setVista] = useState(null); // { id, datos, desde, hasta }
  const rangoArgs = { p_desde: desde, p_hasta: hasta };
  const archivo = (base) => `${base}-bahia-${desde}_${hasta}.csv`;

  const INFORMES = [
    {
      id: 'resultado', titulo: 'Resumen del periodo', desc: 'Ventas, impoconsumo, compras, gastos por categoría y resultado; mes a mes si el rango es largo.',
      cargar: async () => {
        const r = await llamar('bpos_resultado', rangoArgs);
        const fila = (concepto, valor, mes = 'Total') => ({ mes, concepto, valor });
        const lineas = (x, mes) => [
          fila('Ventas (con impoconsumo, sin propinas)', x.ventas, mes), fila('Impoconsumo (INC) incluido', x.impoconsumo, mes),
          fila('Otros impuestos incluidos', x.impuestos - x.impoconsumo, mes), fila('Ventas sin impuestos', x.ventas_sin_impuestos, mes),
          fila('Propinas', x.propinas, mes), fila('Descuentos', x.descuentos, mes), fila('Compras', x.compras, mes),
          ...(x.inversiones ? [fila('Inversiones (activos; no restan en el resultado)', x.inversiones, mes)] : []),
          ...Object.entries(x.gastos_por_categoria).map(([k, v]) => fila(`Gasto · ${CAT[k] || k}`, v, mes)),
          fila('Total gastos', x.gastos, mes), fila('Resultado (ventas sin impuestos − compras − gastos)', x.resultado, mes),
        ];
        const hayAlgo = r.ventas || r.compras || r.gastos || r.inversiones;
        return {
          base: 'resumen',
          filas: hayAlgo ? [...lineas(r, `${desde} a ${hasta}`), fila('Cuentas por pagar a proveedores (hoy)', r.por_pagar_total),
            ...r.por_mes.flatMap((m) => lineas(m, m.desde.slice(0, 7)))] : [],
          cols: [{ titulo: 'periodo', valor: 'mes' }, { titulo: 'concepto', valor: 'concepto' }, { titulo: 'valor', valor: 'valor' }],
          kpis: [
            { t: 'Ventas con impuestos', v: pesos(r.ventas), nota: r.siigo?.facturas ? `incluye ${num(r.siigo.facturas)} facturas de Siigo` : `${num(r.cuentas)} cuentas` },
            { t: 'Ventas sin impuestos', v: pesos(r.ventas_sin_impuestos), nota: r.siigo?.facturas ? '= «Ventas» de Siigo Nube' : `impuestos ${pesos(r.impuestos)}` },
            { t: 'Compras', v: pesos(r.compras), nota: r.inversiones ? `+ ${pesos(r.inversiones)} en inversiones` : '' }, { t: 'Gastos', v: pesos(r.gastos) },
            { t: 'Resultado', v: pesos(r.resultado), mal: r.resultado < 0 },
          ],
          grafica: r.por_mes.length > 1
            ? { titulo: 'Ventas sin impuestos por mes', tipo: 'tiempo', filas: r.por_mes.map((m) => ({ etiqueta: mesCorto(m.desde), valor: m.ventas_sin_impuestos })) }
            : { titulo: 'Gastos por categoría', tipo: 'ranking', filas: agrupar(Object.entries(r.gastos_por_categoria), ([k]) => CAT[k] || k, ([, v]) => v) },
        };
      },
    },
    {
      id: 'comprobantes', titulo: 'Ventas por comprobante', desc: 'Una fila por venta: número, fecha, cliente, medios de pago, factura y total.',
      cargar: async () => {
        const filas = await llamar('bpos_cuentas_cerradas', rangoArgs);
        const ok = filas.filter((x) => x.estado !== 'anulada');
        const total = suma(ok, 'total');
        const porDia = agrupar(ok, (x) => fechaExcel(x.fecha).slice(0, 10), (x) => x.total, 1000).sort((a, b) => (a.etiqueta < b.etiqueta ? -1 : 1));
        return {
          base: 'comprobantes', filas,
          cols: [
            { titulo: 'comprobante', valor: 'numero' }, { titulo: 'fecha', valor: (x) => fechaExcel(x.fecha) }, { titulo: 'estado', valor: 'estado' },
            { titulo: 'cliente', valor: 'cliente' }, { titulo: 'documento', valor: 'cliente_doc' },
            { titulo: 'medios_de_pago', valor: (x) => (x.metodos || '').split(', ').filter(Boolean).map((m) => metodoNombre[m] || m).join(' + ') },
            { titulo: 'factura_electronica', valor: (x) => x.fe_numero || '' }, { titulo: 'estado_fe', valor: (x) => (x.fe_estado === 'no_aplica' ? '' : x.fe_estado) },
            { titulo: 'ref_factura', valor: 'ref_factura' }, { titulo: 'descuento', valor: 'descuento' }, { titulo: 'propina', valor: 'propina' },
            { titulo: 'total', valor: 'total' }, { titulo: 'cerro', valor: 'cerrada_por' }, { titulo: 'motivo_anulacion', valor: 'anulacion_motivo' },
          ],
          kpis: [
            { t: 'Ventas', v: num(ok.length) }, { t: 'Total vendido', v: pesos(total) },
            { t: 'Ticket promedio', v: pesos(ok.length ? total / ok.length : 0) }, { t: 'Propinas', v: pesos(suma(ok, 'propina')) },
            { t: 'Anuladas', v: num(filas.length - ok.length), mal: filas.length > ok.length },
          ],
          grafica: { titulo: 'Vendido por día', tipo: 'tiempo', filas: porDia.map((d) => ({ etiqueta: diaCorto(d.etiqueta), valor: d.valor })) },
        };
      },
    },
    {
      id: 'ventas_detalle', titulo: 'Ventas detalladas', desc: 'Cada producto vendido con comprobante, cantidad, precio, importe e impuesto.',
      cargar: async () => {
        const filas = await llamar('bpos_ventas_detalle', rangoArgs);
        const base = (x) => Math.round(x.importe / (1 + Number(x.impuesto_pct) / 100));
        return {
          base: 'ventas-detalle', filas,
          cols: [
            { titulo: 'fecha', valor: 'fecha' }, { titulo: 'jornada', valor: 'jornada' }, { titulo: 'comprobante', valor: 'comprobante' },
            { titulo: 'cliente', valor: 'cliente' }, { titulo: 'documento', valor: 'cliente_doc' }, { titulo: 'codigo', valor: 'codigo' },
            { titulo: 'producto', valor: 'producto' }, { titulo: 'categoria', valor: 'categoria' }, { titulo: 'area', valor: (x) => areaNombre[x.area] || x.area },
            { titulo: 'cantidad', valor: (x) => dec(x.cantidad) }, { titulo: 'precio', valor: 'precio' }, { titulo: 'importe', valor: 'importe' },
            { titulo: 'impuesto', valor: 'impuesto' }, { titulo: 'impuesto_pct', valor: (x) => dec(x.impuesto_pct) },
            { titulo: 'base', valor: base }, { titulo: 'valor_impuesto', valor: (x) => x.importe - base(x) },
          ],
          kpis: [
            { t: 'Renglones', v: num(filas.length) }, { t: 'Unidades', v: num(suma(filas, 'cantidad')) },
            { t: 'Vendido', v: pesos(suma(filas, 'importe')) }, { t: 'Impuestos', v: pesos(suma(filas, (x) => x.importe - base(x))) },
          ],
          grafica: { titulo: 'Vendido por área', tipo: 'ranking', filas: agrupar(filas, (x) => areaNombre[x.area] || x.area, (x) => x.importe) },
        };
      },
    },
    {
      id: 'ventas_producto', titulo: 'Ventas por producto', desc: 'Unidades y valor vendido de cada producto, con base e impoconsumo.',
      cargar: async () => {
        const det = await llamar('bpos_ventas_detalle', rangoArgs);
        const por = new Map();
        for (const x of det) {
          const k = x.codigo || x.producto;
          const base = Math.round(x.importe / (1 + Number(x.impuesto_pct) / 100));
          const g = por.get(k) || { codigo: x.codigo, producto: x.producto, categoria: x.categoria, area: areaNombre[x.area] || x.area, cantidad: 0, importe: 0, base: 0, impuesto: 0 };
          g.cantidad += Number(x.cantidad); g.importe += x.importe; g.base += base; g.impuesto += x.importe - base;
          por.set(k, g);
        }
        const filas = [...por.values()].sort((a, b) => b.importe - a.importe);
        return {
          base: 'ventas-por-producto', filas,
          cols: [
            { titulo: 'codigo', valor: 'codigo' }, { titulo: 'producto', valor: 'producto' }, { titulo: 'categoria', valor: 'categoria' }, { titulo: 'area', valor: 'area' },
            { titulo: 'cantidad', valor: (x) => dec(x.cantidad) }, { titulo: 'ventas', valor: 'importe' }, { titulo: 'base', valor: 'base' }, { titulo: 'impuesto', valor: 'impuesto' },
          ],
          kpis: [
            { t: 'Productos vendidos', v: num(filas.length) }, { t: 'Unidades', v: num(suma(filas, 'cantidad')) },
            { t: 'Vendido', v: pesos(suma(filas, 'importe')) },
            { t: 'El más vendido', v: filas[0]?.producto || '—', nota: filas[0] ? pesos(filas[0].importe) : '' },
          ],
          grafica: { titulo: 'Los 12 que más venden', tipo: 'ranking',
            filas: filas.slice(0, 12).map((x) => ({ etiqueta: x.producto, valor: x.importe, nota: `${num(x.cantidad)} und.` })) },
        };
      },
    },
    {
      id: 'ventas_dia', titulo: 'Ventas por día', desc: 'Cuentas y ventas de cada jornada (de 6:00 a. m. a 6:00 a. m.).',
      cargar: async () => {
        const filas = (await llamar('bpos_reporte', rangoArgs)).por_dia;
        const total = suma(filas, 'ventas');
        const mejor = filas.reduce((m, x) => (!m || x.ventas > m.ventas ? x : m), null);
        return {
          base: 'ventas-por-dia', filas,
          cols: [{ titulo: 'jornada', valor: 'dia' }, { titulo: 'cuentas', valor: 'cuentas' }, { titulo: 'ventas', valor: 'ventas' }],
          kpis: [
            { t: 'Días con ventas', v: num(filas.length) }, { t: 'Vendido', v: pesos(total) },
            { t: 'Promedio por día', v: pesos(filas.length ? total / filas.length : 0) },
            { t: 'Mejor día', v: mejor ? fechaCorta(mejor.dia) : '—', nota: mejor ? pesos(mejor.ventas) : '' },
          ],
          grafica: { titulo: 'Ventas por jornada', tipo: 'tiempo',
            filas: [...filas].sort((a, b) => (a.dia < b.dia ? -1 : 1)).map((x) => ({ etiqueta: diaCorto(x.dia), valor: x.ventas })) },
        };
      },
    },
    {
      id: 'impoconsumo', titulo: soloInc ? 'Impoconsumo (INC) para la declaración' : 'Impuestos de las ventas (INC e IVA)',
      desc: 'Ventas, base e impuesto por tarifa; y por mes cuando el rango tiene varios meses.',
      cargar: async () => {
        const tarifas = (rep, periodo) => rep.impuestos.map((i) => ({ periodo, tarifa: i.impuesto === 'EXENTO' ? 'Sin impuesto' : `${i.impuesto} ${num(i.impuesto_pct)}%`, ventas: i.bruto, base: i.bruto - i.valor, impuesto: i.valor }));
        const [rep, res] = await Promise.all([llamar('bpos_reporte', rangoArgs), llamar('bpos_resultado', rangoArgs)]);
        const total = tarifas(rep, `${desde} a ${hasta}`);
        const filas = [...total];
        const meses = [];
        for (const m of res.por_mes) {
          const t = tarifas(await llamar('bpos_reporte', { p_desde: m.desde, p_hasta: m.hasta }), m.desde.slice(0, 7));
          filas.push(...t);
          meses.push({ etiqueta: mesCorto(m.desde), valor: suma(t, 'impuesto') });
        }
        return {
          base: 'impoconsumo', filas,
          cols: [{ titulo: 'periodo', valor: 'periodo' }, { titulo: 'tarifa', valor: 'tarifa' }, { titulo: 'ventas', valor: 'ventas' }, { titulo: 'base', valor: 'base' }, { titulo: 'impuesto', valor: 'impuesto' }],
          kpis: [
            { t: 'Ventas', v: pesos(suma(total, 'ventas')) }, { t: 'Base', v: pesos(suma(total, 'base')) },
            { t: soloInc ? 'Impoconsumo a declarar' : 'Impuestos a declarar', v: pesos(suma(total, 'impuesto')) },
          ],
          grafica: meses.length > 1 ? { titulo: 'Impuesto por mes', tipo: 'tiempo', filas: meses }
            : { titulo: 'Ventas por tarifa', tipo: 'ranking', filas: total.map((t) => ({ etiqueta: t.tarifa, valor: t.ventas })) },
        };
      },
    },
    {
      id: 'compras', titulo: 'Compras', desc: 'Cada renglón de las facturas de proveedores, con totales de la factura y cómo se pagó.',
      cargar: async () => {
        const d = await llamar('bpos_compras', rangoArgs);
        const vivas = d.compras.filter((c) => !c.anulado);
        return {
          base: 'compras',
          filas: d.compras.flatMap((c) => c.items.map((i, k) => ({ c, i, primero: k === 0 }))),
          cols: [
            { titulo: 'compra', valor: (x) => x.c.numero }, { titulo: 'fecha', valor: (x) => x.c.fecha }, { titulo: 'proveedor', valor: (x) => x.c.proveedor },
            { titulo: 'nit', valor: (x) => x.c.proveedor_nit }, { titulo: 'factura', valor: (x) => x.c.factura }, { titulo: 'estado', valor: (x) => (x.c.anulado ? 'Anulada' : x.c.pagada ? 'Pagada' : 'Por pagar') },
            { titulo: 'inversion', valor: (x) => (x.c.inversion ? 'Sí' : '') },
            { titulo: 'codigo', valor: (x) => x.i.codigo }, { titulo: 'producto_o_concepto', valor: (x) => x.i.descripcion },
            { titulo: 'cantidad', valor: (x) => dec(x.i.cantidad) }, { titulo: 'unidades_por_empaque', valor: (x) => dec(x.i.empaque) },
            { titulo: 'costo_unitario', valor: (x) => x.i.costo_unit }, { titulo: 'total_renglon', valor: (x) => x.i.total },
            { titulo: 'subtotal_factura', valor: (x) => (x.primero ? x.c.subtotal : '') }, { titulo: 'descuento_factura', valor: (x) => (x.primero ? x.c.descuento : '') },
            { titulo: 'impuestos_factura', valor: (x) => (x.primero ? x.c.impuestos : '') }, { titulo: 'total_factura', valor: (x) => (x.primero ? x.c.total : '') },
            { titulo: 'medio', valor: (x) => MEDIO[x.c.pago_medio || x.c.medio] }, { titulo: 'referencia', valor: (x) => x.c.referencia },
          ],
          kpis: [
            { t: 'Facturas', v: num(vivas.length) }, { t: 'Total comprado', v: pesos(suma(vivas.filter((c) => !c.inversion), 'total')),
              nota: vivas.some((c) => c.inversion) ? `+ ${pesos(suma(vivas.filter((c) => c.inversion), 'total'))} en inversiones` : '' },
            { t: 'IVA pagado', v: pesos(suma(vivas, 'impuestos')) },
            { t: 'De estas, por pagar', v: pesos(suma(vivas.filter((c) => !c.pagada), 'total')), nota: `${num(contar(vivas, (c) => !c.pagada))} facturas`, mal: vivas.some((c) => !c.pagada) },
          ],
          grafica: { titulo: vivas.some((c) => c.inversion) ? 'Compras e inversiones por proveedor' : 'Compras por proveedor', tipo: 'ranking',
            filas: agrupar(vivas, (c) => c.proveedor, (c) => c.total, 10) },
        };
      },
    },
    {
      id: 'por_pagar', titulo: 'Cuentas por pagar', desc: 'Compras a crédito pendientes de pago (de cualquier fecha).', sinRango: true,
      cargar: async () => {
        const filas = (await llamar('bpos_compras', rangoArgs)).por_pagar;
        const vencidas = filas.filter((x) => x.vence && x.vence < hoy());
        return {
          base: 'por-pagar', filas,
          cols: [
            { titulo: 'compra', valor: 'numero' }, { titulo: 'fecha', valor: 'fecha' }, { titulo: 'proveedor', valor: 'proveedor' }, { titulo: 'nit', valor: 'proveedor_nit' },
            { titulo: 'factura', valor: 'factura' }, { titulo: 'vence', valor: 'vence' }, { titulo: 'total', valor: 'total' },
          ],
          kpis: [
            { t: 'Facturas por pagar', v: num(filas.length) }, { t: 'Total por pagar', v: pesos(suma(filas, 'total')) },
            { t: 'Vencidas', v: pesos(suma(vencidas, 'total')), nota: `${num(vencidas.length)} facturas`, mal: vencidas.length > 0 },
          ],
          grafica: { titulo: 'Por pagar por proveedor', tipo: 'ranking', filas: agrupar(filas, (x) => x.proveedor, (x) => x.total, 10) },
        };
      },
    },
    {
      id: 'gastos', titulo: 'Gastos', desc: 'Todos los gastos con categoría, a quién se pagó, medio y referencia.',
      cargar: async () => {
        const filas = (await llamar('bpos_gastos', rangoArgs)).gastos;
        const vivos = filas.filter((g) => !g.anulado);
        return {
          base: 'gastos', filas,
          cols: [
            { titulo: 'fecha', valor: 'fecha' }, { titulo: 'categoria', valor: 'categoria_nombre' }, { titulo: 'descripcion', valor: 'descripcion' },
            { titulo: 'pagado_a', valor: 'beneficiario' }, { titulo: 'medio', valor: (x) => MEDIO[x.medio] }, { titulo: 'referencia', valor: 'referencia' },
            { titulo: 'valor', valor: 'valor' }, { titulo: 'estado', valor: (x) => (x.anulado ? `Anulado: ${x.anulado_motivo}` : '') }, { titulo: 'registro', valor: 'por' },
          ],
          kpis: [
            { t: 'Gastos', v: num(vivos.length) }, { t: 'Total', v: pesos(suma(vivos, 'valor')) },
            { t: 'Nómina', v: pesos(suma(vivos.filter((g) => g.categoria === 'nomina'), 'valor')) },
            { t: 'Anulados', v: num(filas.length - vivos.length) },
          ],
          grafica: { titulo: 'Gastos por categoría', tipo: 'ranking', filas: agrupar(vivos, (g) => g.categoria_nombre || CAT[g.categoria], (g) => g.valor) },
        };
      },
    },
    {
      id: 'nomina', titulo: 'Nómina', desc: 'Pagos por empleado con periodo, devengado, deducciones y neto pagado.',
      cargar: async () => {
        const filas = (await llamar('bpos_gastos', rangoArgs)).gastos.filter((g) => g.categoria === 'nomina');
        const vivos = filas.filter((g) => !g.anulado);
        const empleado = (g) => g.detalle?.empleado || g.beneficiario || (g.detalle?.tipo === 'seguridad_social' ? 'Seguridad social' : 'Sin nombre');
        return {
          base: 'nomina', filas,
          cols: [
            { titulo: 'fecha', valor: 'fecha' }, { titulo: 'tipo', valor: (x) => TIPO_NOM[x.detalle?.tipo || 'pago'] }, { titulo: 'empleado', valor: (x) => x.detalle?.empleado || x.beneficiario },
            { titulo: 'cargo', valor: (x) => x.detalle?.cargo }, { titulo: 'periodo', valor: (x) => x.detalle?.periodo }, { titulo: 'dias', valor: (x) => x.detalle?.dias },
            { titulo: 'devengado', valor: (x) => x.detalle?.devengado }, { titulo: 'deducciones', valor: (x) => x.detalle?.deducciones }, { titulo: 'pagado', valor: 'valor' },
            { titulo: 'medio', valor: (x) => MEDIO[x.medio] }, { titulo: 'referencia', valor: 'referencia' }, { titulo: 'estado', valor: (x) => (x.anulado ? 'Anulado' : '') },
          ],
          kpis: [
            { t: 'Pagos', v: num(vivos.length) }, { t: 'Total pagado', v: pesos(suma(vivos, 'valor')) },
            { t: 'Personas', v: num(new Set(vivos.filter((g) => g.detalle?.tipo !== 'seguridad_social').map(empleado)).size) },
            { t: 'Seguridad social', v: pesos(suma(vivos.filter((g) => g.detalle?.tipo === 'seguridad_social'), 'valor')) },
          ],
          grafica: { titulo: 'Pagado por persona', tipo: 'ranking', filas: agrupar(vivos, empleado, (g) => g.valor, 12) },
        };
      },
    },
    {
      id: 'cajas', titulo: 'Cierres de caja', desc: 'Cada caja: base, cobros por medio, efectivo esperado, contado y diferencia.',
      cargar: async () => {
        const filas = (await llamar('bpos_turnos', { p_limite: 200 })).filter((x) => { const d = new Date(x.abierto_en).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }); return d >= desde && d <= hasta; });
        const cerradas = filas.filter((x) => x.cerrado_en);
        return {
          base: 'cierres-de-caja', filas,
          cols: [
            { titulo: 'caja', valor: 'numero' }, { titulo: 'abrio', valor: (x) => `${fechaExcel(x.abierto_en)} ${x.abierto_por}` },
            { titulo: 'cerro', valor: (x) => (x.cerrado_en ? `${fechaExcel(x.cerrado_en)} ${x.cerrado_por}` : 'Abierta') }, { titulo: 'base', valor: 'base' },
            ...['efectivo', 'tarjeta', 'nequi', 'transferencia', 'daviplata', 'otro'].map((m) => ({ titulo: metodoNombre[m].toLowerCase(), valor: (x) => x.pagos?.[m] || 0 })),
            { titulo: 'total_recibido', valor: 'total_pagos' }, { titulo: 'propinas', valor: 'propinas' }, { titulo: 'entradas', valor: 'entradas' }, { titulo: 'salidas', valor: 'salidas' },
            { titulo: 'efectivo_esperado', valor: 'efectivo_esperado' }, { titulo: 'efectivo_contado', valor: 'efectivo_contado' }, { titulo: 'diferencia', valor: 'diferencia' }, { titulo: 'notas', valor: 'notas' },
          ],
          kpis: [
            { t: 'Cajas', v: num(filas.length), nota: `${num(filas.length - cerradas.length)} abiertas` }, { t: 'Total recibido', v: pesos(suma(filas, 'total_pagos')) },
            { t: 'Diferencias de efectivo', v: pesos(suma(cerradas, 'diferencia')), mal: suma(cerradas, 'diferencia') < 0,
              nota: `${num(contar(cerradas, (x) => Number(x.diferencia)))} cajas con diferencia` },
          ],
          grafica: { titulo: 'Recibido por medio de pago', tipo: 'ranking',
            filas: ['efectivo', 'tarjeta', 'nequi', 'transferencia', 'daviplata', 'otro'].map((m) => ({ etiqueta: metodoNombre[m], valor: suma(filas, (x) => x.pagos?.[m]) })).filter((x) => x.valor) },
        };
      },
    },
    {
      id: 'turnos', titulo: 'Turnos de cajeros', desc: 'Quién trabajó, cuánto cobró por medio de pago y qué efectivo entregó.',
      cargar: async () => {
        const filas = await llamar('bpos_turnos_cajero', rangoArgs);
        return {
          base: 'turnos-cajeros', filas,
          cols: [
            { titulo: 'turno', valor: 'numero' }, { titulo: 'caja', valor: 'caja' }, { titulo: 'cajero', valor: 'cajero' },
            { titulo: 'desde', valor: (x) => fechaExcel(x.abierto_en) }, { titulo: 'hasta', valor: (x) => (x.cerrado_en ? fechaExcel(x.cerrado_en) : 'Abierto') },
            ...['efectivo', 'tarjeta', 'nequi', 'transferencia', 'daviplata', 'otro'].map((m) => ({ titulo: metodoNombre[m].toLowerCase(), valor: (x) => x.pagos?.[m] || 0 })),
            { titulo: 'total_cobrado', valor: 'total_cobrado' }, { titulo: 'cuentas_cerradas', valor: 'cuentas_cerradas' },
            { titulo: 'efectivo_esperado', valor: 'efectivo_esperado' }, { titulo: 'efectivo_entregado', valor: 'efectivo_contado' }, { titulo: 'diferencia', valor: 'diferencia' },
            { titulo: 'cerro', valor: 'cerrado_por' }, { titulo: 'notas', valor: 'notas' },
          ],
          kpis: [
            { t: 'Turnos', v: num(filas.length) }, { t: 'Total cobrado', v: pesos(suma(filas, 'total_cobrado')) },
            { t: 'Diferencias de efectivo', v: pesos(suma(filas, 'diferencia')), mal: suma(filas, 'diferencia') < 0 },
          ],
          grafica: { titulo: 'Cobrado por cajero', tipo: 'ranking', filas: agrupar(filas, (x) => x.cajero, (x) => x.total_cobrado) },
        };
      },
    },
    {
      id: 'cancelaciones', titulo: 'Cancelaciones y anulaciones', desc: 'Pre-cuentas canceladas sin pagar y comprobantes anulados, con motivo.',
      cargar: async () => {
        const filas = await llamar('bpos_cancelaciones', rangoArgs);
        return {
          base: 'cancelaciones', filas,
          cols: [
            { titulo: 'fecha', valor: (x) => fechaExcel(x.creado_en) }, { titulo: 'caja', valor: 'caja' }, { titulo: 'tipo', valor: (x) => TIPO_CANCEL[x.tipo] },
            { titulo: 'cuenta', valor: 'cuenta' }, { titulo: 'productos', valor: (x) => (x.items || []).map((i) => `${num(i.cantidad)} ${i.nombre}`).join(', ') },
            { titulo: 'valor', valor: 'valor' }, { titulo: 'abonos_devueltos', valor: 'abonos' }, { titulo: 'usuario', valor: 'por' }, { titulo: 'motivo', valor: 'motivo' },
          ],
          kpis: [{ t: 'Cancelaciones y anulaciones', v: num(filas.length) }, { t: 'Valor', v: pesos(suma(filas, 'valor')) }],
          grafica: { titulo: 'Por usuario', tipo: 'ranking', filas: agrupar(filas, (x) => x.por, (x) => x.valor) },
        };
      },
    },
    {
      id: 'inventario', titulo: 'Inventario valorizado (hoy)', desc: 'Existencias, costo y valor a costo de cada producto con control de inventario.', sinRango: true,
      cargar: async () => {
        const filas = catalogo.productos.filter((p) => p.controla_stock);
        const valor = (x) => Math.round(Number(x.stock) * x.costo);
        const bajos = filas.filter((p) => p.activo && Number(p.stock) <= Number(p.stock_minimo || 0));
        return {
          base: 'inventario', filas,
          cols: [
            { titulo: 'codigo', valor: 'codigo' }, { titulo: 'producto', valor: 'nombre' }, { titulo: 'existencias', valor: (x) => dec(x.stock) },
            { titulo: 'minimo', valor: (x) => dec(x.stock_minimo) }, { titulo: 'costo', valor: 'costo' }, { titulo: 'valor_a_costo', valor },
            { titulo: 'precio_venta', valor: 'precio' }, { titulo: 'activo', valor: (x) => (x.activo ? 'Sí' : 'No') },
          ],
          kpis: [
            { t: 'Productos con inventario', v: num(filas.length) }, { t: 'Valor a costo', v: pesos(suma(filas, valor)) },
            { t: 'En o bajo el mínimo', v: num(bajos.length), mal: bajos.length > 0 },
          ],
          grafica: { titulo: 'Mayor valor en inventario', tipo: 'ranking', filas: agrupar(filas.filter((x) => valor(x) > 0), (x) => x.nombre, valor, 10) },
        };
      },
    },
    {
      id: 'clientes', titulo: 'Clientes', desc: 'Base de clientes con documento, teléfono, correo y cumpleaños.', sinRango: true,
      cargar: async () => {
        const filas = (await llamar('bpos_clientes', { p_limite: 20000 })).clientes || [];
        const ORIGEN = { pos: 'POS', padel_manager: 'Padel Manager', reserva: 'Reservas', siigo: 'Siigo' };
        return {
          base: 'clientes', filas,
          cols: [
            { titulo: 'nombre', valor: 'nombre' }, { titulo: 'apellido', valor: 'apellido' }, { titulo: 'documento', valor: 'documento' },
            { titulo: 'telefono', valor: 'telefono' }, { titulo: 'correo', valor: 'email' }, { titulo: 'fecha_nacimiento', valor: 'fecha_nacimiento' }, { titulo: 'origen', valor: 'origen' },
          ],
          kpis: [
            { t: 'Clientes', v: num(filas.length) }, { t: 'Con teléfono', v: num(contar(filas, (x) => x.telefono)) },
            { t: 'Con correo', v: num(contar(filas, (x) => x.email)) }, { t: 'Con documento', v: num(contar(filas, (x) => x.documento)) },
          ],
          grafica: { titulo: 'Clientes por origen', tipo: 'ranking', formato: num, filas: agrupar(filas, (x) => ORIGEN[x.origen] || x.origen, () => 1) },
        };
      },
    },
  ];

  const bajar = (inf, d) => {
    if (!d.filas.length) { avisar('No hay datos en ese periodo.'); return; }
    descargar(archivo(d.base), escribirCsv(d.filas, d.cols));
  };
  const cargarInforme = async (inf) => {
    setOcupado(inf.id);
    try { return await inf.cargar(); } catch { return null; /* el aviso ya salió */ } finally { setOcupado(null); }
  };
  const ver = async (inf) => {
    const d = await cargarInforme(inf);
    if (d) {
      setVista({ id: inf.id, datos: d, desde, hasta });
      requestAnimationFrame(() => document.querySelector('.vista-informe')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  };
  const descargarDirecto = async (inf) => {
    const d = vista?.id === inf.id && vista.desde === desde && vista.hasta === hasta ? vista.datos : await cargarInforme(inf);
    if (d) bajar(inf, d);
  };
  // Si cambian las fechas con un informe abierto, se vuelve a cargar con el periodo nuevo.
  useEffect(() => {
    if (!vista || (vista.desde === desde && vista.hasta === hasta)) return;
    const inf = INFORMES.find((i) => i.id === vista.id);
    if (inf) cargarInforme(inf).then((d) => d && setVista({ id: inf.id, datos: d, desde, hasta }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desde, hasta]);
  const abierto = vista && INFORMES.find((i) => i.id === vista.id);

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {abierto && (
        <VistaInforme key={`${vista.id}-${vista.desde}-${vista.hasta}`} inf={abierto} datos={vista.datos} desde={vista.desde} hasta={vista.hasta}
          onDescargar={() => bajar(abierto, vista.datos)} onCerrar={() => setVista(null)} />
      )}
      <section className="tarjeta">
        <h3 style={{ marginBottom: 4 }}>Informes</h3>
        <p className="peq suave" style={{ marginTop: 0 }}>«Ver» muestra las cifras, una gráfica y la tabla antes de descargar. El archivo es CSV y abre en Excel o Google Sheets. Usan las fechas de arriba ({fechaCorta(desde)} – {fechaCorta(hasta)}).</p>
        <div className="informes">
          {INFORMES.map((inf) => (
            <div className={`informe${vista?.id === inf.id ? ' activo' : ''}`} key={inf.id}>
              <div><b>{inf.titulo}</b>{inf.sinRango && <span className="etiqueta" style={{ marginLeft: 6 }}>Al día de hoy</span>}<div className="peq suave">{inf.desc}</div></div>
              <div className="fila" style={{ flexWrap: 'nowrap' }}>
                <button className="btn chico" disabled={ocupado === inf.id} onClick={() => ver(inf)}>{ocupado === inf.id ? 'Cargando…' : 'Ver'}</button>
                <button className="btn chico fantasma" disabled={ocupado === inf.id} onClick={() => descargarDirecto(inf)}>Descargar</button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
