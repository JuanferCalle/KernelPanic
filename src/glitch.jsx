import * as THREE from 'three';

// Efecto de glitch en las pantallas del datacenter (SCRUM-35), escrito con TSL (Three Shading Language).
//
// El juego dibuja con WebGLRenderer, y los materiales TSL necesitan WebGPURenderer. Por eso el efecto
// corre en un renderer WebGPU aparte, fuera de pantalla: toma la imagen original de cada pantalla,
// le aplica el shader TSL y el resultado se copia a una textura del mundo WebGL.
//
// Si el navegador no tiene WebGPU, esta función devuelve null y las pantallas quedan como estaban:
// el juego funciona igual, sin el efecto. three/webgpu se importa bajo demanda para no pesar en la carga.
//
// materials: MeshStandardMaterial de pantallas con emissiveMap (la imagen que se va a "romper")
export async function createGlitchScreens(materials) {
  if (!navigator.gpu || !materials.length) return null;
  let W;
  let T;
  let renderer;
  try {
    if (!(await navigator.gpu.requestAdapter())) return null;
    [W, T] = await Promise.all([import('three/webgpu'), import('three/tsl')]);
    // Mismo tamaño que la imagen más grande (máx. 1024): con menos resolución se pierden las líneas finas
    const size = materials.reduce((acc, m) => [Math.max(acc[0], m.emissiveMap.image.width), Math.max(acc[1], m.emissiveMap.image.height)], [256, 256]);
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(1024, size[0]);
    canvas.height = Math.min(1024, size[1]);
    renderer = new W.WebGPURenderer({ canvas, antialias: false, alpha: false });
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) {
      renderer.dispose(); // cayó al respaldo WebGL2: no cuenta como soporte de WebGPU
      return null;
    }
  } catch (err) {
    console.info('Glitch TSL desactivado (sin WebGPU):', err?.message ?? err);
    return null;
  }

  const { Fn, uniform, uv, texture, vec2, vec3, vec4, float, floor, fract, sin, step, mix, smoothstep, hash } = T;
  const time = uniform(0);
  const amount = uniform(0); // 0 = pantalla normal, 1 = falla total

  // Shader TSL: bandas horizontales que se desplazan, separación RGB, líneas de escaneo y ruido
  const glitch = Fn(([src]) => {
    const p = uv().toVar();
    // bandas de 1/22 de la pantalla que cambian 9 veces por segundo
    const band = floor(p.y.mul(22)).add(floor(time.mul(9)).mul(13.7));
    const r = hash(band);
    const jump = step(float(1).sub(amount.mul(0.35)), r);                // pocas bandas saltan; más con la falla
    p.x.addAssign(r.sub(0.5).mul(0.25).mul(jump).mul(amount));
    // bloques que se congelan con un color distinto
    const block = hash(floor(p.mul(vec2(8, 6))).add(floor(time.mul(4))));
    const freeze = step(float(1).sub(amount.mul(0.12)), block);
    const split = amount.mul(0.012).add(jump.mul(0.02));
    const col = vec3(
      texture(src, p.add(vec2(split, 0))).r,
      texture(src, p).g,
      texture(src, p.sub(vec2(split, 0))).b
    ).toVar();
    col.assign(mix(col, vec3(0.1, 1, 0.45).mul(block), freeze));
    const scan = sin(p.y.mul(420).add(time.mul(30))).mul(0.06).mul(amount);
    const grain = hash(p.mul(731).add(fract(time))).sub(0.5).mul(0.25).mul(amount);
    const roll = smoothstep(0.0, 0.04, fract(p.y.sub(time.mul(0.35)))).mul(0.15).mul(amount); // banda que baja
    return vec4(col.sub(scan).add(grain).sub(roll), 1);
  });

  const camera = new W.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const screens = materials.map((material) => {
    const img = material.emissiveMap.image;
    const src = new W.Texture(img);
    src.flipY = material.emissiveMap.flipY;
    src.colorSpace = W.SRGBColorSpace;
    src.needsUpdate = true;
    const quadMat = new W.MeshBasicNodeMaterial();
    quadMat.colorNode = glitch(texture(src));
    const scene = new W.Scene();
    scene.add(new W.Mesh(new W.PlaneGeometry(2, 2), quadMat));
    // Destino en el mundo WebGL: un canvas 2D al que se copia cada cuadro del renderer WebGPU
    const out = document.createElement('canvas');
    out.width = Math.min(1024, img.width);
    out.height = Math.min(1024, img.height);
    const ctx = out.getContext('2d');
    const tex = new THREE.CanvasTexture(out);
    tex.colorSpace = THREE.SRGBColorSpace;
    // El renderer WebGPU entrega la imagen con el eje vertical invertido respecto a la textura original
    tex.flipY = !material.emissiveMap.flipY;
    tex.channel = material.emissiveMap.channel;
    const original = { map: material.map, emissiveMap: material.emissiveMap };
    return { material, scene, ctx, tex, original };
  });

  let acc = 0;
  let active = false;
  return {
    // intensity: 0..1. Se actualiza a ~20 Hz (suficiente para un glitch y ahorra GPU)
    update(dt, t, intensity) {
      const on = intensity > 0.01;
      if (on !== active) {
        active = on;
        for (const s of screens) {
          s.material.emissiveMap = on ? s.tex : s.original.emissiveMap;
          if (s.original.map) s.material.map = on ? s.tex : s.original.map;
          s.material.needsUpdate = false; // mismo tipo de textura: no recompila
        }
      }
      if (!on) return;
      acc += dt;
      if (acc < 0.05) return;
      acc = 0;
      time.value = t;
      amount.value = intensity;
      for (const s of screens) {
        renderer.render(s.scene, camera);
        s.ctx.drawImage(renderer.domElement, 0, 0, s.ctx.canvas.width, s.ctx.canvas.height);
        s.tex.needsUpdate = true;
      }
    },
    dispose() {
      renderer.dispose();
    },
  };
}
