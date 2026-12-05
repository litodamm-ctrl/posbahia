import { useEffect, useRef, useState } from 'react';
import { usePos } from './comun.jsx';
import { pesos } from '../lib/format.js';

/* Tomar o subir la foto de una factura y leer sus datos para llenar el formulario.
   Nada se registra aquí: el administrador revisa, corrige y confirma. */

const LADO = 1600; // px del lado mayor: suficiente para leer letra pequeña sin subir fotos pesadas
const MAX_FOTOS = 4;

async function aBase64(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Achica la foto (y la endereza) antes de enviarla; los PDF van tal cual. */
export async function prepararArchivo(file) {
  if (file.type === 'application/pdf') {
    if (file.size > 3_500_000) throw new Error('El PDF pesa mucho (máximo 3,5 MB).');
    return { tipo: 'application/pdf', datos: await aBase64(file), vista: null, nombre: file.name };
  }
  let bmp = null;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { bmp = null; }
  if (!bmp) {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type) && file.size < 3_500_000) {
      return { tipo: file.type, datos: await aBase64(file), vista: URL.createObjectURL(file), nombre: file.name };
    }
    throw new Error('No pude abrir esa imagen. Tómala de nuevo o súbela en JPG o PNG.');
  }
  const k = Math.min(1, LADO / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  return { tipo: 'image/jpeg', datos: await aBase64(blob), vista: URL.createObjectURL(blob), nombre: file.name };
}

export function LeerFactura({ destino, onLeida }) {
  const { backend } = usePos();
  const camara = useRef(null);
  const archivo = useRef(null);
  const [fotos, setFotos] = useState([]);
  const [estado, setEstado] = useState('inicio'); // inicio | leyendo | leida | error
  const [error, setError] = useState('');
  const [ver, setVer] = useState(null);
  useEffect(() => () => fotos.forEach((f) => f.vista && URL.revokeObjectURL(f.vista)), [fotos]);

  const leer = async (todas) => {
    setEstado('leyendo'); setError('');
    try {
      const r = await backend.leerFactura({ destino, archivos: todas.map(({ tipo, datos }) => ({ tipo, datos })) });
      setEstado('leida');
      onLeida(r.factura);
    } catch (e) {
      setError(e.message || 'No se pudo leer la factura.'); setEstado('error');
    }
  };
  const agregar = async (lista) => {
    const elegidas = [...lista].slice(0, MAX_FOTOS - fotos.length);
    if (!elegidas.length) return;
    setError('');
    try {
      const nuevas = [];
      for (const f of elegidas) nuevas.push(await prepararArchivo(f));
      const todas = [...fotos, ...nuevas];
      setFotos(todas);
      await leer(todas);
    } catch (e) { setError(e.message); setEstado('error'); }
  };

  return (
    <div className={`leer-factura ${estado}`}>
      {fotos.length === 0 ? (
        <div className="fila">
          <button type="button" className="btn primario" onClick={() => camara.current.click()}>Tomar foto de la factura</button>
          <button type="button" className="btn" onClick={() => archivo.current.click()}>Subir foto o PDF</button>
          <span className="peq suave">La app lee los datos y llena el formulario; tú revisas y confirmas.</span>
        </div>
      ) : (
        <div className="fila">
          <div className="miniaturas">
            {fotos.map((f, i) => (f.vista
              ? <button type="button" key={i} className="mini" onClick={() => setVer(f.vista)} title="Ver la foto"><img src={f.vista} alt={`Página ${i + 1} de la factura`} /></button>
              : <span key={i} className="mini pdf" title={f.nombre}>PDF</span>))}
          </div>
          <div style={{ display: 'grid', gap: 4, flex: 1, minWidth: 180 }}>
            {estado === 'leyendo' && <span className="peq"><span className="girando" /> Leyendo la factura… puede tardar unos segundos.</span>}
            {estado === 'leida' && <span className="peq ok-txt">Factura leída. Revisa abajo cada dato antes de registrar.</span>}
            {estado === 'error' && <span className="peq alerta-txt">{error}</span>}
            <div className="fila">
              {estado !== 'leyendo' && fotos.length < MAX_FOTOS && (
                <button type="button" className="btn chico" onClick={() => camara.current.click()} title="Si la factura tiene varias páginas">+ Otra página</button>
              )}
              {estado === 'error' && <button type="button" className="btn chico" onClick={() => leer(fotos)}>Intentar de nuevo</button>}
              {estado !== 'leyendo' && (
                <button type="button" className="btn chico fantasma" onClick={() => { setFotos([]); setEstado('inicio'); setError(''); }}>Cambiar foto</button>
              )}
            </div>
          </div>
        </div>
      )}
      {estado === 'error' && fotos.length === 0 && <div className="peq alerta-txt">{error}</div>}
      <input ref={camara} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => { agregar(e.target.files); e.target.value = ''; }} />
      <input ref={archivo} type="file" accept="image/*,application/pdf" multiple hidden
        onChange={(e) => { agregar(e.target.files); e.target.value = ''; }} />
      {ver && (
        <div className="velo foto-velo" onMouseDown={() => setVer(null)}>
          <img src={ver} alt="Factura" className="foto-grande" />
        </div>
      )}
    </div>
  );
}

/** Aviso de revisión: compara el total leído con el del formulario y muestra notas de la lectura. */
export function AvisoLeida({ leida, total, otroTipo }) {
  if (!leida) return null;
  const difiere = leida.total > 0 && total != null && Math.abs(total - leida.total) > 1;
  return (
    <div className="aviso-leida">
      <b>Datos leídos de la foto.</b> Revisa y corrige lo que haga falta; nada se guarda hasta que confirmes.
      {difiere && <div className="alerta-txt">La factura dice total <b>{pesos(leida.total)}</b> y con estos datos da <b>{pesos(total)}</b>: revisa renglones, descuento e impuestos.</div>}
      {leida.forma_pago !== 'desconocido' && (
        <div>Según la factura: {leida.forma_pago === 'credito' ? 'a crédito' : 'de contado'}{leida.medio_pago !== 'desconocido' ? ` · ${leida.medio_pago}` : ''}{leida.vence ? ` · vence ${leida.vence.split('-').reverse().join('/')}` : ''}.</div>
      )}
      {leida.observaciones && <div>Nota de la lectura: {leida.observaciones}</div>}
      {otroTipo && <div>{otroTipo}</div>}
    </div>
  );
}
