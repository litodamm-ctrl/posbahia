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
/** Una cuenta del servidor como queda guardada en el equipo: lo necesario para mostrarla, cobrarla e imprimirla. */
export const copiaCuenta = (c) => ({
  id: c.id, numero: c.numero ?? null, nombre: c.nombre, abierta_en: c.abierta_en, abierta_por: c.abierta_por ?? null,
  cliente_nombre: c.cliente_nombre ?? null, cliente_doc: c.cliente_doc ?? null, fe_solicitada: Boolean(c.fe_solicitada),
  descuento: c.descuento || 0, descuento_motivo: c.descuento_motivo ?? null, propina: c.propina || 0,
  subtotal: c.subtotal || 0, total: c.total || 0, pagado: c.pagado || 0, saldo: c.saldo || 0,
  items: (c.items || []).map((i) => ({
    id: i.id, producto_id: i.producto_id ?? null, nombre: i.nombre, precio: i.precio, cantidad: i.cantidad, importe: i.importe,
    importe_manual: i.importe_manual ?? null, impuesto: i.impuesto, impuesto_pct: i.impuesto_pct, nota: i.nota ?? null,
  })),
  pagos: (c.pagos || []).map((x) => ({ id: x.id, metodo: x.metodo, monto: x.monto, recibido: x.recibido, cambio: x.cambio, referencia: x.referencia ?? null })),
});

/** Del estado se guarda lo que sirve sin conexión: quién soy, la caja y las pre-cuentas abiertas con sus productos. */
export const guardarEstado = (e) => e && escribir(CLAVE_ESTADO, {
  yo: e.yo, turno: e.turno, mi_turno: e.mi_turno, turnos_abiertos: e.turnos_abiertos,
  cuentas: (e.cuentas || []).map(copiaCuenta),
  guardado_en: new Date().toISOString(),
});
export const leerEstado = () => leer(CLAVE_ESTADO);

// ---------------------------- Cola de ventas ----------------------------
// Cada entrada es una cuenta hecha sin conexión: nueva (cuenta_id null) o una pre-cuenta que ya estaba
// abierta (cuenta_id + base: cómo estaba). items = solo lo agregado sin conexión.
export function leerCola() {
  const c = leer(CLAVE_COLA);
  return c && Array.isArray(c.cuentas) ? c : { equipo: null, seq: 0, cuentas: [] };
}
export function guardarCola(cola) {
  if (!escribir(CLAVE_COLA, cola)) throw new Error('Este equipo no deja guardar más datos: sube las ventas apenas vuelva la conexión.');
}
const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const codigoEquipo = () => Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => letras[b % letras.length]).join('');

