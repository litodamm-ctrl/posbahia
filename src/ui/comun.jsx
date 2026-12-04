import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { pesos } from '../lib/format.js';

export const PosCtx = createContext(null);
export const usePos = () => useContext(PosCtx);

export function Modal({ titulo, onCerrar, children, pie, ancho = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onCerrar?.(); };
    window.addEventListener('keydown', k);
    // En pantallas táctiles no abrimos el teclado solo.
    const tactil = typeof matchMedia === 'function' && !matchMedia('(pointer: fine)').matches;
    const primero = ref.current?.querySelector(tactil ? 'button.foco' : 'input:not([type=hidden]), select, textarea, button.foco');
    primero?.focus();
    return () => window.removeEventListener('keydown', k);
  }, [onCerrar]);
  return (
    <div className="velo" onMouseDown={(e) => { if (e.target === e.currentTarget) onCerrar?.(); }}>
      <div className={`modal${ancho ? ' ancho' : ''}`} role="dialog" aria-modal="true" aria-label={titulo} ref={ref}>
        <header>
          <h2>{titulo}</h2>
          <button className="cerrar-x" onClick={onCerrar} aria-label="Cerrar">×</button>
        </header>
        <div className="cuerpo">{children}</div>
        {pie && <footer>{pie}</footer>}
      </div>
    </div>
  );
}

/** Campo de dinero: muestra 12.500 y entrega el número entero. */
export function Dinero({ valor, onCambio, etiqueta, autoFocus, id, placeholder = '0', grande = false }) {
  const auto = useId();
  const txt = valor === '' || valor == null || Number.isNaN(valor) ? '' : new Intl.NumberFormat('es-CO').format(valor);
  return (
    <label className="campo" htmlFor={id || auto}>
      {etiqueta && <span>{etiqueta}</span>}
      <input
        id={id || auto} inputMode="numeric" autoComplete="off" autoFocus={autoFocus} placeholder={placeholder}
        value={txt} style={grande ? { fontSize: 24, fontWeight: 800 } : undefined}
        onChange={(e) => { const d = e.target.value.replace(/\D/g, ''); onCambio(d === '' ? '' : Number(d)); }}
        onFocus={(e) => e.target.select()}
      />
    </label>
  );
}

export function Campo({ etiqueta, children }) {
  return <label className="campo"><span>{etiqueta}</span>{children}</label>;
}

export function Seg({ opciones, valor, onCambio, etiqueta }) {
  return (
    <div className="seg" role="group" aria-label={etiqueta}>
      {opciones.map((o) => (
        <button key={String(o.valor)} type="button" aria-pressed={valor === o.valor} onClick={() => onCambio(o.valor)}>{o.texto}</button>
      ))}
    </div>
  );
}

/**
 * Pide un texto (motivo) antes de una acción.
 * minimo: letras mínimas; sugerencias: motivos de un toque; multilinea: caja de texto grande;
 * children: lo que se muestra antes del campo (por ejemplo, lo que se va a cancelar).
 */
export function PedirTexto({
  titulo, mensaje, etiqueta = 'Motivo', boton = 'Confirmar', peligro, obligatorio = true, minimo = 3,
  sugerencias, multilinea = false, placeholder, children, onAceptar, onCerrar,
}) {
  const [t, setT] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const largo = t.trim().length;
  const ok = !obligatorio || largo >= minimo;
  const enviar = async () => { if (!ok) return; setOcupado(true); try { await onAceptar(t.trim()); onCerrar(); } catch { setOcupado(false); } };
  return (
    <Modal titulo={titulo} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Volver</button>
      <button className={`btn ${peligro ? 'peligro' : 'primario'}`} disabled={!ok || ocupado} onClick={enviar}>{boton}</button>
    </>}>
      {mensaje && <p style={{ margin: 0 }}>{mensaje}</p>}
      {children}
      {sugerencias?.length > 0 && (
        <div className="seg" role="group" aria-label="Motivos frecuentes">
          {sugerencias.map((x) => <button type="button" key={x} aria-pressed={t === x} onClick={() => setT(x)}>{x}</button>)}
        </div>
      )}
      <Campo etiqueta={etiqueta}>
        {multilinea
          ? <textarea value={t} onChange={(e) => setT(e.target.value)} maxLength={300} rows={3} placeholder={placeholder} />
          : <input value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && enviar()} maxLength={200} placeholder={placeholder} />}
      </Campo>
      {obligatorio && minimo > 3 && largo < minimo && (
        <div className="peq suave">{largo === 0 ? `Escribe el motivo (mínimo ${minimo} letras).` : `Faltan ${minimo - largo} letras.`}</div>
      )}
    </Modal>
  );
}

export function Confirmar({ titulo, mensaje, boton = 'Sí, continuar', peligro, onAceptar, onCerrar }) {
  const [ocupado, setOcupado] = useState(false);
  return (
    <Modal titulo={titulo} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className={`btn foco ${peligro ? 'peligro' : 'primario'}`} disabled={ocupado}
        onClick={async () => { setOcupado(true); try { await onAceptar(); onCerrar(); } catch { setOcupado(false); } }}>{boton}</button>
    </>}>
      <p style={{ margin: 0 }}>{mensaje}</p>
    </Modal>
  );
}

export const Pesos = ({ v, className }) => <span className={`precio ${className || ''}`}>{pesos(v)}</span>;

export function Cargando({ texto }) {
  return <div className="cargando"><div className="bola" aria-hidden="true" /><div>{texto}</div></div>;
}
