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

/** Pide un texto (motivo) antes de una acción. */
export function PedirTexto({ titulo, mensaje, etiqueta = 'Motivo', boton = 'Confirmar', peligro, obligatorio = true, onAceptar, onCerrar }) {
  const [t, setT] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const ok = !obligatorio || t.trim().length >= 3;
  const enviar = async () => { if (!ok) return; setOcupado(true); try { await onAceptar(t.trim()); onCerrar(); } catch { setOcupado(false); } };
  return (
    <Modal titulo={titulo} onCerrar={onCerrar} pie={<>
      <button className="btn" onClick={onCerrar}>Cancelar</button>
      <button className={`btn ${peligro ? 'peligro' : 'primario'}`} disabled={!ok || ocupado} onClick={enviar}>{boton}</button>
    </>}>
      {mensaje && <p style={{ margin: 0 }}>{mensaje}</p>}
      <Campo etiqueta={etiqueta}>
        <input value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && enviar()} maxLength={200} />
      </Campo>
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
