"""Original parametric MicroDuck Farm rig and tabletop set. Run with Blender's bpy module.
Set in decimetres, rig in millimetres. Face points along -Y, +Z is up. Joint names survive glTF export.
"""
import bpy, json, math, random, sys
from pathlib import Path
from mathutils import Vector
from math import sin,cos,pi,radians as rad
random.seed(81)
root=Path(__file__).resolve().parent.parent
(root/'.work').mkdir(exist_ok=True)
console='--console' in sys.argv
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
# Robot parts are authored in millimetres. glTF (left, up, forward) maps to
# Blender (left, back, up). Each link starts aligned with the zero-pose frame.
joints=json.loads((root/'src'/'core'/'joints.json').read_text())
def blender(v):
    x,y,z=v
    return Vector((x,-z,y))

sole=mat('Sole','69e5d7',.51,.06)
pink=mat('Pulse','ff398b',.34,.06,.95)
panel=mat('Panel','17182c',.29,.23)
satin=mat('Satin','8791af',.37,.61)

# The console uses the same pivots as the illustrated site model. Use a
# recessed M12 optical assembly, plain mouldings and bus-servo hardware.
if console:
    lens=mat('Optical glass','202c42',.22,.11)
    orange=mat('Amber shell','ffb821',.41,.04)
    deep=mat('Lip edge','dd8410',.54)
    panel=mat('Face','40424a',.57)
    plastic=mat('Servo case','35363c',.57,.06)
    dark=mat('Insert','222329',.49,.16)
    alu=mat('Nylon','c7cbd2',.47,.08)

def bolt(p,loc,side=1,r=1.9,front=False):
    axis=Y if front else X
    delta=Vector((0,-side,0) if front else (side,0,0))
    cyl(p,loc,r,.65,steel,axis,.17,14)
    cyl(p,Vector(loc)+delta*.34,r*.57,.24,rub,axis,0,6)

def hub(p,loc,side=1,r=9,front=False):
    # Machined bearing and the four recessed holes on the output horn.
    axis=Y if front else X
    delta=Vector((0,-side,0) if front else (side,0,0))
    for depth,radius,width,m in [(0,1,2.5,dark),(1.25,.86,1.6,satin),(2,.69,1,alu)]:
        cyl(p,Vector(loc)+delta*depth,r*radius,width,m,axis,.29,24)
    bolt(p,Vector(loc)+delta*2.55,side,r*.26,front)
    for i in range(4):
        a=i*pi/2
        u=sin(a)*r*.5
        offset=Vector((u,0,cos(a)*r*.5) if front else (0,u,cos(a)*r*.5))
        cyl(p,Vector(loc)+delta*2.51+offset,r*.095,.21,panel,axis,0,8)

def motor(p,id,loc,dims):
    # A motor housing can belong to a different link than its moving shaft.
    h=group('S'+str(id),p,loc)
    box(h,Z,dims,plastic,1.9,s=3)
    return h

def extrusion(p,n,profile,a,b,m,r=0,side=False):
    """Extrude an x/z or y/z outline across a mounting plate."""
    if sum(x*v-y*u for (x,y),(u,v) in zip(profile,profile[1:]+profile[:1]))<0:
        profile=list(reversed(profile))
    vs=[(x,y,z) for y in sorted((a,b)) for x,z in profile]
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
        mod=soften(o,r,4).modifiers[0]
        mod.angle_limit=.45
        mod.use_clamp_overlap=False
        for f in d.polygons:f.use_smooth=True
    return o

def arch(w,h):
    return [(w*math.copysign(abs(cos(a))**.79,cos(a)),h*max(0,sin(a))**.79)
            for a in (i*pi/40 for i in range(41))]

def canopy(p,n,stations,m):
    """Sweep the arched cross section from the raked visor to the rounded tail."""
    vs=[];faces=[]
    for k,(y,w,h,slope) in enumerate(stations):
        contour=arch(w,h)
        width=len(contour)
        vs.extend((x,y-slope*z,z) for x,z in contour)
        if not k:continue
        for i in range(width):
            a=(k-1)*width+i
            b=(k-1)*width+(i+1)%width
            faces.append((a,a+width,b+width,b))
    faces.append(list(range(width)))
    faces.append(list(range(len(vs)-1,len(vs)-width-1,-1)))
    mesh=bpy.data.meshes.new(n)
    mesh.from_pydata(vs,[],faces)
    mesh.update()
    for f in mesh.polygons:
        f.use_smooth=len(f.vertices)==4 and f.index%width!=width-1
    o=bpy.data.objects.new(n,mesh);sc.collection.objects.link(o)
    return mount(o,n,p,Z,Z,m)

