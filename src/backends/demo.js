// Modo demo: Postgres completo en el navegador (PGlite) con el mismo esquema de Supabase.
// Los datos quedan solo en este navegador.
import shimSql from './demo-shim.sql?raw';
import schemaSql from '../../supabase/schema.sql?raw';
import { prepararEsquema, crearRpc, DEMO_USUARIOS } from './pglite-core.js';

const VERSION = 'demo-3';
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
  await comoUsuario(caja.id);
  // items: [codigo, cantidad, precio, nombre]
  const cliente = async ({ nombre, doc, items, pagos = [], propina, cerrar = false }) => {
    let c = await rpc('bpos_abrir_cuenta', { p_nombre: nombre, p_doc: doc ?? null });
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
  await cliente({ nombre: 'Andrés Martínez', doc: '1047382910', items: [['CAN-001', 1, 150000, 'Cancha 2 · 07:00–08:30'], ['CAN-020', 2], ['BAR-010', 4]], pagos: [['nequi', 'saldo']], cerrar: true });
  await cliente({ nombre: 'Venta rápida 09:12', items: [['CAF-002', 2], ['CAF-010', 1]], pagos: [['efectivo', 'saldo', 50000]], cerrar: true });
  await cliente({ nombre: 'Sofía Herrera', items: [['CAN-010', 1], ['CAN-011', 2], ['TIE-001', 1]], pagos: [['tarjeta', 'saldo']], cerrar: true });
  await cliente({ nombre: 'Grupo Camilo', items: [['BAR-001', 6], ['CAF-012', 1], ['BAR-020', 2]], propina: 0.1, pagos: [['tarjeta', 60000], ['efectivo', 'saldo', 100000]], cerrar: true });
  // Cuentas abiertas: la cancha de Juan repartida con Laura y Pedro
  const juan = await cliente({ nombre: 'Juan Pérez', doc: '73145662', items: [['CAN-001', 1, 210000, 'Cancha 1 · 18:00–19:30'], ['BAR-012', 2], ['BAR-001', 3]], pagos: [['nequi', 30000]] });
  await cliente({ nombre: 'Laura Gómez', items: [['BAR-021', 2], ['CAF-012', 1]] });
  const lineaCancha = juan.items.find((i) => i.nombre.startsWith('Cancha 1'));
  const laura = (await rpc('bpos_estado')).cuentas.find((c) => c.nombre === 'Laura Gómez');
  await rpc('bpos_dividir_item', { p_item: lineaCancha.id, p_partes: [{ cuenta_id: laura.id, monto: 70000 }, { nombre: 'Pedro Ruiz', monto: 70000 }] });
  await cliente({ nombre: 'Mesa de los martes', items: [['BAR-002', 8], ['CAF-011', 6]] });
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
    rpc,
    async reiniciar() {
      await db.close?.();
      try { indexedDB.deleteDatabase('/pglite/bahia-pos-demo-3'); } catch { /* nada */ }
      guardar('bahia-pos-demo-version', null); guardar(CLAVE_SESION, null);
    },
  };
}
