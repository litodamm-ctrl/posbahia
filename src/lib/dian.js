// Listado de «Documentos recibidos» de la DIAN (portal de facturación electrónica → Excel).
// Columnas del portal: Tipo de documento, CUFE/CUDE, Folio, Prefijo, Fecha Emisión, Fecha Recepción, NIT Emisor,
// Nombre Emisor, NIT Receptor, Nombre Receptor, IVA, ICA, IC, INC…, Total, Estado, Grupo (Recibido / Emitido).
import { unzipSync, strFromU8 } from 'fflate';
import { fechaCelda } from './hoja.js';
import { parseNumero } from './format.js';

export const NIT_BAHIA = '902005901';

const quitarTildes = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s) => quitarTildes(String(s ?? '').toLowerCase()).replace(/[^a-z0-9]+/g, ' ').trim();
const limpio = (s) => String(s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const digitos = (s) => String(s ?? '').replace(/\D/g, '');
const valor = (v) => { const n = parseNumero(v); return Number.isFinite(n) ? n : 0; };

// Nombres de columna aceptados (ya normalizados), del más exacto al más general.
const COLUMNAS = {
  tipo: ['tipo de documento', 'tipo documento', 'tipo'],
  cufe: ['cufe cude', 'cufe', 'cude', 'cufe cude cuds'],
  folio: ['folio', 'numero', 'consecutivo'],
  prefijo: ['prefijo'],
  fecha: ['fecha emision', 'fecha de emision', 'fecha'],
  nit: ['nit emisor', 'nit del emisor', 'nit vendedor'],
  nombre: ['nombre emisor', 'razon social emisor', 'nombre del emisor', 'emisor'],
  nitReceptor: ['nit receptor', 'nit del receptor', 'nit adquiriente'],
  iva: ['iva'],
  total: ['total', 'valor total', 'total factura'],
  estado: ['estado'],
  grupo: ['grupo'],
};
export const NOMBRE_COLUMNA = {
  tipo: 'Tipo de documento', cufe: 'CUFE/CUDE', folio: 'Folio', prefijo: 'Prefijo', fecha: 'Fecha emisión', nit: 'NIT emisor',
  nombre: 'Nombre emisor', nitReceptor: 'NIT receptor', iva: 'IVA', total: 'Total', estado: 'Estado', grupo: 'Grupo',
};

/** Tipo de documento de la DIAN → factura, equivalente, nota_credito, nota_debito u otro (nómina, soporte, eventos…). */
export function tipoDian(texto) {
  const t = norm(texto);
  if (!t) return 'factura';
  if (/nomina|soporte|ajuste|application|evento|respuesta|acuse|radian|recibo del bien|aceptacion|reclamo/.test(t)) return 'otro';
  if (/nota (de )?credito|^nc\b/.test(t)) return 'nota_credito';
  if (/nota (de )?debito|^nd\b/.test(t)) return 'nota_debito';
  if (/equivalente|tiquete|tiquet|p o s|\bpos\b|maquina registradora/.test(t)) return 'equivalente';
  if (/factura/.test(t)) return 'factura';
  return 'otro';
}
export const NOMBRE_TIPO = { factura: 'Factura', equivalente: 'Tiquete POS', nota_credito: 'Nota crédito', nota_debito: 'Nota débito' };

function encontrarEncabezado(hojas) {
  for (const h of hojas) {
    for (let i = 0; i < Math.min(h.filas.length, 40); i++) {
      const n = (h.filas[i] || []).map(norm);
      const tieneCufe = n.some((c) => c === 'cufe cude' || c === 'cufe' || c === 'cude' || c.startsWith('cufe'));
      if (!tieneCufe || !n.includes('nit emisor') && !n.some((c) => c.startsWith('nit emisor'))) continue;
      const col = {};
      for (const [campo, nombres] of Object.entries(COLUMNAS)) {
        for (const nombre of nombres) {
          const j = n.indexOf(nombre);
          if (j >= 0) { col[campo] = j; break; }
        }
        if (col[campo] == null && campo === 'cufe') col.cufe = n.findIndex((c) => c.startsWith('cufe'));
        if (col[campo] == null && campo === 'nit') col.nit = n.findIndex((c) => c.startsWith('nit emisor'));
      }
      return { hoja: h, fila: i, col, encabezados: h.filas[i] };
    }
  }
  return null;
}

/**
 * Lee el Excel (o CSV) del portal de la DIAN y devuelve solo los documentos recibidos por Bahía.
 * { docs: [{ cufe, tipo, tipo_texto, prefijo, folio, numero, fecha, nit, nombre, iva, total, estado }], omitidos, columnas, hoja }
 */
export function leerListadoDian(hojas, { nit = NIT_BAHIA } = {}) {
  const enc = encontrarEncabezado(hojas);
  if (!enc) {
    throw new Error('No encontré las columnas del listado de la DIAN (CUFE/CUDE, NIT Emisor…). Descárgalo del portal de facturación '
      + 'electrónica de la DIAN, en documentos recibidos, como Excel.');
  }
  const { hoja, fila, col } = enc;
  const celda = (f, campo) => (col[campo] == null ? '' : f[col[campo]]);
  const propio = digitos(nit);
  const omitidos = { emitidos: 0, otros_tipos: 0, rechazados: 0, repetidos: 0, sin_datos: 0 };
  const vistos = new Set();
  const docs = [];
  for (const f of hoja.filas.slice(fila + 1)) {
    if (!f || f.every((c) => c === '' || c == null)) continue;
    const cufe = limpio(celda(f, 'cufe')).toLowerCase();
    const nitEmisor = digitos(celda(f, 'nit'));
    const grupo = norm(celda(f, 'grupo'));
    const nitReceptor = digitos(celda(f, 'nitReceptor'));
    if (grupo ? !grupo.startsWith('recibid') : (nitReceptor ? !nitReceptor.startsWith(propio) : nitEmisor.startsWith(propio))) {
      omitidos.emitidos += 1; continue;
    }
    const tipoTexto = limpio(celda(f, 'tipo'));
    const tipo = tipoDian(tipoTexto);
    if (tipo === 'otro') { omitidos.otros_tipos += 1; continue; }
    if (/rechaz|anulad/.test(norm(celda(f, 'estado')))) { omitidos.rechazados += 1; continue; }
    const fecha = fechaCelda(typeof celda(f, 'fecha') === 'number' ? celda(f, 'fecha') : limpio(celda(f, 'fecha')).split(' ')[0]);
    if (!/^[0-9a-f]{20,}$/i.test(cufe.replace(/[^0-9a-z]/gi, '')) || !fecha) { omitidos.sin_datos += 1; continue; }
    if (vistos.has(cufe)) { omitidos.repetidos += 1; continue; }
    vistos.add(cufe);
    const prefijo = limpio(celda(f, 'prefijo')).toUpperCase();
    const folio = limpio(celda(f, 'folio')).replace(/\.0+$/, '');
    docs.push({
      cufe, tipo, tipo_texto: tipoTexto || NOMBRE_TIPO[tipo], prefijo, folio,
      numero: `${prefijo}${folio}` || null,
      fecha, nit: nitEmisor, nombre: limpio(celda(f, 'nombre')),
      iva: Math.round(Math.abs(valor(celda(f, 'iva')))), total: Math.round(Math.abs(valor(celda(f, 'total')))),
      estado: limpio(celda(f, 'estado')),
    });
  }
  const columnas = Object.fromEntries(Object.entries(col).filter(([, j]) => j >= 0).map(([k, j]) => [k, limpio(enc.encabezados[j])]));
  return { docs, omitidos, columnas, hoja: hoja.nombre };
}

// Categoría de gasto sugerida por el nombre del proveedor (cuando no hay gastos anteriores suyos).
const REGLAS_CATEGORIA = [
  [/afinia|electricaribe|aguas de cartagena|acuacar|surtigas|gases del caribe|vanti|claro|movistar|tigo|\bune\b|etb|comcel|colombia movil|telefonica|internet|energia|acueducto/, 'servicios'],
  [/inmobiliari|arrend|propiedad horizontal|administracion|conjunto/, 'arriendo'],
  [/meta platforms|facebook|google|publicidad|marketing|impresos|litograf|tipograf|valla|pendon/, 'publicidad'],
  [/camara de comercio|dian|alcaldia|secretaria de hacienda|gobernacion|notaria|superintendencia/, 'impuestos'],
  [/ferreter|sodimac|homecenter|easy|electric|pintur|construc|plomer|mantenimiento|refrigeracion|aire acondicionado|cesped|grama/, 'mantenimiento'],
  [/postobon|gaseosa|coca cola|bavaria|cerveceria|licor|distribuidor|comercializ|alimentos|carnes|panader|olimpica|exito|d1\b|ara\b|makro|ppc|supermercado|kopps|hielo/, 'proveedores'],
];
export function categoriaSugerida(nombre) {
  const n = norm(nombre);
  for (const [re, cat] of REGLAS_CATEGORIA) if (re.test(n)) return cat;
  return 'otros';
}

/** Lo que se manda a bpos_dian_revisar / bpos_dian_registrar. */
export const paraServidor = (d) => ({
  cufe: d.cufe, tipo: d.tipo, numero: d.numero, folio: d.folio, fecha: d.fecha, nit: d.nit, nombre: d.nombre, iva: d.iva, total: d.total,
});

// ---------------------------------------------------------------------
// XML de la factura electrónica (el que llega al correo en un .zip, junto al PDF). Normalmente es un AttachedDocument
// con la factura (Invoice, CreditNote o DebitNote) adentro en CDATA. Se lee con expresiones regulares para que sirva
// igual en el navegador, en Node y en la función de Netlify.
// ---------------------------------------------------------------------
const desescapar = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const entidades = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const RAICES = [['Invoice', null], ['CreditNote', 'nota_credito'], ['DebitNote', 'nota_debito']];
const NS = '(?:[\\w.-]+:)?';

function bloques(xml, nombre) {
  return [...String(xml || '').matchAll(new RegExp(`<${NS}${nombre}(?:\\s[^>]*)?>[\\s\\S]*?</${NS}${nombre}>`, 'g'))].map((m) => m[0]);
}
const bloque = (xml, nombre) => bloques(xml, nombre)[0] || '';
const quitar = (xml, nombre) => xml.replace(new RegExp(`<${NS}${nombre}(?:\\s[^>]*)?>[\\s\\S]*?</${NS}${nombre}>`, 'g'), '');
function etiqueta(xml, nombre) {
  const m = String(xml || '').match(new RegExp(`<${NS}${nombre}(?:\\s[^>]*)?>([^<]*)</${NS}${nombre}>`));
  return m ? limpio(entidades(desescapar(m[1]))) : '';
}
const cifra = (v) => { const n = Number(String(v || '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };

function documentoInterno(texto) {
  const fuentes = [texto];
  if (texto.includes('&lt;')) fuentes.push(desescapar(texto));
  for (const f of fuentes) {
    for (const [raiz, tipo] of RAICES) {
      const m = f.match(new RegExp(`<(${NS})${raiz}[\\s>][\\s\\S]*?</\\1${raiz}>`));
      if (m) return { xml: m[0], tipo };
    }
  }
  return null;
}

const TEXTO_TIPO = { factura: 'Factura electrónica', equivalente: 'Documento equivalente POS', nota_credito: 'Nota crédito', nota_debito: 'Nota débito' };

/**
 * Lee el XML de un documento electrónico. Devuelve null si no es una factura, nota o tiquete POS.
 * { cufe, tipo, tipo_texto, prefijo, folio, numero, fecha, nit, nombre, comercial, nit_receptor, iva, inc, total, lineas }
 */
export function leerXmlDian(texto) {
  const interno = documentoInterno(String(texto || ''));
  if (!interno) return null;
  let x = interno.xml;
  const prefijo = etiqueta(bloque(x, 'UBLExtensions'), 'Prefix').toUpperCase();
  x = quitar(x, 'UBLExtensions');
  const lineasXml = [...bloques(x, 'InvoiceLine'), ...bloques(x, 'CreditNoteLine'), ...bloques(x, 'DebitNoteLine')];
  for (const t of ['InvoiceLine', 'CreditNoteLine', 'DebitNoteLine', 'BillingReference', 'DiscrepancyResponse', 'OrderReference']) x = quitar(x, t);
  const codigo = etiqueta(x, 'InvoiceTypeCode');
  const tipo = interno.tipo || (codigo === '20' ? 'equivalente' : ['05', '95'].includes(codigo) ? 'otro' : 'factura');
  const numero = etiqueta(x, 'ID').toUpperCase();
  const prov = bloque(x, 'AccountingSupplierParty');
  const cli = bloque(x, 'AccountingCustomerParty');
  const nitDe = (b) => digitos(etiqueta(bloque(b, 'PartyTaxScheme'), 'CompanyID') || etiqueta(bloque(b, 'PartyLegalEntity'), 'CompanyID')
    || etiqueta(bloque(b, 'PartyIdentification'), 'ID'));
  const nombre = etiqueta(prov, 'RegistrationName') || etiqueta(bloque(prov, 'PartyName'), 'Name');
  const comercial = etiqueta(bloque(prov, 'PartyName'), 'Name');
  const totales = bloque(x, 'LegalMonetaryTotal') || bloque(x, 'RequestedMonetaryTotal');
  const impuestos = {};
  for (const b of bloques(x, 'TaxTotal')) {
    const id = etiqueta(bloque(b, 'TaxScheme'), 'ID');
    impuestos[id] = (impuestos[id] || 0) + cifra(etiqueta(b, 'TaxAmount'));
  }
  const folio = prefijo && numero.startsWith(prefijo) ? numero.slice(prefijo.length) : (numero.match(/(\d+)\D*$/) || [])[1] || '';
  return {
    cufe: etiqueta(x, 'UUID').toLowerCase(), tipo, tipo_texto: TEXTO_TIPO[tipo] || 'Otro documento',
    prefijo: prefijo || numero.slice(0, numero.length - folio.length), folio, numero: numero || null,
    fecha: /^\d{4}-\d{2}-\d{2}$/.test(etiqueta(x, 'IssueDate')) ? etiqueta(x, 'IssueDate') : null,
    nit: nitDe(prov), nombre, comercial: comercial && norm(comercial) !== norm(nombre) ? comercial : '', nit_receptor: nitDe(cli),
    iva: Math.round(impuestos['01'] || 0), inc: Math.round(impuestos['04'] || 0),
    total: Math.round(cifra(etiqueta(totales, 'PayableAmount'))),
    lineas: lineasXml.slice(0, 40).map((l) => ({
      descripcion: etiqueta(bloque(l, 'Item'), 'Description').slice(0, 120),
      cantidad: cifra(etiqueta(l, 'InvoicedQuantity') || etiqueta(l, 'CreditedQuantity') || etiqueta(l, 'DebitedQuantity')),
      valor: Math.round(cifra(etiqueta(l, 'LineExtensionAmount'))),
    })),
  };
}

/** ¿Es un documento que le emitieron a Bahía (y no uno que emitió Bahía)? */
export const esRecibido = (d, nit = NIT_BAHIA) => Boolean(d && d.tipo !== 'otro' && d.cufe && d.fecha
  && !d.nit.startsWith(digitos(nit)) && (!d.nit_receptor || d.nit_receptor.startsWith(digitos(nit))));

const MAX_XML = 5 * 1024 * 1024;
/** Los XML de un .zip (como llega al correo). */
export function xmlsDeZip(bytes) {
  const archivos = unzipSync(bytes, { filter: (f) => /\.xml$/i.test(f.name) && f.originalSize <= MAX_XML });
  return Object.values(archivos).map((b) => strFromU8(b));
}
