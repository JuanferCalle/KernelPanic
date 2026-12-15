# Kernel Panic

Escape room en primera persona hecho con Three.js: tienes 10 minutos para escapar de un datacenter en falla.

**Demo:** https://juanfercalle.github.io/KernelPanic/

## Correr el proyecto

Requisitos: Node.js 20.19 o superior (o 22.12+).

```bash
git clone https://github.com/JuanferCalle/KernelPanic.git
cd KernelPanic
npm install
npm run dev        # http://localhost:5173
```

| Script | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo con recarga en caliente |
| `npm run build` | Compila el sitio en `dist/` |
| `npm run preview` | Sirve `dist/` para probar la versión compilada |

## Controles

WASD moverse · Shift correr · mouse mirar · clic interactuar (levantar/soltar cajas) · F linterna · E cerrar nota · TAB inventario · M mapa · N silenciar · Esc pausa

## Cómo se juega

Reúne las 3 llaves de la puerta blindada antes de que se acabe el tiempo: la **tarjeta de acceso** (terminal del NOC), la **llave roja** (sala de racks, solo visible con la linterna) y la **llave USB** (caja fuerte de la bodega, que necesita energía del tablero eléctrico). Con las 3, reinicia el sistema desde la consola de la bóveda. El recorrido completo está en [docs/TEMAS.md](docs/TEMAS.md).

## Estructura

```
src/
  main.jsx, App.jsx     Entrada de React
  game.jsx              Motor: render, controles, interacción, puzzle 1, temporizador, final
  puzzles.jsx           Llaves, tinta UV, tablero eléctrico, cajones, caja fuerte y puerta blindada
  world.jsx             Arma el mundo desde el .glb del mapa (colisiones con STRtree de jsts, luces, zonas, puertas, energía)
  shaders.jsx           Shaders GLSL propios (brillo con la linterna, tinta UV, chispas, hologramas)
  glitch.jsx            Glitch de pantallas en TSL con WebGPURenderer (opcional)
  physics.jsx           Cajas con física (cannon-es)
  audio.jsx             Audio procedural: ambiente por zona, racks posicionales, efectos y alarma
  hints.jsx             Notas en HTML 3D (CSS3DRenderer) y texto 3D (TextGeometry)
  fonts/                Fuente DejaVu Sans Mono en formato typeface (generada con Blender)
  viewmodel.jsx         Brazos en primera persona y sus animaciones
  minimap.jsx           Minimapa (aparece al recoger el plano)
  textures.jsx          Texturas procedurales y mapas PBR derivados
  Hud.jsx, Overlay.jsx, Terminal.jsx, Keypad.jsx   Interfaz (React)
  store.jsx             Estado de la interfaz que escribe el motor
  FpsPanel.jsx, budget.jsx             Panel de rendimiento y presupuesto
models3d/               Modelos de Blender (.blend) y exportados (.glb)
docs/QA.md              Presupuesto de rendimiento y checklist de pruebas
docs/TEMAS.md           Temas del curso aplicados y shaders (GLSL y TSL)
```

Dependencias principales: `three` (render, WebGPU/TSL, CSS3D, TextGeometry), `cannon-es` (física), `jsts` (STRtree), `react` y `leva` (panel de depuración).

## Pipeline de assets 3D (Blender → juego)

1. **Formato:** GLB (glTF binario), un archivo por modelo en `models3d/`, junto a su `.blend`.
2. **Escala y ejes:** 1 unidad = 1 metro. Se exporta con *+Y arriba* (en Blender, el norte es +Y; en el juego queda en −Z).
3. **Exportación:** `blender -b models3d/<modelo>.blend -P models3d/export_glb.py`. Exporta lo visible, aplica modificadores e incluye las propiedades personalizadas (*extras*).
   - Con `npm run dev` corriendo, al guardar `kernelpanic_mapa.blend` se reexporta solo y el navegador se recarga (plugin en `vite.config.js`; ruta de Blender en `BLENDER_PATH`).
   - `arms.glb` y `flashlight.glb` los genera `models3d/build_assets.py` (incluye las animaciones).
4. **Nombres y propiedades:** el código encuentra los objetos por nombre y lee sus propiedades personalizadas:
   - `colision: true` → bloquea al jugador.
   - `interactivo: true` → se puede resaltar y usar.
   - `Puerta_*` → puertas corredizas (`bloqueada`, `desliza_hacia`).
   - `LP_*` → dónde van las luces (`luz_tipo`, `color`, `potencia_w`, `zona`).
   - `Piso_<Zona>` → límites de cada zona.

   El detalle está en `models3d/README_MAPA.md`.
5. **Peso:** cada `.glb` debe pesar menos de 3 MB (ver `docs/QA.md`).
6. **GitHub Pages no tiene Blender:** haz commit del `.glb` actualizado junto con el `.blend`.

## Convención de ramas

- `main`: siempre desplegable. Cada merge se publica en GitHub Pages.
- Una rama por historia: `feature/SCRUM-<n>-descripcion-corta` (por ejemplo `feature/SCRUM-15-terminal`). Para correcciones: `fix/SCRUM-<n>-...`.
- Se integra con pull request revisado (Definición de Hecho, SCRUM-8). El mensaje del commit empieza con la clave: `SCRUM-15: abrir panel con animación`.

## Despliegue

El workflow `.github/workflows/deploy.yml` compila y publica en GitHub Pages en cada push a `main`. Solo hay que activarlo una vez: en el repositorio, ve a **Settings → Pages → Source** y elige **GitHub Actions**.

## Depuración

En desarrollo aparece el panel **Rendimiento**: FPS, draw calls, triángulos, memoria, tiempo de carga, modo del glitch (WebGPU o sin él), resolución real (dinámica) y peso de cada modelo, comparados contra el presupuesto. En el sitio publicado se activa con `?debug` en la URL.

Solo en desarrollo, la URL acepta atajos para revisar escenas sin jugar: `?cam=x,y,z,yaw,pitch` y además `give=flashlight,plano`, `open` (puertas), `power` (energía), `safe` (caja abierta), `drawers=3`, `keys` (las 3 llaves), `keypad`, `term=reboot`, `t=100` (segundos restantes).
