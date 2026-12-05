import { useCallback,useEffect,useState } from 'react';
import { usePos,Dinero,Campo,Modal } from './comun.jsx';
import { pesos,diaBogota,metodoNombre } from '../lib/format.js';
const categorias={nomina:'Nómina',arriendo:'Arriendo',servicios:'Servicios',mantenimiento:'Mantenimiento',honorarios:'Honorarios',publicidad:'Publicidad',otros:'Otros gastos'};
export default function Gastos(){
 const {llamar,avisar,refrescar}=usePos();
 const [desde,setDesde]=useState(()=>diaBogota().slice(0,8)+'01'),[hasta,setHasta]=useState(diaBogota),[filas,setFilas]=useState([]),[f,setF]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const cargar=useCallback(async()=>{try{setFilas(await llamar('bpos_gastos',{p_desde:desde,p_hasta:hasta}));setError('');}catch(e){setError(e.message);}},[llamar,desde,hasta]);
 useEffect(()=>{cargar();},[cargar]);
 const set=(k,v)=>setF(x=>({...x,[k]:v}));
 const guardar=async()=>{setBusy(true);setError('');try{await llamar('bpos_registrar_gasto',{p:f});setF(null);await Promise.all([cargar(),refrescar()]);avisar('Gasto registrado');}catch(e){setError(e.message);}finally{setBusy(false);}};
 return <div className="pagina"><div className="fila entre"><h2>Gastos administrativos</h2><button className="btn primario" onClick={()=>{setError('');setF({id:crypto.randomUUID(),fecha:diaBogota(),categoria:'otros',concepto:'',beneficiario:'',referencia:'',soporte_url:'',monto:'',metodo:'transferencia',desde_caja:false});}}>+ Registrar gasto</button></div>
 <p className="suave">Registra gastos pagados de nómina, arriendo, servicios y operación. Las compras de productos se registran en Compras para evitar duplicarlas.</p>
 <div className="rejilla2"><Campo etiqueta="Desde"><input type="date" value={desde} onChange={e=>setDesde(e.target.value)}/></Campo><Campo etiqueta="Hasta"><input type="date" value={hasta} onChange={e=>setHasta(e.target.value)}/></Campo></div>
 <div className="tarjeta"><span>Total de gastos del período</span><h2>{pesos(filas.reduce((a,g)=>a+g.monto,0))}</h2><div className="rejilla3">{Object.entries(categorias).map(([k,v])=><div key={k}>{v}<br/><b>{pesos(filas.filter(g=>g.categoria===k).reduce((a,g)=>a+g.monto,0))}</b></div>)}</div></div>
 {error&&!f&&<div className="alerta-txt" role="alert">{error}</div>}
 <div className="tarjeta" style={{overflowX:'auto'}}><table><thead><tr><th>Fecha</th><th>Categoría</th><th>Concepto / beneficiario</th><th>Pago</th><th>Valor</th><th>Registró</th></tr></thead><tbody>{filas.map(g=><tr key={g.id}><td>{g.fecha}</td><td>{categorias[g.categoria]}</td><td>{g.concepto}<div className="peq suave">{g.beneficiario} {g.referencia}</div>{g.soporte_url?.startsWith('https://')&&<a href={g.soporte_url} target="_blank" rel="noopener noreferrer">Soporte</a>}</td><td>{metodoNombre[g.metodo]}{g.desde_caja?' · salida de caja':''}</td><td>{pesos(g.monto)}</td><td>{g.usuario}</td></tr>)}{!filas.length&&<tr><td colSpan="6">No hay gastos registrados en este período.</td></tr>}</tbody></table></div>
 {f&&<Modal titulo="Registrar gasto pagado" ancho onCerrar={()=>!busy&&setF(null)} pie={<button className="btn primario" disabled={busy||!f.concepto.trim()||!Number(f.monto)} onClick={guardar}>{busy?'Guardando…':'Registrar gasto'}</button>}><div className="rejilla2">
  <Campo etiqueta="Fecha de pago"><input type="date" value={f.fecha} onChange={e=>set('fecha',e.target.value)}/></Campo><Campo etiqueta="Categoría"><select value={f.categoria} onChange={e=>set('categoria',e.target.value)}>{Object.entries(categorias).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Campo>
  {[["concepto","Concepto y período (ej. nómina de diciembre)"],["beneficiario","Beneficiario"],["referencia","Factura / referencia"],["soporte_url","Enlace al soporte (https://, opcional)"]].map(([k,v])=><Campo key={k} etiqueta={v}><input value={f[k]} onChange={e=>set(k,e.target.value)} maxLength={500}/></Campo>)}
  <Dinero etiqueta="Valor pagado" valor={f.monto} onCambio={v=>set('monto',v)}/><Campo etiqueta="Medio de pago"><select value={f.metodo} onChange={e=>setF(x=>({...x,metodo:e.target.value,desde_caja:false}))}>{Object.entries(metodoNombre).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Campo></div>
  {f.metodo==='efectivo'&&<label className="check"><input type="checkbox" checked={f.desde_caja} onChange={e=>set('desde_caja',e.target.checked)}/>El dinero salió de la caja abierta: registrar también su salida</label>}
  {error&&<div className="alerta-txt" role="alert">{error}</div>}
 </Modal>}</div>;
}
