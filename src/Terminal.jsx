import { useEffect, useRef, useState } from 'react';
import { useUi } from './store.jsx';

export default function Terminal({ onSubmit, onExit }) {
  const log = useUi((ui) => ui.termLog);
  const unlocked = useUi((ui) => ui.termUnlocked);
  const mode = useUi((ui) => ui.termMode);
  const title = useUi((ui) => ui.termTitle);
  const command = mode === 'reboot'; // consola de comandos en vez de contraseña
  const [password, setPassword] = useState('');
  const logEl = useRef(null);
  const exitEl = useRef(null);

  useEffect(() => {
    logEl.current.scrollTop = logEl.current.scrollHeight;
  }, [log]);
  useEffect(() => {
    if (unlocked) exitEl.current.focus();
  }, [unlocked]);

  function submit(e) {
    e.preventDefault();
    onSubmit(password);
    setPassword('');
  }

  return (
    <div id="term">
      <div className="screen">
        <header>{title}</header>
        <pre ref={logEl}>{log}</pre>
        {!unlocked && (
          <form onSubmit={submit}>
            <label htmlFor="termInput">{command ? 'root@boveda:~#' : 'password:'}</label>
            <input
              id="termInput"
              type={command ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              maxLength={24}
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </form>
        )}
        <button ref={exitEl} type="button" onClick={onExit}>{unlocked ? (command ? 'Salir de la bóveda' : 'Continuar') : 'Salir'}</button>
      </div>
    </div>
  );
}
