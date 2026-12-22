"""Original parametric MicroDuck Farm rig and tabletop set. Run with Blender's bpy module.
Coordinates in decimetres. Face points along -Y, +Z is up. Joint names survive glTF export.
"""
import bpy, json, math, random, sys
from pathlib import Path
from mathutils import Vector
from math import sin,cos,pi,radians as rad
random.seed(81)
root=Path(__file__).resolve().parent.parent
(root/'.work').mkdir(exist_ok=True)
draft='--draft' in sys.argv
render='--render' in sys.argv
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
def rgb(c):
    if type(c)!=str:return c
    return tuple(((int(c[i:i+2],16)/255+.055)/1.055)**2.4 for i in (0,2,4))+(1,)
def mat(name,color,rough=.36,metal=0,emission=0):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    p=m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value=rgb(color)
    p.inputs['Metallic'].default_value=metal
    p.inputs['Roughness'].default_value=rough
    if emission:
        p.inputs['Emission Color'].default_value=rgb(color)
        p.inputs['Emission Strength'].default_value=emission
    return m
def grain(m,scale,bump=.012,dist=.015):
    n=m.node_tree.nodes; l=m.node_tree.links
    t=n.new('ShaderNodeTexNoise');t.inputs['Scale'].default_value=scale;t.inputs['Detail'].default_value=3.5
    u=n.new('ShaderNodeBump');u.inputs['Strength'].default_value=bump;u.inputs['Distance'].default_value=dist
    l.new(t.outputs['Fac'],u.inputs['Height']);l.new(u.outputs[0],n['Principled BSDF'].inputs['Normal'])
    return t
def mount(o,n,p,loc,rot,material=None):
    o.name=n;o.parent=p;o.location=loc;o.rotation_euler=rot
    if material:o.data.materials.append(material)
    return o
def group(n,p=None,loc=(0,0,0),rot=(0,0,0)):
    o=bpy.data.objects.new(n,None);sc.collection.objects.link(o)
    return mount(o,n,p,loc,rot)
def soften(o,r,s=3):
    if r>0:
        mod=o.modifiers.new('Tool radius','BEVEL')
        mod.width=r;mod.segments=s;mod.harden_normals=True
        mod=o.modifiers.new('Face normals','WEIGHTED_NORMAL')
        mod.keep_sharp=True
    return o
def box(p,loc,dims,m,r=0,rot=(0,0,0),s=4,n='Part'):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o=bpy.context.object
    for v in o.data.vertices:
        v.co.x*=dims[0];v.co.y*=dims[1];v.co.z*=dims[2]
    mount(o,n,p,loc,rot,m)
    return soften(o,r,s)
X=(0,pi/2,0);Y=(pi/2,0,0);Z=(0,0,0)
def cyl(p,loc,r,d,m,axis=Z,rim=0,n=32):
    bpy.ops.mesh.primitive_cylinder_add(vertices=n,radius=r,depth=d)
    o=mount(bpy.context.object,'Machined',p,loc,axis,m)
    for f in o.data.polygons:f.use_smooth=len(f.vertices)==4
    return soften(o,rim,2)
def ring(p,loc,r,t,m,axis=Z,n=48):
    bpy.ops.mesh.primitive_torus_add(major_segments=n,minor_segments=8,major_radius=r,minor_radius=t)
    o=mount(bpy.context.object,'Gasket',p,loc,axis,m)
    for f in o.data.polygons:f.use_smooth=True
    return o
def ball(p,loc,r,m,n=32):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=n,ring_count=n//2,radius=1)
    o=mount(bpy.context.object,'Domed',p,loc,Z,m)
    o.scale=r if type(r)==tuple else (r,r,r)
    for f in o.data.polygons:f.use_smooth=True
    return o
