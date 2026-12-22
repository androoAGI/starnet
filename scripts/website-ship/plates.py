from PIL import Image
import os
Image.MAX_IMAGE_PIXELS=None
O='../../website/assets/ship/'; b=Image.open('big.png')
R={'bridge':(0,0,31,14),'crew':(-32,7,-6,20),'signal':(37,7,63,20),'fabrication':(-44,26,-2,43),'quarters':(33,26,54,39),'reactor':(2,37,29,51)}
for k,r in R.items():
  x,y,w,h=(r[0]+47)*12,(r[1]+3)*12-28,(r[2]-r[0]+1)*12,(r[3]-r[1]+1)*12+28
  x0,y0,x1,y1=max(0,x-96),max(0,y-72),min(1512,x+w+96),min(806,y+h+72)
  b.crop((x0*4,y0*4,x1*4,y1*4)).save(O+k+'.webp',quality=80,method=6,alpha_quality=90)
for w,n,q in [(2016,'ship',80),(3024,'ship-2x',76),(1120,'ship-s',78)]: b.resize((w,round(w*806/1512)),Image.LANCZOS).save(O+n+'.webp',quality=q,method=6,alpha_quality=90)
print('plates')
