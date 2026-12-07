// Lectura de los reportes de Siigo Nube para pasar a la app lo registrado allá:
// libro auxiliar (ventas con impuestos y propinas, compras, gastos y nómina), cuentas por pagar,
// listado de compras, productos, saldos de inventario y terceros.
// Todo se calcula en el navegador; el servidor solo guarda (bpos_siigo_*).

const quitarTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s) => quitarTildes(String(s ?? '').toLowerCase()).replace(/[^a-z0-9%]+/g, ' ').trim();
const limpio = (s) => String(s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const TIPOS = { pago: 'Pago de nómina', seguridad_social: 'Seguridad social (PILA)', prestaciones: 'Prestaciones' };
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Número de una celda de Siigo: 12000, «12.000», «$ 1.234,56». */
function numero(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  let s = limpio(v).replace(/[$\s]/g, '');
  if (!s || s === '-') return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}
/** «30-11-2026», «30/11/2026», «2026-11-30» o serie de Excel → 2026-11-30. */
export function fechaNube(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
  }
  const s = limpio(v);
  let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return null;
}
const doc = (v) => limpio(v).replace(/\.0$/, '');

/* ------------------------------------------------------------------ */
/* Qué reporte es cada archivo                                         */
/* ------------------------------------------------------------------ */
const FIRMAS = {
  ventas_pos: ['nro de comprobante', 'fecha y hora', 'vendedor', 'total'],
  auxiliar: ['codigo cuenta contable', 'comprobante', 'debito', 'credito'],
  cxp: ['documento', 'fecha vencimiento', 'total proveedor'],
  compras: ['tipo de transaccion', 'comprobante', 'factura proveedor', 'valor'],
  productos: ['codigo', 'nombre', 'inventariable', 'precio de venta 1'],
  saldos: ['codigo producto', 'nombre producto', 'total en productos'],
  terceros: ['nombre tercero', 'identificacion', 'tipo de identificacion'],
};
export const NOMBRE_REPORTE = {
  ventas_pos: 'Ventas de Siigo POS', auxiliar: 'Libro auxiliar (contabilidad)', cxp: 'Cuentas por pagar',
  compras: 'Listado de compras y gastos', productos: 'Productos y servicios', saldos: 'Saldos de inventario', terceros: 'Terceros',
};

/** Busca el encabezado de un reporte de Siigo. Devuelve { tipo, hoja, fila, col: { encabezado normalizado: índice } } o null. */
export function detectarReporte(hojas) {
  for (const h of hojas) {
    for (let i = 0; i < Math.min(h.filas.length, 40); i++) {
      const n = (h.filas[i] || []).map(norm);
      for (const [tipo, firma] of Object.entries(FIRMAS)) {
        if (firma.every((c) => n.includes(c))) {
          const col = {};
          n.forEach((c, j) => { if (c && col[c] == null) col[c] = j; });
          return { tipo, hoja: h, fila: i, col };
        }
      }
    }
  }
  return null;
}
const filasDe = (r) => r.hoja.filas.slice(r.fila + 1);
const celda = (r, f, nombre) => (r.col[nombre] == null ? '' : f[r.col[nombre]]);

/* ------------------------------------------------------------------ */
/* Libro auxiliar                                                      */
/* ------------------------------------------------------------------ */
/** Movimientos del «Movimiento auxiliar de tercero por cuenta contable en Excel». */
export function movimientosAuxiliar(rep) {
  const movs = [];
  for (const f of filasDe(rep)) {
    const cuenta = doc(celda(rep, f, 'codigo cuenta contable'));
    const comp = doc(celda(rep, f, 'comprobante')).toUpperCase();
    if (!/^\d{2,12}$/.test(cuenta) || !/^[A-Z0-9]+(-[A-Z0-9]+)*-\d+$/.test(comp)) continue;
    const fecha = fechaNube(celda(rep, f, 'fecha elaboracion'));
    if (!fecha) continue;
    movs.push({
      nit: doc(celda(rep, f, 'identificacion')), nombre: limpio(celda(rep, f, 'nombre tercero')),
      cuenta, cuentaNombre: limpio(celda(rep, f, 'cuenta contable')), doc: comp, fecha,
      deb: numero(celda(rep, f, 'debito')), cred: numero(celda(rep, f, 'credito')),
    });
  }
  return movs;
}