def wire(p,pts,d,m,bezier=True):
    c=bpy.data.curves.new('tube','CURVE'); c.dimensions='3D';c.resolution_u=6;c.bevel_depth=d;c.bevel_resolution=2
    sp=c.splines.new('BEZIER' if bezier else 'POLY');sp.type='BEZIER' if bezier else 'POLY'
    if bezier:
        sp.bezier_points.add(len(pts)-1)
        for v,pt in zip(sp.bezier_points,pts):
            v.co=pt;v.handle_left_type='AUTO';v.handle_right_type='AUTO'
    else:
        sp.points.add(len(pts)-1)
        for v,pt in zip(sp.points,pts):v.co=(*pt,1)
    o=bpy.data.objects.new('Wire',c);sc.collection.objects.link(o)
    return mount(o,'Wire',p,Z,Z,m)
def label(p,t,loc,size,m,rot=Y,extrude=.0008):
    c=bpy.data.curves.new('Silk','FONT');c.body=t;c.align_x='CENTER';c.align_y='CENTER';c.size=size;c.extrude=extrude;c.resolution_u=5;c.space_character=1.08
    o=bpy.data.objects.new('Printed',c); sc.collection.objects.link(o)
    return mount(o,'Printed',p,loc,rot,m)
def strut(p,a,b,w,thick,m,r=.03):
    vec=Vector(b)-Vector(a);mid=(Vector(a)+Vector(b))*.5
    return box(p,mid,(w,thick,vec.length+.04),m,r,vec.to_track_quat('Z','X').to_euler())
shell=mat('Shell','fff2d8',.315,.04)
rim=mat('Edge','dfd6bf',.32,.09)
dark=mat('Graphite','262a40',.34,.44)
rub=mat('Elastomer','110f20',.61,.02)
plastic=mat('Housing','303440',.42,.12)
black=mat('Aperture','050812',.22,.3)
alu=mat('Aluminium','b6bfca',.28,.86)
steel=mat('Gunmetal','667280',.23,.84)
screw=mat('Chrome','e0e7e1',.205,.94)
orange=mat('Bill','ff6614',.26,.045)
gold=mat('Camera bezel','ffce30',.29,.11)
deep=mat('Heel','df470e',.39,.1)
cyan=mat('Signal','49ffdd',.24,.06,2.6)
amber=mat('Standby','ffb917',.4,0,2)
ivory=mat('Print','fff4de',.42,.15)
ink=mat('Ink','35373c',.48)
lens=mat('Optics','101831',.105,.65)
blue=mat('Coating','3251ca',.17,.5)
glint=mat('Catchlight','dcffff',.08,.04,1.6)
teal=mat('Echo','52d7f6',.335,.05);lilac=mat('Dot','c59bff',.32,.05)
red=mat('Cable','ed4823',.51)
def bolt(p,loc,side=1,r=.021,front=False):
    axis=Y if front else X
    cyl(p,loc,r,.009,screw,axis,.0015,16)
    cyl(p,Vector(loc)+Vector((0,-.005,0) if front else (side*.005,0,0)),r*.52,.002,rub,axis,0,6)
def servo(p,pos,size,side):
    x,y,z=pos;r=size
    for dx,scale,d,m,n in [(0,1,.065,dark,36),(.037,.84,.024,steel,32),(.050,.66,.014,alu,32),(.059,.32,.009,rub,24),(.066,.23,.014,screw,6)]:
        cyl(p,(x+side*dx,y,z),r*scale,d,m,X,.003,n)
    for i in range(4):
        a=i*pi/2+pi/4
        cyl(p,(x+.059*side,y+sin(a)*r*.50,z+cos(a)*r*.50),.009,.005,dark,X,0,8)
def extrusion(p,n,profile,y0,y1,m,r=0,side=False,segments=4):
    """Extrude a CCW silhouette in x/z, or y/z for the side fairings."""
    vs=[(x,y,z) for y in (y0,y1) for x,z in profile]
    length=len(profile)
    faces=[list(range(length)),list(range(2*length-1,length-1,-1))]
    for i in range(length):
        j=(i+1)%length
        faces.append([i,length+i,length+j,j])
    if side:
        vs=[(y,x,z) for x,y,z in vs]
        faces=[list(reversed(face)) for face in faces]
    d=bpy.data.meshes.new(n)
    d.from_pydata(vs,[],faces)
    d.update()
    o=bpy.data.objects.new(n,d)
    sc.collection.objects.link(o)
    mount(o,n,p,Z,Z,m)
    if r:
        mod=soften(o,r,segments).modifiers[0]
        mod.angle_limit=.33
        mod.use_clamp_overlap=False
    for f in d.polygons:f.use_smooth=True
    return o

