import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { makePanel } from './textures.jsx';

// Objetos con física (SCRUM-32) usando cannon-es.
//   - Cajas de cartón con cuerpo dinámico: gravedad, rebote, rozamiento y choques entre ellas.
//   - El jugador es una esfera cinemática: al caminar contra una caja la empuja.
//   - Se pueden levantar con clic y soltar (o lanzar) con otro clic.
// Las paredes y muebles no se duplican en cannon: después de cada paso se consulta el mismo
// índice de colisiones del mapa (STRtree, world.collides) y si una caja entró en un muro se la
// devuelve y rebota. El piso sí es un plano de cannon.
export function createPhysics(scene, world, onImpact) {
  const pw = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  pw.broadphase = new CANNON.SAPBroadphase(pw);
  pw.allowSleep = true;
  const cardboard = new CANNON.Material('carton');
  const floorMat = new CANNON.Material('piso');
  pw.addContactMaterial(new CANNON.ContactMaterial(cardboard, floorMat, { friction: 0.45, restitution: 0.35 }));
  pw.addContactMaterial(new CANNON.ContactMaterial(cardboard, cardboard, { friction: 0.5, restitution: 0.2 }));

  const floor = new CANNON.Body({ mass: 0, material: floorMat, shape: new CANNON.Plane() });
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  pw.addBody(floor);

  // Jugador: esfera cinemática (no la mueve la física, empuja a los demás)
  const player = new CANNON.Body({ mass: 0, type: CANNON.Body.KINEMATIC, shape: new CANNON.Sphere(0.32) });
  pw.addBody(player);

  // Textura de cartón con cinta y flechas "este lado arriba"
  const tex = makePanel(256, 256, (g, w, h) => {
    g.fillStyle = '#a77a4a';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(60,35,10,${Math.random() * 0.08})`;
      g.fillRect(Math.random() * w, Math.random() * h, 2, 1 + Math.random() * 6);
    }
    g.fillStyle = '#c9a77c';
    g.fillRect(w * 0.42, 0, w * 0.16, h);
    g.strokeStyle = '#3b2a18';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(40, 90); g.lineTo(60, 60); g.lineTo(80, 90); g.moveTo(60, 60); g.lineTo(60, 120);
    g.stroke();
    g.fillStyle = '#3b2a18';
    g.font = 'bold 18px monospace';
    g.fillText('SRV-PARTS', 140, 220);
  }).texture;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 });

  const boxes = [];
  function addBox(x, y, z, size = 0.5, rotY = 0) {
    const half = size / 2;
    const body = new CANNON.Body({ mass: 4 * size, material: cardboard, shape: new CANNON.Box(new CANNON.Vec3(half, half, half)), linearDamping: 0.05, angularDamping: 0.1 });
    body.position.set(x, y, z);
    body.quaternion.setFromEuler(0, rotY, 0);
    body.sleepSpeedLimit = 0.15;
    pw.addBody(body);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    const box = { body, mesh, half, prev: new CANNON.Vec3().copy(body.position) };
    mesh.userData.box = box;
    body.addEventListener('collide', (e) => {
      const v = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (v > 1.2) onImpact?.(mesh.position, Math.min(1, v / 6));
    });
    boxes.push(box);
    return mesh;
  }

  let held = null;
  const probe = new THREE.Vector3();
  const holdPoint = new THREE.Vector3();
  return {
    boxes,
    addBox,
    get held() {
      return held;
    },
    // Levantar: la caja pasa a ser cinemática y sigue un punto frente a la cámara
    grab(box) {
      held = box;
      box.body.type = CANNON.Body.KINEMATIC;
      box.body.velocity.setZero();
      box.body.angularVelocity.setZero();
    },
    // Soltar con un pequeño impulso en la dirección de la mirada
    release(dir) {
      if (!held) return;
      const b = held.body;
      b.type = CANNON.Body.DYNAMIC;
      b.wakeUp();
      b.velocity.set(dir.x * 3.5, dir.y * 3.5 + 1, dir.z * 3.5);
      b.angularVelocity.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      held = null;
    },
    update(dt, camera, camDir) {
      player.position.set(camera.position.x, 0.4, camera.position.z);
      if (held) {
        holdPoint.copy(camera.position).addScaledVector(camDir, 1.0);
        holdPoint.y = Math.max(held.half + 0.05, holdPoint.y - 0.25);
        // no meter la caja en la pared: si el punto choca, se queda donde estaba
        if (!world.collides(holdPoint, held.half * 0.9)) held.body.position.set(holdPoint.x, holdPoint.y, holdPoint.z);
        held.body.quaternion.setFromEuler(0, Math.atan2(camDir.x, camDir.z), 0);
      }
      for (const b of boxes) b.prev.copy(b.body.position);
      pw.fixedStep(1 / 60, dt);
      for (const b of boxes) {
        const p = b.body.position;
        // Muros y muebles del mapa: si la caja entró, vuelve a la posición anterior y rebota
        probe.set(p.x, p.y, p.z);
        if (b !== held && p.y < 1.9 && world.collides(probe, b.half * 0.85)) {
          p.x = b.prev.x;
          p.z = b.prev.z;
          b.body.velocity.x *= -0.35;
          b.body.velocity.z *= -0.35;
        }
        if (p.y < -1) { p.set(b.prev.x, 1, b.prev.z); b.body.velocity.setZero(); } // por si acaso
        b.mesh.position.set(p.x, p.y, p.z);
        b.mesh.quaternion.set(b.body.quaternion.x, b.body.quaternion.y, b.body.quaternion.z, b.body.quaternion.w);
      }
    },
  };
}
