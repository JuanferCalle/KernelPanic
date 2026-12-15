import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutlinePass } from 'three/examples/jsm/postprocessing/OutlinePass.js';
import { buildWorld } from './world.jsx';
import { createViewModel } from './viewmodel.jsx';
import { createMinimap } from './minimap.jsx';
import armsUrl from '../models3d/arms.glb?url';
import flashlightUrl from '../models3d/flashlight.glb?url';
import mapaUrl from '../models3d/kernelpanic_mapa.glb?url';
import { getUi, setUi } from './store.jsx';
import { flashUniforms } from './shaders.jsx';
import { createGlitchScreens } from './glitch.jsx';
import { createAudio } from './audio.jsx';
import { createPhysics } from './physics.jsx';
import { createHtml3D } from './hints.jsx';
import { setupPuzzles } from './puzzles.jsx';

const TIME_LIMIT = 600;
const ROOT_PASSWORD = '1987'; // pista: Nota_Turno (NOC) -> Placa_Fundacion (recepción)
const WRONG_PENALTY = 15;     // segundos que se pierden por contraseña incorrecta

// Crea el juego dentro de `container`. Devuelve las acciones que usa la UI de React
export function createGame(container) {
  const loadStart = performance.now(); // SCRUM-34: tiempo de carga hasta "Comenzar"
  let loadSeconds = 0;
  const listeners = new AbortController();
  const on = (type, fn) => addEventListener(type, fn, { signal: listeners.signal });

  // --- Render ---
  // Sin MSAA en el lienzo: la escena se dibuja en los render targets del composer (que no lo usan) y el MSAA
  // solo encarecía la última pasada a pantalla completa. El borde lo suaviza la resolución dinámica de abajo.
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false; // el composer hace varios renders por cuadro: se cuentan todos (SCRUM-19)
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x030304);
  scene.fog = new THREE.FogExp2(0x030304, 0.055);

  // Reflejos sutiles para los metales. Luz ambiente casi nula: sin luz propia, una zona queda negra
  const envMap = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envMap;
  scene.environmentIntensity = 0.02;

  const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.03, 80);
  scene.add(camera);
  scene.add(new THREE.HemisphereLight(0x8090a8, 0x101010, 0.015));

  // Notas en HTML ubicadas en la escena (CSS3DRenderer, SCRUM-29) y sonido 3D (SCRUM-33)
  const html3d = createHtml3D(container);
  const audio = createAudio(camera);

  let world = null;   // se crea al cargar el mapa de Blender
  let minimap = null; // aparece al recoger el plano
  let puzzles = null; // puzzles 2 a 4 (puzzles.jsx)
  let physics = null; // cajas con física (cannon-es)
  let glitch = null;  // glitch TSL de las pantallas (solo con WebGPU)

  // --- Linterna: SpotLight con patrón (cookie) y sombras ---
  // Las luces nunca se ocultan (visible = false recompila todos los shaders); se apagan con intensity = 0
  // Haz ancho (~38° de apertura a cada lado) con borde suave; la intensidad se ajusta según la distancia a la pared (ver animate)
  const FLASH_POWER = 40;
  const flashlight = new THREE.SpotLight(0xfff1d6, FLASH_POWER, 24, Math.PI / 4.7, 0.65, 2);
  flashlight.castShadow = true;
  flashlight.shadow.mapSize.set(1024, 1024);
  flashlight.shadow.camera.near = 0.1;
  flashlight.shadow.bias = -0.0002;
  flashlight.shadow.normalBias = 0.02;
  // Empieza apagada: no actualiza su sombra cada cuadro, pero la calcula UNA vez. Sin ningún cálculo su
  // matriz de sombra queda en ceros y el patrón (map) del SpotLight da NaN: con bloom, la pantalla queda negra
  flashlight.shadow.autoUpdate = false;
  flashlight.shadow.needsUpdate = true;
  scene.add(flashlight, flashlight.target);

  // --- Postprocesado: bloom para LEDs/pantallas + viñeta, grano y aberración cromática ---
  const composer = new EffectComposer(renderer);

  // --- Resolución dinámica (optimización) ---
  // El costo de la GPU crece con los píxeles: a 2560×1440 hay 4 veces más que a 1280×720, y con una GPU
  // integrada el juego bajaba a ~25 FPS. Se parte de un presupuesto de píxeles y luego la escala se ajusta
  // sola según los FPS medidos: baja si el juego va lento y sube si sobra rendimiento.
  const BASE_PR = Math.min(devicePixelRatio, 1.5);
  const PIXEL_BUDGET = 2.0e6; // ~1920×1040 píxeles reales
  const budgetScale = () => Math.min(1, Math.sqrt(PIXEL_BUDGET / (innerWidth * innerHeight * BASE_PR ** 2)));
  let scale = 1;
  let maxScale = 1; // tope que aprende: una escala que ya hizo caer los FPS no se vuelve a intentar
  function applyScale(s) {
    scale = THREE.MathUtils.clamp(s, 0.5, 1);
    renderer.setPixelRatio(BASE_PR * scale);
    composer.setPixelRatio(BASE_PR * scale); // también redimensiona las pasadas (bloom, contorno)
  }
  applyScale(budgetScale());
  const perf = { frames: 0, since: 0, low: 0, high: 0, lastChange: 0, lastRaise: -1e9, fps: 0, frozen: false };
  function adaptResolution(now) {
    if (perf.frozen) return;
    if (!perf.since) perf.since = now;
    perf.frames++;
    const elapsed = now - perf.since;
    if (elapsed < 1000) return;
    perf.fps = (perf.frames * 1000) / elapsed;
    perf.frames = 0;
    perf.since = now;
    perf.low = perf.fps < 45 ? perf.low + 1 : 0;
    perf.high = perf.fps >= 57 ? perf.high + 1 : 0;
    if (perf.low >= 2 && scale > 0.5) {
      // Si acaba de subir y ya no aguanta, la escala anterior queda como tope
      if (now - perf.lastRaise < 8000) maxScale = Math.min(maxScale, scale * 0.85 + 0.001);
      applyScale(scale * 0.85);
      perf.low = perf.high = 0;
      perf.lastChange = now;
    } else if (perf.high >= 6 && scale < maxScale - 0.005 && now - perf.lastChange > 15000) {
      applyScale(Math.min(maxScale, scale / 0.85));
      perf.high = 0;
      perf.lastChange = perf.lastRaise = now;
    }
  }
  composer.addPass(new RenderPass(scene, camera));
  // Resaltado del objeto interactivo al que se apunta (SCRUM-13)
  const outline = new OutlinePass(new THREE.Vector2(innerWidth, innerHeight), scene, camera);
  outline.edgeStrength = 6;
  outline.edgeGlow = 0.6;
  outline.edgeThickness = 1.5;
  outline.pulsePeriod = 2;
  outline.visibleEdgeColor.set(0xfb923c);
  outline.hiddenEdgeColor.set(0xa8561c); // objetos apoyados sobre otros también se notan
  // Umbral alto: solo brillan pantallas, LEDs y lámparas, no las paredes iluminadas (eso lavaba la imagen)
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.25, 1.2);
  const fx = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, time: { value: 0 }, danger: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tDiffuse; uniform float time; uniform float danger; varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        vec2 d = vUv - 0.5;
        float ca = 0.002 + danger * 0.006;
        vec3 col = vec3(texture2D(tDiffuse, vUv + d * ca).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - d * ca).b);
        col *= mix(0.25, 1.0, smoothstep(0.85, 0.3, length(d * vec2(1.2, 1.0))));
        col += (hash(vUv * 731.0 + fract(time)) - 0.5) * 0.05;
        float pulse = danger * (0.5 + 0.5 * sin(time * 5.0));
        col = mix(col, col * vec3(1.3, 0.6, 0.6) + vec3(0.04, 0.0, 0.0), pulse * 0.5);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });

  // --- UI: el juego escribe en el store y React la dibuja ---
  let msgTimeout;
  function say(text, ms = 3500) {
    setUi({ message: text, messageVisible: true });
    clearTimeout(msgTimeout);
    msgTimeout = setTimeout(() => setUi({ messageVisible: false }), ms);
  }
  function objective(text) {
    setUi({ objective: text });
  }
  // Inventario (SCRUM-16)
  const hasItem = (id) => getUi().inventory.includes(id);
  function give(id) {
    if (!hasItem(id)) setUi({ inventory: [...getUi().inventory, id], newItem: id });
  }
  // Los objetos que ya cumplieron su función salen del inventario (la nota al abrir el panel, la tarjeta al abrir la puerta)
  function takeItem(id) {
    setUi({ inventory: getUi().inventory.filter((i) => i !== id) });
  }

  // --- Estado del juego ---
  let state = 'loading'; // loading | ready | playing | terminal | keypad | rebooting | won | lost
  let timeLeft = TIME_LIMIT;
  let flashlightOn = false;
  let warming = true;          // compilando shaders: el bucle no dibuja todavía
  let flashScale = 1;         // atenuación de la linterna cuando la pared está cerca
  let darkWarned = false;      // ya se avisó "demasiado oscuro" en esta visita a la zona
  let vm;

  function setOverlay(title, text, button, restart = false) {
    setUi({ overlayOpen: true, overlayTitle: title, overlayText: text, overlayButton: button, overlayRestart: restart });
  }
  function endGame(won) {
    state = won ? 'won' : 'lost';
    const used = TIME_LIMIT - Math.ceil(timeLeft);
    const mm = String(Math.floor(used / 60)).padStart(2, '0');
    const ss = String(used % 60).padStart(2, '0');
    setUi({ termOpen: false, keypadOpen: false, invOpen: false, overlayResult: won ? 'won' : 'lost' });
    audio.stopAll();
    audio.play(won ? 'ok' : 'error');
    controls.unlock();
    setOverlay(
      won ? 'SISTEMA RESTAURADO' : 'KERNEL PANIC',
      won ? `Escapaste en ${mm}:${ss}` : 'Se acabó el tiempo: los datos se perdieron',
      won ? 'Jugar de nuevo' : 'Reintentar'
    );
  }

  // --- Controles ---
  const controls = new PointerLockControls(camera, document.body);
  function clickOverlay() {
    if (state === 'won' || state === 'lost') return location.reload();
    if (state !== 'loading') {
      audio.start(); // el navegador solo deja sonar audio después de un clic
      controls.lock();
    }
  }
  controls.addEventListener('lock', () => {
    setUi({ overlayOpen: false });
    if (state === 'ready') {
      state = 'playing';
      objective('Encuentra una fuente de luz');
    }
  });
  controls.addEventListener('unlock', () => {
    if (state === 'playing' || state === 'rebooting') setOverlay('PAUSA', 'El tiempo está detenido', 'Continuar', true);
  });

  const keys = {};
  on('keydown', (e) => {
    if (state === 'terminal') {
      if (e.code === 'Escape') closeTerminal(false);
      return;
    }
    if (state === 'keypad') {
      if (e.code === 'Escape') closeKeypad(false);
      return;
    }
    keys[e.code] = true;
    if (e.code === 'KeyN') toggleMute();
    if (e.code === 'KeyE' && puzzles?.reading) puzzles.closeReading();
    if ((e.code === 'Tab' || e.code === 'KeyI') && state === 'playing') {
      e.preventDefault();
      setUi({ invOpen: !getUi().invOpen });
    }
    if (e.code === 'KeyM' && minimap) setUi({ mapBig: !getUi().mapBig });
    if (e.code === 'KeyF' && hasItem('flashlight') && controls.isLocked) setFlashlight(!flashlightOn);
  });
  on('keyup', (e) => (keys[e.code] = false));
  on('mousemove', (e) => {
    if (controls.isLocked && vm) vm.look(e.movementX, e.movementY);
  });
  function toggleMute() {
    audio.setMuted(!audio.muted);
    setUi({ muted: audio.muted });
  }
  function setFlashlight(on) {
    flashlightOn = on;
    audio.play('click', { volume: 0.5 });
    flashlight.shadow.autoUpdate = on; // apagada no gasta un render de sombras por cuadro (castShadow no cambia: no recompila)
    vm.setLight(on);
  }

  // --- Interacción: apuntar con la mira + clic ---
  const interactables = [];
  // hitRadius: esfera invisible para que objetos pequeños sean fáciles de apuntar
  function interactable(object, label, use, { range = 2.2, hitRadius = 0 } = {}) {
    object.userData.interact = { label, use, range };
    if (hitRadius) {
      const proxy = new THREE.Mesh(new THREE.SphereGeometry(hitRadius, 8, 6));
      proxy.visible = false; // el Raycaster sí la detecta; OutlinePass la respeta como invisible
      object.add(proxy);
    }
    interactables.push(object);
  }
  function removeInteractable(object) {
    const i = interactables.indexOf(object);
    if (i >= 0) interactables.splice(i, 1); // con -1, splice quitaría el último interactivo (p. ej. la llave USB)
  }
  const raycaster = new THREE.Raycaster();
  const CENTER = new THREE.Vector2();
  // Devuelve el objeto interactivo bajo la mira (o null)
  function findTarget() {
    camera.updateMatrixWorld();
    raycaster.setFromCamera(CENTER, camera);
    raycaster.far = 3;
    const hit = raycaster.intersectObjects(interactables, true)[0];
    if (!hit) return null;
    // Que no haya una pared antes (se consulta el mapa de alturas: más barato que los triángulos del mapa)
    if (world.rayBlocked(raycaster.ray, hit.distance - 0.2)) return null;
    // En zona oscura solo se ve (y se resalta) lo que alumbra la linterna; el haz sigue a la mira
    if (!flashlightOn && world.isDark(hit.point)) return null;
    for (let o = hit.object; o; o = o.parent) {
      const it = o.userData.interact;
      if (it) return hit.distance <= it.range ? o : null;
    }
    return null;
  }
  let target = null;
  on('mousedown', () => {
    if (!controls.isLocked || state !== 'playing') return;
    // Primero se cierra la nota abierta y se suelta la caja que se lleva
    if (puzzles?.reading) return puzzles.closeReading();
    if (physics?.held) return physics.release(camera.getWorldDirection(new THREE.Vector3()));
    if (!target) return;
    vm.grab();
    target.userData.interact.use();
  });

  // --- Puzzle 1 (SCRUM-15): terminal con contraseña ---
  // La misma consola sirve para el reinicio final (modo 'reboot', SCRUM-31)
  let termMode = 'password';
  function openTerminal(mode = 'password') {
    termMode = mode;
    state = 'terminal';
    controls.unlock();
    setUi({
      invOpen: false,
      termOpen: true,
      termUnlocked: false,
      termMode: mode,
      termTitle: mode === 'reboot' ? 'root@boveda — consola de la puerta blindada' : 'root@oficina — terminal de emergencia',
      termLog: mode === 'reboot'
        ? 'BÓVEDA: cerraduras 3/3 ACTIVAS\nsistema principal: KERNEL PANIC\n\nEscriba "reboot" para reiniciar el sistema y liberar la puerta.\n'
        : 'NOC: KERNEL PANIC\npanel de seguridad: CERRADO\n\nIngrese el código para abrir el panel de la tarjeta de acceso.\n',
    });
  }
  function closeTerminal(relock = true) {
    setUi({ termOpen: false });
    if (state === 'terminal') state = 'playing';
    setOverlay('PAUSA', 'El tiempo está detenido', 'Continuar', true);
    if (relock) controls.lock(); // si el navegador lo permite, la pausa se oculta de inmediato
  }
  function submitTerminal(value) {
    if (termMode === 'reboot') return submitReboot(value);
    submitPassword(value);
  }
  // --- Final (SCRUM-31): reinicio del sistema y apertura de la puerta blindada ---
  function submitReboot(value) {
    const cmd = value.trim().toLowerCase();
    if (!cmd) return;
    if (cmd !== 'reboot' && cmd !== 'sudo reboot') {
      setUi({ termLog: `${getUi().termLog}\n> ${value}\n${cmd === 'help' ? 'comandos: reboot, help' : `comando no encontrado: ${cmd} (escriba help)`}\n` });
      return;
    }
    setUi({ termUnlocked: true, termLog: `${getUi().termLog}\n> reboot\nReiniciando servicios...\n[ OK ] kernel\n[ OK ] cerraduras\n[ OK ] puerta blindada: LIBERADA\n` });
    audio.play('ok');
  }
  function startReboot() {
    state = 'rebooting';
    objective('Reinicio en curso...');
    world.flicker(2.6);
    audio.play('power');
    setTimeout(() => {
      if (state !== 'rebooting') return;
      world.openDoor(world.doors.find((d) => d.final));
      audio.play('door', { at: world.get('Puerta_Blindada').getWorldPosition(new THREE.Vector3()) });
      say('Sistema restaurado: la puerta blindada se abre', 4000);
    }, 2600);
    setTimeout(() => state === 'rebooting' && endGame(true), 5600);
  }
  function exitTerminal() {
    const rebooted = termMode === 'reboot' && getUi().termUnlocked;
    closeTerminal();
    if (rebooted) startReboot();
  }

  // --- Puzzle 3 (SCRUM-27): teclado de la caja fuerte ---
  function openKeypad() {
    state = 'keypad';
    controls.unlock();
    setUi({ invOpen: false, keypadOpen: true, keypadStatus: '' });
  }
  function closeKeypad(relock = true) {
    setUi({ keypadOpen: false });
    if (state === 'keypad') state = 'playing';
    setOverlay('PAUSA', 'El tiempo está detenido', 'Continuar', true);
    if (relock) controls.lock();
  }
  function submitKeypad(code) {
    if (puzzles.submitSafe(code)) {
      setUi({ keypadStatus: 'ok' });
      say('La caja fuerte se abrió: dentro hay una llave USB', 4500);
      setTimeout(() => getUi().keypadOpen && closeKeypad(), 700);
      return true;
    }
    setUi({ keypadStatus: 'error' });
    return false;
  }
  function keypadBeep() {
    audio.play('beep');
  }
  function submitPassword(value) {
    const attempt = value.toUpperCase().replace(/[\s-]/g, '');
    if (!attempt) return;
    if (attempt === ROOT_PASSWORD) {
      setUi({
        termUnlocked: true,
        termLog: `${getUi().termLog}\n> ****\nACCESO CONCEDIDO\nPanel de seguridad abierto: retire la tarjeta de acceso.\n\nLOG técnico: "perdí el plano de planta\nen el fondo del laberinto de racks"\n`,
      });
      world.panel.open();
      audio.play('ok');
      takeItem('note'); // la pista ya se usó
      interactable(world.panel.card, 'Recoger tarjeta de acceso', () => {
        world.panel.card.removeFromParent();
        removeInteractable(world.panel.card);
        give('tarjeta');
        puzzles.found('tarjeta'); // es una de las 3 "llaves" de la puerta blindada (lector de la cerradura verde)
        audio.play('pickup');
        say('Tarjeta de acceso: abre la sala de racks y el lector verde de la puerta blindada', 5000);
        objective('Usa la tarjeta en la puerta del NOC a la sala de racks');
      }, { hitRadius: 0.12 });
      world.setScreen(world.get('Pantalla_Terminal'), world.termText(['root@noc:~#', '', 'ACCESO CONCEDIDO', '', 'panel de seguridad: ABIERTO', '', '> retire la tarjeta de acceso']));
      say('Acceso concedido');
      objective('Recoge la tarjeta de acceso del panel');
      return;
    }
    timeLeft = Math.max(1, timeLeft - WRONG_PENALTY);
    audio.play('error');
    setUi({ termLog: `${getUi().termLog}\n> ${'*'.repeat(attempt.length)}\nACCESO DENEGADO (-${WRONG_PENALTY} s)\n` });
  }

  // --- Carga de modelos de Blender ---
  const loader = new GLTFLoader();
  Promise.all([armsUrl, flashlightUrl, mapaUrl].map((u) => loader.loadAsync(u))).then(async ([arms, fl, mapa]) => {
    if (listeners.signal.aborted) return; // el componente se desmontó mientras cargaba
    world = buildWorld(scene, mapa);
    flashlight.map = world.textures.cookie;
    camera.position.copy(world.anchors.spawn);
    camera.rotation.set(0, world.anchors.spawnYaw, 0, 'YXZ');

    vm = createViewModel(arms, envMap);
    composer.addPass(outline);
    const vmPass = new RenderPass(vm.scene, camera);
    vmPass.clear = false;     // conserva el color del mundo...
    vmPass.clearDepth = true; // ...pero los brazos siempre quedan encima
    composer.addPass(vmPass);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    composer.addPass(fx);

    // Linterna sobre la mesita de recepción (vacío Spawn_Linterna del mapa)
    const flPickup = fl.scene;
    flPickup.position.copy(world.anchors.flashlight);
    flPickup.rotation.y = 0.9;
    flPickup.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    scene.add(flPickup);
    interactable(flPickup, 'Recoger linterna', () => {
      scene.remove(flPickup);
      removeInteractable(flPickup);
      world.refreshShadows();
      give('flashlight');
      audio.play('pickup');
      vm.setHolding(true);
      say('Encontraste una linterna. Presiona F para encenderla');
      objective('Encuentra la terminal del NOC');
    }, { hitRadius: 0.14 });

    // --- Puzzle 1: Nota_Turno (NOC) -> Placa_Fundacion (recepción) -> Pantalla_Terminal ---
    const nota = world.get('Nota_Turno');
    interactable(nota, 'Recoger nota', () => {
      const at = nota.getWorldPosition(new THREE.Vector3());
      nota.removeFromParent();
      removeInteractable(nota);
      give('note');
      audio.play('pickup');
      // La nota se lee como una hoja HTML en la escena (CSS3DRenderer)
      puzzles.showNote(at, { title: 'Nota del turno', body: nota.userData.texto });
      say('Revisa tus objetos con TAB', 3000);
      objective('Busca la placa de recepción');
    }, { hitRadius: 0.15 });

    const placa = world.get('Placa_Fundacion');
    interactable(placa, 'Leer placa', () => {
      puzzles.readPlaca(); // texto 3D extruido (TextGeometry) frente a la placa
      say(`Placa: "${placa.userData.texto}"`, 4500);
      if (hasItem('note') && !world.panel.opened) objective('Ingresa el código en la terminal del NOC');
    });

    interactable(world.get('Pantalla_Terminal'), 'Usar terminal', () => {
      if (world.panel.opened) return say('El panel de seguridad ya está abierto');
      if (!hasItem('note')) objective('Encuentra el código de la terminal');
      openTerminal();
    });

    // --- Puzzles 2, 3 y 4 + llaves (puzzles.jsx) ---
    puzzles = setupPuzzles({
      scene, world, camera, interactable, removeInteractable, give, takeItem, hasItem, say, objective, audio, html3d,
      flashlightOn: () => flashlightOn,
      openKeypad,
      openReboot: () => openTerminal('reboot'),
    });

    // --- Puertas: las libres se abren con clic; las bloqueadas explican qué falta ---
    // La de la sala de racks se abre USANDO la tarjeta de acceso del inventario (SCRUM-16: usar un objeto en el lugar correcto).
    // La tarjeta se conserva: también es la "llave" del lector verde de la puerta blindada.
    const REQUIRES = { Puerta_NOC_Racks: 'tarjeta' };
    const LOCKED_MSG = {
      Puerta_NOC_Racks: 'BLOQUEADA: requiere la tarjeta de acceso (está en el panel junto a la terminal)',
      Puerta_Racks_Bodega: 'BLOQUEADA: no hay energía en esta puerta (tablero del cuarto eléctrico)',
    };
    for (const door of world.doors) {
      if (door.final) {
        interactable(door.object, 'Puerta blindada', () => puzzles.useFinalDoor());
        continue;
      }
      interactable(door.object, REQUIRES[door.name] ? 'Usar tarjeta de acceso' : 'Abrir puerta', () => {
        const item = REQUIRES[door.name];
        if (item && hasItem(item)) {
          world.openDoor(door);
          removeInteractable(door.object);
          audio.play('door', { at: door.object.getWorldPosition(new THREE.Vector3()), volume: 0.6 });
          say('Usaste la tarjeta de acceso: puerta desbloqueada');
          objective('Explora la sala de racks (está a oscuras): busca la llave roja');
          return;
        }
        if (door.locked) {
          audio.play('error', { volume: 0.5 });
          return say(LOCKED_MSG[door.name] ?? 'Bloqueada');
        }
        world.openDoor(door);
        removeInteractable(door.object);
        audio.play('door', { at: door.object.getWorldPosition(new THREE.Vector3()), volume: 0.6, rate: 1.3 });
      });
    }

    // --- Física (SCRUM-32): cajas de cartón que se empujan, levantan y lanzan ---
    physics = createPhysics(scene, world, (at, strength) => audio.play('thud', { at, volume: 0.3 + strength * 0.7 }));
    const BOX_SPOTS = [
      [9.2, -19.6, 0.5], [9.25, -19.6, 0.4, 1.05], [10.1, -20.3, 0.45], [8.4, -21.4, 0.55], // pasillo
      [21.5, -3.2, 0.5], [21.6, -3.2, 0.4, 1.05], [24.2, -4.6, 0.5], [27, -3.4, 0.45],        // bodega
    ];
    const free = (x, z, half) => !world.collides(new THREE.Vector3(x, 0, z), half + 0.05);
    for (const [x, z, size, y] of BOX_SPOTS) {
      if (!free(x, z, size / 2)) continue;
      const mesh = physics.addBox(x, y ?? size / 2 + 0.01, z, size, Math.random() * Math.PI);
      interactable(mesh, 'Levantar caja', () => physics.grab(mesh.userData.box));
    }

    // --- Audio posicional de los racks (SCRUM-33) ---
    for (const [x, z] of [[24, -20], [32, -30], [38, -22], [20, -36]]) scene.add(audio.addRack(new THREE.Vector3(x, 1.2, z)));

    // --- Glitch TSL en el video wall y monitores (SCRUM-35). Sin WebGPU queda en null y no pasa nada ---
    // Se crea antes del precalentado: el shader GLSL de las pantallas queda compilado; la parte TSL arranca sola
    glitch = createGlitchScreens(['M_VideoWall', 'M_Monitor0', 'M_Monitor1'].map(world.material).filter((m) => m?.emissiveMap));

    // La linterna no usa batería: las pilas que trae el mapa de Blender se quitan de la escena
    const pilasEnMapa = [];
    mapa.scene.traverse((o) => { if (o.userData.tipo === 'pilas') pilasEnMapa.push(o); });
    pilasEnMapa.forEach((p) => p.removeFromParent());
    world.refreshShadows();

    // --- Plano escondido: al recogerlo aparece el minimapa en la esquina ---
    interactable(world.plano, 'Recoger plano', () => {
      world.plano.removeFromParent();
      removeInteractable(world.plano);
      // El plano no ocupa espacio en el inventario: se "usa" al instante como minimapa
      minimap = createMinimap(world);
      setUi({ hasMap: true });
      say('Plano de planta: ahora ves el mapa en la esquina. [M] para ampliarlo', 5000);
      objective('Explora la instalación');
    }, { hitRadius: 0.3 });

    // --- Precalentado: compilar todos los shaders antes de "Comenzar" ---
    // WebGL compila cada material la primera vez que se dibuja; con 16 luces y sombras eso congelaba
    // los primeros segundos de juego. Se compila todo aquí, con la pantalla de carga todavía visible:
    // mundo, brazos con la linterna en la mano, contorno de resaltado y postprocesado.
    setUi({ overlayText: 'Preparando gráficos...' });
    vm.setHolding(true);
    outline.selectedObjects = [flPickup];
    // Lo que empieza oculto (texto 3D de la placa, chispas...) también se compila ahora: si no, la primera
    // vez que aparece congela el juego un momento mientras WebGL compila su shader
    const hidden = [];
    scene.traverse((o) => { if (!o.visible && (o.isMesh || o.isPoints)) hidden.push(o); });
    hidden.forEach((o) => (o.visible = true));
    try {
      await Promise.all([renderer.compileAsync(scene, camera), renderer.compileAsync(vm.scene, camera)]);
    } catch (err) {
      console.warn('Precompilación de shaders incompleta', err); // el juego igual compila al dibujar
    }
    hidden.forEach((o) => (o.visible = false));
    if (listeners.signal.aborted) return;
    composer.render(0); // primer cuadro: termina de enlazar los programas y llena los mapas de sombra
    outline.selectedObjects = [];
    vm.setHolding(false);
    warming = false;

    state = 'ready';
    loadSeconds = (performance.now() - loadStart) / 1000;
    setUi({ overlayText: 'Tienes 10 minutos para escapar del datacenter', overlayButton: 'Comenzar' });
    if (import.meta.env.DEV) devShot();
  });

  // Solo en desarrollo: ?cam=x,y,z,yaw,pitch&give=flashlight,note,plano&open=1 para revisar escenas sin jugar
  function devShot() {
    const q = new URLSearchParams(location.search);
    if (!q.has('cam')) return;
    const [x, y, z, yaw, pitch] = q.get('cam').split(',').map(Number);
    camera.position.set(x, y, z);
    camera.rotation.set(THREE.MathUtils.degToRad(pitch || 0), THREE.MathUtils.degToRad(yaw || 0), 0, 'YXZ');
    for (const id of (q.get('give') || '').split(',').filter(Boolean)) {
      if (id !== 'plano') give(id);
      if (id === 'flashlight') {
        vm.setHolding(true);
        if (q.get('flash') !== '0') setFlashlight(true);
      }
      if (id === 'plano') {
        minimap = createMinimap(world);
        setUi({ hasMap: true, mapBig: q.has('big') });
      }
    }
    if (q.has('open')) world.doors.filter((d) => !d.final).forEach(world.openDoor);
    if (q.has('panel')) world.panel.open();
    if (q.has('t')) timeLeft = Number(q.get('t'));
    if (q.has('power')) puzzles.debugPower();
    if (q.has('safe')) puzzles.submitSafe('0127');
    if (q.has('drawers')) puzzles.debugDrawers(q.get('drawers').split(',').map(Number));
    if (q.has('keys')) { ['tarjeta', 'llave_roja', 'usb'].forEach(give); ['tarjeta', 'roja', 'usb'].forEach(puzzles.found); }
    if (q.has('read')) puzzles.readPlaca();
    if (q.has('nota')) {
      camera.updateMatrixWorld();
      const at = camera.position.clone().add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(1.2)).setY(1.0);
      puzzles.showNote(at, { title: 'Nota del turno', body: world.get('Nota_Turno').userData.texto, style: q.get('nota') });
    }
    setUi({ overlayOpen: false, invOpen: q.has('inv') });
    state = 'playing';
    if (q.has('term')) openTerminal(q.get('term') || 'password');
    if (q.has('keypad')) openKeypad();
    if (q.has('say')) say(q.get('say'), 60000);
  }

  // --- Movimiento con colisiones ---
  // La dirección sale de hacia dónde mira la cámara (solo el giro horizontal) y world.move la recorre
  // deslizándose por paredes y muebles (ver world.jsx)
  const RADIUS = 0.3;
  const EYE = 1.7;
  const fwd = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3();
  function walk(dt, f, r, sprint) {
    camera.getWorldDirection(fwd).setY(0).normalize();
    right.crossVectors(fwd, UP);
    const dx = fwd.x * f + right.x * r, dz = fwd.z * f + right.z * r;
    const len = Math.hypot(dx, dz);
    if (!len) return;
    const speed = (sprint ? 4.6 : 2.8) * dt;
    world.move(camera.position, (dx / len) * speed, (dz / len) * speed, RADIUS);
  }

  const timer = new THREE.Timer();
  const camDir = new THREE.Vector3();
  let bob = 0;
  let raf;
  function animate(now) {
    raf = requestAnimationFrame(animate);
    timer.update(now);
    const dt = Math.min(timer.getDelta(), 0.05);
    const t = timer.getElapsed();
    if (!world || warming) return; // todavía cargando el mapa o compilando shaders
    world.update(dt, t);

    // Se mide jugando (también en pausa: la escena se sigue dibujando igual); terminal y teclado no cuentan
    if (state === 'playing' || state === 'rebooting') adaptResolution(now);
    else perf.since = perf.frames = 0;

    let moving = 0;
    if (controls.isLocked && state === 'playing') {
      const sprint = keys.ShiftLeft || keys.ShiftRight;
      const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
      const r = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
      if (f || r) {
        walk(dt, f, r, sprint);
        moving = sprint ? 1 : 0.6;
      }
    }
    if (state === 'terminal' || state === 'keypad' || (controls.isLocked && (state === 'playing' || state === 'rebooting'))) {
      timeLeft = Math.max(0, timeLeft - dt);
      const s = Math.ceil(timeLeft);
      setUi({ time: `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`, timerAlert: timeLeft < 120 });
      if (timeLeft <= 0 && (state === 'playing' || state === 'terminal' || state === 'keypad')) endGame(false);
    }
    // Balanceo de cabeza al caminar
    bob += dt * (moving ? 7 + moving * 4 : 0);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, EYE + (moving ? Math.sin(bob * 2) * 0.035 : 0), 12, dt);

    // Aviso al entrar a una zona oscura sin luz (SCRUM-17)
    if (state === 'playing' && controls.isLocked) {
      const dark = world.isDark(camera.position) && !flashlightOn;
      if (dark && !darkWarned) say('Está demasiado oscuro para ver', 3000);
      darkWarned = dark;
    }
    const alert = state !== 'won' && timeLeft < 120;
    world.setAlert(alert);
    camera.getWorldDirection(camDir);
    puzzles.update(dt, t);
    physics.update(dt, camera, camDir);
    audio.update(dt, { isDark: world.isDark(camera.position), alert: alert && state !== 'lost' });
    // Glitch de las pantallas: leve con picos al azar; fuerte durante la alerta roja y el reinicio
    if (Math.random() < dt * 0.25) glitchSpike = 0.4 + Math.random() * 0.4;
    glitchSpike = Math.max(0, glitchSpike - dt * 1.5);
    glitch?.update(dt, t, glitchPaused ? 0 : state === 'rebooting' ? 1 : alert ? 0.8 : 0.12 + glitchSpike);

    if (vm) {
      const holding = !!physics.held;
      target = state === 'playing' && !holding && !puzzles.reading ? findTarget() : null;
      setUi({
        hint: holding ? '[clic] Soltar caja' : puzzles.reading ? '[clic] o [E] cerrar' : target ? `[clic] ${target.userData.interact.label}` : '',
        aiming: !!target,
      });
      outline.selectedObjects = target ? [target] : [];
      vm.update(dt, t, camera, moving, !!target);
    }
    if (minimap) {
      const canvas = document.getElementById('minimap');
      if (canvas) minimap.draw(canvas, camera);
      setUi({ zone: world.zoneAt(camera.position)?.name ?? '' });
    }

    // La linterna sale desde la mano derecha y apunta a la mira
    flashlight.position.set(0.16, -0.14, -0.1).applyQuaternion(camera.quaternion).add(camera.position);
    flashlight.target.position.copy(camera.position).addScaledVector(camDir, 8);
    // Con decaimiento físico (1/d²) una pared a 40 cm recibe ~25 veces más luz que una a 2 m y encandila.
    // Se mide la distancia a lo que hay delante y se atenúa: de cerca el brillo queda como a ~1.8 m.
    // Se mide aunque esté apagada (es barato) para que al encenderla frente a una pared no destelle
    raycaster.set(camera.position, camDir);
    const near = world.rayDistance(raycaster.ray, 2);
    const want = THREE.MathUtils.clamp((Math.max(near - 0.1, 0.05) / 1.8) ** 2, 0.02, 1); // la luz sale 10 cm por delante de la cámara
    // Baja de golpe al acercarse (sin destello) y sube suave al alejarse
    flashScale = want < flashScale || !flashlightOn ? want : THREE.MathUtils.damp(flashScale, want, 8, dt);
    flashlight.intensity = flashlightOn ? FLASH_POWER * flashScale * (0.97 + Math.random() * 0.03) : 0;
    // Los shaders propios (llave que brilla, tinta UV) leen el mismo haz de la linterna
    flashUniforms.uFlashPos.value.copy(flashlight.position);
    flashUniforms.uFlashDir.value.copy(camDir);
    flashUniforms.uFlashOn.value = flashlightOn ? 1 : 0;
    flashUniforms.uTime.value = t;

    fx.uniforms.time.value = t;
    fx.uniforms.danger.value = timeLeft < 120 ? 1 - timeLeft / 120 : 0;
    renderer.info.reset();
    if (composer.passes.length > 1) composer.render(dt);
    frameStats.calls = renderer.info.render.calls;
    frameStats.triangles = renderer.info.render.triangles;
    html3d.update(camera);
  }
  let glitchSpike = 0;
  let glitchPaused = false; // solo para perfilar en desarrollo
  const frameStats = { calls: 0, triangles: 0 };
  animate();

  on('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    applyScale(Math.min(scale, budgetScale())); // al agrandar la ventana se respeta el presupuesto de píxeles
    composer.setSize(innerWidth, innerHeight);
    html3d.resize();
    puzzles?.resize();
  });

  const api = {
    clickOverlay,
    submitTerminal,
    exitTerminal,
    submitKeypad,
    closeKeypad,
    keypadBeep,
    toggleMute,
    // Números para el panel de depuración (SCRUM-19)
    stats: () => ({
      ...frameStats,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      lights: world ? scene.children.filter((o) => o.isLight).length : 0,
      loadSeconds,
      glitch: glitch?.mode ?? 'sin pantallas',
      resolution: `${Math.round(innerWidth * BASE_PR * scale)}×${Math.round(innerHeight * BASE_PR * scale)} (${Math.round(scale * 100)} %)`,
    }),
    dispose() {
      listeners.abort();
      cancelAnimationFrame(raf);
      clearTimeout(msgTimeout);
      audio.stopAll();
      audio.listener.context.suspend();
      html3d.dispose();
      glitch?.dispose();
      controls.dispose();
      composer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
  if (import.meta.env.DEV) {
    // Prueba de recorrido completo (solo en desarrollo): para cada paso busca un punto ALCANZABLE caminando
    // desde donde está el jugador (relleno por inundación con el radio y las colisiones reales, puertas cerradas incluidas),
    // apunta con la mira como el jugador y hace clic con la misma lógica de findTarget (alcance, paredes, oscuridad).
    const STEP = 0.25;
    function reachableCells() {
      const key = (i, j) => `${i},${j}`;
      const p = new THREE.Vector3();
      const start = [Math.round(camera.position.x / STEP), Math.round(camera.position.z / STEP)];
      const seen = new Set([key(...start)]);
      const q = [start];
      while (q.length) {
        const [i, j] = q.pop();
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ni = i + di, nj = j + dj, k = key(ni, nj);
          if (seen.has(k) || Math.abs(ni) > 400 || Math.abs(nj) > 400) continue;
          if (world.collides(p.set(ni * STEP, 0, nj * STEP), RADIUS)) continue;
          seen.add(k);
          q.push([ni, nj]);
        }
      }
      return seen;
    }
    api.dev = {
      // Para perfilar: apagar efectos uno por uno y ver cuánto cuestan
      fx: { outline, bloom, fx, composer, renderer, flashlight, scene, camera,
        get vm() { return vm; },
        glitch(on) { glitchPaused = !on; },
        setScale(s) { perf.frozen = true; applyScale(s); }, // fija la escala (sin ajuste automático) para medir
        perf,
      },
      start() {
        controls.dispatchEvent({ type: 'lock' });
        return state;
      },
      flash: (on = true) => setFlashlight(on),
      ui: () => getUi(),
      reach: () => reachableCells().size, // celdas de 25 cm alcanzables caminando desde la cámara
      // Simula mantener teclas: f/r en -1..1, yaw en grados (0 = mirando a -z), a 60 cuadros por segundo
      walk(seconds, f, r, yawDeg, sprint = false) {
        if (yawDeg !== undefined) camera.rotation.set(0, THREE.MathUtils.degToRad(yawDeg), 0, 'YXZ');
        for (let i = 0; i < Math.round(seconds * 60); i++) walk(1 / 60, f, r, sprint);
        return [+camera.position.x.toFixed(3), +camera.position.z.toFixed(3)];
      },
      place(x, z, yawDeg = 0) {
        camera.position.set(x, EYE, z);
        camera.rotation.set(0, THREE.MathUtils.degToRad(yawDeg), 0, 'YXZ');
      },
      collides: (x, z, r = RADIUS) => world.collides(new THREE.Vector3(x, 0, z), r),
      world: () => world,
      use(key) {
        if (state !== 'playing') return { ok: false, why: `estado ${state}` };
        if (puzzles.reading) puzzles.closeReading();
        const objs = interactables.filter((o) => o.name === key || o.userData.interact?.label === key);
        if (!objs.length) return { ok: false, why: 'no es interactivo ahora' };
        const cells = reachableCells();
        const c = new THREE.Vector3();
        for (const obj of objs) {
          new THREE.Box3().setFromObject(obj).getCenter(c);
          const spots = [...cells]
            .map((s) => s.split(',').map(Number))
            .map(([i, j]) => ({ x: i * STEP, z: j * STEP, d: Math.hypot(i * STEP - c.x, j * STEP - c.z) }))
            .filter((s) => s.d >= 0.45 && s.d <= 2.2)
            .sort((a, b) => a.d - b.d);
          for (const s of spots) {
            camera.position.set(s.x, EYE, s.z);
            camera.lookAt(c);
            if (findTarget() !== obj) continue;
            obj.userData.interact.use();
            return { ok: true, at: [s.x, s.z], label: obj.userData.interact.label, msg: getUi().message, state };
          }
        }
        return { ok: false, why: `inalcanzable o no se puede apuntar (${cells.size} celdas alcanzables)` };
      },
    };
    window.__kp = api; // para medir rendimiento y probar el recorrido con scripts
  }
  return api;
}
