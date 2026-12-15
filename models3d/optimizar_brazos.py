"""Reduce los polígonos de los brazos en primera persona (Sprint 4). Uso:
   blender -b models3d/arms.blend -P models3d/optimizar_brazos.py      (proporción: variable DECIMAR, por defecto 0.4)
Aplica un Decimate (colapso) antes del Armature: los pesos de los huesos se interpolan y las animaciones siguen igual.
Las 6 animaciones se rehacen con las funciones de build_assets.py (el .blend original solo guardaba una:
Blender descarta al guardar las acciones sin usuario) y quedan con usuario falso para que no se pierdan.
Después exporta arms.glb con las mismas opciones que build_assets.py.
"""
import bpy, os, sys
sys.path.insert(0, os.path.dirname(bpy.data.filepath))
sys.dont_write_bytecode = True  # no dejar __pycache__ en models3d
import build_assets as B  # sin "--" en la línea de comandos su carpeta de salida es "." (no crea nada)
ratio = float(os.environ.get('DECIMAR', '0.4'))

rig = bpy.data.objects['Rig']
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
roll = {'R_Arm': (0, -0.25, 0)}
acciones = [
    B.make_action(rig, 'Idle', 'idle', 'idle'),
    B.make_action(rig, 'HoldFlashlight', 'hold', 'idle', extra=roll),
    B.make_action(rig, 'Reach', 'reach', 'idle'),
    B.make_action(rig, 'Grab', 'grab', 'idle'),
    B.make_action(rig, 'HoldReach', 'hold', 'reach', extra=roll),  # con la linterna en la derecha, se interactúa con la izquierda
    B.make_action(rig, 'HoldGrab', 'hold', 'grab', extra=roll),
]
for a in acciones:
    a.use_fake_user = True
B.set_active(rig, acciones[0])
o = bpy.data.objects['Arms']
assert not o.data.shape_keys, 'con shape keys no se puede aplicar el modificador'
antes = sum(len(p.vertices) - 2 for p in o.data.polygons)
bpy.context.view_layer.objects.active = o
d = o.modifiers.new('Decimate', 'DECIMATE')
d.ratio = ratio
d.use_collapse_triangulate = True
with bpy.context.temp_override(object=o):
    bpy.ops.object.modifier_move_to_index(modifier='Decimate', index=0)
    bpy.ops.object.modifier_apply(modifier='Decimate')
despues = sum(len(p.vertices) - 2 for p in o.data.polygons)
print(f'BRAZOS {antes} -> {despues} triángulos')
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_mainfile()
bpy.ops.object.select_all(action='DESELECT')
for n in ('Rig', 'Arms', 'Held_Flashlight', 'Held_LightPoint'):
    bpy.data.objects[n].select_set(True)
out = os.path.join(os.path.dirname(bpy.data.filepath), 'arms.glb')
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True, export_apply=False,
                          export_materials='EXPORT', export_yup=True, export_cameras=False, export_lights=False,
                          export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True,
                          export_anim_single_armature=True)
print('EXPORTADO', out)
