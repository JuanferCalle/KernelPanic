import * as THREE from 'three';

// Efecto de glitch en las pantallas del datacenter (SCRUM-35). El "cerebro" del efecto está escrito en TSL
// (Three Shading Language) y lo aplica un shader GLSL inyectado en los materiales de las pantallas.
//
// El juego dibuja con WebGLRenderer y los materiales TSL necesitan WebGPURenderer, así que hay dos mundos:
//  1. TSL (WebGPU, fuera de pantalla): genera un "campo de glitch" pequeño de 64×256 píxeles. Cada fila dice
//     cuánto se desplaza esa banda de la pantalla, cuánta separación RGB lleva, si hay un bloque congelado
//     y cuánto ruido o líneas de escaneo hay.
//  2. GLSL (WebGL, onBeforeCompile): cada pantalla lee ese campo y deforma su propia imagen a resolución
//     completa (desplazamiento, separación RGB, bloques verdes, ruido).
//
// El campo se lee de la GPU con readRenderTargetPixelsAsync, que no bloquea. La versión anterior renderizaba
// la pantalla entera en WebGPU y la copiaba a un canvas 2D: esa copia entre las dos APIs detenía la GPU
// y producía caídas de hasta 90 ms por cuadro en la sala de racks (medido con la GPU del equipo).
//
// Sin WebGPU el campo se queda neutro y las pantallas se ven normales: el juego funciona igual.
const FIELD_W = 64;
const FIELD_H = 256;

