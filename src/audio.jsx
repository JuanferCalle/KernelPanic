import * as THREE from 'three';

// Audio del juego (SCRUM-33). Todo se sintetiza con Web Audio al arrancar: no hay archivos que descargar.
//   - Zumbido ambiental: cambia de tono y filtro según la zona (más grave y apagado en las zonas oscuras).
//   - Racks con audio posicional (THREE.PositionalAudio): el volumen depende de la distancia.
//   - Sonidos lejanos aleatorios en las zonas oscuras.
//   - Efectos de las acciones y alarma de la alerta roja. Se puede silenciar todo con [N] o el botón.
export function createAudio(camera) {
  const listener = new THREE.AudioListener();
  camera.add(listener);
  const ctx = listener.context;
  const rate = ctx.sampleRate;

  // Llena un AudioBuffer con fn(t, i) -> muestra en [-1, 1]
  function buffer(seconds, fn) {
    const b = ctx.createBuffer(1, Math.floor(seconds * rate), rate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = fn(i / rate, i);
    return b;
  }
  // Ruido "marrón" (más grave que el blanco): base del ventilador de los servidores
  let brown = 0;
  const brownNoise = () => (brown = (brown + 0.02 * (Math.random() * 2 - 1)) / 1.02) * 3.5;

  // --- Ambiente: zumbido eléctrico de 50/100 Hz + ventiladores. Bucle de 4 s ---
  const humBuffer = buffer(4, (t) => 0.22 * Math.sin(2 * Math.PI * 50 * t) + 0.12 * Math.sin(2 * Math.PI * 100 * t) + 0.05 * Math.sin(2 * Math.PI * 150 * t) + 0.35 * brownNoise());
  const ambient = new THREE.Audio(listener);
  ambient.setBuffer(humBuffer);
  ambient.setLoop(true);
  ambient.setVolume(0.35);
  const ambientFilter = ctx.createBiquadFilter();
  ambientFilter.type = 'lowpass';
  ambientFilter.frequency.value = 2400;
  ambient.setFilter(ambientFilter);

  // --- Racks: fuentes posicionales (se oyen más fuerte al acercarse) ---
  const rackBuffer = buffer(3, (t) => 0.3 * Math.sin(2 * Math.PI * 120 * t) * (0.8 + 0.2 * Math.sin(2 * Math.PI * 0.7 * t)) + 0.5 * brownNoise());
  const racks = [];
  function addRack(position) {
    const holder = new THREE.Object3D();
    holder.position.copy(position);
    const a = new THREE.PositionalAudio(listener);
    a.setBuffer(rackBuffer);
    a.setLoop(true);
    a.setRefDistance(1.5);
    a.setRolloffFactor(1.6);
    a.setMaxDistance(18);
    a.setVolume(0.9);
    holder.add(a);
    racks.push({ holder, a });
    return holder;
  }

  // --- Efectos cortos ---
  const env = (t, a, d) => (t < a ? t / a : Math.exp(-(t - a) / d));
  const sfx = {
    click: buffer(0.08, (t) => (Math.random() * 2 - 1) * env(t, 0.002, 0.012)),
    pickup: buffer(0.5, (t) => [880, 1320, 1760].reduce((s, f, k) => s + (t > k * 0.07 ? Math.sin(2 * Math.PI * f * t) * env(t - k * 0.07, 0.005, 0.12) : 0), 0) * 0.3),
    error: buffer(0.45, (t) => Math.sign(Math.sin(2 * Math.PI * (t < 0.2 ? 220 : 180) * t)) * 0.18 * (t % 0.22 < 0.17 ? 1 : 0)),
    beep: buffer(0.09, (t) => Math.sin(2 * Math.PI * 1200 * t) * 0.25 * env(t, 0.003, 0.04)),
    ok: buffer(0.6, (t) => (Math.sin(2 * Math.PI * 660 * t) * env(t, 0.005, 0.15) + (t > 0.12 ? Math.sin(2 * Math.PI * 990 * t) * env(t - 0.12, 0.005, 0.2) : 0)) * 0.3),
    drawer: buffer(0.5, (t) => (Math.random() * 2 - 1) * 0.25 * Math.sin(Math.PI * Math.min(1, t / 0.45)) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 38 * t))),
    zap: buffer(0.7, (t) => (Math.random() * 2 - 1) * (Math.random() < 0.3 ? 1 : 0.2) * env(t, 0.003, 0.18) * 0.8),
    thud: buffer(0.25, (t) => (Math.sin(2 * Math.PI * (90 - 120 * t) * t) * 0.6 + (Math.random() * 2 - 1) * 0.2) * env(t, 0.002, 0.06)),
    power: buffer(2.2, (t) => (Math.sin(2 * Math.PI * (40 + 60 * Math.min(1, t / 1.5)) * t) * 0.35 + brownNoise() * 0.3) * Math.min(1, t * 2) * Math.exp(-Math.max(0, t - 1.6) * 4)),
    door: buffer(2.5, (t) => (Math.sin(2 * Math.PI * 55 * t) * 0.3 + brownNoise() * 0.6) * Math.sin(Math.PI * Math.min(1, t / 2.5))),
    distant: buffer(1.2, (t) => (Math.sin(2 * Math.PI * 140 * t) * 0.4 + (Math.random() * 2 - 1) * 0.3) * env(t, 0.004, 0.25)),
  };
  // Alarma de dos tonos (bucle) para la alerta roja
  const alarm = new THREE.Audio(listener);
  alarm.setBuffer(buffer(1.2, (t) => Math.sign(Math.sin(2 * Math.PI * (t < 0.6 ? 660 : 520) * t)) * 0.12));
  alarm.setLoop(true);
  alarm.setVolume(0.35);

  const voices = [];
  function play(name, { volume = 1, rate = 1, at = null } = {}) {
    if (!started || muted) return;
    let voice = voices.find((v) => !v.isPlaying && !!v.panner === !!at);
    if (!voice) {
      voice = at ? new THREE.PositionalAudio(listener) : new THREE.Audio(listener);
      if (at) {
        voice.setRefDistance(2);
        voice.userData.holder = new THREE.Object3D();
        voice.userData.holder.add(voice);
        camera.parent?.add(voice.userData.holder);
      }
      voices.push(voice);
    }
    if (at) voice.userData.holder.position.copy(at);
    voice.setBuffer(sfx[name]);
    voice.setVolume(volume);
    voice.setPlaybackRate(rate);
    voice.play();
  }

  let started = false;
  let muted = false;
  let dark = null;
  let nextDistant = 6;
  return {
    listener,
    addRack,
    play,
    // Se llama con el primer clic ("Comenzar"): el navegador no deja sonar audio antes de una acción del usuario
    start() {
      if (started) return;
      started = true;
      ctx.resume();
      ambient.play();
      for (const r of racks) r.a.play();
    },
    setMuted(on) {
      muted = on;
      listener.setMasterVolume(on ? 0 : 1);
    },
    get muted() {
      return muted;
    },
    // Ambiente según la zona: en las zonas oscuras el zumbido baja de tono y se apaga el filtro
    update(dt, { isDark, alert }) {
      if (!started) return;
      if (isDark !== dark) {
        dark = isDark;
        const now = ctx.currentTime;
        ambientFilter.frequency.setTargetAtTime(isDark ? 420 : 2400, now, 0.6);
        ambient.setPlaybackRate(isDark ? 0.72 : 1);
      }
      // Sonidos lejanos aleatorios (golpes metálicos, crujidos) solo en la oscuridad
      if (isDark) {
        nextDistant -= dt;
        if (nextDistant <= 0) {
          nextDistant = 5 + Math.random() * 7;
          const a = Math.random() * Math.PI * 2;
          const at = camera.position.clone().add(new THREE.Vector3(Math.cos(a) * 9, 1.5, Math.sin(a) * 9));
          play('distant', { volume: 0.6, rate: 0.6 + Math.random() * 0.6, at });
        }
      }
      if (alert && !alarm.isPlaying && !muted) alarm.play();
      if (!alert && alarm.isPlaying) alarm.stop();
    },
    stopAll() {
      if (alarm.isPlaying) alarm.stop();
    },
  };
}