def helmet(roll,jaw,c):
    # Centre the beak tab 18 mm ahead of the head-roll bearing.
    h=group('Cowl',roll,(0,-18,-4.5))
    canopy(h,'Hood',[
        (-54.8,43.4,43.7,.13),(-59.4,43.4,43.7,.13),(-60.2,44.1,44.4,.13),
        (-60.2,45.2,45.6,.13),(-59.6,45.88,46.335,.13),(-57,45.88,46.2,.13),
        (-26,45.88,43.8,.10),(-4,45.6,42,.07),(10,45.1,40.3,.05),
        (21,44,38.6,.04),(30,42.4,36.4,.03),(37,40.1,33.6,.02),
        (43,36.8,29.7,.01),(48,32.2,24.8,0),(51.8,26.4,19.3,0),
        (54.5,19,13,0),(56,10.2,6.9,0),(56.5,1.4,.8,0)],c)
    canopy(h,'Gasket',[(-55.5,43.7,44,.13),(-54,43.7,44,.13)],rub)
    canopy(h,'Visor',[(-56,42.2,42.6,.13),(-55.1,42.6,43,.13)],panel)
    if console:
        cyl(h,(0,-58.55,20),15,9.5,dark,Y,.54,64)
        cyl(h,(0,-63.32,20),9.5,.46,rub,Y,.19,48)
        cyl(h,(0,-62.1,20),8.47,3.22,black,Y,.37,48)
        ring(h,(0,-63.72,20),8.1,.38,steel,Y,48)
        ball(h,(0,-62.5,20),(7.78,2.03,7.78),lens,48)
        box(h,(22.6,-58.82,18.5),(10.2,2.1,5.35),dark,1,(-.13,0,0))
        box(h,(22.6,-59.74,18.5),(8.75,1.6,3.48),alu,.78,(-.13,0,0))
    else:
        # Horizontal optical axis inside a slightly raked faceplate.
        for y,r,d,m in [(-57.3,16.0,6,dark),(-59.5,15.35,5,orange),
                        (-61.5,14.35,2.6,gold),(-62.2,11.8,2.6,black)]:
            cyl(h,(0,y,20),r,d,m,Y,.57,64)
        ring(h,(0,-62.82,20),13.1,1.02,amber,Y,64)
        ring(h,(0,-63.55,20),10.64,.47,satin,Y,64)
        ball(h,(0,-62.2,20),(10.4,3.3,10.4),lens,48)
        ball(h,(0,-64.5,20),(6.85,1.37,6.85),black)
        ring(h,(0,-65.28,20),5.55,.31,blue,Y)
        ball(h,(-3.63,-65.18,24.6),(2.34,.45,2.23),glint,24)
        ball(h,(3.4,-65.76,17.35),(.91,.26,.89),glint,16)
        # Range window, pinhole microphone and low, paired perforations.
        box(h,(24,-58.5,17.9),(12.8,2.8,6.3),black,1.35,(-.13,0,0))
        box(h,(24,-60,17.9),(8.8,1,2.15),cyan,.47,(-.13,0,0))
        cyl(h,(-25,-58.6,18.2),3.9,2.4,steel,Y,.38)
        cyl(h,(-25,-60,18.2),2.95,1,black,Y,.32)
        ball(h,(-25.65,-60.6,19.1),(.85,.29,.69),glint,12)
        for side in [-1,1]:
            for i in range(3):
                cyl(h,(side*(24+i*4),-56.9,6.1),.9,.56,black,Y,0,12)
    # The mouth is a fixed assembly in the V377 visual model. Keep a fine
    # gasket line and physical bearing, without inventing a fifteenth hinge.
    lower=group('Bill shell',jaw,(-25.5,7.5,-7.5))
    layers=[(-1,45.88,60.2,2.7,gold),(-2.75,45.3,59.8,1.6,rub),
                      (-7.4,45.68,59.4,8.5,orange),(-10.3,44.9,58.5,4.5,deep)]
    if console:
        layers=[(-1.54,45.88,60.2,3.08,orange),(-3.3,45.4,59.6,.56,deep),
                (-8.26,45.68,59.7,9.5,orange)]
    for z,w,l,d,m in layers:
        # Taper the rear of the shell in plan, with a straight, full-width bill.
        plan=[(w,-l),(w,0),(w*.977,16),(w*.92,30),(w*.82,42),
              (w*.65,50),(w*.43,54),(w*.23,55.8),(0,56.3)]
        profile=plan+[(-x,y) for x,y in reversed(plan[:-1])]
        part=extrusion(lower,'Lip',profile,-z-d/2,-z+d/2,m,min(1.8,d*.39))
        part.rotation_euler.x=-pi/2
    tab=[(-18,-7),(-14,-4),(-7.4,10.6)]
    tab.extend((9.1*cos(a),7.7+9.1*sin(a)) for a in (2.8-i*2.8/20 for i in range(21)))
    tab.extend([(10,-4),(5,-9),(-10,-11)])
    for s in [-1,1]:
        extrusion(lower,'Pivot tab',tab,s*41.7,s*46.28,orange,.73,True)
        if console:
            cyl(lower,(s*46.23,0,7.7),3.32,.54,steel,X,.22)
            for i in range(4):
                cyl(lower,(s*46.3,6.28*sin(i*pi/2),7.7+6.28*cos(i*pi/2)),1.05,.33,rub,X,0,12)
            continue
        cyl(lower,(s*46.35,0,7.7),5.9,1.05,deep,X,.34)
        bolt(lower,(s*46.89,0,7.7),s,2.46)
        for i in range(4):
            cyl(lower,(s*46.89,4.65*sin(i*pi/2),7.7+4.65*cos(i*pi/2)),.72,.28,rub,X,0,10)
        # Small slanted exhaust slots, an inset running light and two shell screws.
        for i in range(3):
            box(h,(s*(44.35-.55*i),14+4.25*i,6.5),(1.28,2.1,8.4),panel,.43,(-.39,-s*.089,s*.12))
        box(h,(s*45.7,-33,5),(1.15,33,3.4),dark,.56)
        box(h,(s*46.25,-38,5),(.53,19.8,1.23),cyan,.21)
        box(h,(s*46.25,-23.8,5),(.53,4.6,1.23),pink,.21)
        bolt(h,(s*45.82,-54,5),s,1.5)
    if console:return
    # Rear service strip and downward-facing speaker.
    box(h,(0,55.3,2),(23,3.6,5.4),dark,1.5)
    for x in (-6,0,6):
        box(h,(x,57.19,2),(4,.79,1.74),pink,.3)
    cyl(h,(0,26,-12.45),13.6,1.2,dark,Z,.22)
    for i in range(-2,3):
        box(h,(i*3.9,26,-13.11),(1.7,18-abs(i)*2,.41),black,.16)

