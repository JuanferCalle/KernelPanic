# KernelPanic — mapa y modelos (Sprint 2–4)

Archivos en `models3d/`:

| Archivo | Qué es |
|---|---|
| `kernelpanic_mapa.blend` / `.glb` | Instalación completa: 52 × 40 m, 8 zonas, ~31k triángulos (antes ~40k), 2.1 MB |
| `arms.blend` / `.glb` | Brazos humanos en primera persona (misma rig, acciones y nombres que antes) |
| `build_assets.py` | Genera `arms.glb` y `flashlight.glb` |
| `optimizar_mapa.py` | Reduce polígonos del mapa: borra caras ocultas y fusiona las coplanares (`-- --aplicar` para guardar) |
| `optimizar_brazos.py` | Decimate de los brazos (14k → 5.7k triángulos), rehace las 6 animaciones y exporta `arms.glb` |
| `textures/` | Pantallas, letreros, nota y placa (PNG) |

Unidades en metros. glTF con Y arriba; en Blender X = este y Y = norte, así que en three.js el norte queda en −Z.

## Zonas y recorrido

```
Recepción (inicio, iluminada)          → linterna en la mesita
  → Pasillo en zigzag (parpadeo)         → cajas con física
  → NOC (pantallas)                     → Puzzle 1: terminal (la clave 1987 está en la placa de recepción; la pista, en la nota del escritorio) → TARJETA de acceso
  → Sala de racks (laberinto, alerta roja) → Llave ROJA en el rincón NE (chasis caído), solo visible con la linterna
  → Enfriamiento (zigzag, CRAC)          → tinta UV en la pared con el orden de los interruptores
  → Cuarto eléctrico                     → Puzzle 2: tablero (orden 3-1-4-2) + palanca → energía en la Bodega
  → (la energía abre la puerta Racks → Bodega)
  → Bodega (estanterías en laberinto)    → Cajón 3 del gabinete: nota "0x7F" → caja fuerte (0127) → Llave USB (objeto `Llave_Azul`)
  → Bóveda (iluminada)                    → Puerta blindada: cerradura verde = tarjeta, roja = llave roja, azul = USB → consola `reboot` → SALIDA
```

En el juego la tercera llave es la tarjeta de acceso, como pide SCRUM-25. Por eso `Llave_Verde` se quita de la escena al cargar y la `Caja_Llaves` aparece vacía, con una etiqueta que señala el gabinete. Las pilas también se quitan: la linterna no usa batería.

## Nombres que el código puede buscar (`getObjectByName`)

Cada objeto trae `userData` (extras de glTF): `tipo`, `interactivo`, `colision`, `zona`, `estado`, etc.

- Puertas: `Puerta_NOC_Pasillo`, `Puerta_Pasillo_Recep`, `Puerta_NOC_Racks` (bloqueada, puzzle 1), `Puerta_Racks_Enfr`, `Puerta_Enfr_Electrico`, `Puerta_Racks_Bodega` (bloqueada, puzzle 2), `Puerta_Bodega_Boveda`. `userData.desliza_hacia` = eje local de apertura.
- Puzzles: `Pantalla_Terminal`, `Nota_Turno`, `Placa_Fundacion`, `Tablero_Electrico`, `Interruptor_1..6`, `Palanca_Principal`, `Caja_Llaves`.
- Llaves: `Llave_Roja`, `Llave_Verde`, `Llave_Azul` → `Cerradura_Roja/Verde/Azul` sobre `Puerta_Blindada`.
- Bodega: `Gabinete` + `Cajon_1..4` (el frente mira hacia −Z del juego: se abren restando en `position.z`); `CajaFuerte` + `CajaFuerte_Puerta` (el pivote ya está en la bisagra: abre restando en `rotation.y`). En el Sprint 4 el gabinete y la caja fuerte se giraron 180° porque miraban a la pared (respaldo en `_respaldo/`, que no se sube a git). `Estanteria_2` se corrió 0.9 m al sur (y 5.4–6.0) porque tapaba la mitad de la puerta Bodega → Bóveda. El cuerpo de `CajaFuerte` tiene un hueco interior (antes era macizo y tapaba la llave USB), y `Llave_Azul` está apoyada en el piso del hueco.
- Consumibles: `Spawn_Linterna`, `Pilas_1`, `Pilas_2`.
- Luces: los vacíos `LP_*` marcan dónde va cada luz (`luz_tipo`, `color`, `potencia_w`, `zona`, `estado`). Las luces no se exportan como luces, así decides cuántas crear (conviene una o dos por zona y las balizas `Baliza_Luz_*` girando).
- Luminarias emisivas: `Luminarias_<Zona>`, con un material por zona (`M_Luz_<Zona>`) para apagarlas y encenderlas.
- Colisión: todo lo que tenga `userData.colision === true` (muros, racks, props y puertas) sirve para generar los `Box3`.
- Marcadores: `POI_*` (centros de celda de cada punto de interés).

La planta (grilla de 26×20 celdas de 2 m, zonas, puertas y puntos de interés) está en `mapa_layout.py`. Si la cambias, ejecuta `python mapa_layout.py` para comprobar que todo siga siendo alcanzable.

## Cómo llega el mapa al juego

- `src/world.jsx` carga `kernelpanic_mapa.glb` y arma todo desde los nombres y `userData`: colisiones (los triángulos de cada mesh con `colision` van a un índice espacial STRtree de jsts), puertas `Puerta_*`, luces desde los vacíos `LP_*` y zonas desde `Piso_<Zona>`.
- **Auto-exportación:** con `npm run dev` corriendo, al guardar `kernelpanic_mapa.blend` en Blender se ejecuta `export_glb.py`, se regenera el `.glb` y el navegador se recarga solo. Si Blender no está en la ruta por defecto, define `BLENDER_PATH`.
- Manual: `blender -b models3d/kernelpanic_mapa.blend -P models3d/export_glb.py`
- GitHub Pages no tiene Blender: haz commit del `.glb` actualizado, no solo del `.blend`.
- La oscuridad de cada zona se ajusta en `ZONE_LIGHT` (`src/world.jsx`). El plano está escondido en `PLANO_POS` (callejón 17,5 del laberinto de racks).

## Versión sin techo (solo para presentar)

`kernelpanic_mapa_sin_techo.blend` (y su exportado `kernelpanic_mapa_sin_techo.glb`) es una copia del mapa para mostrar la distribución desde arriba en clase. El juego no la usa: se sigue cargando `kernelpanic_mapa.glb`, que sale de `kernelpanic_mapa.blend`.

- Los 8 objetos `Techo_<Zona>` están en la colección **Techo (oculto)**, excluida de la vista. Para mostrar el techo otra vez, marca su casilla en el Outliner.
- Es una copia fija: los cambios al mapa se hacen en `kernelpanic_mapa.blend`. Si después quieres actualizar la copia, vuelve a generarla.
- Al guardarla no se reexporta nada: el plugin de `vite.config.js` solo vigila `kernelpanic_mapa.blend`.
