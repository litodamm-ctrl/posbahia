// Modo demo: Postgres completo en el navegador (PGlite) con el mismo esquema de Supabase.
// Los datos quedan solo en este navegador.
import shimSql from './demo-shim.sql?raw';
import schemaSql from '../../supabase/schema.sql?raw';
import { prepararEsquema, crearRpc, DEMO_USUARIOS } from './pglite-core.js';
import { armarFactura } from '../server/facturacion-core.js';
import { normalizarFactura } from '../server/leer-factura-core.js';
import { errorSinConexion } from '../lib/sinConexion.js';

const VERSION = 'demo-8';
const CLAVE_SESION = 'bahia-pos-demo-sesion';

function guardar(clave, valor) { try { valor == null ? localStorage.removeItem(clave) : localStorage.setItem(clave, valor); } catch { /* sin almacenamiento */ } }
function leer(clave) { try { return localStorage.getItem(clave); } catch { return null; } }

async function abrirBase() {
  const { PGlite } = await import('@electric-sql/pglite');
  try {
    if (typeof indexedDB === 'undefined') throw new Error('sin IndexedDB');
    const db = new PGlite('idb://bahia-pos-demo-3');
    await db.waitReady;
    return { db, persistente: true };
  } catch {
    const db = new PGlite();
    await db.waitReady;
    return { db, persistente: false };
  }
}

// Padel Manager de ejemplo (en Supabase es la tabla kv del mismo proyecto): directorio de clientes y reservas.
// Nombres y teléfonos inventados.
const PM_CLIENTES = [
  ['Juan', 'Pérez', '3001112233', 'juan.perez@ejemplo.co'], ['Laura', 'Gómez', '3002223344', 'laura.g@ejemplo.co'],
  ['Andrés', 'Martínez', '3013334455', 'andres.m@ejemplo.co'], ['Sofía', 'Herrera', '3024445566', 'sofia.h@ejemplo.co'],
  ['Camilo', 'Rojas', '3155556677', 'camilo.r@ejemplo.co'], ['Valentina', 'Díaz', '3166667788', ''],
  ['Mateo', 'Castro', '3177778899', 'mateo.c@ejemplo.co'], ['Isabella', 'Vargas', '3188889900', 'isa.v@ejemplo.co'],
];
async function crearPadelManagerDemo(db) {
  await db.exec(`create table if not exists public.kv (key text primary key, value text, updated_at timestamptz default now(), version int default 1)`);
  const filas = [['clientes-directorio', JSON.stringify(PM_CLIENTES.map(([nombre, apellido, phone, email]) => ({ nombre, apellido, phone, email })))]];
  const precios = [150000, 210000, 120000, 210000, 150000];
  for (let d = 1; d <= 28; d++) {
    const dia = {};
    PM_CLIENTES.forEach(([nombre, apellido, phone], i) => {
      if ((d + i) % 4) return;
      const inicio = `${String(7 + ((d + i) % 14)).padStart(2, '0')}:00`;
      const price = precios[(d + i) % precios.length];
      const slot = { groupId: `demo-${d}-${i}`, bookingType: i === 5 ? 'clase' : 'cancha', name: `${nombre} ${apellido}`, phone, price,
        ...(d % 5 ? { paidAmount: price, paymentStatus: 'paid' } : { paymentStatus: 'pending' }) };
      dia[`${inicio}|Cancha ${(i % 2) + 1}`] = slot;
      dia[`${inicio.slice(0, 3)}30|Cancha ${(i % 2) + 1}`] = slot;
    });
    if (d === 9) dia['10:00|Cancha 1'] = { groupId: 'demo-extra', bookingType: 'cancha', name: 'Tomás Ríos', phone: '3199990000', price: 100000, paidAmount: 100000 };
    filas.push([`cancha:2026-11-${String(d).padStart(2, '0')}`, JSON.stringify(dia)]);
  }
  for (const [k, v] of filas) await db.query('insert into public.kv (key, value) values ($1, $2) on conflict (key) do nothing', [k, v]);
}

