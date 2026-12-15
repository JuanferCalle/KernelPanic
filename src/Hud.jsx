import { useUi } from './store.jsx';

const SLOTS = 5;
const ITEMS = {
  flashlight: { icon: '🔦', name: 'Linterna', desc: 'Presiona F para encenderla o apagarla.' },
  note: { icon: '📝', name: 'Nota del turno', desc: '"La clave es el año de fundación (ver placa en recepción)."' },
  tarjeta: { icon: '💳', name: 'Tarjeta de acceso', desc: 'Abre la puerta del NOC a la sala de racks y activa el lector verde de la puerta blindada.' },
  llave_roja: { icon: '🔑', name: 'Llave roja', desc: 'Una de las 3 llaves de la salida: encaja en la cerradura roja de la puerta blindada, al fondo de la bóveda. Se usa al final.' },
  nota_caja: { icon: '🧾', name: 'Nota del técnico', desc: '"Caja fuerte: 0x7F". El teclado pide 4 dígitos en decimal.' },
  usb: { icon: '🔌', name: 'Llave USB', desc: 'Va en el puerto azul de la puerta blindada.' },
};
// Las 3 llaves de la puerta blindada (SCRUM-25)
const KEYS = [
  { id: 'tarjeta', icon: '💳', name: 'Tarjeta' },
  { id: 'roja', icon: '🔑', name: 'Llave roja' },
  { id: 'usb', icon: '🔌', name: 'Llave USB' },
];

function KeysCounter() {
  const keys = useUi((ui) => ui.keys);
  const n = KEYS.filter((k) => keys[k.id]).length;
  return (
    <div id="keys" title="Llaves de la puerta blindada">
      <small>LLAVES PUERTA BLINDADA {n}/3</small>
      {KEYS.map((k) => (
        <span key={k.id} className={keys[k.id] ? 'got' : ''} title={k.name}>
          {k.icon}
        </span>
      ))}
    </div>
  );
}

// El motor del juego dibuja el minimapa sobre este canvas (ver minimap.jsx)
function Minimap() {
  const hasMap = useUi((ui) => ui.hasMap);
  const big = useUi((ui) => ui.mapBig);
  const zone = useUi((ui) => ui.zone);
  if (!hasMap) return null;
  return (
    <div id="minimapBox" className={big ? 'big' : ''}>
      <canvas id="minimap" />
      <small>{zone || '—'} · [M] {big ? 'reducir' : 'ampliar'}</small>
    </div>
  );
}

function InventoryBar() {
  const inventory = useUi((ui) => ui.inventory);
  const newItem = useUi((ui) => ui.newItem);
  return (
    <div id="inv">
      {Array.from({ length: SLOTS }, (_, i) => {
        const id = inventory[i];
        const item = ITEMS[id];
        return (
          <div key={i} className={`slot${item ? '' : ' empty'}${id && id === newItem ? ' new' : ''}`}>
            <b>{i + 1}</b>
            {item && (
              <>
                <span>{item.icon}</span>
                <small>{item.name}</small>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function InventoryPanel() {
  const inventory = useUi((ui) => ui.inventory);
  return (
    <div id="invPanel">
      <h2>INVENTARIO</h2>
      <ul>
        {inventory.length === 0 && <li className="none">Vacío</li>}
        {inventory.map((id, i) => (
          <li key={i}>
            <span>{ITEMS[id].icon}</span>
            <div>
              <b>{ITEMS[id].name}</b>
              <p>{ITEMS[id].desc}</p>
            </div>
          </li>
        ))}
      </ul>
      <small>TAB / I para cerrar</small>
    </div>
  );
}

export default function Hud() {
  const objective = useUi((ui) => ui.objective);
  const time = useUi((ui) => ui.time);
  const timerAlert = useUi((ui) => ui.timerAlert);
  const hint = useUi((ui) => ui.hint);
  const message = useUi((ui) => ui.message);
  const messageVisible = useUi((ui) => ui.messageVisible);
  const invOpen = useUi((ui) => ui.invOpen);
  const aiming = useUi((ui) => ui.aiming);
  const muted = useUi((ui) => ui.muted);
  return (
    <div id="hud">
      <div id="objective">{objective}</div>
      <div id="timer" className={timerAlert ? 'alert' : ''}>{time}</div>
      {/* La mira cambia sobre un objeto interactivo (SCRUM-13): con el puntero bloqueado es el "cursor" */}
      <div id="crosshair" className={aiming ? 'active' : ''} />
      <div id="hint">{hint}</div>
      <div id="msg" className={messageVisible ? 'show' : ''}>{message}</div>
      <KeysCounter />
      {muted && <div id="muted">🔇 [N]</div>}
      <InventoryBar />
      <Minimap />
      {invOpen && <InventoryPanel />}
    </div>
  );
}