def trunk(body,c):
    # Split shoulders leave clearance for the lower neck servo.
    box(body,(0,0,.5),(57,38,3),satin,1.32)
    hull=box(body,(0,5.95,21.15),(64,80.9,41.7),c,11.35,s=10)
    for f in hull.data.polygons:f.use_smooth=True
    slot=box(body,(0,-23,37.4),(34.7,47,42),rub,3.25,s=6)
    cut=hull.modifiers.new('Neck slot','BOOLEAN')
    cut.object=slot
    cut.operation='DIFFERENCE'
    if console:
        rear=box(body,(0,45,14.5),(35,24,32),rub,2.1)
        window=hull.modifiers.new('Service opening','BOOLEAN')
        window.object=rear
        window.operation='DIFFERENCE'
    soften(hull,.71)
    # Bake only the cutout so both the Cycles scene and the glTF use a closed shell.
    deps=bpy.context.evaluated_depsgraph_get()
    shape=bpy.data.meshes.new_from_object(hull.evaluated_get(deps))
    hull.modifiers.clear()
    hull.data=shape
    bpy.data.objects.remove(slot,do_unlink=True)
    box(body,(0,-18.1,17.8),(34.2,33.7,4.7),rub,2.12)
    if console:
        bpy.data.objects.remove(rear,do_unlink=True)
        # The carrier is visible through the opening in the rear of the shell.
        box(body,(0,34.1,15),(33.7,2.6,29.3),panel,1.15)
        box(body,(0,38.1,11.8),(28,6.1,16),plastic,.98)
        for s in [-1,1]:
            for z in [7,25]:
                bolt(body,(s*13.54,35.4,z),-1,1.52,True)
            bolt(body,(s*31.98,29.5,31.6),s,1.9)
            bolt(body,(s*25.3,-31.9,33.22),1,2.57,True)
        return
    for s in [-1,1]:
        bolt(body,(s*31.98,29.5,31.6),s,2.1)
        bolt(body,(s*31.98,-13,16),s,1.67)
        box(body,(s*31.85,12,11.1),(1.1,31.2,2.05),panel,.46)
        box(body,(s*32.38,20.9,11.1),(.48,9.8,1.12),pink,.18)
    box(body,(0,-33.28,10.6),(28.4,3.45,7.45),panel,1.68)
    for i in range(5):
        box(body,((i-2)*4.82,-35.1,10.65),(3.46,.94,2.67),cyan if i<4 else amber,.43)
    box(body,(0,45.3,20.75),(38.25,3.6,26.3),dark,1.7)
    box(body,(0,47,20.75),(33,1.2,22),rub,.54)
    for z in [16,20,24,28]:
        box(body,(0,47.72,z),(26.2,.87,1.57),satin,.36)
    for x in [-12,12]:
        bolt(body,(x,47.63,11.95),-1,1.66,True)

