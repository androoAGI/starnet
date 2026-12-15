'use strict';
// Four-tile wall repeats. Work in lit colours, then store albedo for the
// standard wall exposure. All machining, grain and wear are baked offline.
const {createCanvas}=require('@napi-rs/canvas');
const fs=require('node:fs');
const path=require('node:path');
const out=path.resolve(__dirname,'../../frontend/assets/industrial/remaster/walls');
const W=384,H=256;
const wall=createCanvas(W,H),g=wall.getContext('2d');
let seed=7193;
function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
const ink='#090e15',joint='#161d24',dark='#27323c',steel='#657079',light='#b4c0be',brass='#ad7343';
function box(x,y,w,h,c){g.fillStyle=c;g.fillRect(x,y,w,h)}
function grad(x,y,w,h,stops){
  const l=g.createLinearGradient(x,y,x+w,y+h);
  stops.forEach((s,i)=>Array.isArray(s)?l.addColorStop(...s):l.addColorStop(i/(stops.length-1),s));
  return l;
}
const down=(y,h,...cs)=>grad(0,y,0,h,cs);
function line(pts,w,col){
  g.strokeStyle=col;g.lineWidth=w;g.beginPath();g.moveTo(pts[0],pts[1]);
  for(let i=2;i<pts.length;i+=2)g.lineTo(pts[i],pts[i+1]);g.stroke();
}
function plate(x,y,w,h,c,cut=3,b=2,hi=light,lo=ink){
  const l=x+w,r=y+h,a=cut;
  g.fillStyle=c;g.beginPath();g.moveTo(x+a,y);g.lineTo(l-a,y);g.lineTo(l,y+a);g.lineTo(l,r-a);
  g.lineTo(l-a,r);g.lineTo(x+a,r);g.lineTo(x,r-a);g.lineTo(x,y+a);g.closePath();g.fill();
  if(b){
    line([x,r-a,x,y+a,x+a,y,l-a,y,l,y+a],b,hi);
    line([l,y+a,l,r-a,l-a,r,x+a,r,x,r-a],b,lo);
  }
}
function screw(x,y){
  box(x-3,y-3,6,7,ink);box(x-2,y-2,4,5,steel);box(x-2,y-2,4,1,light);box(x-1,y,3,1,dark);
}
function tag(x,y,c=brass){
  box(x-1,y-1,24,11,ink);box(x,y,22,8,c);box(x+2,y+1,9,3,joint);
  for(const i of [3,6,11,17])box(x+i,y+5,2,1,ink);
}
function slats(x,y,w,n,step=7){
  box(x-2,y-2,w+4,n*step+4,ink);
  for(let k=0;k<n;k++){
    box(x,y+k*step,w,step,down(y+k*step,step,'#848886','#3e4850','#10171c',ink));
    box(x+1,y+k*step,w*.55,1,'#c2c0b4');
  }
}
function both(fn){
  g.save();fn();g.translate(W,0);g.scale(-1,1);fn();g.restore();
}
function pipe(x,y,l,d,warm=false){
  box(x,y+4,l,d+2,'#050b10d0');
  box(x,y,l,d,down(y,d,...(warm?['#452819','#945733','#e29b55','#aa5929','#623626','#35231c']:['#19212c','#666f74','#a7b6bc','#5f7079','#35414b','#161b21'])));
}
function collar(x,y,w,h){
  box(x-2,y-1,w+4,h+3,ink);box(x,y,w,h,down(y,h,'#48535c','#93a0a2','#3d4651','#262d38'));
  box(x+1,y+1,2,h-2,'#b4b7ad99');box(x+4,y,2,h,joint);screw(x+w-5,y+h*.5);
}
function pool(x,y,r,c){
  const l=g.createRadialGradient(x,y,0,x,y,r);l.addColorStop(0,c);l.addColorStop(1,c.slice(0,7)+'00');
  box(x-r,y-r,2*r,2*r,l);
}

