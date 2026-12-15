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
for(const design of [hauler,kiln,teak]){
  design();weather(design.name);
  fs.writeFileSync(path.join(out,design.name+'.png'),wall.toBuffer('image/png'));
}
