# joins the take, keeps the crisp still wherever nothing moves, closes the 12 s loop with a one-second dissolve, writes the mp4
import subprocess, sys, os
from PIL import Image
Image.MAX_IMAGE_PIXELS=None
R={'bridge':(0,0,31,14),'crew':(-32,7,-6,20),'signal':(37,7,63,20),'fabrication':(-44,26,-2,43),'quarters':(33,26,54,39),'reactor':(2,37,29,51)}
S=3; UP=28
def rect(r): return ((r[0]+47)*12, (r[1]+3)*12-UP, (r[2]-r[0]+1)*12, (r[3]-r[1]+1)*12+UP)
if sys.argv[1]=='prep':
  b=Image.open('big.png'); f=Image.new('RGB',b.size); f.paste(b,mask=b.split()[3]); f.resize((4536,2418),Image.LANCZOS).save('still.png',compress_level=1)
def job(name):
  J='[0:v]crop=2268:2418:0:0[l];[1:v]crop=2268:2418:4:0[r];[l][r]hstack'
  cut=''
  if name=='ship': c=''; tail='scale=2016:1074:flags=area,'; crf=(25,36)
  else: x,y,w,h=[v*S for v in rect(R[name])]; W=(w+31)//32*32; c=f',crop={W}:{h}:{x}:{y}'; tail=''; cut=f',crop={w}:{h}:0:0'; crf=(27 if name=='fabrication' else 24,0)
  fc=(f'{J}{c},format=gbrp,split[v][v2];[2:v]null{c},format=gbrp[ref];[3:v]null{c},format=gbrp[st];'
      f"[v2][ref]blend=all_mode=difference,format=gray,gblur=sigma=2.5,lut=y='clip((val-3)*36,0,255)',gblur=sigma=1.2,format=gbrp[m];"
      f'[st][v][m]maskedmerge,{tail}split[a][b];[a]trim=start_frame=24:end_frame=312,setpts=PTS-STARTPTS,settb=1/24,fps=24[A];[b]trim=start_frame=0:end_frame=24,setpts=PTS-STARTPTS,settb=1/24,fps=24[B];'
      f'[A][B]xfade=transition=fade:duration=1:offset=11,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p{cut}[o1]')
  col=['-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-color_range','tv']
  cmd=['ffmpeg','-v','error','-y','-i','left.ivf','-i','right.ivf','-framerate','24','-loop','1','-t','13','-i','f24.png','-framerate','24','-loop','1','-t','13','-i','still.png','-filter_complex',fc,
   '-map','[o1]','-an','-c:v','libx264','-preset','slow','-crf',str(crf[0]),'-g','96',*col,'-movflags','+faststart',f'../../website/assets/ship/{name}.mp4',
  ]
  subprocess.run(cmd,check=True); print(name,os.path.getsize(f'../../website/assets/ship/{name}.mp4')//1024,'KB mp4',flush=True)
if sys.argv[1]=='prep':
  subprocess.run(['ffmpeg','-v','error','-y','-i','left.ivf','-i','right.ivf','-filter_complex',"[0:v]crop=2268:2418:0:0[l];[1:v]crop=2268:2418:4:0[r];[l][r]hstack,select='eq(n,24)'[o]",'-map','[o]','-frames:v','1','f24.png'],check=True)
else: job(sys.argv[1])