async function sembrar(rpc, comoUsuario) {
  const [admin, caja] = DEMO_USUARIOS;
  await comoUsuario(admin.id);
  const cat = await rpc('bpos_catalogo');
  const p = (codigo) => cat.productos.find((x) => x.codigo === codigo);
  const stock = { 'BAR-001': 48, 'BAR-002': 24, 'BAR-010': 24, 'BAR-011': 5, 'BAR-012': 18, 'BAR-013': 30, 'TIE-001': 10, 'TIE-002': 3, 'TIE-010': 20, 'CAF-011': 20, 'CAF-013': 3 };
  for (const [codigo, q] of Object.entries(stock)) {
    await rpc('bpos_entrada_stock', { p_producto: p(codigo).id, p_cantidad: q, p_motivo: 'Inventario inicial (demo)' });
  }
  await rpc('bpos_abrir_turno', { p_base: 200000 });
  // Base de clientes traída del Padel Manager de ejemplo; Juan ya dio su cédula y su cumpleaños.
  await rpc('bpos_clientes_importar_pm');
  await rpc('bpos_guardar_cliente', { p: { nombre: 'Juan', apellido: 'Pérez', telefono: '3001112233', documento: '73145662', fecha_nacimiento: '1988-12-14', completar: true } });
  await rpc('bpos_guardar_cliente', { p: { nombre: 'Andrés', apellido: 'Martínez', telefono: '3013334455', documento: '1047382910', completar: true } });
  const deLaBase = async (tel) => (await rpc('bpos_clientes_buscar', { p_q: tel }))[0]?.id ?? null;
  await comoUsuario(caja.id);
  // items: [codigo, cantidad, precio, nombre]
  const cliente = async ({ nombre, doc, tel, items, pagos = [], propina, cerrar = false }) => {
    let c = await rpc('bpos_abrir_cuenta', { p_nombre: nombre, p_doc: doc ?? null, p_cliente: tel ? await deLaBase(tel) : null });
    for (const it of items) {
      c = await rpc('bpos_agregar_item', { p_cuenta: c.id, p_producto: p(it[0]).id, p_cantidad: it[1] ?? 1, p_precio: it[2] ?? null, p_nombre: it[3] ?? null });
    }
    if (propina) c = await rpc('bpos_propina', { p_cuenta: c.id, p_monto: Math.round(c.subtotal * propina) });
    for (const [metodo, monto, recibido] of pagos) {
      c = await rpc('bpos_pagar', { p_cuenta: c.id, p_metodo: metodo, p_monto: monto === 'saldo' ? c.saldo : monto, p_recibido: recibido ?? null });
    }
    if (cerrar) c = await rpc('bpos_cerrar_cuenta', { p_cuenta: c.id });
    return c;
  };
  // Cuentas ya cobradas en esta caja
  await cliente({ nombre: 'Andrés Martínez', doc: '1047382910', tel: '3013334455', items: [['CAN-001', 1, 150000, 'Cancha 2 · 07:00–08:30'], ['CAN-020', 2], ['BAR-010', 4]], pagos: [['nequi', 'saldo']], cerrar: true });
  await cliente({ nombre: 'Venta rápida 09:12', items: [['CAF-002', 2], ['CAF-010', 1]], pagos: [['efectivo', 'saldo', 50000]], cerrar: true });
  await cliente({ nombre: 'Sofía Herrera', items: [['CAN-010', 1], ['CAN-011', 2], ['TIE-001', 1]], pagos: [['tarjeta', 'saldo']], cerrar: true });
  await cliente({ nombre: 'Grupo Camilo', items: [['BAR-001', 6], ['CAF-012', 1], ['BAR-020', 2]], propina: 0.1, pagos: [['tarjeta', 60000], ['efectivo', 'saldo', 100000]], cerrar: true });
  // Cuentas abiertas: la cancha de Juan repartida con Laura y Pedro
  const juan = await cliente({ nombre: 'Juan Pérez', doc: '73145662', tel: '3001112233', items: [['CAN-001', 1, 210000, 'Cancha 1 · 18:00–19:30'], ['BAR-012', 2], ['BAR-001', 3]], pagos: [['nequi', 30000]] });
  await cliente({ nombre: 'Laura Gómez', items: [['BAR-021', 2], ['CAF-012', 1]] });
  const lineaCancha = juan.items.find((i) => i.nombre.startsWith('Cancha 1'));
  const laura = (await rpc('bpos_estado')).cuentas.find((c) => c.nombre === 'Laura Gómez');
  await rpc('bpos_dividir_item', { p_item: lineaCancha.id, p_partes: [{ cuenta_id: laura.id, monto: 70000 }, { nombre: 'Pedro Ruiz', monto: 70000 }] });
  await cliente({ nombre: 'Mesa de los martes', items: [['BAR-002', 8], ['CAF-011', 6]] });
  // Historial de cancelaciones: una pre-cuenta cancelada sin pagar.
  const mesa3 = await cliente({ nombre: 'Mesa 3', items: [['BAR-001', 2], ['CAF-010', 1]] });
  await rpc('bpos_anular_cuenta', { p_cuenta: mesa3.id, p_motivo: 'Los clientes se fueron antes de que les sirvieran' });

  // Administración: compras a proveedores, gastos y nómina del mes.
  await comoUsuario(admin.id);
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const mes1 = `${hoy.slice(0, 8)}01`;
  await rpc('bpos_guardar_compra', { p: { fecha: mes1, proveedor: 'Bavaria S.A.', proveedor_nit: '860005224-6', factura: 'FE-88213', medio: 'credito', vence: hoy,
    items: [{ producto_id: p('BAR-001').id, cantidad: 2, empaque: 30, costo_unit: 78000 }] } });
  await rpc('bpos_guardar_compra', { p: { fecha: hoy, proveedor: 'Postobón', proveedor_nit: '890903939-5', factura: 'PB-4410', medio: 'transferencia', referencia: 'Bancolombia', impuestos: 13680,
    items: [{ producto_id: p('BAR-012').id, cantidad: 2, empaque: 12, costo_unit: 30000 }, { descripcion: 'Bolsas de hielo', cantidad: 4, costo_unit: 3000 }] } });
  await rpc('bpos_guardar_gasto', { p: { fecha: mes1, categoria: 'arriendo', descripcion: 'Arriendo del local', beneficiario: 'Inmobiliaria Manga', valor: 6500000, medio: 'transferencia' } });
  await rpc('bpos_guardar_gasto', { p: { fecha: hoy, categoria: 'servicios', descripcion: 'Energía', beneficiario: 'Afinia', valor: 1240000, medio: 'transferencia' } });
  await rpc('bpos_guardar_gasto', { p: { fecha: hoy, categoria: 'proveedores', descripcion: 'Limones y hierbabuena', valor: 18000, medio: 'caja' } });
  await rpc('bpos_guardar_gasto', { p: { fecha: mes1, categoria: 'nomina', descripcion: 'Pago de nómina 16–30 noviembre · Tania Gómez', valor: 1306400, medio: 'transferencia',
    detalle: { tipo: 'pago', empleado: 'Tania Gómez', cargo: 'Cajera', periodo: '16–30 noviembre', dias: 15, devengado: 1420000, deducciones: 113600 } } });
  await rpc('bpos_guardar_gasto', { p: { fecha: mes1, categoria: 'nomina', descripcion: 'Seguridad social (PILA) noviembre', valor: 486000, medio: 'transferencia',
    detalle: { tipo: 'seguridad_social', periodo: 'noviembre' } } });
}

