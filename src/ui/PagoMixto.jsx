import { useState } from 'react';
import { usePos, Campo, Dinero } from './comun.jsx';
import { pesos, metodoNombre } from '../lib/format.js';

export default function PagoMixto({cuenta,onPagado,onCancelar}) {
 const {llamar,ponerCuenta}=usePos();
 const [operacion]=useState(()=>crypto.randomUUID());
 const [pagos,setPagos]=useState([{metodo:'efectivo',monto:'',recibido:'',referencia:''},{metodo:'tarjeta',monto:'',recibido:'',referencia:''}]);
 const [ocupado,setOcupado]=useState(false),[error,setError]=useState('');
 const total=pagos.reduce((a,p)=>a+Number(p.monto||0),0);
 const set=(idx,k,v)=>setPagos(xs=>xs.map((x,i)=>i===idx?{...x,[k]:v}:x));
 const guardar=async()=>{
  setOcupado(true);setError('');
  try{const c=await llamar('bpos_pagar_mixto',{p_cuenta:cuenta.id,p_operacion:operacion,p_pagos:pagos.map(p=>({...p,monto:Number(p.monto),recibido:p.metodo==='efectivo'&&p.recibido!==''?Number(p.recibido):null}))});ponerCuenta(c);onPagado(c);}
  catch(e){setError(e.message);setOcupado(false);}
 };
 const valido=total===cuenta.saldo&&pagos.every(p=>Number(p.monto)>0&&(p.metodo!=='efectivo'||p.recibido===''||Number(p.recibido)>=Number(p.monto)));
 return <fieldset disabled={ocupado} style={{border:0,padding:0,display:'grid',gap:12}}><h3>Pago mixto</h3><p className="peq suave">Distribuye el saldo entre varios medios. Todos los pagos se registran juntos.</p>
 {pagos.map((p,i)=><div className="tarjeta" key={i}><div className="rejilla2"><Campo etiqueta={'Medio de pago '+(i+1)}><select value={p.metodo} onChange={e=>set(i,'metodo',e.target.value)}>{Object.entries(metodoNombre).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Campo><Dinero etiqueta={'Valor del pago '+(i+1)} valor={p.monto} onCambio={v=>set(i,'monto',v)}/>
 {p.metodo==='efectivo'?<Dinero etiqueta="Efectivo recibido (vacío = exacto)" valor={p.recibido} onCambio={v=>set(i,'recibido',v)}/>:<Campo etiqueta="Referencia"><input value={p.referencia} onChange={e=>set(i,'referencia',e.target.value)}/></Campo>}</div>
 {p.metodo==='efectivo'&&Number(p.recibido)>Number(p.monto)&&<p>Cambio: {pesos(Number(p.recibido)-Number(p.monto))}</p>}
 <div className="fila"><button className="btn chico" onClick={()=>set(i,'monto',Math.max(0,cuenta.saldo-total+Number(p.monto||0)))}>Completar con el restante</button>{pagos.length>2&&<button className="btn chico peligro" onClick={()=>setPagos(xs=>xs.filter((_,j)=>j!==i))}>Quitar medio</button>}</div></div>)}
 <button className="btn" disabled={pagos.length>=12} onClick={()=>setPagos(xs=>[...xs,{metodo:'transferencia',monto:'',recibido:'',referencia:''}])}>+ Agregar medio de pago</button>
 <div className="totales"><div><span>Saldo por pagar</span><b>{pesos(cuenta.saldo)}</b></div><div><span>Distribuido</span><b>{pesos(total)}</b></div><div><span>{total>cuenta.saldo?'Exceso':'Falta distribuir'}</span><b>{pesos(Math.abs(cuenta.saldo-total))}</b></div></div>
 {pagos.some(p=>p.metodo==='tarjeta'&&Number(p.monto)>0)&&<p className="peq suave">Este pago con datáfono activará la factura electrónica al cerrar la cuenta.</p>}
 {error&&<div role="alert" className="alerta-txt">{error}</div>}<div className="fila"><button className="btn" onClick={onCancelar}>Volver a un medio</button><button className="btn primario" disabled={!valido} onClick={guardar}>{ocupado?'Registrando…':'Registrar pagos mixtos'}</button></div></fieldset>;
}