def arch(w,h,bottom):
    # Squared arch with a continuous tangent at the crown and short, straight skirts.
    profile=[(-w,bottom),(w,bottom)]
    for i in range(37):
        a=pi*i/36
        profile.append((math.copysign(abs(cos(a))**.82,cos(a))*w,h*max(0,sin(a))**.82-.044))
    return profile

def helmet(head,c):
    # Moulded arch, stepped bezel, recessed face and a single glass objective.
    extrusion(head,'Cowl',arch(.496,.432,-.181),-.453,.479,c,.046,segments=6)
    extrusion(head,'Lip',arch(.488,.427,-.167),-.485,-.405,c,.022)
    extrusion(head,'Liner',arch(.453,.389,-.161),-.49,-.451,rub,.009)
    extrusion(head,'Mask',arch(.435,.372,-.159),-.496,-.461,dark,.008)
    extrusion(head,'Rear',arch(.442,.383,-.162),.452,.486,rim,.012)
    for i in range(6):
        box(head,((i-2.5)*.071,.486,.082),(.036,.013,.143),rub,.006,(0,-.21,0))
    for s in (-1,1):
        # Hinge ears rise out of the beak and wrap the sides of the hood.
        center=.124
        tab=[(center-.124,-.174),(center+.124,-.174)]
        for i in range(21):
            a=i*pi/20
            tab.append((center+.103*cos(a),.103*sin(a)-.034))
        extrusion(head,'Hinge',tab,min(s*.458,s*.516),max(s*.458,s*.516),orange,.017,True)
        bolt(head,(s*.516,center,-.028),s,.028)
        for y in (-.381,.394):
            bolt(head,(s*.497,y,-.101),s,.015)
        for i in range(3):
            box(head,(s*.496,.281+.034*i,-.019),(.006,.014,.069),rim,.002,(.19,0,0))
        for x in (.283,.324,.365):
            cyl(head,(s*x,-.496,-.087),.009,.004,black,Y,0,10)
    box(head,(.332,-.498,.039),(.125,.017,.066),black,.008)
    box(head,(.332,-.51,.039),(.079,.012,.021),cyan,.005)
    cyl(head,(-.317,-.5,.084),.047,.021,steel,Y,.005)
    cyl(head,(-.317,-.514,.084),.034,.011,black,Y,.003)
    ball(head,(-.31,-.523,.096),(.012,.005,.01),glint,12)
    z=.071
    for y,r,d,m in [(-.502,.249,.036,rub),(-.526,.235,.049,orange),(-.551,.214,.044,gold),(-.565,.171,.031,black)]:
        cyl(head,(0,y,z),r,d,m,Y,.011,64)
    ring(head,(0,-.569,z),.193,.019,amber,Y,64)
    ring(head,(0,-.58,z),.156,.009,plastic,Y,64)
    ball(head,(0,-.57,z),(.152,.055,.152),lens,48)
    ball(head,(0,-.611,z),(.094,.022,.094),black)
    ring(head,(0,-.622,z),.079,.004,blue,Y)
    ball(head,(-.054,-.623,z+.066),(.036,.009,.034),glint,24)
    ball(head,(.048,-.63,z-.041),(.013,.005,.012),glint,16)
    # The shallow two-piece bill sits nearly flush with the front face.
    box(head,(0,-.019,-.168),(1.025,1.034,.079),orange,.037,s=6)
    box(head,(0,-.025,-.2),(.99,1.026,.029),rub,.014,s=5)
    jaw=group('J34',head,(0,.311,-.206))
    box(jaw,(0,-.328,-.043),(1.017,1.034,.096),orange,.046,s=6)
    box(jaw,(0,-.304,-.077),(.955,.929,.081),deep,.04,s=6)
    cyl(jaw,(0,-.303,-.117),.213,.018,rub,Z,.006)

