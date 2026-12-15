# Temas del curso aplicados en Kernel Panic

Mapa de cada tema del curso (semanas 1 a 14, según las épicas del tablero de Jira) a la parte del código donde se usa.
Las rutas son relativas a la raíz del repositorio.

| Semanas | Tema | Dónde está en el juego | Código |
|---|---|---|---|
| 1–2 | Escena, cámara, renderizador, bucle de animación | `WebGLRenderer` con mapeo de tonos ACES, cámara en perspectiva, niebla exponencial, `Timer` para el delta de cada cuadro | `src/game.jsx` (inicio de `createGame`, `animate`) |
| 1–2 | Controles | `PointerLockControls` (primera persona), WASD + Shift, balanceo de cabeza | `src/game.jsx` |
| 3 | Materiales PBR y texturas | Mapas de normales y rugosidad generados desde la textura de color (Sobel), metal cepillado, texturas procedurales en canvas | `src/textures.jsx`, `src/world.jsx` |
| 4 | Luces y sombras | Luces agrupadas por zona, `SpotLight` con sombras congeladas, linterna con patrón (*cookie*) y sombra, balizas giratorias, zonas oscuras | `src/world.jsx` (`ZONE_LIGHT`), `src/game.jsx` (linterna) |
| 5 | Interacción: raycasting, eventos, animaciones | Mira con `Raycaster` y `OutlinePass`, puertas, cajones, caja fuerte, interruptores y palanca animados; inventario | `src/game.jsx` (`interactable`, `findTarget`), `src/puzzles.jsx` |
| 6 | Interfaz, HTML 3D, texto 3D y audio | HUD en React; notas en **HTML 3D** (`CSS3DRenderer`); **texto 3D** extruido (`TextGeometry` con fuente propia); audio con `AudioListener`, `PositionalAudio` en los racks y filtro por zona | `src/Hud.jsx`, `src/hints.jsx`, `src/audio.jsx` |
| 7–8 | Física y colisiones | Colisiones del jugador con un índice espacial **STRtree** (jsts); cajas con física **cannon-es** (gravedad, rebote, choques, empujar, levantar y lanzar) | `src/world.jsx` (`collides`, `rayDistance`), `src/physics.jsx` |
| 9–12 | Modelado en Blender e importación glTF | Mapa, brazos y linterna modelados en Blender; exportación GLB con *extras*; el código arma colisiones, luces, puertas y zonas desde los nombres y propiedades | `models3d/`, `src/world.jsx`, `models3d/README_MAPA.md` |
| 9–12 | Animación de modelos | Brazos en primera persona con `AnimationMixer` (acciones de Blender) | `src/viewmodel.jsx` |
| 13 | Optimización y depuración | Geometría estática fusionada por material, sombras congeladas, precompilado de shaders, resolución dinámica, reducción de polígonos en Blender (caras ocultas, disolución de coplanares, Decimate en los brazos), panel de rendimiento (FPS, draw calls, triángulos, carga, resolución) | `src/world.jsx` (`mergeStatic`), `src/game.jsx` (`adaptResolution`), `models3d/optimizar_mapa.py`, `models3d/optimizar_brazos.py`, `src/FpsPanel.jsx`, `docs/QA.md` |
| 14 | WebGPU y TSL | Efecto de **glitch** en el video wall y monitores: el campo de glitch se calcula en **TSL** con `WebGPURenderer` y un shader GLSL lo aplica a cada pantalla; si no hay WebGPU el juego sigue sin el efecto | `src/glitch.jsx` |

## Shaders propios

### GLSL (WebGL)