// Enamel pressure skin with two ranks of padded infill. Recessed hoses
// turn in behind the frame, leaving the middle bay for a removable filter.
function hauler(){
  box(0,0,W,H,down(0,H,joint,'#423f36',ink));
  for(const [y,h] of [[6,7],[17,12],[227,10],[241,6]])pipe(0,y,W,h);
  plate(38,31,308,187,down(31,187,'#454944','#293432',ink),44,4,'#11191e','#697575');
  for(let i=0;i<4;i++){
    const x=72+i*60;
    for(const [y,h] of [[39,58],[101,102]]){
      plate(x-1,y-1,59,h+3,'#181b1b',10,2,ink,'#898780');
      plate(x+2,y+2,53,h-4,down(y,h,'#7f8178','#bab7a1','#898579','#615e55'),9,2,'#dfd9c1','#3a3b38');
      box(x+5,y+7,47,h-15,grad(x+5,y,47,0,['#16181442','#fdf6db12','#ffffff00','#221c1a39']));
      for(const k of [7,49])box(x+k,y+11,1,h-22,'#564f4366');
    }
  }
  plate(134,68,116,95,'#111b21',14,3,'#4b463d','#b9b49e');
  plate(139,73,106,84,down(73,84,'#5c6666','#303e43','#1d272c'),11,2,'#8f9d9e');
  slats(152,85,80,6,8);tag(153,141,'#cec1a2');
  for(const x of [206,215,224]){box(x-1,140,7,9,ink);box(x,141,4,6,x===224?'#ffad4b':brass)}
  both(()=>{
    const spine=[135,19,88,19,38,69,38,174,76,212,136,212];
    for(const [w,c] of [[46,'#090f13'],[39,'#5c5b52'],[34,'#d0ccb3'],[30,'#9d9e91'],[17,'#777970'],[12,'#363c3e'],[7,'#20272a']])line(spine,w,c);
    line([138,12,86,12,30,68,30,177,73,220,136,220],2,'#f5edd3');
    for(const x of [0,11]){box(x,0,9,H,ink);box(x+1,0,6,H,'#414447');box(x+2,0,1,H,'#8d958c')}
    for(const y of [32,186]){plate(3,y,18,34,dark,4);screw(12,y+8);screw(12,y+25)}
    for(let j=0;j<7;j++){
      box(28,91+j*9,20,5,'#181c1c');box(29,91+j*9,18,2,'#c4bda5');
    }
    for(const y of [76,165])screw(38,y);
    for(const y of [11,204]){
      plate(105,y,34,16,'#69716e',3);box(112,y+2,6,12,'#a84426');box(123,y+2,3,12,'#dbbf8c');screw(133,y+7);
    }
    collar(27,226,22,24);
  });
  plate(139,6,106,28,'#1d2629',5,2,steel,ink);
  box(149,14,86,9,ink);box(151,16,82,5,'#c4e1d9');box(152,17,80,2,'#fbffef');
  for(const x of [165,216])box(x,14,3,10,'#454e4d');
  pool(192,22,70,'#cafaf329');
  plate(126,190,132,32,'#535958',6,2,'#989991');
  slats(135,197,114,3,6);
}

