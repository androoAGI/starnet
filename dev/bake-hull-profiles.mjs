// Rebuild with node dev/bake-hull-profiles.mjs. No canvas generation at runtime.
import {createCanvas} from '@napi-rs/canvas';
import {writeFileSync} from 'node:fs';
import Art from '../frontend/app/hullfittings.js';

function paint(canvas,type,tier) {
  const c=canvas.getContext('2d'),W=canvas.width,H=canvas.height;
  const edge=W/2,cooling=type==='exchanger';
  const line='#050e19',black='#030913',inner='#0a1621',rim='#57738a',shine='#7590a4',plate='#263a4a',mid='#162737',warm='#986030';
  let seed=36;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)>>>8)/16777216;
  function box(x,y,w,h,k) {
    c.fillStyle=k;c.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h));
  }
  function gradient(y,b,...colors) {
    const g=c.createLinearGradient(0,y,0,b);
    colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));
    return g;
  }
  function poly(k,...coords) {
    c.beginPath();c.moveTo(coords[0],coords[1]);
    for(let i=2;i<coords.length;i+=2)c.lineTo(coords[i],coords[i+1]);
    c.closePath();c.fillStyle=k;c.fill();
  }
  function path(k,w,...coords) {
    c.beginPath();c.moveTo(coords[0],coords[1]);
    for(let i=2;i<coords.length;i+=2)c.lineTo(coords[i],coords[i+1]);
    c.strokeStyle=k;c.lineJoin='bevel';c.lineWidth=w;c.stroke();
  }
  function cut(x,y,w,h,r,k) {
    poly(k,x+r,y,x+w-r,y,x+w,y+r,x+w,y+h-r,x+w-r,y+h,x+r,y+h,x,y+h-r,x,y+r);
  }
  function bolt(x,y) {
    box(x-1,y-1,3,3,line);box(x-1,y-1,2,1,'#64788a');box(x,y,1,1,'#3b4e60');
  }
  function mirror(drawHalf) {
    c.save();drawHalf();c.scale(-1,1);drawHalf();c.restore();
  }
  function trim(x,y,w,h) {
    cut(x,y,w,h,2,line);
    cut(x+1,y+1,w-2,h-2,1,gradient(y,y+h,shine,plate,mid,inner));
    box(x+2,y+2,w-4,1,'#243443');
    box(x+2,y+h-2,w-4,1,'#354557');
  }
  function slot(x,y,w,h) {
    cut(x,y,w,h+1,2,'#405362');cut(x,y,w,h,2,black);
    for(let i=0;i<h-3;i+=3) {
      box(x+2,y+2+i,w-4,1,'#344657');box(x+2,y+3+i,w-4,1,'#13202e');
    }
  }
  function conduit(x,y,x2,bend,metal) {
    const colors=metal?[line,'#4d2a1b','#aa6330','#d39654']:[line,'#1b2d3c','#496780','#758da1'];
    for(let i=0;i<4;i++) {
      const h=y-(i===3?1:0);
      path(colors[i],[7,5,3,1][i],x,h,x2-bend,h,x2,y+bend,x2,2);
    }
    for(let xx=x+17;xx<x2-bend-4;xx+=48) {
      box(xx-2,y-4,6,9,line);box(xx-1,y-3,4,7,gradient(y-3,y+4,shine,mid,inner));
      box(xx,y-2,1,4,'#526270');
    }
  }
  function lens(x,y,amber) {
    box(x-3,y-2,7,4,black);
    box(x-2,y-1,5,2,amber?'#bd6528':'#3490a1');
    box(x-1,y-1,3,1,amber?'#ffd087':'#a1d7e1');
    const glow=c.createRadialGradient(x,y,0,x,y,9);
    glow.addColorStop(0,amber?'#ff9b3555':'#74ccfa44');glow.addColorStop(1,'#00000000');
    box(x-9,y-9,18,18,glow);
  }

  c.save(); c.translate(W/2,H-3);
  function shoulders(){
    const outer=cooling?185:type==='windows'?205:168;
    // Corners and roof retain their original profile beyond the tapered ends.
    mirror(()=>{
      poly(line,0,-31,outer+12,-31,outer+36,-20,edge-47,-20,edge-18,-10,edge,-3,edge,2,0,2);
      poly(gradient(-18,1,'#465c6d',plate,'#111e2b','#0a101b'),0,-27,outer,-27,outer+36,-18,edge-48,-18,edge-4,-2,edge-3,0,0,0);
      path(rim,1,outer+13,-28,outer+36,-18,edge-47,-18,edge-8,-3);
      path('#090e18',2,outer+18,-24,outer+34,-16,edge-49,-16,edge-13,-2);
      const stop=edge-48;
      if(stop>outer+27) {
        cut(outer-7,-15,stop-outer+16,14,3,black);
        conduit(outer-7,-11,stop+6,9,cooling);
        conduit(outer-10,-5,stop-10,5,!cooling);
      }
      for(let a=outer+33;a<edge-59;a+=59) {
        trim(a,-20,12,21);bolt(a+5,-16);bolt(a+5,-3);
        box(a+3,-12,6,6,inner);box(a+4,-11,4,3,plate);
      }
      poly(line,edge-64,-19,edge-44,-19,edge,-3,edge,2,edge-58,2);
      poly(gradient(-17,1,'#5b6c78','#293d4d',mid,inner),edge-62,-17,edge-44,-17,edge-3,-2,edge-3,0,edge-56,0);
      path(shine,1,edge-61,-17,edge-45,-17,edge-10,-4);
      path(black,2,edge-46,-15,edge-38,0);
      path(rim,1,edge-44,-15,edge-36,0);
      box(edge-54,-10,10,5,line);box(edge-53,-9,8,1,warm);
      bolt(edge-56,-14);bolt(edge-19,-4);
      for(let j=0;j<3;j++)path('#121a20',1.5,edge-35+4*j,-9+1.4*j,edge-31+4*j,-3);
      box(0,0,edge,2,'#040913');
      box(0,-1,edge-4,1,'#405060');
    });

  }
  function sensor(){
    // A shallow faceted array. Its face is set behind the projecting lip.
    mirror(()=>{
      poly(line,0,-43,119,-43,140,-39,152,-32,178,-32,202,-18,202,0,0,0);
      poly(gradient(-41,-4,'#4e677d','#213449','#152638','#101f2e'),0,-41,118,-41,140,-37,150,-30,177,-30,200,-17,200,-2,0,-2);
      path('#8398ab',1,0,-41,112,-41,132,-38,148,-30,176,-30,199,-17);
      path(black,2,0,-35,114,-35,139,-31,152,-25,174,-25,188,-17);
      for(let x=13;x<114;x+=33) {
        box(x,-40,2,6,inner);box(x+2,-40,1,4,rim);box(x+5,-39,13,1,'#455666');
      }
      poly('#4d6273',0,-33,109,-33,137,-26,144,-10,140,-7,0,-7);
      poly(black,0,-33,108,-33,137,-26,143,-11,139,-8,0,-8);
      for(let j=0;j<6;j++) {
        const x=6+j*17;
        box(x,-30,16,18,'#101c29');box(x+1,-29,14,15,gradient(-29,-14,'#081a2b','#28607b','#143145','#091920'));
        for(let i=0;i<14;i+=3)box(x+1+i,-28,1,14,'#6da6c83a');
        box(x,-26,16,1,'#365872');box(x,-22,16,1,'#060d16');
        box(x+1,-19,14,1,'#266480');box(x+2,-18,12,1,'#51adbf');
        box(x+2,-13,11,1,'#253749');
        if(j===2)trim(x+14,-33,5,26);
      }
      poly('#16374f',109,-29,133,-24,137,-13,109,-13);
      path('#4a9bb2',1.5,110,-18,134,-17);
      for(let j=0;j<3;j++)path(black,1.5,110+8*j,-29+j*1.4,112+8*j,-12);
      path('#425567',1,6,-10,136,-10);
      poly(gradient(-31,-3,'#5a7085','#2d4457','#1a2a39'),136,-31,147,-29,161,-5,147,-4);
      path(shine,1,136,-30,146,-5);
      path(inner,2,149,-28,161,-7);
      slot(161,-22,17,14);bolt(155,-8);
      trim(178,-21,11,22);bolt(183,-17);bolt(183,-3);lens(183,-10,true);
      box(2,-6,140,4,line);box(2,-6,139,1,'#526270');
      box(5,-5,131,1,plate);
      for(let j=0;j<6;j++)box(j*23+3,-6,2,4,black);
      cut(9,-44,36,5,2,'#101b27');box(12,-43,30,1,rim);
    });
    trim(-7,-43,14,43);slot(-4,-32,8,15);bolt(-1,-37);lens(0,-10,false);

  }
  function exchanger(){
    // A single thermal manifold carries both banks. The lines turn back into the hull.
    mirror(()=>{
      poly(line,0,-37,144,-37,162,-32,184,-32,213,-14,213,0,0,0);
      poly(gradient(-34,-1,'#42596b','#223543','#152633','#0f1d2b'),0,-35,143,-35,162,-30,183,-30,211,-13,211,-2,0,-2);
      path('#788b99',1,0,-35,145,-35,165,-30,183,-30,209,-14);
      path('#0a121c',2,7,-30,143,-30,163,-25,181,-25,202,-13);
      cut(17,-29,142,26,3,'#475769');cut(17,-30,142,26,3,black);
      box(22,-26,132,19,gradient(-26,-7,'#231a18','#7c3719','#2d1918','#171518'));
      for(let i=0;i<33;i++) {
        const x=22+4*i;
        box(x,-27,3,21,gradient(-27,-6,'#755039','#302b2b','#372c25','#160f11'));
        box(x,-26,1,19,gradient(-26,-7,'#daa568','#8b4829','#713319','#242021'));
        box(x+1,-24,1,15,'#442e23');box(x+2,-24,1,15,'#120e0e');
      }
      for(const y of [-26,-9]) {
        box(21,y,133,3,line);box(22,y,131,1,'#855236');box(22,y+1,131,1,'#452d26');
      }
      for(const x of [45,87,129]) {
        trim(x-3,-31,7,28);box(x-1,-24,3,15,'#192329');box(x,-23,1,12,'#425464');bolt(x,-27);
      }
      box(20,-5,133,1,'#524238');
      conduit(4,-39,178,15,true);
      box(34,-40,46,1,'#f4b76f');
      for(const x of [24,132]) {
        trim(x,-44,13,13);bolt(x+5,-39);
      }
      trim(156,-33,12,34);bolt(161,-29);bolt(161,-5);
      box(159,-23,6,13,inner);box(161,-22,2,9,warm);
      cut(168,-25,24,22,4,line);slot(172,-21,15,13);
      for(let i=0;i<3;i++)path('#af7836',2.5,190+i*4,-13+i,193+i*4,-6);
      box(15,-2,190,1,'#0d151d');
    });
    trim(-18,-44,36,45);
    slot(-13,-35,26,16);
    cut(-11,-17,22,12,3,'#0a1723');box(-8,-15,16,1,'#474d52');
    lens(0,-10,true);bolt(-12,-40);bolt(11,-40);

  }
  // Stepped pressure ribs carry light on their edges. The glass is divided
  // into individual bays with a sill and pooled amber light behind it.
  function gallery() {
    const small=tier===0, nd=small?3:tier===1?5:7;
    const step=[18,23,27][tier], half=nd*step+6, top=[-27,-37,-42][tier];
    mirror(()=>{
      poly(line,0,top,half-6,top,half+24,top+14,half+39,-2,0,0);
      poly(gradient(top,-2,rim,plate,inner),0,top+2,half-7,top+2,half+22,top+15,half+35,-2,0,-2);
      path(shine,1,0,top+2,half-8,top+2,half+22,top+15);
      for(let j=0;j<nd;j++){
        const x=5+j*step,y=top+7,w=step-5;
        cut(x-2,y-2,w+4,-y-2,2,'#415767');
        cut(x-2,y-3,w+4,-y-2,2,black);
        cut(x,y,w,-y-6,2,gradient(y,-6,'#142b40','#3e5964','#172535','#090f18'));
        box(x+1,y+2,w-2,1,'#738991');
        box(x+2,y+3,w-5,1,'#b8ced0');
        poly('#b6dcea22',x+2,y,x+w-2,y,x+3,-8,x,-8);
        for(let k=0;k<3;k++){
          const h=2+Math.floor(rand()*(-y-13));
          box(x+1+k*5,-6-h,4,h,'#09131d');
        }
        if((j+tier)%3!==0){
          box(x+1,-12,w-2,6,gradient(-12,-6,'#a77b4220','#e9ab57b5','#271b15'));
          box(x+3,-9,w-6,1,'#f1c07d');
        }
        box(x+w-1,y+1,1,-y-8,'#435663');
        box(x-3,top+2,1,3,inner);
      }
      trim(half,top+8,8,-top-9);
      lens(half+4,-8,true);
      if(!small)slot(half+11,-18,14,12);
      box(0,-4,half,2,plate);box(0,-5,half,1,rim);
    });
    trim(-4,top,8,-top);bolt(0,top+5);
  }
  // Follow the chamfers down into the wall. A low central lock ties two
  // overlapping glacis plates together. Only the plain seams may extend.
  function armor() {
    const height=[22,29,36][tier],rail=[12,16,21][tier];
    const joint=[44,80,144][tier],hub=[17,29,49][tier];
    const e=edge,top=-height,y=-rail;
    mirror(()=>{
      // Continuous sill and the bonded seam underneath the sloped plates.
      poly(line,0,top+1,hub+3,top+1,joint-8,y-2,e*.70,y-2,e-16,-9,e,0,e,3,0,3);
      poly(gradient(y,0,'#536d80','#263d51',mid,inner),0,y,e*.72,y,e-15,-7,e-3,0,0,0);
      box(0,y,e*.71,1,'#8399a7');box(0,y+2,e*.70,1,line);
      box(0,y+3,e*.70,1,'#415464');
      box(0,-8,e*.78,6,black);
      box(0,-7,e*.78,1,'#59432f');
      box(0,-6,e*.78,1,'#bf7942');
      box(0,-5,e*.78,1,'#75422a');
      box(0,-2,e*.82,1,'#3c5263');
      // Wide interlocking outboard plate with an exposed edge bevel.
      const a=joint+7,b=Math.floor(e*.73),k=Math.floor(e*.87);
      poly(line,a-6,0,a+1,y-3,b,y-3,k,y+3,e,0,e,2,a-6,2);
      poly(gradient(y-1,0,'#577082','#324b5f','#1d3040','#0a1724'),a-4,0,a+2,y-1,b,y-1,k,y+5,e-3,0);
      path('#91a3ad',1,a+1,y,b,y,k,y+6,e-6,-1);
      path('#121f2b',2,a+6,y+4,b-2,y+4,k-2,y+9);
      path(rim,1,a+5,y+5,b-3,y+5,k-3,y+10);
      path(line,2,b-4,0,b+4,y+1);
      path(rim,1,b-2,0,b+6,y+2);
      bolt(a+6,-4);bolt(b-7,-5);
      if(tier) {
        slot(a+14,y+6,b-a-32,rail-8);
        for(let j=0;j<3;j++)path('#ca904b',2,b+7+4*j,-4,b+10+4*j,-9);
      }
      // Central collar. The recessed strip, fasteners and diagonal
      // hinge lines always retain the same proportions as the roof grows.
      poly(line,0,top-2,hub-3,top-2,joint-6,y-1,joint-13,1,0,1);
      poly(gradient(top,0,'#728798','#385469','#1e3244','#0d1b2a'),0,top,hub-4,top,joint-9,y,joint-15,-1,0,-1);
      path('#9fb2bb',1,0,top,hub-4,top,joint-9,y);
      path(black,2,hub-6,top+3,hub+3,-3,joint-15,-3);
      path(rim,1,hub-4,top+3,hub+5,-5);
      path('#192739',2,hub+1,top+6,joint-14,y+3);
      bolt(joint-19,-7);
      if(tier===2){
        for(let i=0;i<3;i++){
          const x=hub+19+i*15;
          path(inner,3,x,-7,x-5,top+11+i*3);
          path(rim,1,x+2,-7,x-3,top+11+i*3);
        }
        slot(joint-44,-16,20,11);
      }else if(tier===1)slot(hub+9,-15,17,10);
      trim(joint-16,y+2,6,rail-1);
      path('#c69962',2,hub+1,-8,hub-3,top+6);
      box(0,0,e,3,line);
      box(0,0,e-4,1,'#374759');
    });
    cut(-hub+4,top+4,hub*2-8,height-6,3,inner);
    slot(-hub+6,top+5,hub*2-12,height-9);
    trim(-6,top-1,12,height+2);bolt(0,top+4);lens(0,-7,true);
  }
  // Rotate the same baked strip for side walls at draw time. Both lines
  // turn into a bulkhead at either end, with graduated intermediate clamps.
  function service() {
    const top=3-H,y=top+5;
    mirror(()=>{
      const e=edge;
      box(0,y-3,e-13,-y+5,line);box(0,y,e-12,-y,inner);
      conduit(3,y,e-8,-y-2,true);
      if(tier>0)conduit(0,y+7,e-25,-y-8,false);
      for(let j=1;j<=[1,2,3][tier];j++){
        const x=Math.floor((e-20)*j/([1,2,3][tier]+1));
        trim(x-4,top+1,9,-top+2);bolt(x,top+4);bolt(x,-2);
      }
      trim(e-17,top+3,17,-top);box(e-13,top+6,9,4,inner);bolt(e-9,-3);
      box(0,0,e,2,plate);
    });
    trim(-17,top,34,-top+3);slot(-10,top+4,20,-top-6);bolt(-14,-5);bolt(13,-5);
  }
  // Short bays have their own section counts and end housings so the
  // working parts are still readable on the smallest eligible wall.
  function shortBank(){
    const n=tier?5:3,unit=tier?21:15,x=n*unit+6,top=tier?-37:-26;
    mirror(()=>{
      poly(line,0,-1,0,top,x+5,top,x+25,-15,edge-20,-15,edge,0,edge,2,0,2);
      poly(gradient(top,0,rim,plate,inner),0,-2,0,top+2,x+4,top+2,x+23,-13,edge-21,-13,edge-4,-1);
      path(shine,1,0,top+2,x+4,top+2,x+23,-13,edge-21,-13);
      if(tier)conduit(x+12,-9,edge-22,7,!cooling);
      trim(edge-26,-14,10,15);bolt(edge-21,-9);
      cut(4,top+5,x-1,-top-8,2,black);
      for(let i=0;i<n;i++){
        const b=7+i*unit,y=top+8;
        if(cooling){
          box(b,y,unit-2,-y-6,'#773d23');
          for(let k=b;k<b+unit-2;k+=3){
            box(k,y,2,-y-6,gradient(y,-6,'#ab7041','#52311d','#181313'));
            box(k+1,y,1,-y-6,'#15181d');
          }
        }else{
          box(b,y,unit-2,-y-6,gradient(y,-6,'#172c44','#245774','#0a1e31'));
          for(let k=b+2;k<b+unit-2;k+=4)box(k,y,1,-y-6,'#6995a84a');
          box(b,y+3,unit-2,1,black);box(b,-11,unit-2,1,'#519eba');
        }
        box(b-1,top+2,1,4,line);
      }
      trim(x+3,top+7,8,-top-7);lens(x+7,-7,true);
      if(cooling)conduit(0,top-1,x+12,12,true);
      box(0,-3,x+4,1,'#405360');
    });
    trim(-6,top-3,12,-top+4);slot(-4,top+5,8,11);bolt(0,-5);
  }
  if(type==='conduit')service();
  else if(type==='armor')armor();
  else {
    if(tier===2)shoulders();
    else if(type==='windows') {
      mirror(()=>{
        poly(line,0,2,0,-12,edge-20,-12,edge,0,edge,2);
        poly(plate,0,-1,0,-10,edge-20,-10,edge-4,-1);
        path(rim,1,0,-10,edge-20,-10,edge-4,-1);
        if(tier)conduit(edge-44,-6,edge-13,5,true);
      });
    }
    if(type==='windows')gallery();
    else if(tier!==2)shortBank();
    else if(cooling)exchanger();
    else sensor();
  }

  c.restore();
  // Match the world view's directional lighting, metal wear and fine scan lines.
  const layer=c.getImageData(0,0,W,H),px=layer.data;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++) {
    const i=(y*W+x)*4;
    if(!px[i+3])continue;
    const n=(rand()+rand()-1)*17+((y%3)===0?-5:1);
    const v=(1-(Math.abs(x-W/2)/edge)*.22)*(.94+((x%3)-1)*.045);
    for(let j=0;j<3;j++)px[i+j]=px[i+j]*v+n+(rand()-.5)*5;
  }
  c.putImageData(layer,0,0);
}

// Two pixels between cells keep neighboring texels out when minified.
const sheet=createCanvas(712,Art.profiles.length*100),ctx=sheet.getContext('2d');
for(const type of Art.profiles)for(let tier=0;tier<3;tier++){
  const {sx,sy,sw,sh}=Art.profileFrame(type,tier),cv=createCanvas(sw,sh);
  paint(cv,type,tier);
  ctx.drawImage(cv,sx,sy);
}
writeFileSync(new URL('../frontend/assets/meridian-profiles.webp',import.meta.url),sheet.toBuffer('image/webp',97));