def robot(name='Pip',c=shell):
    root=group(name)
    body=group('Torso',root,(0,0,1.03))
    box(body,(0,.034,-.025),(.651,.554,.231),rub,.104,s=6)
    box(body,(0,.054,.122),(.626,.683,.329),c,.118,s=7)
    box(body,(0,.086,.245),(.568,.582,.159),c,.075,s=6)
    box(body,(0,-.189,.229),(.335,.233,.179),dark,.055)
    box(body,(0,-.287,.055),(.228,.027,.052),rub,.013)
    for x in (-.075,-.025,.025,.075):
        box(body,(x,-.303,.055),(.031,.008,.019),cyan if x<.05 else amber,.003)
    for i in range(5):
        box(body,((i-2)*.072,.395,.133),(.034,.01,.107),rub,.004,(0,.21,0))
    for s in (-1,1):
        for y in (-.146,.237):
            bolt(body,(s*.313,y,.119),s,.017)
        # Paired five-axis legs, actual pivots shared by the live pose and the hero.
        idx=10 if s<0 else 20
        j0=group('J'+str(idx),body,(s*.268,0,-.045))
        cyl(j0,(0,.012,-.036),.144,.116,plastic,Z,.018)
        j1=group('J'+str(idx+1),j0)
        box(j1,(0,.004,-.068),(.311,.276,.213),dark,.069,s=5)
        box(j1,(0,-.131,-.065),(.237,.039,.119),steel,.018)
        for x in (-.078,.078):
            bolt(j1,(x,-.155,-.065),r=.02,front=True)
        j2=group('J'+str(idx+2),j1)
        # Scissor linkage and the floating, tapered wing plate.
        strut(j2,(0,0,-.091),(0,-.215,-.393),.208,.18,rub)
        strut(j2,(s*.101,0,-.079),(s*.101,-.215,-.393),.041,.164,alu,.019)
        for z in (-.191,-.278):
            cyl(j2,(s*.124,(z+.08)*.67,z),.023,.009,dark,X,0,16)
        servo(j2,(s*.147,0,-.057),.112,s)
        profile=[(-.279,-.254),(-.195,-.372),(.077,-.224),(.124,-.08),(.038,.019),(-.091,.008)]
        extrusion(j2,'Wing',profile,min(s*.182,s*.267),max(s*.182,s*.267),c,.039,True,6)
        for y,z in [(-.18,-.262),(.023,-.092)]:
            bolt(j2,(s*.267,y,z),s,.019)
        j3=group('J'+str(idx+3),j2,(0,-.215,-.393))
        box(j3,(0,.018,-.018),(.204,.219,.208),plastic,.055,s=5)
        servo(j3,(s*.112,0,0),.101,s)
        strut(j3,(0,.009,-.034),(0,.203,-.379),.148,.15,dark)
        strut(j3,(s*.085,.007,-.017),(s*.085,.203,-.379),.04,.102,alu,.017)
        for y in (.084,.135):
            cyl(j3,(s*.107,y,-y*1.86),.018,.008,rub,X,0,16)
        for i in (0,1):
            wire(j3,[(-s*.056,.066,-.03),(-s*(.082+i*.019),.228,-.134),(-s*.073,.262,-.321)],.011,red if i else rub)
        j4=group('J'+str(idx+4),j3,(0,.203,-.379))
        box(j4,(0,0,-.019),(.222,.212,.172),rub,.031)
        box(j4,(0,-.105,-.171),(.459,.681,.084),gold,.041,s=6)
        box(j4,(0,-.105,-.122),(.449,.663,.052),deep,.025,s=5)
        box(j4,(0,-.105,-.082),(.451,.67,.103),orange,.051,s=6)
        box(j4,(0,-.152,-.032),(.317,.264,.033),deep,.015)
        for direction in (-1,1):
            cyl(j4,(direction*.165,0,-.017),.108,.104,orange,X,.024)
            cyl(j4,(direction*.214,0,-.014),.054,.017,steel,X,.005)
            bolt(j4,(direction*.224,0,-.014),direction,.029)
        for off in (-.102,.0,.102):
            box(j4,(off,-.333,-.03),(.064,.066,.013),gold,.006)
    # Four axis neck with the lower servo cradled by the torso, then the jaw.
    neck=group('J30',body,(0,-.17,.255))
    cyl(neck,(0,0,.012),.173,.066,steel,Z,.012)
    cyl(neck,(0,0,.054),.154,.059,rub,Z,.01)
    j=group('J31',neck,(0,0,.095))
    strut(j,(0,0,0),(0,.163,.294),.197,.19,rub,.036)
    box(j,(0,.079,.144),(.242,.184,.203),plastic,.028,(-.495,0,0))
    for s in (-1,1):
        servo(j,(s*.116,0,0),.105,s)
        strut(j,(s*.123,.017,.011),(s*.123,.16,.287),.038,.118,steel,.012)
        wire(j,[(s*.077,.073,-.018),(s*.091,.231,.103),(s*.088,.255,.291),(s*.062,.149,.38)],.012,red if s>0 else gold)
    j=group('J32',j,(0,.162,.295))
    for s in (-1,1):
        servo(j,(s*.118,0,0),.104,s)
    box(j,(0,-.02,.042),(.25,.244,.172),dark,.041)
    cyl(j,(0,-.03,.119),.148,.116,steel,Z,.01)
    head=group('J33',j,(0,-.098,.439))
    helmet(head,c)
    return root