const empieza = (c, ...ps) => ps.some((p) => c.startsWith(p));
const prefijoDoc = (d) => d.replace(/-\d+$/, '');
const esVenta = (d) => /^(FV|NC|ND)/.test(d);
const CONSUMIDOR_FINAL = /^(2{6,}|1|11111|0)$/;

/** Cuenta de gasto/costo → categoría de la app (y si es nómina, de qué tipo). null = no es un gasto (se omite). */
export function categoriaCuenta(cuenta, nombre = '') {
  const n = norm(nombre);
  if (/depreciaci|amortizaci|provision/.test(n)) return null;
  if (empieza(cuenta, '530535', '5395', '5313', '5315')) return null; // descuentos de ventas, ajustes al peso, extraordinarios
  if (empieza(cuenta, '510568', '510569', '510570', '510572', '510575', '510578', '520568', '520569', '520570', '520572', '520575', '520578', '7215')) {
    return { categoria: 'nomina', tipo: 'seguridad_social' };
  }
  if (empieza(cuenta, '510530', '510533', '510536', '510539', '520530', '520533', '520536', '520539')) return { categoria: 'nomina', tipo: 'prestaciones' };
  if (empieza(cuenta, '510503', '510506', '510512', '510515', '510518', '510527', '520503', '520506', '520512', '520515', '520518', '520527', '7205')) {
    return { categoria: 'nomina', tipo: 'pago' };
  }
  if (empieza(cuenta, '6180') && /clase|profesor|entren/.test(n)) return { categoria: 'nomina', tipo: 'pago', cargo: 'Profesor de pádel' };
  if (/publicidad|propaganda/.test(n)) return { categoria: 'publicidad' };
  if (empieza(cuenta, '5120', '5220')) return { categoria: 'arriendo' };
  if (empieza(cuenta, '513525', '513530', '513535', '513540', '513555', '523525', '523530', '523535', '523540', '523555')) return { categoria: 'servicios' };
  if (empieza(cuenta, '5145', '5150', '5245', '5250', '513505', '523505')) return { categoria: 'mantenimiento' };
  if (empieza(cuenta, '5115', '5215', '5140', '5240', '530505', '54')) return { categoria: 'impuestos' };
  if (empieza(cuenta, '5', '6', '7')) return { categoria: 'otros' };
  return null;
}
/** Cuentas que son compra de mercancía, materiales o activos (van a Compras, no a Gastos). */
const esCompra = (c) => empieza(c, '1435', '6135', '6136', '7105', '15', '16', '17');

/**
 * Arma lo que se importa desde el libro auxiliar.
 * opciones: { cxp: [{ nit, documento, vence, total }], facturas: { 'FC-1-505': 'FC6068-505' } }
 * Devuelve { ventas, contable, compras, gastos, pendientes, resumen }.
 */
