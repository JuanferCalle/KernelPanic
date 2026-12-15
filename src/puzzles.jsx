import * as THREE from 'three';
import { glowWhenLit, uvInkMaterial, createSparks, lockRingMaterial } from './shaders.jsx';
import { text3D } from './hints.jsx';
import { makePanel } from './textures.jsx';
import { setUi } from './store.jsx';

// Puzzles del Sprint 3 y 4. Recorrido completo:
//   Sala de racks (oscura) -> llave roja que brilla con la linterna (SCRUM-25)
//   Enfriamiento (oscura)  -> inscripción en tinta UV con el orden de los interruptores (SCRUM-29)
//   Cuarto eléctrico       -> tablero de 4 interruptores; el orden correcto restaura la energía (SCRUM-26)
//   Bodega (con energía)   -> cajones con la combinación y caja fuerte con la llave USB (SCRUM-27)
//   Bóveda                 -> puerta blindada con 3 cerraduras y reinicio desde la consola (SCRUM-31)
export const SWITCH_ORDER = [3, 1, 4, 2];
export const SAFE_CODE = '0127'; // la nota dice 0x7F (hexadecimal) = 127
export const KEYS = {
  tarjeta: { item: 'tarjeta', lock: 'Cerradura_Verde', name: 'la tarjeta de acceso' },
  roja: { item: 'llave_roja', lock: 'Cerradura_Roja', name: 'la llave roja' },
  usb: { item: 'usb', lock: 'Cerradura_Azul', name: 'la llave USB' },
};