def point(o,at):
    o.rotation_euler=(Vector(at)-o.location).to_track_quat('-Z','Y').to_euler()
def area(loc,at,color,energy,size,shape='DISK'):
    d=bpy.data.lights.new('Studio','AREA');d.shape=shape;d.size=size;d.color=rgb(color)[:3];d.energy=energy
    o=bpy.data.objects.new('Softbox',d);sc.collection.objects.link(o);o.location=loc;point(o,at);return o
def camera(pos,at,lens=44,fstop=0,focus=(0,0,1)):
    d=bpy.data.cameras.new('Camera');d.lens=lens;d.sensor_width=36;d.clip_start=.015
    o=bpy.data.objects.new('Camera',d);sc.collection.objects.link(o);sc.camera=o
    o.location=pos;point(o,at)
    if fstop:
        d.dof.use_dof=True;d.dof.aperture_fstop=fstop;d.dof.focus_distance=(Vector(focus)-o.location).length;d.dof.aperture_blades=7
    return o
def setup():
    sc.world=bpy.data.worlds.new('Ambient');sc.world.use_nodes=True;sc.world.node_tree.nodes['Background'].inputs['Color'].default_value=rgb('8695af')
    sc.world.node_tree.nodes['Background'].inputs['Strength'].default_value=.32
    sc.render.engine='CYCLES';sc.cycles.samples=8 if draft else 60;sc.cycles.max_bounces=5;sc.cycles.use_denoising=True
    sc.cycles.adaptive_threshold=.02
    prefs=bpy.context.preferences.addons['cycles'].preferences
    if sys.platform=='darwin' and not '--cpu' in sys.argv:
        prefs.compute_device_type='METAL'
        for d in prefs.get_devices_for_type('METAL'):d.use=d.type=='METAL'
        sc.cycles.device='GPU'
    sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast'
    sc.render.resolution_percentage=50 if draft else 100
    sc.render.image_settings.file_format='PNG'
def shot(name,w,h):
    sc.render.resolution_x=w;sc.render.resolution_y=h
    sc.render.filepath=str(root/'.work'/(name+('-draft' if draft else '')+'.png'))
    bpy.ops.render.render(write_still=True)