export function procesarAuxiliar(movs, { cxp = [], facturas = {} } = {}) {
  const porDoc = new Map();
  for (const m of movs) {
    if (!porDoc.has(m.doc)) porDoc.set(m.doc, []);
    porDoc.get(m.doc).push(m);
  }
  const contable = [];
  const ventas = [];
  const partes = []; // { doc, fecha, nit, nombre, tipo: 'compra'|'gasto', cuenta, cuentaNombre, valor, cat }
  const pagable = new Map(); // doc|nit → lo que quedó a deber al proveedor en ese documento (2205)

  for (const [d, ms] of porDoc) {
    const fecha = ms[0].fecha;
    if (esVenta(d)) {
      const suma = (pred) => ms.filter((m) => pred(m.cuenta)).reduce((a, m) => a + m.deb - m.cred, 0);
      const productos = -suma((c) => empieza(c, '4135', '417501'));
      const servicios = -suma((c) => empieza(c, '41') && !empieza(c, '4135', '417501'));
      const inc = -suma((c) => empieza(c, '2495'));
      const iva = -suma((c) => empieza(c, '2408'));
      const propina = -suma((c) => empieza(c, '2815'));
      const descuentos = suma((c) => empieza(c, '530535'));
      const total = productos + servicios + inc + iva + propina - descuentos;
      if (Math.abs(total) < 0.005 && !productos && !servicios) continue;
      const efectivo = suma((c) => empieza(c, '1105'));
      const credito = suma((c) => empieza(c, '1305'));
      const cliente = ms.find((m) => m.nit && !CONSUMIDOR_FINAL.test(m.nit)) || ms[0];
      contable.push({ comprobante: d, fecha, base_productos: r2(productos), base_servicios: r2(servicios), inc: r2(inc), iva: r2(iva),
        propina: r2(propina), descuentos: r2(descuentos) });
      const nc = d.startsWith('NC');
      ventas.push({
        comprobante: d, turno: null, fecha: `${fecha}T12:00:00-05:00`,
        tipo: nc ? 'Nota crédito' : d.startsWith('FV-1') ? 'Factura electrónica (Siigo Nube)' : 'Factura de venta',
        estado: 'Aprobado', cliente_doc: cliente.nit || null, cliente_nombre: cliente.nombre || null, vendedor: null, caja: 'Siigo Nube',
        efectivo: r2(efectivo), tarjetas: 0, pagos_linea: 0, otros: r2(total - efectivo - credito), credito: r2(credito), devoluciones: 0, total: r2(total),
      });
      continue;
    }
    // Ajustes de inventario (contra aprovechamientos) y traslados del inventario al costo no son compras ni gastos.
    if (d.startsWith('A-') || ms.some((m) => empieza(m.cuenta, '4295') && m.cred > 0)) continue;
    const salidaInventario = ms.filter((m) => empieza(m.cuenta, '1435')).reduce((a, m) => a + m.deb - m.cred, 0) < 0;
    for (const m of ms) {
      if (empieza(m.cuenta, '2205') && m.cred - m.deb !== 0) {
        const k = `${d}|${m.nit}`;
        pagable.set(k, (pagable.get(k) || 0) + m.cred - m.deb);
      }
    }
    const grupos = new Map();
    for (const m of ms) {
      const neto = m.deb - m.cred;
      if (!neto) continue;
      let tipo = null, cat = null;
      if (esCompra(m.cuenta)) {
        if (salidaInventario && empieza(m.cuenta, '1435', '6135', '6136')) continue;
        tipo = 'compra';
      } else {
        cat = categoriaCuenta(m.cuenta, m.cuentaNombre);
        if (!cat) continue;
        tipo = 'gasto';
      }
      const k = `${tipo}|${m.cuenta}|${m.nit}`;
      const g = grupos.get(k) || { doc: d, fecha, nit: m.nit, nombre: m.nombre, tipo, cuenta: m.cuenta, cuentaNombre: m.cuentaNombre, valor: 0, cat };
      g.valor += neto;
      grupos.set(k, g);
    }
    const lista = [...grupos.values()].filter((g) => g.valor > 0.5);
    if (!lista.length) continue;
    // El IVA descontable se reparte entre las partes del documento (es plata que se pagó).
    const iva = ms.filter((m) => empieza(m.cuenta, '2408')).reduce((a, m) => a + m.deb - m.cred, 0);
    const base = lista.reduce((a, g) => a + g.valor, 0);
    for (const g of lista) {
      g.iva = iva > 0 ? (iva * g.valor) / base : 0;
      partes.push(g);
    }
  }

  // Proveedor de cada documento con compras: el que quedó con saldo en 2205; si no, el de las líneas.
  const acreedor = new Map();
  for (const [k, v] of pagable) {
    const [d, nit] = k.split('|');
    if (v > 0 && (!acreedor.has(d) || v > acreedor.get(d).v)) acreedor.set(d, { nit, v });
  }

  // Cuentas por pagar de Siigo: por proveedor se netean facturas y saldos a favor (anticipos sin cruzar).
  // Lo que queda por pagar se asigna a sus documentos más recientes (lo más viejo se da por pagado).
  const netoProv = new Map();
  const venceProv = new Map();
  for (const c of cxp) {
    netoProv.set(c.nit, (netoProv.get(c.nit) || 0) + c.total);
    if (c.total > 0 && c.vence && (!venceProv.has(c.nit) || c.vence > venceProv.get(c.nit))) venceProv.set(c.nit, c.vence);
  }
  const pendientes = new Map(); // doc|nit → { vence }
  const sinAsignar = [];
  for (const [nit, neto] of netoProv) {
    if (neto <= 1 || CONSUMIDOR_FINAL.test(nit)) continue;
    const docsProv = [...pagable].filter(([k, v]) => v > 0 && k.endsWith(`|${nit}`))
      .map(([k, v]) => ({ k, v, fecha: porDoc.get(k.split('|')[0])[0].fecha }))
      .filter((x) => partes.some((p) => `${p.doc}|${acreedor.get(p.doc)?.nit ?? p.nit}` === x.k))
      .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
    let resta = neto;
    for (const x of docsProv) {
      if (resta <= 1) break;
      if (x.v <= resta + 1000 || resta >= x.v / 2) {
        pendientes.set(x.k, { vence: venceProv.get(nit) || null });
        resta -= x.v;
      } else break;
    }
    if (resta > 1000) {
      const nombre = movs.find((m) => m.nit === nit)?.nombre || cxp.find((c) => c.nit === nit)?.proveedor || nit;
      sinAsignar.push({ nit, nombre, valor: Math.round(resta) });
    }
  }

  // Compras: una por documento y proveedor. Si el documento quedó por pagar, sus gastos también van como compra
  // a crédito (para pagarla desde la app), con un renglón por concepto.
  const compras = new Map();
  const gastos = [];
  for (const p of partes) {
    const prov = acreedor.get(p.doc)?.nit ?? p.nit;
    const kPend = `${p.doc}|${prov}`;
    const pend = pendientes.get(kPend);
    const valor = Math.round(p.valor + p.iva);
    if (valor <= 0) continue;
    if (p.tipo === 'compra' || pend) {
      const nombreProv = movs.find((m) => m.doc === p.doc && m.nit === prov)?.nombre || p.nombre;
      const c = compras.get(kPend) || {
        ref: `${p.doc}|${prov}`, fecha: p.fecha, proveedor: nombreProv || 'Proveedor', proveedor_nit: prov || null,
        factura: facturas[p.doc] || p.doc, impuestos: 0, total: 0, pagada: !pend, vence: pend?.vence || null, inversion: true, items: [],
      };
      // Inversión: todo lo de la factura es activo (propiedad, planta y equipo, intangibles, diferidos).
      if (!(p.tipo === 'compra' && empieza(p.cuenta, '15', '16', '17'))) c.inversion = false;
      c.total += valor;
      c.impuestos += Math.round(p.iva);
      const desc = p.tipo === 'compra' ? p.cuentaNombre : `${p.cuentaNombre} (gasto)`;
      c.items.push({ descripcion: desc, cantidad: 1, costo_unit: valor, total: valor });
      compras.set(kPend, c);
    } else {
      const [y, mm] = p.fecha.split('-');
      const nomina = p.cat.categoria === 'nomina';
      const terceroEsEntidad = p.cat.tipo === 'seguridad_social';
      const periodo = `${MESES[Number(mm) - 1]} ${y}`;
      const empleado = terceroEsEntidad ? null : p.nombre || null;
      gastos.push({
        ref: `${p.doc}|${p.cuenta}|${p.nit}`, fecha: p.fecha, categoria: p.cat.categoria,
        descripcion: nomina ? `${TIPOS[p.cat.tipo]} ${periodo}${empleado ? ` · ${empleado}` : ''} (${p.cuentaNombre})` : p.cuentaNombre,
        beneficiario: p.nombre || null, valor,
        detalle: nomina ? {
          tipo: p.cat.tipo, empleado, documento: empleado ? p.nit || null : null,
          cargo: p.cat.cargo || null, periodo, concepto: p.cuentaNombre, origen: 'Siigo Nube',
        } : null,
      });
    }
  }
  const listaCompras = [...compras.values()].map((c) => ({ ...c, impuestos: Math.min(c.impuestos, c.total) }));

  const porCategoria = {};
  for (const g of gastos) porCategoria[g.categoria] = (porCategoria[g.categoria] || 0) + g.valor;
  const resumen = {
    desde: movs.reduce((a, m) => (!a || m.fecha < a ? m.fecha : a), null),
    hasta: movs.reduce((a, m) => (!a || m.fecha > a ? m.fecha : a), null),
    ventas: ventas.length,
    ventas_nube: ventas.filter((v) => !/^FV-(4|2)-/.test(v.comprobante)).length,
    total_ventas_nube: r2(ventas.filter((v) => !/^FV-(4|2)-/.test(v.comprobante)).reduce((a, v) => a + v.total, 0)),
    inc: r2(contable.reduce((a, c) => a + c.inc, 0)), iva: r2(contable.reduce((a, c) => a + c.iva, 0)),
    propinas: r2(contable.reduce((a, c) => a + c.propina, 0)),
    compras: listaCompras.length, total_compras: listaCompras.reduce((a, c) => a + c.total, 0),
    inversiones: listaCompras.filter((c) => c.inversion).length, total_inversiones: listaCompras.filter((c) => c.inversion).reduce((a, c) => a + c.total, 0),
    por_pagar: listaCompras.filter((c) => !c.pagada).length, total_por_pagar: listaCompras.filter((c) => !c.pagada).reduce((a, c) => a + c.total, 0),
    gastos: gastos.length, total_gastos: gastos.reduce((a, g) => a + g.valor, 0), por_categoria: porCategoria,
    sin_asignar: sinAsignar.sort((a, b) => b.valor - a.valor),
  };
  return { ventas, contable, compras: listaCompras, gastos, resumen };
}

