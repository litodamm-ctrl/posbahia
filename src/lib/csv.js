// Lectura y escritura de CSV sencilla (coma o punto y coma, comillas dobles).
export function leerCsv(texto) {
  const t = texto.replace(/^﻿/, '');
  const primera = t.split(/\r?\n/, 1)[0] || '';
  const sep = (primera.match(/;/g) || []).length > (primera.match(/,/g) || []).length ? ';'
    : (primera.match(/\t/g) || []).length > (primera.match(/,/g) || []).length ? '\t' : ',';
  const filas = [];
  let fila = [], campo = '', comillas = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (comillas) {
      if (ch === '"' && t[i + 1] === '"') { campo += '"'; i++; }
      else if (ch === '"') comillas = false;
      else campo += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) { fila.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      fila.push(campo); campo = '';
      if (fila.some((c) => c.trim() !== '')) filas.push(fila);
      fila = [];
    } else campo += ch;
  }
  fila.push(campo);
  if (fila.some((c) => c.trim() !== '')) filas.push(fila);
  return filas;
}

const quitarTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s) => quitarTildes(String(s).toLowerCase()).replace(/[^a-z0-9%]+/g, ' ').trim();

const ALIAS = {
  codigo: ['codigo', 'cod', 'code', 'referencia', 'ref', 'sku', 'codigo producto', 'codigo del producto'],
  nombre: ['nombre', 'producto', 'descripcion', 'nombre producto', 'nombre del producto', 'item', 'name'],
  categoria: ['categoria', 'grupo', 'linea', 'grupo de inventario', 'familia', 'category'],
  area: ['area'],
  precio: ['precio', 'precio venta', 'precio de venta', 'valor', 'precio 1', 'precio1', 'pvp', 'price', 'precio de venta 1'],
  impuesto: ['impuesto', 'tipo impuesto', 'tipo de impuesto'],
  impuesto_pct: ['%', 'porcentaje', 'tarifa', 'iva %', 'impuesto %', '% impuesto', 'tarifa impuesto', 'iva'],
  stock: ['stock', 'existencia', 'existencias', 'cantidad', 'saldo', 'inventario', 'saldo cantidades'],
};

/** Detecta qué columna es cada campo. Devuelve { campo: índice }. */
export function mapearEncabezados(encabezados) {
  const n = encabezados.map(norm);
  const mapa = {};
  for (const [campo, alias] of Object.entries(ALIAS)) {
    let i = n.findIndex((h) => alias.includes(h));
    if (i < 0) i = n.findIndex((h) => alias.some((a) => a.length > 3 && h.startsWith(a)));
    if (i >= 0 && !Object.values(mapa).includes(i)) mapa[campo] = i;
  }
  return mapa;
}

export function escribirCsv(filas, columnas) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [columnas.map((c) => esc(c.titulo)).join(';'),
    ...filas.map((f) => columnas.map((c) => esc(typeof c.valor === 'function' ? c.valor(f) : f[c.valor])).join(';'))].join('\r\n');
}

export function descargar(nombre, contenido, tipo = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  const a = document.createElement('a');
  a.href = url; a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