def export(rig):
    # Bake the machining modifiers, batch the geometry attached to each bone.
    for o in bpy.context.selected_objects:o.select_set(False)
    obs=list(rig.children_recursive)
    for o in obs:
        if o.type!='EMPTY':o.select_set(True);bpy.context.view_layer.objects.active=o
    bpy.ops.object.convert(target='MESH')
    for parent in [o for o in rig.children_recursive if o.type=='EMPTY']:
        parts=[o for o in parent.children if o.type=='MESH']
        if not parts: continue
        bpy.ops.object.select_all(action='DESELECT')
        for o in parts:o.select_set(True)
        bpy.context.view_layer.objects.active=parts[0];bpy.ops.object.join();parts[0].name='Skin'+parent.name
    bpy.ops.object.select_all(action='DESELECT')
    for o in [rig]+list(rig.children_recursive):o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(root/'.work'/'raw.glb'),use_selection=True,export_format='GLB',export_yup=True,export_animations=False,export_texcoords=False,export_normals=True,export_apply=True)
def turn(o,i,x,y,z):
    k=next(j for j in o.children_recursive if j.name.split('.')[0]=='J'+str(i));k.rotation_euler=tuple(map(rad,(x,y,z)))
def portrait():
    pip=robot()
    if '--export' in sys.argv:export(pip)
    if '--portraits' not in sys.argv:return
    setup();sc.render.film_transparent=True
    area((-2,-3,4),(0,0,1.5),'fff1d8',380,3)
    area((3,-2,2.5),(0,0,1.5),'daefff',160,2)
    area((1,2,4),(0,0,1.2),'fff2c5',485,2)
    camera((0,-6.7,2.56),(0,0,1.22),79)
    for name,m,z,h in [('pip',shell,-40,-8),('echo',teal,39,8),('dot',lilac,-23,6)]:
        pip.rotation_euler.z=rad(z);turn(pip,33,2,h,-z*.26)
        for o in pip.children_recursive:
            for slot in o.material_slots:
                if slot.material and slot.material.name in ['Shell','Echo','Dot']:slot.material=m
        shot(name,680,780)
if '--export' in sys.argv or '--portraits' in sys.argv:
    portrait()
    if render:
        bpy.ops.object.select_all(action='SELECT')
        bpy.ops.object.delete()
        sc.render.film_transparent=False