def neck(bones,c):
    lower,upper,yaw,roll,jaw=(bones[i] for i in range(30,35))
    for id,z in [(30,7.5),(31,42.5)]:
        motor(lower,id,(-14.5,0,z),(29,20,34))
        box(lower,(-14.5,-9.9,z),(24,1.12,12.2),dark,.44)
    for s in [-1,1]:
        x=-14.5+s*14.5
        box(lower,(x,0,25),(2.45,19.6,11.5),satin,.83)
        for y in [-6.7,6.7]:
            bolt(lower,(x+s*1.25,y,25),s,1.32)
        hub(lower,(x+s*1.7,0,0),s,9.5)
        box(upper,(x+s*1.6,0,5.9),(3.4,18,21.5),steel,1.41)
        hub(upper,(x+s*2.8,0,0),s)
    box(lower,(-14.5,-10.53,25),(21,1.62,10.6),dark,.78)
    if not console:
        for i in range(3):
            box(lower,(-14.5,-11.39,22.1+i*2.9),(13,.53,1.13),satin if i!=1 else cyan,.21)
    box(upper,(-14.5,0,13.7),(35,18.5,6.65),steel,1.7)
    cyl(upper,(-14.5,0,17.43),11.4,3.55,dark,Z,.53)
    cyl(yaw,(0,0,1.47),11,2.2,satin,Z,.28)
    motor(yaw,32,(-7.5,0,14.5),(34,20,29))
    cyl(yaw,(0,16.2,14.5),11,4,steel,Y,.43)
    motor(roll,33,(-7.5,14.5,0),(34,29,20))
    box(jaw,Z,(29,34,20),plastic,1.8)
    helmet(roll,jaw,c)