export function setupPuzzles(ctx) {
  const { scene, world, camera, interactable, removeInteractable, give, takeItem, hasItem, say, objective, audio, html3d } = ctx;
  const sparks = createSparks(scene);
  const updaters = [sparks.update];
  const keysFound = { tarjeta: false, roja: false, usb: false };
  const found = (k) => {
    keysFound[k] = true;
    setUi({ keys: { ...keysFound } });
  };

  // Anima una propiedad numérica hacia `to` (aperturas de cajones, puertas, palancas)
  function tween(obj, key, to, speed) {
    updaters.push(function step(dt) {
      const v = obj[key];
      const next = v < to ? Math.min(to, v + speed * dt) : Math.max(to, v - speed * dt);
      obj[key] = next;
      if (next === to) updaters.splice(updaters.indexOf(step), 1);
    });
  }
  const led = (color, pos, size = 0.018) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(size, 10, 8), new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: 2.5 }));
    m.position.copy(pos);
    scene.add(m);
    return m;
  };

  // ---------- SCRUM-25: llave roja (zona oscura, brilla al recibir la luz) ----------
  const llaveRoja = world.get('Llave_Roja');
  llaveRoja.traverse((o) => { if (o.isMesh) o.material = glowWhenLit(o.material, 0xff3322, 5); });
  interactable(llaveRoja, 'Recoger llave roja', () => {
    llaveRoja.removeFromParent();
    removeInteractable(llaveRoja);
    give('llave_roja');
    found('roja');
    audio.play('pickup');
    say('Llave roja (1 de las 3 llaves de la salida): va en la cerradura roja de la puerta blindada, al fondo de la bóveda. Guárdala para el final', 6000);
    if (!powered) objective('La bodega no tiene energía: busca el tablero del cuarto eléctrico (por enfriamiento)');
  }, { hitRadius: 0.16, range: 2.6 });
  world.get('Llave_Verde')?.removeFromParent(); // en este diseño la tercera "llave" es la tarjeta de acceso

  // ---------- SCRUM-29: placa con texto 3D y pista en tinta UV ----------
  const placa = world.get('Placa_Fundacion');
  const placaText = text3D('FUNDADA EN 1987', { size: 0.07, color: 0xfbbf24, emissive: 0.8 });
  placaText.visible = false;
  scene.add(placaText);
  const placaPos = placa.getWorldPosition(new THREE.Vector3());
  let reading = null; // { close() } de la pista abierta (HTML 3D o texto 3D)
  function closeReading() {
    reading?.close();
    reading = null;
  }
  // Nota en HTML 3D frente a `anchor` (se cierra con clic, E o al alejarse)
  function showNote(anchor, opts) {
    closeReading();
    html3d.show(anchor, camera, opts);
    reading = { close: () => html3d.hide(), html: true };
    audio.play('beep', { volume: 0.4 });
  }
  function readPlaca() {
    closeReading();
    const toCam = camera.position.clone().sub(placaPos).setY(0).normalize();
    placaText.position.copy(placaPos).addScaledVector(toCam, 0.35).add(new THREE.Vector3(0, 0.22, 0));
    placaText.lookAt(camera.position.x, placaText.position.y, camera.position.z);
    placaText.scale.setScalar(0.01);
    placaText.visible = true;
    tween(placaText.scale, 'x', 1, 4); tween(placaText.scale, 'y', 1, 4); tween(placaText.scale, 'z', 1, 4);
    reading = { close: () => (placaText.visible = false), anchor: placaPos };
  }
  updaters.push((dt, t) => {
    if (placaText.visible) placaText.position.y += Math.sin(t * 2) * 0.0006;
    if (reading?.anchor && camera.position.distanceTo(reading.anchor) > 3.2) closeReading();
    if (reading?.html && !html3d.open) reading = null; // html3d la cerró por distancia
  });

  // Inscripción en tinta UV: en la pared del Enfriamiento junto a la puerta del cuarto eléctrico.
  // Se busca la pared con un rayo contra el índice de colisiones para no depender de coordenadas a mano.
  const inkTex = makePanel(512, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#fff';
    g.font = 'bold 38px monospace';
    g.fillText('ARRANQUE DEL TABLERO:', 18, 70);
    g.font = 'bold 70px monospace';
    g.fillText(SWITCH_ORDER.join('>'), 30, 170);
    g.font = '24px monospace';
    g.fillText('si salta la chispa: de nuevo', 18, 236);
  }).texture;
  const ink = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.55), uvInkMaterial(inkTex));
  {
    const from = new THREE.Vector3(44.2, 1.6, -27.5);
    const ray = new THREE.Ray(from, new THREE.Vector3(0, 0, -1));
    const d = world.rayDistance(ray, 5);
    ink.position.copy(from).addScaledVector(ray.direction, d - 0.012);
    ink.lookAt(from.x, from.y, from.z + 1);
  }
  scene.add(ink);
  interactable(ink, 'Examinar la mancha', () => {
    if (!ctx.flashlightOn()) return say('Solo se ve una mancha borrosa en la pared. Alúmbrala con la linterna');
    showNote(ink.position, { title: 'Tinta UV', body: `Arranque del tablero eléctrico: ${SWITCH_ORDER.join(' → ')}. Si salta la chispa, empieza otra vez.`, style: 'uv' });
    objective('Activa los interruptores del cuarto eléctrico en el orden de la pista');
  }, { range: 3 });

  // ---------- SCRUM-26: tablero eléctrico ----------
  let powered = false;
  // Número de cada interruptor en texto 3D (TextGeometry) debajo de la palanca, mirando hacia el cuarto (-x)
  for (let i = 1; i <= 6; i++) {
    const obj = world.get(`Interruptor_${i}`);
    if (!obj) continue;
    const label = text3D(String(i), { size: 0.04, depth: 0.004, color: 0xe5e7eb, emissive: 0.35 });
    label.position.copy(obj.getWorldPosition(new THREE.Vector3())).add(new THREE.Vector3(-0.01, -0.1, 0));
    label.rotation.y = -Math.PI / 2;
    scene.add(label);
  }
  // Los interruptores empiezan abajo (apagados); al activarlos la manija gira sobre el eje z hacia arriba
  const DOWN = Math.PI / 2;
  // Cada interruptor es un mesh con 2 materiales (Group con 2 hijos): solo gira la manija metálica
  const leverOf = (obj) => obj.children.find((c) => c.material?.name === 'M_metalClaro') ?? obj;
  const switches = [1, 2, 3, 4].map((i) => {
    const obj = world.get(`Interruptor_${i}`);
    const pos = obj.getWorldPosition(new THREE.Vector3());
    const light = led(0xff2a1a, pos.clone().add(new THREE.Vector3(-0.035, 0.09, 0)), 0.012);
    const handle = leverOf(obj);
    const base = handle.rotation.z;
    handle.rotation.z = base + DOWN;
    return { i, obj, handle, pos, light, on: false, base };
  });
  for (const i of [5, 6]) {
    const obj = world.get(`Interruptor_${i}`);
    if (obj) leverOf(obj).rotation.z += DOWN;
  }
  const seq = [];
  function setSwitch(s, on) {
    s.on = on;
    tween(s.handle.rotation, 'z', s.base + (on ? 0 : DOWN), 8);
    s.light.material.emissive.set(on ? 0x22ff66 : 0xff2a1a);
  }
  for (const s of switches) {
    interactable(s.obj, `Interruptor ${s.i}`, () => {
      if (powered) return say('La energía ya está restablecida');
      if (s.on) return;
      setSwitch(s, true);
      audio.play('click', { at: s.pos });
      seq.push(s.i);
      if (SWITCH_ORDER[seq.length - 1] !== s.i) {
        // Secuencia incorrecta: chispazo y todo vuelve a apagarse
        sparks.burst(s.pos.clone().add(new THREE.Vector3(-0.05, 0, 0)), new THREE.Vector3(-1, 0.3, 0));
        audio.play('zap', { at: s.pos });
        say('¡Chispazo! Los interruptores se apagaron. Vuelve a intentarlo');
        seq.length = 0;
        setTimeout(() => switches.forEach((x) => setSwitch(x, false)), 350);
        return;
      }
      if (seq.length === SWITCH_ORDER.length) restorePower();
    }, { hitRadius: 0.07 });
  }
  for (const i of [5, 6]) {
    const obj = world.get(`Interruptor_${i}`);
    if (obj) interactable(obj, `Interruptor ${i}`, () => say('Este circuito está quemado: no responde'), { hitRadius: 0.07 });
  }
  const palanca = world.get('Palanca_Principal');
  interactable(palanca, 'Palanca principal', () => {
    if (powered) return say('Energía restablecida');
    say('La palanca está trabada: primero arranca los circuitos en orden');
  }, { hitRadius: 0.1 });

  const safeLed = led(0xff2a1a, new THREE.Vector3(31.12, 0.78, -2.15), 0.012);
  world.get('CajaFuerte_Puerta').attach(safeLed); // se mueve con la puerta
  function restorePower() {
    powered = true;
    tween(palanca.rotation, 'z', palanca.rotation.z + 1.3, 2.5); // baja hacia el jugador
    audio.play('power');
    world.restorePower('Bodega', new THREE.Vector3(25, 2.6, -3.6)); // la luz queda sobre el gabinete y la caja fuerte
    world.doors.find((d) => d.name === 'Puerta_Racks_Bodega').locked = false;
    safeLed.material.emissive.set(0x22ff66);
    say('Energía restablecida: la bodega tiene luz y su puerta se desbloqueó', 5000);
    objective('Bodega: busca la combinación en los cajones del gabinete (al fondo a la derecha, entrando desde la sala de racks) y abre la caja fuerte');
  }

  // Caja de llaves del cuarto eléctrico: cerradura electromagnética
  const cajaLlaves = world.get('Caja_Llaves');
  interactable(cajaLlaves, 'Caja de llaves', () => {
    const roja = hasItem('llave_roja') ? ' (la llave roja no va aquí: es para la puerta blindada de la bóveda)' : '';
    if (!powered) return say(`Cerradura electromagnética sin energía${roja}`, roja ? 5500 : 3000);
    say(`Caja de llaves vacía. Etiqueta: "combinación de la caja fuerte → cajones del gabinete de la bodega"${roja}`, 6500);
  }, { hitRadius: 0.15 });

  // ---------- SCRUM-27: cajones y caja fuerte ----------
  const notePaper = new THREE.Mesh(
    new THREE.PlaneGeometry(0.16, 0.11),
    new THREE.MeshStandardMaterial({
      roughness: 0.9,
      map: makePanel(256, 176, (g, w, h) => {
        g.fillStyle = '#f5f0dc'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#1e3a8a'; g.font = 'bold 22px monospace';
        g.fillText('CAJA FUERTE', 16, 42);
        g.font = 'bold 46px monospace'; g.fillText('0x7F', 16, 110);
        g.font = '16px monospace'; g.fillText('4 dígitos, en decimal', 16, 152);
      }).texture,
    })
  );
  notePaper.rotation.set(-Math.PI / 2, 0, Math.PI); // el texto se lee desde el frente del gabinete
  const drawerUses = [];
  for (let i = 1; i <= 4; i++) {
    const drawer = world.get(`Cajon_${i}`);
    const closedZ = drawer.position.z;
    let open = false;
    if (i === 3) {
      // Sobre el fondo del cajón, en la parte que sale al abrirlo (el frente mira hacia -z)
      const box = new THREE.Box3().setFromObject(drawer);
      notePaper.position.set((box.min.x + box.max.x) / 2, box.max.y + 0.003, box.min.z + 0.14);
      scene.add(notePaper);
      drawer.attach(notePaper);
    }
    interactable(drawer, `Cajón ${i}`, drawerUses[i - 1] = () => {
      open = !open;
      tween(drawer.position, 'z', open ? closedZ - 0.34 : closedZ, 1.4); // el frente mira hacia -z
      audio.play('drawer', { at: drawer.getWorldPosition(new THREE.Vector3()), rate: open ? 1 : 0.85 });
      if (open && i !== 3) say('Vacío. Prueba con otro cajón');
      if (open && i === 3 && notePaper.parent) say('Hay una nota dentro del cajón');
    }, { hitRadius: 0.12 });
  }
  interactable(notePaper, 'Recoger nota', () => {
    const at = notePaper.getWorldPosition(new THREE.Vector3()).setY(1.2);
    notePaper.removeFromParent();
    removeInteractable(notePaper);
    give('nota_caja');
    audio.play('pickup');
    showNote(at, {
      title: 'Nota del técnico',
      body: 'Combinación de la caja fuerte: 0x7F. El panel pide 4 dígitos en decimal.',
    });
    objective('Abre la caja fuerte de la bodega');
  }, { hitRadius: 0.1 });

  const safeDoor = world.get('CajaFuerte_Puerta');
  let safeOpen = false;
  interactable(safeDoor, 'Caja fuerte', () => {
    if (safeOpen) return;
    if (!powered) return say('El teclado de la caja fuerte está apagado: no hay energía');
    if (!hasItem('nota_caja')) say('No conoces la combinación: revisa los cajones del gabinete, al otro lado de la bodega', 5000);
    ctx.openKeypad();
  }, { hitRadius: 0.2 });
  function submitSafe(code) {
    if (safeOpen) return true; // p. ej. Enter dos veces antes de que se cierre el teclado
    if (code === SAFE_CODE) {
      safeOpen = true;
      audio.play('ok');
      takeItem('nota_caja');
      tween(safeDoor.rotation, 'y', safeDoor.rotation.y - 1.7, 1.6);
      removeInteractable(safeDoor);
      const usb = world.get('Llave_Azul');
      // Brillo azul suave para que se vea dentro de la caja (el interior queda en sombra)
      usb.traverse((o) => {
        if (!o.isMesh) return;
        o.material = o.material.clone();
        o.material.emissive.set(0x3b82f6);
        o.material.emissiveIntensity = 1.6;
      });
      interactable(usb, 'Recoger llave USB', () => {
        usb.removeFromParent();
        removeInteractable(usb);
        give('usb');
        found('usb');
        audio.play('pickup');
        say('Llave USB: la última cerradura de la puerta blindada');
        objective('Ve a la bóveda y abre la puerta blindada');
      }, { hitRadius: 0.15, range: 2.6 });
      return true;
    }
    audio.play('error');
    return false;
  }

  // ---------- SCRUM-31: puerta blindada con 3 cerraduras ----------
  const locks = Object.entries(KEYS).map(([key, k]) => {
    const obj = world.get(k.lock);
    const pos = obj.getWorldPosition(new THREE.Vector3());
    const ring = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), lockRingMaterial());
    ring.position.copy(pos).add(new THREE.Vector3(-0.05, 0, 0));
    ring.rotation.y = -Math.PI / 2; // mira hacia la bóveda (-x)
    scene.add(ring);
    return { key, ...k, obj, ring, inserted: false, flash: 0 };
  });
  function insert(lock) {
    if (lock.inserted || !hasItem(lock.item)) return false;
    lock.inserted = true;
    takeItem(lock.item); // ya no tiene más usos
    lock.ring.material.uniforms.uColor.value.set(0x22ff66);
    lock.flash = 1;
    audio.play('ok', { at: lock.obj.getWorldPosition(new THREE.Vector3()) });
    return true;
  }
  const missing = () => locks.filter((l) => !l.inserted);
  function lockMessage() {
    const m = missing();
    if (!m.length) return say('Las 3 cerraduras están activas. Usa la puerta para reiniciar el sistema');
    m.forEach((l) => (l.flash = 1));
    audio.play('error');
    say(`Faltan ${m.length} ${m.length === 1 ? 'llave' : 'llaves'}: ${m.map((l) => l.name).join(', ')}`, 4500);
  }
  for (const l of locks) {
    interactable(l.obj, `Cerradura (${l.name})`, () => {
      if (l.inserted) return say('Esta cerradura ya está activa');
      if (!insert(l)) {
        l.flash = 1;
        audio.play('error');
        return say(`Esta cerradura necesita ${l.name}`);
      }
      say(`Cerradura activada (${3 - missing().length}/3)`);
    }, { hitRadius: 0.12 });
  }
  updaters.push((dt) => {
    for (const l of locks) {
      l.flash = Math.max(0, l.flash - dt * 1.5);
      l.ring.material.uniforms.uFlash.value = l.flash;
    }
  });
  // Clic en la puerta: se usan las llaves que se tengan; si están las 3, se abre la consola de reinicio
  function useFinalDoor() {
    locks.forEach(insert);
    if (missing().length) return lockMessage();
    ctx.openReboot();
  }

  return {
    submitSafe,
    useFinalDoor,
    closeReading,
    get reading() {
      return !!reading;
    },
    get powered() {
      return powered;
    },
    readPlaca,
    found,
    showNote,
    // Solo para revisar escenas en desarrollo (?power)
    debugPower() {
      if (!powered) restorePower();
    },
    debugDrawers: (which) => which.forEach((i) => drawerUses[i - 1]?.()),
    update(dt, t) {
      for (const u of [...updaters]) u(dt, t);
    },
    resize: sparks.resize,
  };
}