def workshop():
    setup()
    pip=robot()
    pip.rotation_euler.z=rad(-41)
    # Preserve contact lighting, but reserve the foreground for the animated rig.
    for o in pip.children_recursive:
        o.visible_camera=False
        o.visible_glossy=False
    turn(pip,30,0,0,9);turn(pip,33,4,-7,0)
    echo=robot('Echo',teal)
    echo.location=(3.71,2.82,.003);echo.rotation_euler.z=rad(-58)
    turn(echo,33,1,10,3)
    grain(shell,162,.082,.018);grain(orange,136,.055,.02);grain(teal,193,.111,.02)
    wood=mat('Maple','ac652e',.395)
    noise=grain(wood,4,.28,.033);ns=wood.node_tree.nodes;lk=wood.node_tree.links
    t=ns.new('ShaderNodeTexCoord');v=ns.new('ShaderNodeVectorMath');v.operation='MULTIPLY';v.inputs[1].default_value=(1.34,82,3)
    lk.new(t.outputs['Generated'],v.inputs[0]);lk.new(v.outputs[0],noise.inputs[0]);noise.inputs['Distortion'].default_value=1.7
    ramp=ns.new('ShaderNodeValToRGB'); ramp.color_ramp.elements[0].color=rgb('331b2d');ramp.color_ramp.elements[0].position=.22;ramp.color_ramp.elements[1].position=.79;ramp.color_ramp.elements[1].color=rgb('be744b')
    lk.new(noise.outputs[0],ramp.inputs['Fac']);lk.new(ramp.outputs[0],ns['Principled BSDF'].inputs['Base Color'])
    box(None,(0,.86,-.134),(25,10,.264),wood,.03)
    wall=mat('Warm pegboard','313057',.68);grain(wall,475,.25)
    box(None,(0,5.9,3.4),(23,.16,7),wall)
    box(None,(0,5.78,.167),(23,.12,.334),dark)
    peg=mat('Cork','0b0e25',.66)
    for i in range(24):
        for j in range(10):
            cyl(None,(i*.30-.82,5.814,1.475+j*.30),.035,.015,peg,Y,0,8)
    glow=mat('Tungsten','ffa455',.31,.02,8.5)
    bokeh=mat('Bokeh','fe9e33',.31,.02,4.7)
    darkwood=mat('Book','1f172a',.51)
    # shelf with parts bins, spools of test wire and a pair of tools
    strip=mat('Arcade','2ff0e6',.28,.03,5.2)
    for y in [1.51,3.66]:
        box(None,(1.52,5.172,y),(8.38,1.16,.141),darkwood,.028)
        box(None,(1.52,4.612,y-.08),(8.08,.019,.042),strip if y<3 else glow,.007)
    for j in range(2):
        for i in range(3):
            a=.28+i*.813;h=.408+j*.687
            box(None,(a,5.11,h),(.769,1.05,.645),dark,.04)
            box(None,(a,4.571,h),(.645,.053,.55),[plastic,deep,steel][(j+i)%3],.029)
            box(None,(a,4.529,h+.074),(.38,.033,.14),rim,.015)
            box(None,(a,4.484,h-.08),(.39,.18,.06),dark,.024)
    for x,c in [(3.32,dark),(3.8,orange),(4.18,red),(4.85,steel)]:
        cyl(None,(x,5.565,2.73),.04,1.1,alu)
        cyl(None,(x,5.55,2.39),.11,.62,c,Z,.04)
        cyl(None,(x,5.44,3.252),.05,.5,steel,Y)
    for x,z,c in [(2.4,2.57,red),(1.19,2.75,ink),(5.89,2.59,teal)]:
        for j in range(5):
            ring(None,(x+j*.017,5.55-j*.027,z),.413+j*.021,.039,c,Y)
    for i in range(6):
        cyl(None,(-.67,4.96,1.75+.31*i),.316,.311,[orange,shell,plastic,red,teal,lilac][i],Z,.02)
        cyl(None,(-.67,4.96,1.90+.31*i),.4,.035,steel)
    # Oscilloscope on the left, among the warm practicals
    bluegrey=mat('Panel','20223d',.39)
    display=mat('Display','0d213d',.224,.21,.51)
    lightblue=mat('Cursor','3af7eb',.5,0,1.32)
    box(None,(-2.63,3.21,1.725),(5.326,.283,3.22),rub,.095)
    box(None,(-2.63,3.035,1.751),(5.053,.081,2.954),display,.038)
    for i in range(21):
        width=random.random()*2.71+.71
        box(None,(-4.87+width/2,2.98,.53+i*.112),(width,.018,.034),[teal,lightblue,glow,steel][i%4])
    for j in range(4):
        pts=[(-2.31+.053*i,2.91,.83+j*.583+.17*sin(i*.43+j*.56)) for i in range(37)]
        wire(None,pts,.01,lightblue if j%2==0 else bokeh,False)
    box(None,(-.093,2.225,.571),(2.531,1.37,1.124),ink,.089)
    box(None,(-.093,1.541,.571),(2.4,.07,1.022),bluegrey,.033)
    box(None,(-.512,1.492,.608),(1.305,.021,.707),display,.01)
    for i in range(3):
        cyl(None,(.404+.256*i,1.451,.82),.091,.18,alu,Y,.008)
        cyl(None,(.404+.256*i,1.451,.53),.06,.18,[red,steel,rub][i],Y,.006)
        cyl(None,(.404+.256*i,1.461,.28),.026,.11,[amber,lightblue,glow][i],Y)
    for i in range(5):
        for j in range(4):
            box(None,(-1.057+.251*i,1.471,.39+.141*j),(.169,.016,.034),lightblue if (i*j)%3==1 else teal,.004)
    # spring-loaded bench lamp
    lamp=group('Lamp',None,(3.85,3.29,0))
    cyl(lamp,(.44,.04,.042),.654,.139,dark,Z,.043)
    for dx in (-.07,.07):
        strut(lamp,(dx+.44,0,0),(dx+.985,.13,2.371),.092,.115,dark)
        strut(lamp,(dx+.985,.13,2.371),(dx-.36,-.85,3.94),.098,.095,dark)
    cyl(lamp,(.985,.13,2.371),.182,.27,steel,X,.013)
    wire(lamp,[(.44,.2,.087),(1.23,.231,2.43),(-.28,-.76,4)],.021,rub)
    shade=group('Shade',None,(3.71,2.341,3.872),(rad(-35),rad(27),0))
    bpy.ops.mesh.primitive_cone_add(vertices=64,radius1=.694,radius2=.269,depth=.612)
    soften(mount(bpy.context.object,'Lamp shell',shade,Z,Z,dark),.035,3)
    cyl(shade,(0,0,-.305),.684,.062,glow,Z,.012)
    ring(shade,(0,0,-.319),.689,.029,alu)
    ball(shade,(0,0,-.269),.191,glow)
    area((2.85,1.99,3.195),(.91,-.05,.53),'ffa149',244,.98)
    # Work surface, keyboard, braided test leads
    keys=group('Keyboard',None,(-1.731,-.13,.11),(0,0,rad(-9)))
    box(keys,Z,(3.316,1.155,.18),plastic,.065)
    for i in range(15):
        for j in range(5):
            box(keys,((i-7)*.214,(j-2)*.214,.109+.018*j),(.194,.195,.106+ .012*j),orange if (i==0 and j==4 or i==14 and j==1) else (rim if 0<i<13 else steel),.024)
    wire(None,[(-2.95,1.21,.032),(-1.368,1.063,.041),(-.867,1.052,.05),(.541,.86,.031),(.817,1.273,.097),(.676,1.439,.51)],.026,orange)
    wire(None,[(3.204,1.082,.031),(2.294,1.182,.035),(2.093,.721,.043),(2.689,.499,.031),(3.332,.655,.032)],.037,rub)
    for i in range(3):
        ring(None,(2.882,.42,.043+i*.039),.518+i*.031,.026,dark)
    for x,y,m in [(2.43,-.651,alu),(2.68,-.806,steel),(2.373,-.498,dark)]:
        cyl(None,(x,y,.041),.062,.077,m,Z,.003,6);cyl(None,(x,y,.081),.031,.004,rub,Z,0,12)
    for i in range(11):
        ball(None,(.32+i*.511,4.41,1.28+.104*sin(i*.88)),.046,bokeh,12)
    violet=mat('Violet','841aff',.68);grain(violet,138,.47,.012)
    toy=group('Ball',None,(.335,-.874,.306),(.2,.63,.08));ball(toy,Z,.305,violet,64)
    for s in (-1,1):
        pts=[]
        for i in range(101):
            a=2*pi*i/100;phi=.822+.292*sin(a*2)
            pts.append((.305*sin(phi)*cos(a),.305*sin(phi)*sin(a),s*.305*cos(phi)))
        wire(toy,pts,.0073,lilac,False)
    area((-.773,-2.731,4.175),(1.14,.12,1.048),'ffeace',224,2.43)
    area((3.41,-.242,3.088),(1.49,.619,1.488),'2efcff',158,1.61)
    area((-.571,1.504,2.728),(1.211,-.051,1.288),'ff2388',109,1.161)
    area((1.89,2.191,3.383),(1.41,5.51,2.19),'6494ff',208,2.1)
    area((-2.11,2.788,2.784),(-.771,1.872,.462),'53b2ff',79,1.65)
    sc.view_settings.exposure=-.42
    stage=json.loads((root/'art'/'stage.json').read_text())
    for key,name,lens,focus in [('wide','workbench',.38,(1.27,-.47,1.48)),('small','bench-mobile',.43,(.934,-.373,1.71))]:
        if (key=='wide' and '--mobile' in sys.argv) or (key=='small' and '--wide' in sys.argv):continue
        frame=stage[key]
        pip.location=frame['duck']
        if key=='small':
            echo.location.x=3.09
            toy.location.x=-.015
        camera(frame['eye'],frame['aim'],frame['lens'],lens,focus)
        shot(name,frame['width'],frame['height'])
if render:workshop()
