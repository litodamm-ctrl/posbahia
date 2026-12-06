// Ventas sin internet: lo último que se supo del servidor (catálogo y estado) y las cuentas hechas
// sin conexión quedan en este equipo; al volver la conexión se suben una por una (bpos_venta_sin_conexion).

const CLAVE_COLA = 'bahia-pos-sin-conexion';
const CLAVE_CATALOGO = 'bahia-pos-cache-catalogo';
const CLAVE_ESTADO = 'bahia-pos-cache-estado';

/** ¿El error es por falta de conexión (y no un error del POS)? */
export function esSinConexion(e) {
  if (!e) return false;
  if (e.sinConexion) return true;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet|err_network|aborterror|tiempo de espera/i.test(String(e.message || e));
}

export function errorSinConexion() {
  const e = new Error('Sin conexión a internet.');
  e.sinConexion = true;
  return e;
}

const leer = (k) => { try { const t = localStorage.getItem(k); return t ? JSON.parse(t) : null; } catch { return null; } };
const ultimo = {};
const escribir = (k, v) => {
  try {
    const t = JSON.stringify(v);
    if (ultimo[k] === t) return true;
    localStorage.setItem(k, t);
    ultimo[k] = t;
    return true;
  } catch { return false; }
};

export const guardarCatalogo = (c) => c && escribir(CLAVE_CATALOGO, c);
export const leerCatalogo = () => leer(CLAVE_CATALOGO);
/** Del estado se guarda lo que sirve sin conexión: quién soy, la caja y las cuentas abiertas. */
export const guardarEstado = (e) => e && escribir(CLAVE_ESTADO, {
  yo: e.yo, turno: e.turno, mi_turno: e.mi_turno, turnos_abiertos: e.turnos_abiertos,
  cuentas: (e.cuentas || []).map((c) => ({ id: c.id, nombre: c.nombre, total: c.total, saldo: c.saldo, abierta_en: c.abierta_en })),
  guardado_en: new Date().toISOString(),
});
export const leerEstado = () => leer(CLAVE_ESTADO);

// ---------------------------- Cola de ventas ----------------------------
export function leerCola() {
  const c = leer(CLAVE_COLA);
  return c && Array.isArray(c.cuentas) ? c : { equipo: null, seq: 0, cuentas: [] };
}
export function guardarCola(cola) {
  if (!escribir(CLAVE_COLA, cola)) throw new Error('Este equipo no deja guardar más datos: sube las ventas apenas vuelva la conexión.');
}
const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const codigoEquipo = () => Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => letras[b % letras.length]).join('');

/** Nueva cuenta local con número propio del equipo: SC-K7Q-0003. */
export function nuevaCuenta(cola, nombre, usuario) {
  const equipo = cola.equipo || codigoEquipo();
  const seq = (cola.seq || 0) + 1;
  const cuenta = {
    id: crypto.randomUUID(), numero_local: `SC-${equipo}-${String(seq).padStart(4, '0')}`,
    nombre: String(nombre || '').replace(/\s+/g, ' ').trim().slice(0, 80), creada_en: new Date().toISOString(),
    hecha_por: usuario || '', items: [], cobrada: false, propina: 0, pago: null, hecha_en: null, error: null,
  };
  return [{ ...cola, equipo, seq, cuentas: [...cola.cuentas, cuenta] }, cuenta];
}

export const importe = (i) => Math.round(i.precio * i.cantidad);
export function totales(c) {
  const subtotal = c.items.reduce((a, i) => a + importe(i), 0);
  return { subtotal, propina: c.propina || 0, total: subtotal + (c.propina || 0) };
}

/** Lo que se manda a bpos_venta_sin_conexion. */
export function paraSubir(c) {
  return {
    id: c.id, numero_local: c.numero_local, nombre: c.nombre, hecha_en: c.hecha_en || c.creada_en, hecha_por: c.hecha_por,
    cobrada: c.cobrada, propina: c.cobrada ? c.propina || 0 : 0, pago: c.cobrada ? c.pago : null,
    items: c.items.map((i) => ({ producto_id: i.producto_id, nombre: i.nombre, precio: i.precio, cantidad: i.cantidad })),
  };
}

/** La cuenta local con la forma de una cuenta del servidor, para imprimirla con el mismo ticket. */
export function comoCuenta(c, productos = []) {
  const t = totales(c);
  const imp = new Map(productos.map((p) => [p.id, p]));
  return {
    id: c.id, nombre: c.nombre || 'Venta sin conexión', numero: null, numero_local: c.numero_local,
    items: c.items.map((i, k) => ({
      id: `${c.id}-${k}`, nombre: i.nombre, precio: i.precio, cantidad: i.cantidad, importe: importe(i), importe_manual: null,
      impuesto: imp.get(i.producto_id)?.impuesto || 'INC', impuesto_pct: Number(imp.get(i.producto_id)?.impuesto_pct ?? 8),
    })),
    subtotal: t.subtotal, descuento: 0, propina: t.propina, total: t.total,
    pagado: c.cobrada ? t.total : 0, saldo: c.cobrada ? 0 : t.total,
    pagos: c.cobrada && c.pago ? [{ id: `${c.id}-p`, metodo: c.pago.metodo, monto: c.pago.monto, recibido: c.pago.recibido || c.pago.monto,
      cambio: Math.max(0, (c.pago.recibido || c.pago.monto) - c.pago.monto), referencia: c.pago.referencia || null }] : [],
    cerrada_en: c.hecha_en, abierta_por: c.hecha_por, cerrada_por: c.hecha_por, cliente_nombre: c.nombre, cliente_doc: null,
    sin_conexion: true,
  };
}

/**
 * Sube las cuentas pendientes, primero las cobradas. Se detiene si se cae la conexión otra vez.
 * subir(p) llama al servidor. Devuelve { subidas, errores, sinConexion, espera }.
 */
export async function subirCola(subir) {
  let cola = leerCola();
  const orden = [...cola.cuentas].filter((c) => c.items.length > 0).sort((a, b) => Number(b.cobrada) - Number(a.cobrada) || a.creada_en.localeCompare(b.creada_en));
  let subidas = 0;
  let errores = 0;
  for (const c of orden) {
    try {
      await subir(paraSubir(c));
      cola = leerCola();
      guardarCola({ ...cola, cuentas: cola.cuentas.filter((x) => x.id !== c.id) });
      subidas += 1;
    } catch (e) {
      if (esSinConexion(e)) return { subidas, errores, sinConexion: true };
      // Caja cerrada o sesión vencida: se espera (se reintenta al abrir la caja o volver a ingresar).
      if (/Abre la caja|sesión del POS/.test(e.message)) return { subidas, errores, sinConexion: false, espera: e.message };
      cola = leerCola();
      guardarCola({ ...cola, cuentas: cola.cuentas.map((x) => (x.id === c.id ? { ...x, error: e.message } : x)) });
      errores += 1;
    }
  }
  // Cuentas vacías (abiertas sin productos) no se suben: se quitan.
  cola = leerCola();
  const vacias = cola.cuentas.filter((c) => c.items.length === 0 && !c.cobrada);
  if (vacias.length) guardarCola({ ...cola, cuentas: cola.cuentas.filter((c) => !vacias.includes(c)) });
  return { subidas, errores, sinConexion: false };
}
