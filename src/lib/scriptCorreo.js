// Script de Google Apps Script para el correo de facturas. No lleva claves: al ejecutar «instalar» el script crea la suya
// dentro de la cuenta de Google (nadie la ve), pide la conexión al POS y muestra un código de 6 letras que el
// administrador aprueba en la app (Gastos → Facturas de la DIAN).
export const CORREO_FACTURAS = 'socialpadelclubsas@gmail.com';

export function scriptCorreo({ url }) {
  return `// Bahía POS · Facturas del correo ${CORREO_FACTURAS} → app (Gastos → Facturas de la DIAN)
// 1) Pega todo esto en script.google.com (con la cuenta ${CORREO_FACTURAS}) y guarda.
// 2) Arriba elige la función «instalar» y pulsa «Ejecutar». Acepta los permisos (es tu propio script).
// 3) El registro de ejecución muestra un código de 6 letras: apruébalo en el POS (Gastos → Facturas de la DIAN).
// Cada hora manda a la app las facturas nuevas (el XML que viene en el .zip). No borra ni cambia los correos:
// solo les pone la etiqueta «POS DIAN cargada» para no mandarlos dos veces. No lleva claves escritas.
const URL_POS = ${JSON.stringify(url)};
const ETIQUETA = 'POS DIAN cargada';
const BUSQUEDA = 'has:attachment (filename:zip OR filename:xml) -label:"' + ETIQUETA + '"';

function clavePos_(crear) {
  var props = PropertiesService.getScriptProperties();
  var clave = props.getProperty('CLAVE_POS');
  if (!clave && crear) {
    clave = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').toLowerCase();
    props.setProperty('CLAVE_POS', clave);
  }
  return clave;
}

function llamarPos_(cuerpo) {
  return UrlFetchApp.fetch(URL_POS, {
    method: 'post', contentType: 'application/json', headers: { 'x-clave': clavePos_(true) }, muteHttpExceptions: true,
    payload: JSON.stringify(cuerpo),
  });
}

function instalar() {
  var r = llamarPos_({ accion: 'emparejar', cuenta: Session.getEffectiveUser().getEmail() });
  var res = {};
  try { res = JSON.parse(r.getContentText()); } catch (e) { res = {}; }
  if (r.getResponseCode() !== 200) throw new Error('Bahía POS respondió ' + r.getResponseCode() + ': ' + (res.error || r.getContentText()));
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'revisarFacturas'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('revisarFacturas').timeBased().everyHours(1).create();
  if (res.conectado) {
    console.log('Este script ya está aprobado en el POS. Revisando el correo…');
    revisarFacturas();
  } else {
    console.log('CÓDIGO PARA APROBAR EN EL POS: ' + res.codigo + '  (Gastos → Facturas de la DIAN; dura 30 minutos). '
      + 'Cuando lo apruebes, las facturas llegan solas cada hora; para no esperar, ejecuta «revisarFacturas».');
  }
}

function revisarFacturas() {
  if (!clavePos_(false)) { console.log('Primero ejecuta «instalar».'); return; }
  var inicio = Date.now();
  var etiqueta = GmailApp.getUserLabelByName(ETIQUETA) || GmailApp.createLabel(ETIQUETA);
  var hilos = GmailApp.search(BUSQUEDA, 0, 100);
  var enviadas = 0;
  for (var i = 0; i < hilos.length; i++) {
    if (Date.now() - inicio > 4.5 * 60 * 1000) break;
    var ok = true;
    var mensajes = hilos[i].getMessages();
    for (var j = 0; j < mensajes.length; j++) {
      var msg = mensajes[j];
      var xmls = [];
      msg.getAttachments().forEach(function (adj) {
        var nombre = adj.getName().toLowerCase();
        try {
          if (/\\.zip$/.test(nombre)) {
            Utilities.unzip(adj.copyBlob().setContentType('application/zip')).forEach(function (b) {
              if (/\\.xml$/i.test(b.getName())) xmls.push(b.getDataAsString('UTF-8'));
            });
          } else if (/\\.xml$/.test(nombre)) {
            xmls.push(adj.getDataAsString('UTF-8'));
          }
        } catch (e) {
          console.log('No pude abrir ' + adj.getName() + ': ' + e);
        }
      });
      if (!xmls.length) continue;
      var r = llamarPos_({ mensaje: msg.getId(), asunto: msg.getSubject(), xmls: xmls });
      if (r.getResponseCode() === 200) {
        enviadas++;
      } else {
        ok = false;
        console.log('Bahía POS respondió ' + r.getResponseCode() + ': ' + r.getContentText());
        if (r.getResponseCode() === 401) return; // falta aprobar el código en el POS (o lo desconectaron)
      }
    }
    if (ok) hilos[i].addLabel(etiqueta);
  }
  console.log('Correos con factura enviados al POS: ' + enviadas + (hilos.length === 100 ? ' (hay más: siguen en la próxima hora)' : ''));
}
`;
}
