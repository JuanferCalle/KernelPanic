# Presupuesto de rendimiento y checklist de QA (SCRUM-19)

## Presupuesto

Los mismos valores están en `src/budget.jsx` y el panel **Rendimiento** los compara en vivo.

| Métrica | Presupuesto | Medido (15 dic 2026, después de la optimización) |
|---|---|---|
| FPS | ≥ 30 (meta 60) en portátil de gama media | Ver la tabla de abajo (*) |
| Draw calls por cuadro | ≤ 600 | 38–150 según la vista |
| Triángulos por cuadro | ≤ 1 500 000 | 19k–58k según la vista (antes 33k–99k) |
| Peso por modelo `.glb` | ≤ 3 MB | mapa 2.06 MB · brazos 0.32 MB · linterna 0.07 MB |
| Carga inicial (build de producción, sin caché) | ≤ 10 s | 8.3 s la primera vez (los shaders se compilan en frío) y 3.4–4.0 s después |

Los conteos incluyen todas las pasadas de un cuadro: cámara, sombras, contorno y postprocesado.

(*) Medido con Chrome en un portátil con pantalla de 2560×1440 a 144 Hz, con sincronización vertical (como se juega). Vista más cargada: sala de racks con linterna.

| Configuración | Sala de racks | Recepción |
|---|---|---|
| GPU integrada AMD Radeon, 2560×1440 al 100 % (antes de la resolución dinámica) | 19–24 FPS | 35 FPS |
| GPU integrada, resolución dinámica (se estabiliza en 50–56 %) | mediana 48, peor segundo 39 | — |
| GPU dedicada NVIDIA RTX 4060, 2560×1440 al 100 % | 118 FPS | 139 FPS |
| GPU integrada, 1280×720 (30 s girando la cámara) | mediana 48, 1 cuadro de más de 50 ms | mediana 141 |

Con la GPU integrada, el costo está en iluminar cada píxel (16 luces, sombras y mapas de normales). Apagar el contorno, el bloom, los brazos o la sombra de la linterna cambia 1–2 FPS; bajar la resolución lo cambia todo. Una prepasada de profundidad no mejoró nada (no hay sobre-dibujado que ahorrar) y se descartó. En Windows conviene que el navegador use la GPU dedicada: Configuración → Sistema → Pantalla → Gráficos → el navegador → *Alto rendimiento*.

Falta repetir la medición en la URL pública, donde se suma la descarga (≈ 2.5 MB de modelos, ≈ 1.3 MB de JavaScript y 0.7 MB más de `three/webgpu` si el navegador tiene WebGPU).

### Decisiones que mantienen el presupuesto

- La geometría estática del mapa se fusiona por material: 234 piezas pasan a ~50 draw calls por pasada.
- Las sombras de las luces fijas de Recepción se calculan al inicio y se congelan.
- La sombra de la linterna solo se actualiza mientras está encendida.
- Las luces de las zonas se agrupan: 1 o 2 luces reales por zona en vez de los 70 puntos de luz del `.blend`.
- Las colisiones usan un STRtree (jsts) con los ~22 mil triángulos que tienen colisión: cada consulta solo revisa los triángulos cercanos al jugador o al rayo. Las cajas con física usan ese mismo índice para chocar con los muros: no se duplica el mapa en cannon-es.
- El glitch TSL calcula solo un campo de 64×256 a ~20 Hz y lo lee sin bloquear (`readRenderTargetPixelsAsync`); la imagen la deforma un shader GLSL en la propia pantalla. `three/webgpu` se descarga solo si el navegador tiene WebGPU.
- Resolución dinámica: se parte de un presupuesto de ~2 millones de píxeles y cada segundo se miden los FPS. Con menos de 45 FPS durante 2 s la escala baja un 15 % (mínimo 50 %); con 57 o más durante 6 s sube, sin pasar de una escala que ya falló. El panel muestra la resolución real.
- Polígonos (Blender): `models3d/optimizar_mapa.py` borra las caras que nunca se ven (tapadas por completo por otra cara a menos de 4 mm) y fusiona las coplanares, sin cruzar materiales ni islas UV. El mapa pasó de 39 726 a 31 270 triángulos: zócalos −38 %, muros −20 %, racks de 88 a 74 cada uno, pisos y techos de ~1 300 a ~100. `models3d/optimizar_brazos.py` aplica un Decimate a los brazos: de 14 210 a 5 684 triángulos, con las 6 animaciones intactas.
- Texto 3D con 3 segmentos de curva y bisel simple (antes "FUNDADA EN 1987" tenía 11 316 triángulos).
- Pisos, techos, zócalos, bandejas de cable y lámparas no proyectan sombra: la sombra de la linterna dibuja ~13 000 triángulos menos por cuadro.
- Sin MSAA en el lienzo (la escena se dibuja en los render targets del composer, que no lo usan).
- En el precalentado también se compilan los objetos ocultos (texto de la placa, etc.) y el shader TSL del glitch: no hay tirones la primera vez que aparecen.
- Las chispas son partículas en GPU: la trayectoria la calcula el vertex shader, no JavaScript.
- Los materiales nuevos (llave, tinta UV, hologramas, cajas, texto 3D) se precompilan antes de "Comenzar".