def foot(ankle,s):
    # The ankle axis runs along the outside of the shoe, not through its centre.
    base=group('Shoe',ankle,(-14.65*s,-7,-18.58),(0,rad(-5*s),0))
    box(base,Z,(41.2,54,10.6),sole,5.16,s=6,n='Contact')
    box(base,(0,0,3.98),(40.8,53.6,3.6),deep,1.71)
    box(base,(0,0,6.19),(39.9,53.85,5.9),orange,2.87,s=5)
    if not console:
        box(base,(0,-19.3,9.12),(22.1,7.1,1.3),dark,.56)
        for i in range(3):
            box(base,((i-1)*5.6,-19.3,9.94),(3.6,4.7,.75),gold,.33)
    for i in range(5):
        box(base,(0,(i-2)*8.1,-5.26),(26.5,2.9,.5),rub,.21)
    arch=[(-25,-13),(-15,-9),(-11,-4)]
    arch.extend((10*cos(a),-.82+10*sin(a)) for a in (pi-i*pi/22 for i in range(23)))
    arch.extend([(12,-6),(17,-10),(18,-14),(-22,-16)])
    for a in [-1,1]:
        x=(-14.65+a*17.16)*s
        extrusion(ankle,'Bridge',arch,x-s*2.35,x+s*2.35,orange,.77,True)
        if console and a==1:
            for i in range(4):
                cyl(ankle,(x+s*2.35,5.7*sin(i*pi/2),5.7*cos(i*pi/2)),1.04,.34,deep,X,0,12)
            bolt(ankle,(x+s*2.35,0,0),s,2.12)
        else:
            hub(ankle,(x+a*s*1.18,0,0),a*s,7.55)

def leg(bones,s,id,c):
    body=bones[0]
    yaw,roll,hip,knee,ankle=(bones[i] for i in range(id,id+5))
    motor(body,id,(s*17.5,1.5,11.5),(20,34,29))
    cyl(body,(s*17.5,-6,-3),11,4,dark,Z,.55)
    cyl(yaw,Z,10.6,3,alu,Z,.56)
    box(yaw,(0,1.6,-7.25),(23,25.8,16.25),satin,3.1)
    m=motor(yaw,id+1,(0,0,-20),(20,29,34))
    box(m,(0,-14.46,-7),(16.6,1.23,15.4),dark,.56)
    for x in [-5,5]:
        bolt(m,(x,-15.1,-12),1,1.58,True)
    cyl(yaw,(0,-14.5,-12.5),11,4,steel,Y,.6)
    # Short two-sided offset crank between roll and pitch.
    box(roll,(s*9.65,-2.3,0),(32.7,7.4,17.4),alu,3.45)
    box(roll,(s*20.37,9.5,0),(8.15,28.8,17.1),satin,3.88)
    box(roll,(s*14,-6.14,0),(11.7,.83,6),satin,.39)
    hub(roll,(0,-5,0),1,9.3,True)
    cyl(roll,(s*23,18.5,0),11,4,steel,X,.4)
    upper=motor(hip,id+2,(s*12.5,7.5,0),(29,34,20))
    box(upper,(0,-16.86,0),(24.4,1.5,16.8),dark,.7)
    if not console:
        for i in range(3):
            box(upper,((i-1)*5.7,-17.72,0),(2.9,.71,9.9),panel,.27,(0,.24,0))
    lower=motor(hip,id+3,(s*12.5,35.777,-14.5),(29,20,34))
    box(lower,(0,9.97,-4),(22.7,1,18.7),dark,.46)
    # The outside guard spans the two motors. Its lower bolt follows the knee axis.
    plate=[]
    for y,z,r,start,end in [(0,1,12.2,238,90),(35.78,0,12.8,90,0),
                             (35.78,-22,12.2,0,-122)]:
        for i in range(15):
            a=rad(start+(end-start)*i/14)
            plate.append((y+r*cos(a),z+r*sin(a)))
    extrusion(hip,'Inner brace',plate,0,s*1.3,satin,.39,True)
    extrusion(hip,'Wing',plate,s*23.5,s*28,c,1.82,True)
    # Round the upper edge over the exposed rear motor.
    wrap=[(1,8.2),(1,12.42),(35.78,12.42)]
    wrap.extend((35.78+12.42*cos(a),12.42*sin(a)) for a in (rad(90-9*i) for i in range(1,11)))
    wrap.extend([(48.2,-21.9),(44.6,-21.9),(44.6,0)])
    wrap.extend((35.78+8.82*cos(a),8.82*sin(a)) for a in (rad(9*i) for i in range(1,11)))
    extrusion(hip,'Guard',wrap,s*1.11,s*25.5,c,.91,True)
    for y,z in [(0,0),(35.777,-22)]:
        cyl(hip,(s*27.97,y,z),3.43,.68,dark,X,.19)
        bolt(hip,(s*28.38,y,z),s,2.32)
    if not console:
        for i in range(3):
            box(hip,(s*28,24.2+5.4*i,4.6),(1,3.5,8.65),[panel,panel,pink][i],.44,(-.49,0,0))
    # The narrow shin attaches to the inside of the knee and the ankle motor.
    cyl(hip,(-s*2,35.777,-22),11,4,steel,X,.55)
    box(knee,(-s*2,0,-19),(7.96,20,57.8),alu,3.77,s=5)
    box(knee,(-s*6.01,0,-19),(1,9.6,20.4),satin,.47)
    box(knee,(-s*6.56,0,-19),(.76,5.1,13.7),dark,.34)
    hub(knee,(-s*5.15,0,0),-s,9.3)
    m=motor(knee,id+4,(s*11.5,0,-34.5),(29,20,34))
    box(m,(0,0,12.85),(29.4,20.5,4.56),dark,1.15)
    box(m,(0,-10.07,-1),(22,1.22,17.53),dark,.54)
    if console:
        for x in (-10,10):
            box(m,(x,0,1),(1.48,20.42,16.2),plastic,.33)
        for y in [-6.7,6.7]:
            bolt(m,(14.62*s,y,-.3),s,1.26)
    else:
        box(m,(0,-10.73,2.8),(13.6,.56,2.7),satin,.26)
    for x in [-7.4,7.4]:
        bolt(m,(x,-10.7,-6),1,1.29,True)
    foot(ankle,s)

