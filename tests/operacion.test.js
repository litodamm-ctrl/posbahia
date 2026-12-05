import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {prepararEsquema,crearRpc,DEMO_USUARIOS} from '../src/backends/pglite-core.js';
import {impuestosIncluidos,requiereFactura} from '../src/lib/totales.js';
const shimSql=readFileSync(new URL('../src/backends/demo-shim.sql',import.meta.url),'utf8');
const schemaSql=readFileSync(new URL('../supabase/schema.sql',import.meta.url),'utf8');
async function setup(){const db=await PGlite.create();await prepararEsquema(db,{shimSql,schemaSql});const api=crearRpc(db);await api.comoUsuario(DEMO_USUARIOS[0].id);await api.rpc('bpos_abrir_turno',{p_base:200000});const cat=await api.rpc('bpos_catalogo');return {db,...api,prod:cat.productos.find(p=>p.codigo==='BAR-001')};}
test('impoconsumo se desglosa sin incrementar el precio e ignora la propina',()=>{
 const i=[{importe:10800,impuesto:'INC',impuesto_pct:8}];
 assert.equal(impuestosIncluidos(i)[0].valor,800);assert.equal(impuestosIncluidos(i,1080)[0].valor,720);assert.equal(i[0].importe,10800);
 assert.equal(requiereFactura([{metodo:'nequi',monto:100}]),false);assert.equal(requiereFactura([{metodo:'tarjeta',monto:1},{metodo:'efectivo',monto:99}]),true);
 assert.equal(requiereFactura([{metodo:'tarjeta',monto:1,anulado:true}]),false);
});
test('pago mixto atómico, reintentos sin duplicar y FE solo por datáfono',async()=>{
 const {db,rpc,prod}=await setup();try{
 let c=await rpc('bpos_abrir_cuenta',{p_nombre:'Mixta'});c=await rpc('bpos_agregar_item',{p_cuenta:c.id,p_producto:prod.id});assert.equal(c.total,8000);
 const op=crypto.randomUUID();
 await assert.rejects(rpc('bpos_pagar_mixto',{p_cuenta:c.id,p_operacion:op,p_pagos:[{metodo:'efectivo',monto:3000},{metodo:'inventado',monto:5000}]}));
 assert.equal((await rpc('bpos_cuenta',{p_cuenta:c.id})).pagado,0);
 const args={p_cuenta:c.id,p_operacion:op,p_pagos:[{metodo:'efectivo',monto:3000,recibido:5000},{metodo:'tarjeta',monto:5000}]};
 c=await rpc('bpos_pagar_mixto',args);assert.equal(c.saldo,0);assert.equal(c.pagos.length,2);assert.equal(c.pagos.find(p=>p.metodo==='efectivo').cambio,2000);
 c=await rpc('bpos_pagar_mixto',args);assert.equal(c.pagos.length,2);
 c=await rpc('bpos_cerrar_cuenta',{p_cuenta:c.id});assert.equal(c.fe_estado,'pendiente');
 let d=await rpc('bpos_abrir_cuenta',{p_nombre:'Sin datafono'});d=await rpc('bpos_agregar_item',{p_cuenta:d.id,p_producto:prod.id});await rpc('bpos_pagar',{p_cuenta:d.id,p_metodo:'nequi',p_monto:d.total});d=await rpc('bpos_cerrar_cuenta',{p_cuenta:d.id});assert.equal(d.fe_estado,'no_aplica');
 }finally{await db.close();}
});
test('compras: costo, inventario, saldo, duplicados, permisos y reversión ante error',async()=>{
 const {db,rpc,comoUsuario,prod}=await setup();try{
 const p={id:crypto.randomUUID(),proveedor:'Distribuidor',documento_proveedor:'900123456',numero:'FV-1',fecha:'2026-12-04',vencimiento:'2026-12-20',metodo:'transferencia',pagado:1000,items:[{producto_id:prod.id,cantidad:10,costo:1000,impuesto_pct:19}]};
 let c=await rpc('bpos_registrar_compra',{p});assert.equal(c.total,11900);
 await rpc('bpos_registrar_compra',{p});let cat=await rpc('bpos_catalogo');assert.equal(Number(cat.productos.find(x=>x.id===prod.id).stock),Number(prod.stock)+10);
 const rows=await rpc('bpos_compras');assert.equal(rows.length,1);assert.equal(rows[0].saldo,10900);assert.equal(rows[0].items.length,1);
 await assert.rejects(rpc('bpos_registrar_compra',{p:{...p,id:crypto.randomUUID()}}),/Ya registraste/);
 await assert.rejects(rpc('bpos_registrar_compra',{p:{...p,id:crypto.randomUUID(),numero:'FV-2',items:[...p.items,{producto_id:prod.id,cantidad:-2,costo:1000}]}}));
 assert.equal((await rpc('bpos_compras')).length,1);
 await comoUsuario(DEMO_USUARIOS[1].id);await assert.rejects(rpc('bpos_compras'),/administrador/);await assert.rejects(rpc('bpos_registrar_compra',{p}),/administrador/);
 }finally{await db.close();}
});
test('turnos individuales y gastos desde caja sin duplicar salidas',async()=>{
 const {db,rpc,comoUsuario,prod}=await setup();try{
 let ts=await rpc('bpos_abrir_mi_turno',{p_base:100000});const admin=ts[0];
 await assert.rejects(rpc('bpos_abrir_mi_turno',{p_base:0}),/Ya tienes/);
 let c=await rpc('bpos_abrir_cuenta',{p_nombre:'Turno admin'});c=await rpc('bpos_agregar_item',{p_cuenta:c.id,p_producto:prod.id});await rpc('bpos_pagar',{p_cuenta:c.id,p_metodo:'efectivo',p_monto:8000});
 const p={id:crypto.randomUUID(),fecha:'2026-12-04',categoria:'servicios',concepto:'Servicio de prueba',monto:1000,metodo:'efectivo',desde_caja:true};
 await rpc('bpos_registrar_gasto',{p});await rpc('bpos_registrar_gasto',{p});
 ts=await rpc('bpos_mis_turnos');assert.equal(ts[0].resumen.esperado,107000);
 assert.equal((await rpc('bpos_gastos',{p_desde:'2026-12-01',p_hasta:'2026-12-31'})).length,1);
 assert.equal((await rpc('bpos_turno_resumen')).efectivo_esperado,207000);
 await comoUsuario(DEMO_USUARIOS[1].id);assert.equal((await rpc('bpos_mis_turnos')).length,0);
 await assert.rejects(rpc('bpos_cerrar_mi_turno',{p_turno:admin.id,p_contado:0}),/propio turno/);
 await assert.rejects(rpc('bpos_registrar_gasto',{p}),/administrador/);
 await rpc('bpos_abrir_mi_turno',{p_base:50000});assert.equal((await rpc('bpos_mis_turnos'))[0].resumen.esperado,50000);
 await comoUsuario(DEMO_USUARIOS[0].id);ts=await rpc('bpos_cerrar_mi_turno',{p_turno:admin.id,p_contado:106500,p_notas:'Faltante registrado'});assert.equal(ts.find(t=>t.id===admin.id).diferencia,-500);
 }finally{await db.close();}
});