/** Nueva entrada con número propio del equipo (SC-K7Q-0003). Con base: una pre-cuenta que ya estaba abierta. */
export function nuevaCuenta(cola, nombre, usuario, base = null) {
  const equipo = cola.equipo || codigoEquipo();
  const seq = (cola.seq || 0) + 1;
  const cuenta = {
    id: crypto.randomUUID(), numero_local: `SC-${equipo}-${String(seq).padStart(4, '0')}`,
    nombre: base ? base.nombre : String(nombre || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    cuenta_id: base?.id || null, base: base ? copiaCuenta(base) : null,
    creada_en: new Date().toISOString(), hecha_por: usuario || '', items: [], cobrada: false,
    propina: base ? null : 0, pagos: null, hecha_en: null, error: null, conflicto: false, aparte: false,
  };
  return [{ ...cola, equipo, seq, cuentas: [...cola.cuentas, cuenta] }, cuenta];
}

export const importe = (i) => Math.round(i.precio * i.cantidad);
export const pagosDe = (c) => c.pagos || (c.pago ? [c.pago] : []);
/**
 * Totales como los calcula el servidor: lo que ya tenía la pre-cuenta (base) más lo agregado sin conexión.
 * porCobrar = lo que faltaba pagar antes del cobro sin conexión.
 */
export function totales(c) {
  const b = c.base;
  const nuevos = c.items.reduce((a, i) => a + importe(i), 0);
  const subtotal = (b?.subtotal || 0) + nuevos;
  const descuento = Math.min(b?.descuento || 0, subtotal);
  const propina = c.propina ?? (b?.propina || 0);
  const total = subtotal - descuento + propina;
  const antes = b?.pagado || 0;
  const cobrado = c.cobrada ? pagosDe(c).reduce((a, x) => a + Number(x.monto || 0), 0) : 0;
  return { subtotal, nuevos, descuento, descuento_motivo: b?.descuento_motivo || null, propina, total,
    pagado: antes + cobrado, porCobrar: total - antes, saldo: total - antes - cobrado, cobrado };
}

/** Lo que se manda a bpos_venta_sin_conexion. */
export function paraSubir(c) {
  const t = totales(c);
  const comun = { id: c.id, numero_local: c.numero_local, nombre: c.nombre, hecha_en: c.hecha_en || c.creada_en, hecha_por: c.hecha_por };
  if (c.aparte) {
    // La pre-cuenta se cerró en otro equipo: lo cobrado aquí queda como una venta aparte de una sola línea
    // (sin descontar inventario otra vez).
    const prop = t.propina > 0 && t.propina <= t.cobrado - t.propina ? t.propina : 0;
    return { ...comun, cobrada: true, aparte: true, propina: prop, pagos: pagosDe(c), ...feDe(c),
      items: [{ producto_id: null, nombre: `Cobro sin conexión de «${c.nombre}» ${c.numero_local}`.slice(0, 120), precio: t.cobrado - prop, cantidad: 1 }] };
  }
  return {
    ...comun, cuenta_id: c.cuenta_id || null, cobrada: c.cobrada,
    propina: c.cobrada ? (c.cuenta_id ? c.propina ?? null : c.propina || 0) : null,
    pagos: c.cobrada ? pagosDe(c) : null,
    ...feDe(c),
    items: c.items.map((i) => ({ producto_id: i.producto_id, nombre: i.nombre, precio: i.precio, cantidad: i.cantidad })),
  };
}

/**
 * Factura electrónica de lo cobrado sin conexión: apagada por defecto, siempre con datáfono (eso lo decide el
 * servidor al cerrar) y prendida a mano si el cliente la pidió. null = como estaba la pre-cuenta.
 */
function feDe(c) {
  if (!c.cobrada) return {};
  const k = c.cliente || {};
  return {
    fe: typeof c.fe === 'boolean' ? c.fe : null,
    cliente_nombre: k.nombre?.trim() || null, cliente_doc: k.documento?.trim() || null, cliente_email: k.email?.trim() || null,
  };
}

/** La cuenta con la forma de una cuenta del servidor, para imprimirla con el mismo ticket. */
export function comoCuenta(c, productos = [], feActiva = false) {
  const t = totales(c);
  const b = c.base;
  const imp = new Map(productos.map((p) => [p.id, p]));
  const nuevos = c.items.map((i, k) => ({
    id: `${c.id}-${k}`, nombre: i.nombre, precio: i.precio, cantidad: i.cantidad, importe: importe(i), importe_manual: null,
    impuesto: imp.get(i.producto_id)?.impuesto || 'INC', impuesto_pct: Number(imp.get(i.producto_id)?.impuesto_pct ?? 8),
  }));
  const pagosNuevos = c.cobrada ? pagosDe(c).map((x, k) => {
    const recibido = x.metodo === 'efectivo' ? Math.max(Number(x.recibido || 0), x.monto) : x.monto;
    return { id: `${c.id}-p${k}`, metodo: x.metodo, monto: x.monto, recibido, cambio: recibido - x.monto, referencia: x.referencia || null };
  }) : [];
  return {
    id: c.id, nombre: c.nombre || 'Venta sin conexión', numero: null, numero_local: c.numero_local,
    items: [...(b?.items || []), ...nuevos], pagos: [...(b?.pagos || []), ...pagosNuevos],
    subtotal: t.subtotal, descuento: t.descuento, descuento_motivo: t.descuento_motivo, propina: t.propina, total: t.total,
    pagado: t.pagado, saldo: t.saldo,
    cerrada_en: c.cobrada ? c.hecha_en : null, abierta_en: b?.abierta_en || c.creada_en, abierta_por: b?.abierta_por || c.hecha_por,
    cerrada_por: c.hecha_por, cliente_nombre: c.cliente?.nombre || b?.cliente_nombre || c.nombre,
    cliente_doc: c.cliente?.documento || b?.cliente_doc || null,
    sin_conexion: true, fe_sin_conexion: Boolean(feActiva && c.cobrada && (c.fe || pagosDe(c).some((x) => x.metodo === 'tarjeta'))),
  };
}

/**
 * Sube las cuentas pendientes, primero las cobradas. Se detiene si se cae la conexión otra vez.
 * subir(p) llama al servidor. Devuelve { subidas, errores, conflictos, abiertas, facturar, sinConexion, espera };
 * facturar: cuentas que quedaron con factura electrónica pendiente (se envían al proveedor después).
 */
export async function subirCola(subir) {
  let cola = leerCola();
  const orden = [...cola.cuentas]
    .filter((c) => (c.cobrada || c.items.length > 0) && (!c.conflicto || c.aparte))
    .sort((a, b) => Number(b.cobrada) - Number(a.cobrada) || a.creada_en.localeCompare(b.creada_en));
  let subidas = 0;
  let errores = 0;
  let conflictos = 0;
  const abiertas = [];
  const facturar = [];
  for (const c of orden) {
    try {
      const r = await subir(paraSubir(c));
      if (r?.quedo_abierta) abiertas.push({ nombre: r.cuenta?.nombre || c.nombre, saldo: r.cuenta?.saldo || 0 });
      if (r?.cuenta?.fe_estado === 'pendiente' && !facturar.includes(r.cuenta.id)) facturar.push(r.cuenta.id);
      cola = leerCola();
      guardarCola({ ...cola, cuentas: cola.cuentas.filter((x) => x.id !== c.id) });
      subidas += 1;
    } catch (e) {
      if (esSinConexion(e)) return { subidas, errores, conflictos, abiertas, facturar, sinConexion: true };
      // Caja cerrada o sesión vencida: se espera (se reintenta al abrir la caja o volver a ingresar).
      if (/Abre la caja|sesión del POS/.test(e.message)) return { subidas, errores, conflictos, abiertas, facturar, sinConexion: false, espera: e.message };
      const conflicto = /^Conflicto:/.test(e.message);
      cola = leerCola();
      guardarCola({ ...cola, cuentas: cola.cuentas.map((x) => (x.id === c.id
        ? { ...x, error: e.message.replace(/^Conflicto:\s*/, ''), conflicto, aparte: false } : x)) });
      if (conflicto) conflictos += 1; else errores += 1;
    }
  }
  // Entradas sin nada que subir (abiertas sin productos nuevos y sin cobrar) se quitan.
  cola = leerCola();
  const vacias = cola.cuentas.filter((c) => c.items.length === 0 && !c.cobrada);
  if (vacias.length) guardarCola({ ...cola, cuentas: cola.cuentas.filter((c) => !vacias.includes(c)) });
  return { subidas, errores, conflictos, abiertas, facturar, sinConexion: false };
}