def robot(name='Pip',c=shell):
    rig=group(name)
    rig.scale=(.01,)*3
    origin={0:Vector((0,0,120))}
    bones={0:group('Torso',rig,origin[0])}
    for j in joints:
        i,parent=j['id'],j['parent']
        origin[i]=blender(j['pivot'])
        prefix='J' if j['axis'] else 'S'
        bones[i]=group(prefix+str(i),bones[parent],origin[i]-origin[parent])
    trunk(bones[0],c)
    leg(bones,-1,10,c)
    leg(bones,1,20,c)
    neck(bones,c)
    for o in rig.children_recursive:
        if o.type=='MESH' and len(o.data.polygons)==6 and o.modifiers:
            for f in o.data.polygons:f.use_smooth=True
    return rig

def stand(rig,angles):
    nodes={o.name.split('.')[0]:o for o in rig.children_recursive}
    for j in joints:
        if j['axis']:
            i=j['id']
            nodes['J'+str(i)].rotation_euler=blender(j['axis'])*rad(angles.get(i,j['home']))
    bpy.context.view_layer.update()
    floor=min((o.matrix_world @ v.co).z for o in rig.children_recursive if o.type=='MESH'
              and any(m.name=='Sole' for m in o.data.materials) for v in o.data.vertices)
    nodes['Torso'].location.z-=(floor-rig.location.z)/rig.scale.z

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
    bpy.ops.export_scene.gltf(filepath=str(root/'.work'/('console.glb' if console else 'raw.glb')),use_selection=True,export_format='GLB',export_yup=True,export_animations=False,export_texcoords=False,export_normals=True,export_apply=True)
def portrait():
    pip=robot()
    if '--export' in sys.argv:export(pip)
    if '--portraits' not in sys.argv:return
    setup();sc.render.film_transparent=True
    area((-2,-3,4),(0,0,1.5),'fff1d8',380,3)
    area((3,-2,2.5),(0,0,1.5),'daefff',160,2)
    area((1,2,4),(0,0,1.2),'fff2c5',485,2)
    camera((0,-6.7,2.56),(0,0,1.34),74)
    for name,m,z,h in [('pip',shell,-40,-8),('echo',teal,39,8),('dot',lilac,-23,6)]:
        pip.rotation_euler.z=rad(z);stand(pip,{31:22,32:-z*.26,33:h})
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
    stage=json.loads((root/'art'/'stage.json').read_text())
    pip=robot()
    pip.rotation_euler.z=rad(stage['pip']['heading'])
    # Preserve contact lighting, but reserve the foreground for the animated rig.
    for o in pip.children_recursive:
        o.visible_camera=False
        o.visible_glossy=False
    stand(pip,{int(k):v for k,v in stage['pip']['joints'].items()})
    echo=robot('Echo',teal)
    echo.location=(3.71,2.82,.003);echo.rotation_euler.z=rad(-58)
    stand(echo,{31:21,32:3,33:10})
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