## Checklist de pruebas (antes de cerrar una historia)

**Carga y consola**
- [ ] La escena carga sin errores ni advertencias graves en la consola.
- [ ] Carga en menos de 10 s en la URL pública.

**Rendimiento** (con el panel Rendimiento)
- [ ] FPS ≥ 30 en Recepción, en la Sala de racks con la linterna encendida y durante la alerta roja.
- [ ] Draw calls y triángulos dentro del presupuesto en esas mismas vistas.
- [ ] Ningún `.glb` supera 3 MB.

**Juego**
- [ ] El temporizador arranca en 10:00 al presionar "Comenzar"; al llegar a 00:00 aparece la derrota y se puede reintentar.
- [ ] El mouse gira la cámara y la vista vertical no se voltea.
- [ ] Al apuntar a un objeto interactivo, se resalta y la mira cambia; al dejar de apuntarlo, el resaltado desaparece.
- [ ] Linterna: aparece el mensaje al recogerla, F la enciende y la apaga. El haz es ancho y de cerca no encandila.
- [ ] Zonas oscuras sin linterna: aparece "Está demasiado oscuro para ver" y los objetos no se resaltan.
- [ ] Puzzle 1: el código correcto abre el panel con animación y muestra la tarjeta; uno incorrecto muestra "Acceso denegado".
- [ ] Inventario: lo recogido aparece en la barra y en TAB. La nota sale al abrir el panel; la tarjeta abre la puerta de la Sala de racks y se conserva hasta usarla en la puerta blindada. El plano no ocupa espacio: muestra el minimapa.
- [ ] Llaves (SCRUM-25): el HUD muestra "LLAVES n/3" y se ilumina el ícono de cada llave encontrada. La llave roja no se ve ni se resalta con la linterna apagada; con la luz encima brilla en rojo.
- [ ] Pistas (SCRUM-29): la nota del turno se abre como hoja HTML 3D y se cierra con clic o E. La placa muestra "FUNDADA EN 1987" en texto 3D. La tinta UV de Enfriamiento es una mancha sin la linterna y se lee con ella.
- [ ] Tablero (SCRUM-26): los interruptores 1 a 4 se activan solo en el orden 3-1-4-2. Uno fuera de orden lanza chispas y apaga todos; el 5 y el 6 están "quemados". Con el orden correcto baja la palanca, la Bodega se ilumina y su puerta se desbloquea.
- [ ] Bodega (SCRUM-27): los 4 cajones se abren y cierran con animación; el 3 tiene la nota "0x7F". La caja fuerte pide 4 dígitos: 0127 la abre (y aparece la llave USB); otro código suena a error y la caja sigue cerrada. Sin energía, el teclado está apagado.
- [ ] Puerta final (SCRUM-31): con llaves faltantes, las cerraduras que tienes se ponen en verde, las otras destellan en rojo y el mensaje dice cuántas faltan. Con las 3, la consola acepta `reboot`. Al salir, las luces parpadean, la puerta se abre y aparece la victoria con el tiempo.
- [ ] Física (SCRUM-32): las cajas del Pasillo y de la Bodega caen, rebotan, se empujan al caminar contra ellas, se levantan con clic y se lanzan con otro clic. No atraviesan el piso ni los muros.
- [ ] Audio (SCRUM-33): el sonido arranca con "Comenzar". En las zonas oscuras el zumbido se vuelve grave y se oyen golpes lejanos. Los racks suenan más fuerte al acercarse. Hay efectos al encender la linterna, abrir cajones, recoger objetos y equivocarse. Suena la alarma en la alerta roja. N o el botón de la pausa silencian todo.
- [ ] Glitch (SCRUM-35): con WebGPU, el video wall y los monitores fallan levemente, más fuerte en la alerta roja y al máximo durante el reinicio. Sin WebGPU (el panel dice "sin WebGPU"), el juego funciona sin el efecto.
- [ ] Con menos de 2 minutos las luces pasan a rojo intermitente.
- [ ] El paso del Pasillo parpadea de vez en cuando y luego se estabiliza.
- [ ] No se atraviesan paredes, racks ni muebles, y no hay bloqueos invisibles.
- [ ] Recorrido automático (solo en desarrollo): `window.__kp.dev.start()` y luego `__kp.dev.use('<nombre o texto de la acción>')` para cada paso. Para cada paso busca un punto al que se llegue caminando desde la posición actual (mismas colisiones y puertas cerradas), apunta con la mira y hace clic con la lógica del juego. El 14/12/2026 el recorrido completo, desde la linterna hasta `reboot`, terminó en victoria sin pasos fallidos.

**Despliegue**
- [ ] El push a `main` termina el workflow en verde y la URL pública muestra la versión nueva.
