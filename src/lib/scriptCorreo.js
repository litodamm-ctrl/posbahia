// Script de Google Apps Script para el correo de facturas. Lo genera la app con la dirección del POS y la clave del correo;
// el administrador lo pega en script.google.com con la cuenta del correo y ejecuta «instalar» una vez.
export const CORREO_FACTURAS = 'socialpadelclubsas@gmail.com';

export function scriptCorreo({ url, clave }) {
  return `// Bahía POS · Facturas del correo ${CORREO_FACTURAS} → app (Gastos → Facturas de la DIAN)
// 1) Pega todo esto en script.google.com (con la cuenta ${CORREO_FACTURAS}) y guarda.
// 2) Arriba elige la función «instalar» y pulsa «Ejecutar». Acepta los permisos (es tu propio script).
// Cada hora manda a la app las facturas nuevas (el XML que viene en el .zip). No borra ni cambia los correos:
// solo les pone la etiqueta «${'POS DIAN cargada'}» para no mandarlos dos veces.
const URL_POS = ${JSON.stringify(url)};
const CLAVE = ${JSON.stringify(clave)};
const ETIQUETA = 'POS DIAN cargada';
const BUSQUEDA = 'has:attachment (filename:zip OR filename:xml) -label:"' + ETIQUETA + '"';

function instalar() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'revisarFacturas'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('revisarFacturas').timeBased().everyHours(1).create();
  revisarFacturas();
}

function revisarFacturas() {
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
      var r = UrlFetchApp.fetch(URL_POS, {
        method: 'post', contentType: 'application/json', headers: { 'x-clave': CLAVE }, muteHttpExceptions: true,
        payload: JSON.stringify({ mensaje: msg.getId(), asunto: msg.getSubject(), xmls: xmls }),
      });
      if (r.getResponseCode() === 200) {
        enviadas++;
      } else {
        ok = false;
        console.log('Bahía POS respondió ' + r.getResponseCode() + ': ' + r.getContentText());
        if (r.getResponseCode() === 401) return; // la clave cambió: genera el script otra vez en la app
      }
    }
    if (ok) hilos[i].addLabel(etiqueta);
  }
  console.log('Correos con factura enviados al POS: ' + enviadas);
}
`;
}