// Cast heat exchanger. Header pipes, insulators and clamps share their
// heights across adjacent bays, including a cropped first or last tile.
function kiln(){
  box(0,0,W,H,down(0,H,joint,'#13151b','#2e3235',ink));
  for(const [y,h,warm] of [[5,11,false],[23,20,true],[50,6,false],[193,12,true],[209,18,false],[234,13,false]])pipe(0,y,W,h,warm);
  for(let x=46;x<340;x+=26){
    box(x,45,20,151,grad(x,0,20,0,['#0c1115','#6f402f','#9c4e27','#37251f','#0b1116']));
    for(let y=53;y<190;y+=17)box(x+1,y,18,4,'#140f0c');
  }
  plate(45,44,294,157,'#14191d',18,5,'#6b7276');
  for(let j=0;j<2;j++){
    const x=58+j*142;
    plate(x-2,53,130,136,down(53,136,'#9d6943','#6c3a26','#543122'),10,3,'#c59155',ink);
    plate(x+9,65,108,111,'#381e1b',5,3,ink,'#8c674e');
    for(let i=0;i<8;i++){
      const at=x+14+i*12;
      box(at,70,10,100,down(70,100,'#532621','#b95224','#f28420','#a03716','#3b1d1d'));
      box(at+2,79,4,74,down(79,74,'#6d2e12','#ffc348','#e26d13','#6e311f'));
    }
    for(const y of [73,99,125,151]){
      box(x+7,y,112,17,'#1a1514');box(x+7,y,112,13,down(y,13,'#bc8659','#514438','#24242b','#17171d'));
      box(x+10,y+15,106,2,'#dc7035');
    }
    pool(x+58,120,89,'#f5641a30');
    for(const k of [7,119])for(const y of [61,180])screw(x+k,y);
  }
  for(const x of [16,190,368]){
    const w=x===190?24:30,l=x-w/2;
    plate(l,0,w,H-1,grad(l,0,w,0,[steel,'#323c44','#182028',dark]),3,2,'#889294');
    for(const y of [44,175]){plate(l-3,y,w+6,24,'#535a5d',6);screw(x,y+11)}
    box(x-8,75,17,95,'#111920');
    for(let n=0;n<7;n++)box(x-5,79+n*13,10,11,down(79+n*13,11,'#999080','#534f40','#272423'));
    for(const y of [14,211])collar(l-4,y,w+8,21);
  }
  for(const x of [69,275]){collar(x,16,24,34);collar(x+19,203,20,48)}
  plate(129,202,126,33,dark,5);tag(143,215,'#d8ae65');
  for(let k=0;k<6;k++)line([178+k*11,227,185+k*11,211],5,k%2?ink:'#cd8336');
}
// Teak wall with a fabric lining and an inset brass picture light.
function teak(){
  box(0,0,W,H,down(0,H,'#4e3325','#242622','#261916'));
  function plank(x,y,w,h){
    box(x,y,w,h,grad(x,y,w,0,['#332017','#a05f36','#774327','#58311e','#1b1716']));
    for(let k=0;k<w;k++){
      const u=x+rand()*(w-4)+2, mid=y+h*.48;
      line([u,y,u+rand()*3-1.5,mid,u,y+h],.9,k%2?'#3b1d1977':'#edb5692c');
    }
    box(x+2,y,1,h,'#e8b15c77');box(x+w-2,y,2,h,'#141519');
  }
  for(let x=0;x<W;x+=24)plank(x,0,24,H);
  plate(47,26,290,143,'#321e15',5,3,'#b67639',ink);
  plate(54,33,276,129,'#745038',5,3,'#d3904c');
  plate(64,41,256,112,down(41,112,'#172721','#41524b','#283734'),10,2,'#160e0b','#cd9456');
  for(let i=50;i<146;i+=3)box(68,i,248,1,'#c6ab8021');
  for(let x=75;x<313;x+=4)box(x,47,1,99,'#11171737');
  for(let k=0;k<3;k++){
    const x=72+80*k;
    plate(x,53,78,88,'#45584648',9,2,'#6e745f','#20291e');
    for(const dx of [12,66])for(const dy of [63,130]){box(x+dx-2,dy-2,4,4,'#1d2119');box(x+dx-2,dy-1,4,1,'#c8ac7888')}
  }
  for(const [y,h] of [[4,12],[165,16],[185,6],[241,10]])box(0,y,W,h,down(y,h,'#36211b','#b37040','#764225','#472517','#1e1412'));
  for(const y of [12,168,239])box(0,y,W,2,'#dba060');
  for(const x of [22,362]){
    for(const y of [24,181]){box(x-6,y,12,35,'#432117');box(x-4,y,8,33,'#ab683a');box(x-4,y,2,33,'#f3c17a');}
  }
  box(128,177,128,21,'#191514');box(131,179,122,15,'#674128');slats(136,182,112,2,5);
  box(119,21,146,19,'#211812');box(122,25,140,14,'#b78048');box(126,38,132,7,'#ffd171');box(133,39,118,2,'#fff3ad');
  for(const x of [132,252])screw(x,30);
  pool(192,42,120,'#ffbb536d');
}

