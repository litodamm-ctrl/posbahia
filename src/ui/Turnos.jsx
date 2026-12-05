import { useCallback,useEffect,useState } from 'react';
import { usePos,Dinero,Campo,Modal } from './comun.jsx';
import { pesos,fechaHora,metodoNombre } from '../lib/format.js';
export default function Turnos(){
 const {llamar,estado,avisar,esAdmin}=usePos();
 const [filas,setFilas]=useState([]),[modal,setModal]=useState(null),[base,setBase]=useState(''),[contado,setContado]=useState(''),[notas,setNotas]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const cargar=useCallback(async()=>{try{setFilas(await llamar('bpos_mis_turnos'));}catch(e){setError(e.message);}},[llamar]);
 useEffect(()=>{cargar();const t=setInterval(cargar,10000);return()=>clearInterval(t);},[cargar]);
 const mio=filas.find(t=>t.usuario_id===estado.yo.user_id&&!t.cerrado_en);
 const enviar=async()=>{setBusy(true);setError('');try{const r=mio?await llamar('bpos_cerrar_mi_turno',{p_turno:mio.id,p_contado:Number(contado),p_notas:notas}):await llamar('bpos_abrir_mi_turno',{p_base:Number(base)});setFilas(r);setModal(null);avisar(mio?'Turno personal cerrado':'Turno personal abierto');}catch(e){setError(e.message);}finally{setBusy(false);}};
 return <div className="pagina"><div className="fila entre"><h2>{esAdmin?'Turnos de cajeros':'Mi turno'}</h2><button className="btn primario" onClick={()=>{setError('');setContado('');setModal('accion');}}>{mio?'Cerrar mi turno':'Abrir mi turno'}</button></div>
 <p className="suave">Cada cajero registra su efectivo recibido al iniciar y el contado al entregar. Estos turnos no abren ni cierran la caja general.</p>
 {!mio&&<div className="tarjeta">Abre tu turno antes de cobrar para que los nuevos pagos queden asociados a tu turno personal.</div>}
 {mio&&<div className="tarjeta"><h3>{estado.yo.nombre} · Caja {mio.caja}</h3><p>Desde {fechaHora(mio.abierto_en)} · Base recibida: {pesos(mio.base)}</p><div className="rejilla2"><div>Cobrado en mi turno<h3>{pesos(mio.resumen.cobrado)}</h3></div><div>Efectivo esperado<h3>{pesos(mio.resumen.esperado)}</h3></div></div>{Object.entries(mio.resumen.por_metodo).map(([m,v])=><div className="fila entre" key={m}><span>{metodoNombre[m]}</span><b>{pesos(v)}</b></div>)}</div>}
 {error&&!modal&&<div className="alerta-txt" role="alert">{error}</div>}
 <div className="tarjeta" style={{overflowX:'auto'}}><table><thead><tr><th>Cajero</th><th>Caja</th><th>Apertura</th><th>Cierre</th><th>Cobrado</th><th>Esperado</th><th>Contado</th><th>Diferencia</th></tr></thead><tbody>{filas.map(t=><tr key={t.id}><td>{t.cajero}</td><td>{t.caja}</td><td>{fechaHora(t.abierto_en)}</td><td>{t.cerrado_en?fechaHora(t.cerrado_en):'Abierto'}</td><td>{pesos(t.resumen.cobrado)}</td><td>{pesos(t.resumen.esperado)}</td><td>{t.contado===null?'—':pesos(t.contado)}</td><td>{t.diferencia===null?'—':pesos(t.diferencia)}</td></tr>)}</tbody></table></div>
 {modal&&<Modal titulo={mio?'Cerrar mi turno':'Abrir mi turno'} onCerrar={()=>!busy&&setModal(null)} pie={<button className="btn primario" disabled={busy||(mio?contado==='':base==='')} onClick={enviar}>{busy?'Guardando…':mio?'Cerrar turno':'Abrir turno'}</button>}>
  {mio?<><Dinero etiqueta="Efectivo contado para entregar" valor={contado} onCambio={setContado}/><p>Esperado: {pesos(mio.resumen.esperado)} · Diferencia: {pesos(Number(contado||0)-mio.resumen.esperado)}</p><Campo etiqueta="Observaciones del relevo"><textarea value={notas} onChange={e=>setNotas(e.target.value)}/></Campo></>:<Dinero etiqueta="Efectivo recibido al iniciar" valor={base} onCambio={setBase}/>}{error&&<div className="alerta-txt" role="alert">{error}</div>}
 </Modal>}</div>;
}
