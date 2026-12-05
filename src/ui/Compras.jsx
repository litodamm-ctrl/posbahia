import { useCallback, useEffect, useState } from 'react';
import { usePos, Campo, Dinero, Modal } from './comun.jsx';
import { pesos, num, metodoNombre, diaBogota } from '../lib/format.js';

const nueva = () => ({ id:crypto.randomUUID(), proveedor:'', documento_proveedor:'', numero:'', fecha:diaBogota(), vencimiento:'', metodo:'transferencia', pagado:0, notas:'', soporte_url:'', items:[] });
const totales = items => items.reduce((a,i) => {
 const base=Math.round(Number(i.cantidad||0)*Number(i.costo||0));
 return {subtotal:a.subtotal+base, impuestos:a.impuestos+Math.round(base*Number(i.impuesto_pct||0)/100)};
}, {subtotal:0,impuestos:0});

export default function Compras() {
 const { llamar, catalogo, refrescarCatalogo, avisar }=usePos();
 const [filas,setFilas]=useState([]), [q,setQ]=useState(''), [form,setForm]=useState(null), [detalle,setDetalle]=useState(null), [ocupado,setOcupado]=useState(false),[error,setError]=useState('');
 const cargar=useCallback(async()=>{try{setFilas(await llamar('bpos_compras'));setError('');}catch(e){setError(e.message);}},[llamar]);
 useEffect(()=>{cargar();},[cargar]);
 const productos=catalogo.productos.filter(p=>p.activo&&!p.es_cancha&&!p.precio_libre);
 const sum=form?totales(form.items):{subtotal:0,impuestos:0};
 const total=sum.subtotal+sum.impuestos;
 const set=(k,v)=>setForm(f=>({...f,[k]:v}));
 const item=(idx,k,v)=>setForm(f=>({...f,items:f.items.map((x,j)=>j===idx?{...x,[k]:v}:x)}));
 const guardar=async()=>{
  if(ocupado)return;
  setOcupado(true);setError('');
  try{await llamar('bpos_registrar_compra',{p:{...form,pagado:Number(form.pagado||0)}});setForm(null);await Promise.all([cargar(),refrescarCatalogo()]);avisar('Compra registrada e inventario actualizado');}
  catch(e){setError(e.message);}finally{setOcupado(false);}
 };
 const lista=filas.filter(c=>(c.proveedor+' '+c.numero+' '+c.documento_proveedor).toLowerCase().includes(q.toLowerCase()));
 return <div className="pagina">
  <div className="fila entre"><div><h2>Facturas de compras</h2><p className="suave">Productos recibidos, costos y saldos con proveedores.</p></div><button className="btn primario" onClick={()=>{setError('');setForm(nueva());}}>+ Registrar compra</button></div>
  {error&&!form&&<div role="alert" className="alerta-txt">{error}</div>}
  <div className="rejilla3">{[['Total registrado','total'],['Pagado al registrar','pagado'],['Saldo al registrar','saldo']].map(([n,k])=><div className="tarjeta" key={k}>{n}<h3>{pesos(filas.reduce((a,c)=>a+c[k],0))}</h3></div>)}</div>
  <input type="search" aria-label="Buscar compra" placeholder="Buscar proveedor, documento o factura…" value={q} onChange={e=>setQ(e.target.value)}/>
  <div className="tarjeta" style={{overflowX:'auto'}}><table><thead><tr><th>Fecha</th><th>Proveedor / factura</th><th>Total</th><th>Pagado</th><th>Saldo inicial</th><th>Vencimiento</th><th></th></tr></thead><tbody>
   {lista.map(c=><tr key={c.id}><td>{c.fecha}</td><td><b>{c.proveedor}</b><div className="peq suave">{c.numero} · {c.documento_proveedor}</div></td><td>{pesos(c.total)}</td><td>{pesos(c.pagado)}</td><td>{pesos(c.saldo)}</td><td>{c.vencimiento||'—'}</td><td><button className="btn chico" onClick={()=>setDetalle(c)}>Ver detalle</button></td></tr>)}
   {!lista.length&&<tr><td colSpan="7">No hay compras registradas.</td></tr>}
  </tbody></table></div>
  {form&&<Modal titulo="Registrar factura de compra" ancho onCerrar={()=>!ocupado&&setForm(null)} pie={<><button className="btn" disabled={ocupado} onClick={()=>setForm(null)}>Cancelar</button><button className="btn primario" disabled={ocupado||!form.items.length||!form.proveedor.trim()||!form.numero.trim()||!form.documento_proveedor.trim()} onClick={guardar}>{ocupado?'Registrando…':'Registrar y recibir productos'}</button></>}>
   <div className="rejilla2">{[['proveedor','Proveedor'],['documento_proveedor','NIT / documento del proveedor'],['numero','Número de factura (con prefijo)']].map(([k,n])=><Campo key={k} etiqueta={n}><input value={form[k]} onChange={e=>set(k,e.target.value)} maxLength={120}/></Campo>)}
    <Campo etiqueta="Fecha de factura"><input type="date" value={form.fecha} onChange={e=>set('fecha',e.target.value)}/></Campo></div>
   <Campo etiqueta="Agregar producto"><select value="" onChange={e=>{const p=productos.find(x=>x.id===e.target.value);if(p)set('items',[...form.items,{producto_id:p.id,nombre:p.nombre,cantidad:1,costo:Number(p.costo),impuesto_pct:0}]);}}><option value="">Seleccionar producto recibido…</option>{productos.map(p=><option key={p.id} value={p.id}>{p.nombre} · {p.codigo}</option>)}</select></Campo>
   <p className="peq suave">Costo unitario antes de impuestos y porcentaje de la factura del proveedor.</p>
   {form.items.map((i,idx)=><div key={idx} className="tarjeta"><div className="fila entre"><b>{i.nombre}</b><button className="btn chico peligro" onClick={()=>set('items',form.items.filter((_,j)=>j!==idx))}>Quitar</button></div><div className="rejilla3">
    <Campo etiqueta="Cantidad recibida"><input type="number" min="0.0001" step="0.0001" value={i.cantidad} onChange={e=>item(idx,'cantidad',e.target.value)}/></Campo>
    <Dinero etiqueta="Costo unitario sin impuesto" valor={i.costo} onCambio={v=>item(idx,'costo',v)}/>
    <Campo etiqueta="Impuesto de compra (%)"><input type="number" min="0" max="99" step="0.01" value={i.impuesto_pct} onChange={e=>item(idx,'impuesto_pct',e.target.value)}/></Campo>
   </div></div>)}
   <div className="totales"><div><span>Subtotal</span><b>{pesos(sum.subtotal)}</b></div><div><span>Impuestos de compra</span><b>{pesos(sum.impuestos)}</b></div><div className="grande"><span>Total</span><b>{pesos(total)}</b></div></div>
   <div className="rejilla2"><Dinero etiqueta="Valor ya pagado" valor={form.pagado} onCambio={v=>set('pagado',v)}/><Campo etiqueta="Medio de pago"><select value={form.metodo} onChange={e=>set('metodo',e.target.value)}>{Object.entries(metodoNombre).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Campo>
    <Campo etiqueta="Vencimiento del saldo"><input type="date" value={form.vencimiento} onChange={e=>set('vencimiento',e.target.value)}/></Campo><Campo etiqueta="Enlace al soporte (opcional)"><input type="url" placeholder="https://…" value={form.soporte_url} onChange={e=>set('soporte_url',e.target.value)}/></Campo></div>
   <button className="btn chico" onClick={()=>set('pagado',total)}>Pagada de contado</button>
   <Campo etiqueta="Observaciones"><textarea value={form.notas} onChange={e=>set('notas',e.target.value)} maxLength={1000}/></Campo>
   <p className="peq suave">Se incrementa el inventario y se actualiza el costo promedio. El pago informado no retira efectivo de caja; si salió de caja, registra también su salida.</p>
   {error&&<div role="alert" className="alerta-txt">{error}</div>}
  </Modal>}
  {detalle&&<Modal titulo={'Compra '+detalle.numero} ancho onCerrar={()=>setDetalle(null)}><p><b>{detalle.proveedor}</b> · {detalle.documento_proveedor}<br/>{detalle.fecha} · Registró: {detalle.usuario}</p>{detalle.items.map(i=><div key={i.id} className="fila entre"><span>{num(i.cantidad)} × {i.nombre} · {i.impuesto_pct}% impuesto</span><b>{pesos(i.total)}</b></div>)}<p>Total: <b>{pesos(detalle.total)}</b> · Saldo al registrar: <b>{pesos(detalle.saldo)}</b></p>{detalle.notas&&<p>{detalle.notas}</p>}{detalle.soporte_url?.startsWith('https://')&&<a href={detalle.soporte_url} target="_blank" rel="noopener noreferrer">Abrir soporte</a>}</Modal>}
 </div>;
}