// A decontamination bay: green ceramic service spine, recessed glass
// cartridges, coved enamel seams and a simple wayfinding mark.
function medbay(){
  box(0,0,W,H,down(0,H,'#3a4b51','#637177','#141b23'));
  for(const y of [0,226])pipe(0,y,W,25);
  const ivory=down(8,220,'#818e94','#d1d6c9','#b7c6c6','#819398','#465965');
  plate(2,9,380,219,ivory,22,4,'#ecf9ef','#202c33');
  for(const x of [8,348]){
    plate(x,45,28,145,'#43595b',10,2,'#1d2b32','#d2e9e4');
    for(let j=0;j<7;j++){
      const y=55+18*j;
      box(x+5,y,18,14,down(y,14,'#92aba8','#354649','#27363a'));
      box(x+6,y+2,16,2,'#ccdfd4');
    }
  }
  for(const x of [49,234]){
    plate(x,26,101,180,ivory,15,3,'#34454c','#dce3d7');
    plate(x+9,41,83,116,'#1b3341',12,4,'#46595c','#f0f0dc');
    plate(x+15,47,71,104,down(47,104,'#14303b','#386969','#88cfc0','#508787','#19353a'),9,1,'#bfe6d4');
    for(let k=0;k<3;k++){
      const u=x+21+21*k;
      box(u,62,14,68,grad(u,0,14,0,['#264f5c','#8cdbcb','#63948f','#275461']));
      box(u-1,63,16,8,'#375a61');box(u+2,78,3,39,'#d8fff2a0');
    }
    box(x+15,53,71,3,'#c6fffc');
    for(const y of [79,85,133])box(x+15,y,71,2,'#cee3de80');
    box(x+20,170,59,9,dark);box(x+22,173,55,5,steel);
    for(const dx of [9,90])screw(x+dx,188);
  }
  plate(161,11,62,213,down(11,213,'#446c72','#357d78','#234953','#152b34'),10,2,light,ink);
  // White diagonal bars repeat the clinical teal band on the side returns.
  box(178,55,28,38,'#1a4849');box(182,64,7,20,'#d7f3e3');box(195,64,7,20,'#d7f3e3');
  slats(173,118,38,5);tag(181,185,'#b4d6c8');
  for(const x of [37,250]){box(x,15,96,8,dark);box(x+3,16,90,5,'#dcfffd');pool(x+48,18,53,'#83e8e236')}
  box(0,212,W,6,'#216662');box(0,220,W,2,'#67908c');
  for(const x of [21,150,207,344])collar(x,223,18,30);
}
// A sealed turbine behind two guard bars. Only the cast duct is visible.
function turbine(){
  box(0,0,W,H,down(0,H,'#545e66',joint,'#162833',ink));
  for(const [y,d] of [[6,8],[20,15],[41,6],[201,8],[214,24],[244,8]])pipe(0,y,W,d,y===20||y===201);
  both(()=>{
    plate(6,1,36,251,grad(6,0,36,0,[dark,steel,'#4c5455',dark]),6);
    for(const y of [17,212])screw(24,y+8);
    plate(13,50,85,145,down(50,145,'#454e56','#232832','#475661'),9,2,'#809094');
    for(const y of [61,142])slats(24,y,60,5,8);
    tag(27,116,'#e99c45');box(57,115,21,9,ink);
    box(60,117,15,3,brass);box(60,121,7,1,light);
    for(const y of [67,101,135,169])screw(92,y);
  });
  function disc(r,c){g.fillStyle=c;g.beginPath();g.arc(192,125,r,0,Math.PI*2);g.fill()}
  disc(119,ink);disc(114,down(10,220,'#a6acac','#354653','#637583','#1e2830'));
  disc(106,down(17,200,'#485965','#8b9ca4',dark));disc(92,'#101820');disc(90,'#be7a38');disc(85,'#071219');
  g.save();g.translate(192,125);
  for(let i=0;i<12;i++){
    const c=grad(24,-24,12,49,['#122a37','#556d76','#42525a','#0e161c']);
    g.fillStyle=c;g.beginPath();g.moveTo(13,-10);g.bezierCurveTo(47,-18,53,-30,78,-25);
    g.lineTo(80,-4);g.quadraticCurveTo(52,-7,18,8);g.closePath();g.fill();
    line([22,3,55,-6,79,-4],2,'#78939c');
    box(96,-4,8,8,ink);box(97,-3,6,6,steel);box(97,-3,6,2,light);
    g.rotate(Math.PI/6);
  }
  g.restore();disc(29,joint);disc(23,down(102,46,light,steel,dark));disc(16,dark);disc(9,brass);
  for(const y of [84,156]){
    pipe(93,y,198,11);for(const x of [86,279])collar(x,y-4,18,20);
  }
}
// Quiet passenger-liner trim. Brass fluting, midnight upholstery and
// a stepped inlaid diamond at each seam between cabins.
function liner(){
  box(0,0,W,H,down(0,H,'#080f1c','#243150','#1b2636',ink));
  const bronze=down(0,H,'#7c5436','#e9bd7a','#9d6730','#674a36');
  for(let j=0;j<14;j++){
    const x=52+20*j;
    box(x,19,19,196,grad(x,0,19,0,['#15202d','#354862','#233146','#17202a']));
    box(x,21,1,195,'#75828d77');
  }
  both(()=>{
    for(const x of [4,16,28]){
      box(x,0,11,H,grad(x,0,11,0,['#473326','#c88d4d','#775631','#30221b']));
    }
    for(const y of [15,187])plate(3,y,45,39,bronze,4);
    box(10,60,22,118,ink);box(14,66,14,107,down(66,107,'#936539','#ffcd79','#936539'));
    box(18,68,5,102,'#ffe3a1');pool(20,112,51,'#ffac4330');
    for(let i=0;i<3;i++){
      const a=52+i*10;
      line([a,208,a,59+10*i,87,59+10*i,127,19+10*i,194,19+10*i],3,bronze);
    }
  });
  for(const [y,h] of [[1,9],[210,6],[219,12],[246,4]])box(0,y,W,h,down(y,h,'#69412a','#d9a363','#93633c','#39261d'));
  for(const r of [53,42,24]){
    const p=[192,113-r,192+r*.78,113,192,113+r,192-r*.78,113,192,113-r];
    line(p,8,'#121b29');line(p,3,bronze);
  }
  box(189,103,6,20,bronze);
  for(const x of [61,315]){box(x,109,8,29,ink);box(x+2,111,4,16,'#d2aa68')}
}

// Wear runs down from exposed seams. No noise passes or extra layers in game.
function weather(id){
  const img=g.getImageData(0,0,W,H),d=img.data;
  const k=id==='hauler'?.48:.58;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const p=4*(y*W+x);
    const grime=Math.sin(x*.339+Math.cos(y*.16))*.014+Math.cos(x*.076+y*.057)*.019+Math.cos(x*.062-y*.011)*.031;
    const falloff=1-.26*Math.pow(y/H,3)-.12*Math.exp(-y/20)-.14*Math.exp(-Math.min(x,W-x)/14);
    const light=k*(falloff+grime+(rand()-.5)*.13);
    const n=(rand()-.5)*6+(rand()<.002?18:0);
    for(let c=0;c<3;c++)d[p+c]=d[p+c]*light+n;
  }
  g.putImageData(img,0,0);
}
for(const design of [hauler,kiln,teak,medbay,turbine,liner]){
  design();weather(design.name);
  fs.writeFileSync(path.join(out,design.name+'.png'),wall.toBuffer('image/png'));
}