/** Cuentas por pagar detallada por documento → [{ nit, proveedor, documento, vence, total }]. */
export function leerCxp(rep) {
  const out = [];
  for (const f of filasDe(rep)) {
    const documento = doc(celda(rep, f, 'documento'));
    const nit = doc(celda(rep, f, 'identificacion'));
    if (!documento || !nit) continue;
    out.push({ nit, proveedor: limpio(celda(rep, f, 'proveedor')), documento, vence: fechaNube(celda(rep, f, 'fecha vencimiento')),
      total: numero(celda(rep, f, 'total proveedor')) });
  }
  return out;
}
/** Listado de compras y gastos → { 'FC-1-505': 'FC6068-505' } (número de la factura del proveedor). */
export function leerFacturasCompra(rep) {
  const out = {};
  for (const f of filasDe(rep)) {
    const comp = doc(celda(rep, f, 'comprobante')).toUpperCase();
    const fac = doc(celda(rep, f, 'factura proveedor'));
    if (comp && fac) out[comp] = fac;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Productos                                                           */
/* ------------------------------------------------------------------ */
const REGLAS_CATEGORIA = [
  [/camiseta/, 'Pro shop', 'tienda'],
  [/cancha|clase|academia|clinica|membresia|penalizacion|torneo|evento|cumple|vacacional|alquiler pala/, 'Canchas y clases', 'canchas'],
  [/^(f|g3)\d|bolas|grip|toalla|forz|camiseta|palas$|pegante|bolso|munequera|esqueleto|bono regalo|vestido|falda|top|leg|medias|visera|short|malla|chaqueta|balaca|set largo|dri fit|oversize|enterizo|camisilla/, 'Pro shop', 'tienda'],
  [/cerveza|corona|coronita|stella|club colombia|costenita|cubetazo|heineken|michelob|michelada/, 'Cervezas', 'bar'],
  [/buchanan|aguardiente|coctel|champana|^margaritas$/, 'Cócteles', 'bar'],
  [/tinto|capuchino|cafe|chocolate caliente|milo caliente|milo frio/, 'Café', 'cafeteria'],
  [/coca|agua|kola|bretana|quatro|gatorade|gatorlit|red bull|soda|hatsu|h2o|electrolit|jugo|pony|hidratao|speed|schweppes|proteina|^milo$|te hatsu/, 'Bebidas', 'bar'],
  [/hielo|generico|servicio|publicidad/, 'Varios', 'otros'],
];
/** Categoría y área de la app para un producto de Siigo. */
export function categoriaProducto(codigo, nombre, tipo) {
  const n = norm(nombre);
  const c = norm(codigo);
  for (const [re, cat, area] of REGLAS_CATEGORIA) {
    if (re.test(n) || (cat === 'Pro shop' && re.test(c))) return { categoria: cat, area };
  }
  return norm(tipo) === 'servicio' ? { categoria: 'Varios', area: 'otros' } : { categoria: 'Comida', area: 'cafeteria' };
}

/** Listado de productos / servicios (+ saldos de inventario) → filas para bpos_importar_productos. */
export function leerProductos(rep, saldosRep) {
  const saldos = {};
  if (saldosRep) {
    for (const f of filasDe(saldosRep)) {
      const cod = doc(celda(saldosRep, f, 'codigo producto'));
      const q = numero(celda(saldosRep, f, 'total en productos'));
      if (cod && !/^total/i.test(cod)) saldos[cod.toUpperCase()] = q;
    }
  }
  const out = [];
  for (const f of filasDe(rep)) {
    const codigo = doc(celda(rep, f, 'codigo'));
    const nombre = limpio(celda(rep, f, 'nombre'));
    const tipo = limpio(celda(rep, f, 'tipo'));
    if (!codigo || !nombre || /^procesado/i.test(codigo)) continue;
    if (/gen[eé]rico|servicios profesionales/i.test(nombre)) continue;
    if (norm(celda(rep, f, 'estado')) === 'inactivo') continue;
    const impSiigo = norm(celda(rep, f, 'impuesto cargo'));
    const impuesto = /consumo/.test(impSiigo) ? { impuesto: 'INC', impuesto_pct: 8 }
      : /iva 19/.test(impSiigo) ? { impuesto: 'IVA', impuesto_pct: 19 }
      : /iva 5/.test(impSiigo) ? { impuesto: 'IVA', impuesto_pct: 5 } : { impuesto: 'EXENTO', impuesto_pct: 0 };
    const { categoria, area } = categoriaProducto(codigo, nombre, tipo);
    const inventariable = norm(tipo) === 'producto' && norm(celda(rep, f, 'inventariable')) === 'si';
    const saldo = saldos[codigo.toUpperCase()];
    out.push({
      codigo, codigo_siigo: codigo, nombre, categoria, area, precio: Math.max(0, Math.round(numero(celda(rep, f, 'precio de venta 1')))),
      ...impuesto, controla_stock: inventariable, stock: inventariable && saldo > 0 ? String(saldo) : '',
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Terceros → clientes                                                 */
/* ------------------------------------------------------------------ */
/**
 * Terceros de Siigo que son clientes: los que aparecen en ventas o en cartera (1305) del libro auxiliar.
 * Sin libro auxiliar no se sabe quién es cliente: no se toma ninguno.
 */
export function leerClientes(rep, movs) {
  if (!movs?.length) return [];
  const clientes = new Set(movs.filter((m) => esVenta(m.doc) || empieza(m.cuenta, '1305')).map((m) => m.nit));
  const out = [];
  const vistos = new Set();
  for (const f of filasDe(rep)) {
    const nit = doc(celda(rep, f, 'identificacion'));
    const nombre = limpio(celda(rep, f, 'nombre tercero'));
    if (!nit || !nombre || CONSUMIDOR_FINAL.test(nit) || !clientes.has(nit) || vistos.has(nit)) continue;
    if (/consumidor final|cliente ejemplo/i.test(nombre)) continue;
    vistos.add(nit);
    const tel = String(celda(rep, f, 'telefono') ?? '').replace(/\D/g, '');
    out.push({ documento: nit, nombre, telefono: /^3\d{9}$/.test(tel.slice(-10)) && !/^30{9}$/.test(tel.slice(-10)) ? tel.slice(-10) : null });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Todo junto                                                          */
/* ------------------------------------------------------------------ */
/**
 * Recibe las lecturas [{ archivo, rep }] (rep = detectarReporte) y arma el plan de importación.
 * Las ventas de Siigo POS se interpretan aparte (siigo.js).
 */
export function planNube(lecturas) {
  const de = (tipo) => lecturas.find((l) => l.rep?.tipo === tipo)?.rep;
  const aux = de('auxiliar');
  const movs = aux ? movimientosAuxiliar(aux) : [];
  const cxp = de('cxp') ? leerCxp(de('cxp')) : [];
  const facturas = de('compras') ? leerFacturasCompra(de('compras')) : {};
  const contable = aux ? procesarAuxiliar(movs, { cxp, facturas }) : null;
  const productos = de('productos') ? leerProductos(de('productos'), de('saldos')) : [];
  const clientes = de('terceros') ? leerClientes(de('terceros'), movs) : [];
  const avisos = [];
  if (de('cxp') && !aux) avisos.push('Las cuentas por pagar se usan junto con el libro auxiliar: súbelo también.');
  if (de('compras') && !aux) avisos.push('El listado de compras solo trae los encabezados; las compras y gastos salen del libro auxiliar: súbelo también.');
  if (de('saldos') && !de('productos')) avisos.push('Los saldos de inventario se aplican junto con el listado de productos: súbelo también.');
  if (de('terceros') && !aux) avisos.push('Para saber cuáles terceros son clientes hace falta el libro auxiliar.');
  return { movimientos: movs.length, contable, productos, clientes, avisos };
}