// materials: MeshStandardMaterial de pantallas con emissiveMap (la imagen que se va a "romper")
export function createGlitchScreens(materials) {
  // Campo neutro: R = G = B = 0.5 (sin desplazamiento ni ruido), A = 0 (sin separación RGB)
  const data = new Uint8Array(FIELD_W * FIELD_H * 4);
  for (let i = 0; i < data.length; i += 4) data.set([128, 0, 128, 0], i);
  const field = new THREE.DataTexture(data, FIELD_W, FIELD_H);
  field.magFilter = THREE.NearestFilter; // bandas con bordes duros, como un glitch de video
  field.needsUpdate = true;
  const uGlitchOn = { value: 0 };

  // Se instala antes del precalentado de shaders del juego: no hay compilación a mitad de partida
  for (const m of materials) {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uGlitch = { value: field };
      shader.uniforms.uGlitchOn = uGlitchOn;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uGlitch;\nuniform float uGlitchOn;')
        .replace(
          '#include <emissivemap_fragment>',
          `#ifdef USE_EMISSIVEMAP
            vec4 gf = texture2D(uGlitch, vEmissiveMapUv);
            vec2 guv = vEmissiveMapUv + vec2((gf.r - 0.5) * 0.5 * uGlitchOn, 0.0);
            float split = gf.a * 0.05 * uGlitchOn;
            vec3 ec = vec3(
              texture2D(emissiveMap, guv + vec2(split, 0.0)).r,
              texture2D(emissiveMap, guv).g,
              texture2D(emissiveMap, guv - vec2(split, 0.0)).b);
            ec = mix(ec, vec3(0.1, 1.0, 0.45) * gf.g, step(0.004, gf.g) * uGlitchOn);
            ec += (gf.b - 0.5) * 0.5 * uGlitchOn;
            totalEmissiveRadiance *= max(ec, 0.0);
          #endif`
        );
    };
    m.customProgramCacheKey = () => 'glitchScreen';
    m.needsUpdate = true;
  }

  let gpu = null;     // { renderer, scene, camera, target, time, amount } cuando WebGPU está listo
  let mode = 'iniciando';
  let busy = false;   // una sola lectura en vuelo
  let acc = 0;
  init().catch((err) => {
    mode = 'sin WebGPU';
    console.info('Glitch TSL desactivado (sin WebGPU):', err?.message ?? err);
  });

  async function init() {
    if (!navigator.gpu || !materials.length || !(await navigator.gpu.requestAdapter())) throw new Error('navigator.gpu no disponible');
    const [W, T] = await Promise.all([import('three/webgpu'), import('three/tsl')]);
    const renderer = new W.WebGPURenderer({ antialias: false });
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) {
      renderer.dispose(); // cayó al respaldo WebGL2: no cuenta como soporte de WebGPU
      throw new Error('sin backend WebGPU');
    }
    const { Fn, uniform, uv, vec2, vec4, float, floor, fract, sin, step, smoothstep, hash } = T;
    const time = uniform(0);
    const amount = uniform(0); // 0 = pantalla normal, 1 = falla total

    // Shader TSL del campo de glitch. Cada canal guarda una parte del efecto (0.5 = neutro)
    const glitchField = Fn(() => {
      const p = uv();
      // bandas de 1/22 de la pantalla que cambian 9 veces por segundo
      const band = floor(p.y.mul(22)).add(floor(time.mul(9)).mul(13.7));
      const r = hash(band);
      const jump = step(float(1).sub(amount.mul(0.35)), r); // pocas bandas saltan; más con la falla
      const shift = r.sub(0.5).mul(0.25).mul(jump).mul(amount); // desplazamiento horizontal de la banda
      // bloques que se congelan con un color distinto
      const block = hash(floor(p.mul(vec2(8, 6))).add(floor(time.mul(4))));
      const freeze = step(float(1).sub(amount.mul(0.12)), block).mul(block);
      const split = amount.mul(0.012).add(jump.mul(0.02)); // separación RGB
      const scan = sin(p.y.mul(420).add(time.mul(30))).mul(0.06).mul(amount);
      const grain = hash(p.mul(731).add(fract(time))).sub(0.5).mul(0.25).mul(amount);
      const roll = smoothstep(0.0, 0.04, fract(p.y.sub(time.mul(0.35)))).mul(0.15).mul(amount); // banda que baja
      return vec4(shift.mul(2).add(0.5), freeze, grain.sub(scan).sub(roll).mul(2).add(0.5), split.div(0.05));
    });
    const quad = new W.MeshBasicNodeMaterial();
    quad.colorNode = glitchField();
    const scene = new W.Scene();
    scene.add(new W.Mesh(new W.PlaneGeometry(2, 2), quad));
    const target = new W.RenderTarget(FIELD_W, FIELD_H, { type: W.UnsignedByteType, depthBuffer: false });
    const camera = new W.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    // Primer render y lectura ahora, mientras el juego carga: armar el shader TSL la primera vez cuesta
    // cientos de milisegundos y, si pasara jugando, se notaría como un tirón
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    await renderer.readRenderTargetPixelsAsync(target, 0, 0, FIELD_W, FIELD_H);
    gpu = { renderer, scene, camera, target, time, amount };
    mode = 'WebGPU (TSL)';
  }

  return {
    get mode() {
      return mode;
    },
    // intensity: 0..1. El campo se recalcula a ~20 Hz (suficiente para un glitch)
    update(dt, t, intensity) {
      uGlitchOn.value = gpu && intensity > 0.01 ? 1 : 0;
      if (!uGlitchOn.value || busy) return;
      acc += dt;
      if (acc < 0.05) return;
      acc = 0;
      busy = true;
      gpu.time.value = t;
      gpu.amount.value = intensity;
      gpu.renderer.setRenderTarget(gpu.target);
      gpu.renderer.render(gpu.scene, gpu.camera);
      gpu.renderer
        .readRenderTargetPixelsAsync(gpu.target, 0, 0, FIELD_W, FIELD_H)
        .then((px) => {
          data.set(px.subarray(0, data.length));
          field.needsUpdate = true; // 64 KB a la GPU de WebGL: despreciable
        })
        .finally(() => (busy = false));
    },
    dispose() {
      gpu?.target.dispose();
      gpu?.renderer.dispose();
      field.dispose();
    },
  };
}
