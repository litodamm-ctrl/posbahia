import { useCallback, useEffect, useState } from 'react';
import { usePos, Campo } from './comun.jsx';
import { Facturacion as Conexion } from './Ajustes.jsx';
import { pesos, diaBogota } from '../lib/format.js';
export default function Facturacion() {
 const { llamar, backend, config, avisar }=usePos();
 const [desde,setDesde]=useState(()=>diaBogota(-30)),[hasta,setHasta]=useState(()=>diaBogota());
 const [cuentas,setCuentas]=useState([]),[ocupada,setOcupada]=useState(null),[error,setError]=useState('');
 const cargar=useCallback(async()=>{try{setCuentas(await llamar('bpos_cuentas_cerradas',{p_desde:desde,p_hasta:hasta}));setError('');}catch(e){setError(e.message);}},[llamar,desde,hasta]);
 useEffect(()=>{cargar();},[cargar]);
 const listo=config.facturacion?.activa&&config.facturacion?.proveedor==='siigo';
 const operar=async(c,accion)=>{setOcupada(c.id);try{if(accion==='enviar'&&c.fe_estado!=='pendiente')await llamar('bpos_fe_reintentar',{p_cuenta:c.id});const r=await backend.facturacion({accion,cuenta_id:c.id});avisar(r.aviso||('Estado: '+(r.cuenta?.fe_estado||'actualizado')));}catch(e){avisar(e.message,'error');}finally{await cargar();setOcupada(null);}};
 const filas=cuentas.filter(c=>c.estado==='pagada'&&c.fe_estado!=='no_aplica');
 return <div className="pagina"><h2>Facturación electrónica</h2><p className="suave">Un pago con datáfono activa la factura al cerrar la cuenta, incluidos los pagos mixtos. Abrir o imprimir la pre-cuenta no emite una factura.</p><Conexion/><h3>Facturas y pendientes</h3><div className="rejilla2"><Campo etiqueta="Desde"><input type="date" value={desde} onChange={e=>setDesde(e.target.value)}/></Campo><Campo etiqueta="Hasta"><input type="date" value={hasta} onChange={e=>setHasta(e.target.value)}/></Campo></div>
  {!listo&&<div className="tarjeta">Emisión pendiente de configurar el proveedor. Las cuentas cobradas se conservan para su seguimiento.</div>}{error&&<div className="alerta-txt" role="alert">{error}</div>}
  <div className="tarjeta" style={{overflowX:'auto'}}><table><thead><tr><th>Comprobante</th><th>Cliente</th><th>Total</th><th>Factura / estado</th><th>Acción</th></tr></thead><tbody>{filas.map(c=><tr key={c.id}><td>{c.numero}</td><td>{c.cliente}</td><td>{pesos(c.total)}</td><td><b>{c.fe_numero||'Sin emitir'}</b><div>{c.fe_estado}</div>{c.fe_error&&<div className="alerta-txt peq">{c.fe_error}</div>}</td><td>{['pendiente','error','rechazada','enviando'].includes(c.fe_estado)&&<button className="btn chico" disabled={!listo||ocupada===c.id} onClick={()=>operar(c,'enviar')}>{ocupada===c.id?'Procesando…':'Enviar / reintentar'}</button>}{['enviada','aceptada'].includes(c.fe_estado)&&<button className="btn chico" disabled={!listo||ocupada===c.id} onClick={()=>operar(c,'consultar')}>Consultar estado</button>}</td></tr>)}{!filas.length&&<tr><td colSpan="5">No hay facturas en este período.</td></tr>}</tbody></table></div>
 </div>;
}
