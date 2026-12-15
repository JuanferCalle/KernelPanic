import * as THREE from 'three';
import { CSS3DRenderer, CSS3DObject } from 'three/examples/jsm/renderers/CSS3DRenderer.js';
import { Font } from 'three/examples/jsm/loaders/FontLoader.js';
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js';
// DejaVu Sans Mono convertida al formato typeface de Three.js con Blender (licencia libre Bitstream Vera)
import fontData from './fonts/dejavu_mono.typeface.json';

const font = new Font(fontData);

// --- Texto 3D (TextGeometry): letras extruidas de verdad, con volumen, luz y sombra ---
// Optimización: curvas con 3 segmentos y bisel de 1 solo en letras grandes. Con 5 segmentos y bisel doble,
// "FUNDADA EN 1987" tenía 11 316 triángulos y cada número del tablero más de 1000 (ahora ~10 veces menos).
// No proyecta sombra: es pequeño y la sombra de la linterna lo volvería a dibujar cada cuadro.
export function text3D(text, { size = 0.08, depth = 0.015, color = 0x7dd3fc, emissive = 0.6 } = {}) {
  const bevel = size >= 0.06;
  const geo = new TextGeometry(text, { font, size, depth, curveSegments: 3, bevelEnabled: bevel, bevelThickness: depth * 0.3, bevelSize: size * 0.025, bevelSegments: 1 });
  geo.center();
  const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: emissive, metalness: 0.3, roughness: 0.35 });
  return new THREE.Mesh(geo, mat);
}

// --- HTML 3D (CSS3DRenderer): una hoja de papel en HTML ubicada en la escena, sobre el objeto ---
// Se dibuja con su propio renderer (elementos DOM con transformaciones CSS 3D) encima del canvas WebGL,
// así el texto es HTML real: nítido a cualquier distancia, con fuentes y estilos de CSS.
export function createHtml3D(container) {
  const renderer = new CSS3DRenderer();
  renderer.setSize(innerWidth, innerHeight);
  renderer.domElement.id = 'html3d';
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  let current = null;

  return {
    // Muestra una nota frente al objeto, mirando hacia el jugador
    show(anchor, camera, { title, body, style = 'paper' }) {
      this.hide();
      const el = document.createElement('div');
      el.className = `note3d ${style}`;
      el.innerHTML = `<h3></h3><p></p><small>[clic] o [E] para cerrar</small>`;
      el.querySelector('h3').textContent = title;
      el.querySelector('p').textContent = body;
      const obj = new CSS3DObject(el);
      // 1 px CSS = 1 mm en el mundo; la nota queda a medio camino entre el objeto y el jugador
      obj.scale.setScalar(0.0011);
      const toCam = camera.position.clone().sub(anchor);
      obj.position.copy(anchor).addScaledVector(toCam, Math.min(0.55, 0.9 / Math.max(toCam.length(), 0.01)));
      obj.position.y = Math.max(obj.position.y, camera.position.y - 0.25);
      obj.lookAt(camera.position);
      scene.add(obj);
      current = { obj, anchor: anchor.clone() };
    },
    hide() {
      if (!current) return;
      scene.remove(current.obj);
      current.obj.element.remove();
      current = null;
    },
    get open() {
      return !!current;
    },
    // Se cierra solo si el jugador se aleja
    update(camera) {
      if (current && camera.position.distanceTo(current.anchor) > 3.2) this.hide();
      renderer.render(scene, camera);
    },
    resize() {
      renderer.setSize(innerWidth, innerHeight);
    },
    dispose() {
      renderer.domElement.remove();
    },
  };
}
