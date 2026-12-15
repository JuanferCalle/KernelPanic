import * as THREE from 'three';

// Shaders propios en GLSL (WebGL). Los efectos que dependen de la linterna leen los mismos
// uniforms: posición, dirección y apertura del haz, que game.jsx actualiza en cada cuadro.
export const flashUniforms = {
  uFlashPos: { value: new THREE.Vector3() },
  uFlashDir: { value: new THREE.Vector3(0, 0, -1) },
  uFlashCos: { value: Math.cos(Math.PI / 4.7) }, // coseno del ángulo del cono (mismo que la SpotLight)
  uFlashOn: { value: 0 },
  uTime: { value: 0 },
};

// Cuánto alumbra la linterna un punto del mundo: 1 en el centro del haz, 0 fuera del cono o lejos.
// Se comparte entre los shaders como texto GLSL.
const FLASH_GLSL = /* glsl */ `
  uniform vec3 uFlashPos;
  uniform vec3 uFlashDir;
  uniform float uFlashCos;
  uniform float uFlashOn;
  uniform float uTime;
  float flashAmount(vec3 worldPos) {
    vec3 toP = worldPos - uFlashPos;
    float dist = length(toP);
    float cosA = dot(toP / max(dist, 1e-4), normalize(uFlashDir));
    float cone = smoothstep(uFlashCos, mix(uFlashCos, 1.0, 0.55), cosA); // borde suave del haz
    float reach = 1.0 - smoothstep(4.0, 9.0, dist);                    // se pierde a ~9 m
    return cone * reach * uFlashOn;
  }
`;

// --- 1. Brillo al recibir la luz (SCRUM-25: la llave roja "brilla al recibir luz") ---
// Se inyecta en el MeshStandardMaterial existente (onBeforeCompile): conserva el PBR del latón
// y suma emisión solo donde cae el haz de la linterna, con un pulso suave.
export function glowWhenLit(material, color = 0xff3322, strength = 4) {
  const m = material.clone();
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, flashUniforms, { uGlowColor: { value: new THREE.Color(color) }, uGlowStrength: { value: strength } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGlowWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvGlowWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vGlowWorld;\nuniform vec3 uGlowColor;\nuniform float uGlowStrength;\n${FLASH_GLSL}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float lit = flashAmount(vGlowWorld);
        totalEmissiveRadiance += uGlowColor * uGlowStrength * lit * (0.75 + 0.25 * sin(uTime * 6.0));`
      );
  };
  m.customProgramCacheKey = () => 'glowWhenLit';
  return m;
}

// --- 2. Tinta UV (SCRUM-29: pista en zona oscura) ---
// El texto solo aparece donde lo alumbra la linterna; sin ella se ve una mancha borrosa.
// `textTexture`: canvas con el texto en blanco sobre transparente.
export function uvInkMaterial(textTexture) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { ...flashUniforms, uText: { value: textTexture } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uText;
      varying vec2 vUv;
      varying vec3 vWorld;
      ${FLASH_GLSL}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
      }
      void main() {
        float lit = flashAmount(vWorld);
        // Sin luz: el texto se ve como una mancha (muestras desplazadas y ruido)
        vec2 smear = vec2(noise(vUv * 9.0 + 3.1), noise(vUv * 9.0 - 7.7)) - 0.5;
        float blurred = texture2D(uText, vUv + smear * 0.06).a;
        float sharp = texture2D(uText, vUv).a;
        float stain = blurred * 0.18 * (0.6 + 0.4 * noise(vUv * 30.0));
        // Con luz: tinta violeta fluorescente que se intensifica en el centro del haz
        vec3 ink = vec3(0.62, 0.35, 1.0) * (1.4 + 0.3 * sin(uTime * 3.0 + vUv.x * 12.0));
        float a = mix(stain, sharp, lit);
        vec3 col = mix(vec3(0.08, 0.06, 0.1), ink, lit);
        gl_FragColor = vec4(col, a);
      }`,
  });
}

// --- 3. Chispas (SCRUM-26: "chispazo" al fallar la secuencia del tablero) ---
// Sistema de partículas en GPU: cada chispa guarda su velocidad y el vertex shader calcula la
// parábola con gravedad a partir del tiempo transcurrido. No hay cálculo por partícula en JS.
export function createSparks(scene, count = 90) {
  const geo = new THREE.BufferGeometry();
  const vel = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) seed[i] = Math.random();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uAge: { value: 99 }, uOrigin: { value: new THREE.Vector3() }, uScale: { value: innerHeight / 2 } },
    vertexShader: /* glsl */ `
      attribute vec3 aVel;
      attribute float aSeed;
      uniform float uAge;
      uniform vec3 uOrigin;
      uniform float uScale;
      varying float vLife;
      void main() {
        float life = 0.35 + aSeed * 0.5;          // cada chispa dura distinto
        float t = min(uAge, life);
        vLife = 1.0 - uAge / life;
        vec3 p = uOrigin + aVel * t + vec3(0.0, -4.9, 0.0) * t * t;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (0.025 + aSeed * 0.02) * uScale / -mv.z * step(0.0, vLife);
      }`,
    fragmentShader: /* glsl */ `
      varying float vLife;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5 || vLife <= 0.0) discard;
        vec3 hot = vec3(1.0, 0.95, 0.75), cool = vec3(1.0, 0.35, 0.05);
        gl_FragColor = vec4(mix(cool, hot, vLife) * 3.0, (1.0 - d * 2.0) * vLife);
      }`,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  scene.add(points);
  return {
    // Dispara las chispas desde `origin`, saliendo hacia `normal` (la cara del tablero)
    burst(origin, normal) {
      mat.uniforms.uOrigin.value.copy(origin);
      mat.uniforms.uAge.value = 0;
      const n = normal.clone().normalize();
      for (let i = 0; i < count; i++) {
        const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(2.2).addScaledVector(n, 1.5 + Math.random() * 1.5);
        vel.set([v.x, v.y, v.z], i * 3);
      }
      geo.attributes.aVel.needsUpdate = true;
    },
    update(dt) {
      mat.uniforms.uAge.value += dt;
    },
    resize() {
      mat.uniforms.uScale.value = innerHeight / 2;
    },
  };
}

// --- 4. Holograma de las llaves en la puerta blindada (estado de cada cerradura) ---
// Anillo de luz con líneas de escaneo: rojo si falta la llave, verde al insertarla.
export function lockRingMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uTime: flashUniforms.uTime, uColor: { value: new THREE.Color(0xff2a1a) }, uFlash: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uFlash;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv - 0.5;
        float r = length(p);
        float ring = smoothstep(0.5, 0.44, r) * smoothstep(0.3, 0.36, r);
        float scan = 0.6 + 0.4 * sin(vUv.y * 40.0 - uTime * 6.0);
        float spin = 0.5 + 0.5 * sin(atan(p.y, p.x) * 3.0 + uTime * 2.0);
        float a = ring * scan * (0.55 + 0.45 * spin) + uFlash * smoothstep(0.5, 0.0, r);
        gl_FragColor = vec4(uColor * 2.2, a);
      }`,
  });
}