| Shader | Técnica | Archivo |
|---|---|---|
| Postproceso: viñeta, grano, aberración cromática y pulso rojo de peligro | `ShaderPass` (EffectComposer) | `src/game.jsx` |
| Llave roja que brilla al recibir la luz de la linterna | Inyección en el `MeshStandardMaterial` con `onBeforeCompile`: conserva el PBR y suma emisión donde cae el haz | `src/shaders.jsx` (`glowWhenLit`) |
| Tinta UV: la pista solo se lee dentro del haz de la linterna; fuera de él es una mancha borrosa | `ShaderMaterial` con ruido de valor y muestras desplazadas | `src/shaders.jsx` (`uvInkMaterial`) |
| Chispas del tablero eléctrico | Partículas en GPU (`Points`): el *vertex shader* calcula la parábola con gravedad para cada chispa | `src/shaders.jsx` (`createSparks`) |
| Hologramas de las cerraduras (rojo: falta la llave, verde: activa) | `ShaderMaterial` aditivo con anillo, líneas de escaneo y destello | `src/shaders.jsx` (`lockRingMaterial`) |

Los shaders que dependen de la linterna comparten los mismos *uniforms* (`flashUniforms`: posición, dirección y apertura del haz). `game.jsx` los actualiza en cada cuadro.

### TSL (WebGPU)

`src/glitch.jsx` define el efecto con nodos TSL (`Fn`, `uniform`, `uv`, `hash`, `step`, `floor`, `fract`, `sin`, `smoothstep`):

- bandas horizontales que saltan,
- separación RGB,
- bloques congelados,
- líneas de escaneo,
- grano,
- una franja que baja.

El juego dibuja con `WebGLRenderer` y los materiales TSL necesitan `WebGPURenderer`, así que el efecto se divide en dos partes:

1. **TSL (WebGPU, fuera de pantalla):** unas 20 veces por segundo calcula un "campo de glitch" de 64×256 píxeles. Cada canal guarda una parte del efecto: R el desplazamiento de la banda, G el bloque congelado, B el ruido y las líneas de escaneo, A la separación RGB. El campo se lee de la GPU con `readRenderTargetPixelsAsync`, que no bloquea, y se copia a una `DataTexture` de 64 KB.
2. **GLSL (WebGL, `onBeforeCompile`):** el shader de cada pantalla lee el campo y deforma su propia imagen a resolución completa.

Una primera versión renderizaba la pantalla entera en WebGPU y la copiaba a un canvas 2D. Esa copia entre las dos APIs detenía la GPU: en la sala de racks el percentil 95 del tiempo de cuadro llegaba a 89 ms (tirones visibles). Con el campo pequeño y la lectura asíncrona bajó a 4.7 ms, con el mismo efecto.

La intensidad depende del estado del juego:

| Estado | Intensidad |
|---|---|
| Normal | Baja, con picos al azar |
| Alerta roja (menos de 2 minutos) | Fuerte |
| Reinicio final del sistema | Máxima |

`three/webgpu` se carga bajo demanda y el efecto se desactiva solo si el navegador no tiene WebGPU. El panel de rendimiento indica cuál de los dos modos está activo.

## Recorrido del juego (dónde se ve cada cosa)

1. **Recepción** (iluminada):
   - Recoge la linterna (F para encenderla).
   - La placa muestra el año en texto 3D.
2. **NOC**:
   - La nota del turno se abre como HTML 3D.
   - La terminal pide la clave 1987.
   - El panel de seguridad entrega la **tarjeta de acceso** (llave 1 de 3).
3. **Sala de racks** (oscura):
   - La **llave roja** solo se ve con la linterna y brilla con el shader (llave 2 de 3).
   - Las cajas del pasillo tienen física.
   - Los racks suenan con audio posicional.
4. **Enfriamiento** (oscuro): la **tinta UV** en la pared da el orden de los interruptores (3 → 1 → 4 → 2).
5. **Cuarto eléctrico**:
   - Un orden incorrecto lanza chispas y apaga todo.
   - El orden correcto baja la palanca y devuelve la energía a la Bodega.
6. **Bodega**:
   - El cajón 3 del gabinete guarda la nota "0x7F".
   - La caja fuerte se abre con 0127 (7F en hexadecimal = 127) y guarda la **llave USB** (llave 3 de 3).
7. **Bóveda**:
   - Las 3 cerraduras se activan con su llave.
   - En la consola se escribe `reboot`.
   - Las luces parpadean, las pantallas fallan y la puerta blindada se abre: victoria.
