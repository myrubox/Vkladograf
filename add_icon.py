from PIL import Image,ImageDraw
from io import BytesIO
from pathlib import Path
from sys import argv
from struct import pack,pack_into,unpack_from
sizes=(16,24,32,48,64,128,256)
png=[]
base=Image.new("RGBA",(512,512)); d=ImageDraw.Draw(base)
d.rounded_rectangle((7,7,505,505),radius=127,fill="#192b42",outline="#719ac1",width=14)
d.line([(110,385),(215,254),(282,301),(404,157)],fill="#72ecc7",width=30,joint="curve")
d.line([(324,157),(404,157),(404,237)],fill="#72ecc7",width=30,joint="curve")
d.line([(103,410),(417,410)],fill="#719ac1",width=17)
for n in sizes:
 f=BytesIO();base.resize((n,n),Image.Resampling.LANCZOS).save(f,format="PNG",optimize=True);png.append(f.getvalue())
grp=pack("<HHH",0,1,len(png))+b"".join(pack("<BBBBHHIH",n%256,n%256,0,0,1,32,len(dat),i+1) for i,(n,dat) in enumerate(zip(sizes,png)))
tree={3:{i+1:{0:dat} for i,dat in enumerate(png)},14:{101:{0:grp}}}
image=bytearray(Path(argv[1]).read_bytes()); pe=unpack_from("<I",image,60)[0]; coff=pe+4; opt=coff+20
n=unpack_from("<H",image,coff+2)[0]; tab=opt+unpack_from("<H",image,coff+16)[0]
sa,fa=unpack_from("<II",image,opt+32)
align=lambda x,a: (x+a-1)//a*a
ends=[sum(unpack_from("<II",image,tab+i*40+8)) for i in range(n)]
rva=align(max(ends),sa); raw=align(len(image),fa)
sec=bytearray(); leaves=[]
def branch(entries):
 off=len(sec)
 sec.extend(pack("<IIHHHH",0,0,0,0,0,len(entries))+bytes(8*len(entries)))
 for j,(id,value) in enumerate(entries.items()):
  if isinstance(value,dict): target=0x80000000|branch(value)
  else:
   target=len(sec);sec.extend(bytes(16));leaves.append((target,value))
  pack_into("<II",sec,off+16+j*8,id,target)
 return off
branch(tree)
for entry,data in leaves:
 sec.extend(bytes((-len(sec))%4)); pack_into("<IIII",sec,entry,rva+len(sec),len(data),0,0);sec.extend(data)
assert tab+(n+1)*40<=unpack_from("<I",image,opt+60)[0]
assert unpack_from("<II",image,opt+112+16)==(0,0)
pack_into("<H",image,coff+2,n+1)
pack_into("<I",image,opt+56,align(rva+len(sec),sa))
pack_into("<II",image,opt+112+16,rva,len(sec))
rawsz=align(len(sec),fa);pack_into("<I",image,opt+8,unpack_from("<I",image,opt+8)[0]+rawsz)
pack_into("<8sIIIIIIHHI",image,tab+n*40,b".rsrc",len(sec),rva,rawsz,raw,0,0,0,0,0x40000040)
image.extend(bytes(raw-len(image)));image.extend(sec);image.extend(bytes(rawsz-len(sec)))
Path(argv[1]).write_bytes(image)