export async function crearBackendDemo(onProgreso = () => {}) {
  onProgreso('Iniciando base de datos local…');
  const { db, persistente } = await abrirBase();
  const { rpc, comoUsuario } = crearRpc(db);
  const lista = await db.query(`select to_regclass('public.bpos_usuarios') is not null as hay`);
  const nueva = !lista.rows[0].hay;
  if (nueva || leer('bahia-pos-demo-version') !== VERSION) {
    onProgreso('Creando tablas y funciones…');
    await prepararEsquema(db, { shimSql, schemaSql });
    await crearPadelManagerDemo(db);
    guardar('bahia-pos-demo-version', VERSION);
  }
  if (nueva) {
    onProgreso('Cargando ventas de ejemplo…');
    await sembrar(rpc, comoUsuario);
    await comoUsuario(null);
  }
  let actual = DEMO_USUARIOS.find((u) => u.usuario === leer(CLAVE_SESION)) || null;
  await comoUsuario(actual?.id ?? null);
  return {
    modo: 'demo',
    persistente,
    usuariosDemo: DEMO_USUARIOS,
    async sesionActual() { return actual ? { email: `${actual.usuario}@demo` } : null; },
    async ingresar(usuario) {
      const u = DEMO_USUARIOS.find((x) => x.usuario === usuario.trim().toLowerCase());
      if (!u) throw new Error('En la demo entra como "david" (administrador) o "caja" (cajero).');
      actual = u; guardar(CLAVE_SESION, u.usuario); await comoUsuario(u.id);
    },
    async salir() { actual = null; guardar(CLAVE_SESION, null); await comoUsuario(null); },
    async cambiarClave() { await rpc('bpos_clave_cambiada'); },
    async gestionUsuarios() { throw new Error('En la demo no se crean usuarios: al publicarlo con Supabase se crean desde aquí.'); },
    // Facturación electrónica simulada: arma la factura igual que con Siigo, pero no envía nada.
    async facturacion(datos) {
      const resultado = async (id, ...args) => (await db.query(
        'select public.bpos__fe_resultado($1, $2, $3, $4, $5, $6) as r', [id, ...args, ...Array(5 - args.length).fill(null)])).rows[0].r;
      if (datos.accion === 'estado') return { configurado: true, demo: true, credenciales_siigo: true, clave_supabase: true };
      if (datos.accion === 'catalogos') {
        return {
          documentos: [{ id: 24, nombre: '1 · Factura electrónica de venta (demo)', electronico: true }],
          vendedores: [{ id: 629, nombre: 'David (demo)' }],
          impuestos: [{ id: 13156, nombre: 'IVA 19% (demo)', porcentaje: 19 }, { id: 13157, nombre: 'IVA 5% (demo)', porcentaje: 5 }, { id: 7081, nombre: 'Impoconsumo 8% (demo)', porcentaje: 8 }],
          pagos: [{ id: 5636, nombre: 'Efectivo (demo)' }, { id: 5637, nombre: 'Tarjeta débito/crédito (demo)' }, { id: 5638, nombre: 'Transferencia / Nequi (demo)' }],
        };
      }
      if (datos.accion === 'enviar') {
        const t = (await db.query('select public.bpos__fe_tomar($1) as r', [datos.cuenta_id])).rows[0].r;
        if (t.ya_facturada) return { cuenta: t.cuenta };
        try { armarFactura(t, t.config); } catch (e) {
          const err = new Error(e.message); err.cuenta = await resultado(datos.cuenta_id, 'error', null, null, null, e.message); throw err;
        }
        const n = t.cuenta.numero;
        return { cuenta: await resultado(datos.cuenta_id, 'aceptada', `demo-${n}`, `FV-DEMO-${n}`, `cufe-demo-${n}`) };
      }
      if (datos.accion === 'consultar') return { cuenta: await rpc('bpos_cuenta', { p_cuenta: datos.cuenta_id }) };
      throw new Error('En la demo no hay PDF de Siigo.');
    },
    // Lectura de facturas simulada: en la demo no se envía la foto; devuelve una factura de ejemplo.
    async leerFactura(datos) {
      await new Promise((ok) => setTimeout(ok, 900));
      const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
      const factura = datos.destino === 'gasto'
        ? normalizarFactura({
          legible: true, tipo: 'gasto', proveedor: 'Afinia', proveedor_nit: '901380930-2', factura: '7712093', fecha: hoy, forma_pago: 'contado', medio_pago: 'desconocido',
          items: [{ descripcion: 'Energía activa noviembre', cantidad: 1, valor_unitario: 1186000, valor_total: 1186000 }],
          subtotal: 1186000, descuento: 0, impuestos: 0, total: 1186000, categoria_gasto: 'servicios', descripcion_gasto: 'Energía noviembre',
          observaciones: 'Ejemplo de la demo: con la app publicada se lee la foto real.',
        }, [], hoy)
        : normalizarFactura({
          legible: true, tipo: 'compra', proveedor: 'Bavaria S.A.', proveedor_nit: '860005224-6', factura: 'FE-90417', fecha: hoy, vence: hoy,
          forma_pago: 'credito', medio_pago: 'desconocido',
          items: [
            { descripcion: 'Águila Original lata 330 ml canasta x 30', cantidad: 2, unidades_por_empaque: 30, valor_unitario: 78000, valor_total: 156000, codigo_producto: 'BAR-001' },
            { descripcion: 'Club Colombia Dorada x 24', cantidad: 1, unidades_por_empaque: 24, valor_unitario: 98000, valor_total: 98000, codigo_producto: 'BAR-002' },
            { descripcion: 'Exhibidor / material POP', cantidad: 1, valor_unitario: 0, valor_total: 0 },
          ],
          subtotal: 254000, descuento: 4000, impuestos: 47500, total: 297500,
          observaciones: 'Ejemplo de la demo: con la app publicada se lee la foto real.',
        }, (await rpc('bpos_catalogo')).productos.map((p) => ({ codigo: p.codigo, nombre: p.nombre })), hoy);
      return { factura };
    },
    // Para probar las ventas sin conexión en la demo: localStorage «bahia-demo-sin-conexion» = '1'.
    async rpc(nombre, args) {
      let simular = false;
      try { simular = localStorage.getItem('bahia-demo-sin-conexion') === '1'; } catch { /* nada */ }
      if (simular) throw errorSinConexion();
      return rpc(nombre, args);
    },
    async reiniciar() {
      await db.close?.();
      try { indexedDB.deleteDatabase('/pglite/bahia-pos-demo-3'); } catch { /* nada */ }
      guardar('bahia-pos-demo-version', null); guardar(CLAVE_SESION, null);
    },
  };
}
