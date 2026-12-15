"""Optimización de polígonos del mapa (Sprint 4). Uso:
   blender -b models3d/kernelpanic_mapa.blend -P models3d/optimizar_mapa.py [-- --aplicar]
Sin --aplicar solo informa. Dos pasos, solo en piezas estáticas (no interactivas, no puertas):
 1. Borra caras que nunca se ven: las tapadas por completo por otra cara opuesta a menos de 4 mm
    (base de muebles sobre el piso, dorso de zócalos contra el muro, caras entre bloques de muro vecinos).
    Se prueba el centro y cada esquina de la cara: una cara grande solo tapada en parte se conserva.
    El techo no cuenta como tapa, así la copia sin techo sigue viéndose bien desde arriba.
 2. Fusiona caras coplanares (disolución limitada) sin cruzar materiales, costuras ni islas UV.
"""
import bpy, bmesh, sys
from math import radians
from mathutils import Vector
from mathutils.bvhtree import BVHTree

APLICAR = '--aplicar' in sys.argv
DINAMICO = ('Puerta_', 'Cajon_', 'CajaFuerte_Puerta', 'Llave_', 'Interruptor_', 'Palanca', 'Plano', 'Pilas', 'Tarjeta', 'Panel')

def es_estatico(o):
    if o.type != 'MESH' or not o.visible_get() or o.name.startswith(DINAMICO):
        return False
    p = o
    while p:
        if p.get('interactivo') or p.name.startswith('Puerta_'):
            return False
        p = p.parent
    return True

def tris(bm):
    return sum(len(f.verts) - 2 for f in bm.faces)

# Árbol de tapas: todas las piezas estáticas en coordenadas del mundo, menos el techo
verts, polys, base = [], [], 0
for o in bpy.data.objects:
    if not es_estatico(o) or o.name.startswith('Techo_'):
        continue
    mw = o.matrix_world
    verts += [mw @ v.co for v in o.data.vertices]
    polys += [[base + i for i in p.vertices] for p in o.data.polygons]
    base += len(o.data.vertices)
arbol = BVHTree.FromPolygons(verts, polys, epsilon=0.0)

def caras_ocultas(bm, mw):
    """Índices de las caras de bm tapadas por completo, con la malla colocada en mw."""
    rot = mw.to_3x3().inverted().transposed()
    ocultas = set()
    for f in bm.faces:
        n = (rot @ f.normal).normalized()
        c = mw @ f.calc_center_median()
        puntos = [c] + [(mw @ v.co).lerp(c, 0.02) for v in f.verts]
        # En cada punto: alguna cara opuesta (normal contraria) a menos de 4 mm y justo enfrente
        if all(any(hn.dot(n) < -0.9 and ((loc - p) - n * (loc - p).dot(n)).length < 1e-4
                   for loc, hn, _, _ in arbol.find_nearest_range(p, 0.004)) for p in puntos):
            ocultas.add(f.index)
    return ocultas

# Mallas compartidas (racks): una cara se borra solo si está oculta en TODAS las copias
por_malla = {}
for o in bpy.data.objects:
    if es_estatico(o) and not o.data.has_custom_normals:
        por_malla.setdefault(o.data, []).append(o)

antes = despues = 0
for me, objs in por_malla.items():
    if any(x.visible_get() and not es_estatico(x) for x in bpy.data.objects if x.data == me):
        continue  # alguna copia se mueve o es interactiva
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    t0 = tris(bm) * len(objs)
    ocultas = None
    for o in objs:
        h = caras_ocultas(bm, o.matrix_world)
        ocultas = h if ocultas is None else ocultas & h
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in ocultas], context='FACES_ONLY')
    bmesh.ops.dissolve_limit(bm, angle_limit=radians(1), verts=bm.verts, edges=bm.edges, delimit={'MATERIAL', 'SEAM', 'UV'})
    t1 = tris(bm) * len(objs)
    antes += t0
    despues += t1
    if t0 - t1 >= 40:
        print(f'OPT {me.name:28s} x{len(objs):<3d} {t0:6d} -> {t1:6d}  (ocultas {len(ocultas)} por copia)')
    if APLICAR:
        bm.to_mesh(me)
        me.update()
    bm.free()

print(f'TOTAL piezas estáticas (contando cada copia): {antes} -> {despues} triángulos ({100 * (antes - despues) / max(antes, 1):.0f} % menos)')
if APLICAR:
    bpy.context.preferences.filepaths.save_version = 0  # sin .blend1
    bpy.ops.wm.save_mainfile()
    print('GUARDADO')
