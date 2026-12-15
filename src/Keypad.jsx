import { useEffect, useState } from 'react';
import { useUi } from './store.jsx';

const DIGITS = 4;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'OK'];

// Teclado de la caja fuerte de la bodega (Puzzle 3, SCRUM-27): 4 dígitos, también con el teclado físico
export default function Keypad({ onSubmit, onExit, onBeep }) {
  const status = useUi((ui) => ui.keypadStatus);
  const [code, setCode] = useState('');
  const [shake, setShake] = useState(0);

  function press(k) {
    if (status === 'ok') return;
    onBeep();
    if (k === 'C') return setCode('');
    if (k === 'OK') {
      if (code.length < DIGITS) return;
      if (!onSubmit(code)) {
        setShake((n) => n + 1);
        setCode('');
      }
      return;
    }
    setCode((c) => (c.length < DIGITS ? c + k : c));
  }

  useEffect(() => {
    function onKey(e) {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setCode((c) => c.slice(0, -1));
      else if (e.key === 'Enter') press('OK');
    }
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const display = status === 'ok' ? 'ABIERTO' : code.padEnd(DIGITS, '_').split('').join(' ');
  return (
    <div id="keypad">
      <div className={`pad ${status}`} key={shake}>
        <header>CAJA FUERTE · 4 dígitos</header>
        <output>{display}</output>
        <div className="keys">
          {KEYS.map((k) => (
            <button key={k} type="button" onClick={() => press(k)} className={k.length > 1 || k === 'C' ? 'fn' : ''}>
              {k}
            </button>
          ))}
        </div>
        <small>{status === 'error' ? 'Código incorrecto' : 'Números del teclado · Enter · Esc para salir'}</small>
        <button type="button" className="exit" onClick={onExit}>Salir</button>
      </div>
    </div>
  );
}
