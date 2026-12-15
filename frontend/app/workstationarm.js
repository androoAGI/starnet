/* Articulated workstation loader. Sample the station's own south-facing
   machines through the remaster, keeping their exposure and surface wear.
   All coordinates below are world units except the source cut lines. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.WorkstationArm = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const D = 6;   // same staging density as the projection props
  const rest = Object.freeze({ x: 37.2, y: -1.35, gap: 2.68 });
  // Old machines can sit immediately beside each other. Fold the idle
  // wrist against its own flange instead of reaching into the next desk.
  const folded = Object.freeze({ x: 30.5, y: -1.35, gap: 2.68 });
  const graphite = '#282425', metal = '#676059', rim = '#beb19c', shadow = '#19191b';
  const ready = Object.freeze({ x: 33.1, y: -.45, gap: 5.8 });
  let kit, idle, tucked, primed, moving, shell;
  const trays = [];

  function surface(w, h) {
    const c = document.createElement('canvas');
    c.width = w * D; c.height = h * D;
    const g = c.getContext('2d');
    g.scale(D, D);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    return g;
  }

  // Render only after the catalog has the two real props. No file requests
  // outside the normal prop loader and no second copy of the source PNGs.
  function stock(id, width, height) {
    const geo = PropRemaster.viewGeometry(id, 's');
    if (!geo || geo.spec.sourceWidth !== width || geo.spec.sourceHeight !== height) return null;
    const g = surface(24, Math.ceil(height / 10));
    if (!PropRemaster.draw(g, id, 's', 0, -geo.box.y, 24, 24, { still: true })) return null;
    return g.canvas;
  }
  function materials() {
    if (kit || typeof PropRemaster === 'undefined' || !PropRemaster.viewGeometry) return kit;
    const steel = PropRemaster.enabled('robot_arm', 's'), amber = PropRemaster.enabled('weld_robot', 's');
    if (steel && amber) {
      const robot = stock('robot_arm', 240, 342), weld = stock('weld_robot', 240, 221);
      if (robot && weld) {
        kit = { robot, weld };
        trays.length = 0;
        idle = tucked = primed = shell = null;   // discard the untextured first paint
      }
    }
    return kit;
  }

  function piece(g, tex, sx, sy, sw, sh, x, y, w, h) {
    g.drawImage(tex, sx * D / 10, sy * D / 10, sw * D / 10, sh * D / 10, x, y, w, h);
  }
  function contour(g, pts) {
    g.beginPath(); g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath();
  }
  function plate(g, x, y, w, h, bevel, color) {
    const b = bevel;
    contour(g, [x+b,y, x+w-b,y, x+w,y+b, x+w,y+h-b, x+w-b,y+h, x+b,y+h, x,y+h-b, x,y+b]);
    g.fillStyle = color; g.fill();
  }
  function strip(g, x, y, w, h, c) {
    g.fillStyle = c; g.fillRect(x, y, w, h);
  }
  function roundCap(g, x, y, r, color) {
    g.beginPath();
    for (let i = 0; i < 24; i++) {
      const a = i * Math.PI / 12;
      g.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
    }
    g.closePath(); g.fillStyle = color; g.fill();
  }
  function hub(g, x, y, radius, gold) {
    roundCap(g, x, y + .24, radius + .2, shadow);
    roundCap(g, x, y, radius, metal);
    if (kit) {
      g.save(); g.clip();
      if (gold) piece(g, kit.weld, 70, 18, 44, 44, x-radius, y-radius, radius*2, radius*2);
      else piece(g, kit.robot, 64, 27, 48, 51, x-radius, y-radius, radius*2, radius*2);
      g.restore();
      if (radius > 1.5) {
        if (!gold) {
          roundCap(g,x,y,radius*.65,'#282424');
          roundCap(g,x,y-.06,radius*.58,'#736959');
          roundCap(g,x,y+.08,radius*.45,graphite);
        }
        // The circlip catches the same overhead light as the desk bezel.
        g.beginPath();
        for (let i = 0; i <= 7; i++) {
          const a = 3.47 + i * .21;
          g.lineTo(x + radius * .9 * Math.cos(a), y + radius * .9 * Math.sin(a));
        }
        g.strokeStyle = gold ? '#e1c998' : rim; g.lineWidth = .2; g.stroke();
        roundCap(g, x, y, radius * .28, graphite);
        roundCap(g, x-.06, y-.1, radius * .21, '#827a6a');
        strip(g, x-radius*.13, y-.12, radius*.26, .19, shadow);
      }
    } else {
      roundCap(g, x, y, radius * .9, gold ? '#bc863a' : rim);
      roundCap(g, x, y, radius * .72, graphite);
      roundCap(g, x, y, radius * .5, metal);
    }
  }

  // A cut edge, a dark return and a worn face. The fascia, belt collars and
  // saddle share the same stock and overhead key light.
  function casting(g, x, y, w, h, b) {
    plate(g, x, y, w, h, b, shadow);
    plate(g, x+.22, y+.18, w-.44, h-.64, b*.82, metal);
    plate(g, x+.48, y+.45, w-.96, h-1.23, b*.64, graphite);
    if (kit) {
      g.save(); g.clip();
      piece(g, kit.robot, 10, 248, 204, 45, x, y, w, h);
      g.fillStyle = 'rgba(21,20,21,.43)'; g.fill();
      g.restore();
    }
    strip(g, x+b, y+.2, w-2*b, .22, '#d2c8b4');
    strip(g, x+b, y+h-.83, w-2*b, .19, '#81796c');
  }
  function bolt(g, x, y) {
    roundCap(g, x,y,.41,shadow);
    roundCap(g, x,y-.06,.22,rim);
    strip(g, x-.24,y-.05,.5,.15,graphite);
  }

  // The back of the console is a single casting. The display fits inside
  // its upper recess and the real desk obscures the bottom of the skirt.
  // The shoulder is carried by the right flange, clear of the belt bed.
  const socket = { x: 24.75, y: -1.5 };
  function housing(g) {
    const { x, y } = socket;
    // Low, inset ID panel. The stepped ends meet the monitor's two clamps.
    plate(g, -2.5,-3.6,29,21.5,1.7,'rgba(12,11,13,.58)');
    casting(g,-1.8,-3.86,27.6,10.26,1.3);
    casting(g,.76,-11.62,22.48,11.95,1.25);
    plate(g,2.7,-10.64,18.6,9.23,.51,'#111214');
    for (let i=0; i<3; i++) strip(g,4,-8+i*1.64,16,.53,graphite);
    casting(g,.14,-1.74,23.72,4.1,.85);
    for (const a of [2.1,5.6,18.4,21.9]) bolt(g,a,-.48);
    plate(g,7,-1.12,10,1.61,.26,shadow);
    for (let i=0; i<12; i++) strip(g,7.53+i*.78,-.98,.29,1,'#625f56');
    for (const side of [0,1]) {
      g.save();
      if (side) { g.translate(24,0); g.scale(-1,1); }
      // Retaining clips on the outer edge of the inset display.
      casting(g,.44,-9.89,2.26,7.7,.5);
      bolt(g,1.57,-8.84); bolt(g,1.57,-3.37);
      strip(g,1.12,-7.65,.54,3.1,'#b38239');
      strip(g,1.12,-7.65,.25,1.31,'#dfb366');
      // A dark throat between two steel rails. Continue the front rail
      // into the keyboard return instead of straddling the moving rollers.
      plate(g,-3.26,-.62,5.35,14.7,1.2,shadow);
      casting(g,-3.48,-1.36,5.8,4.43,.86);
      bolt(g,-2.25,.32);
      strip(g,-1.2,.15,2.36,.44,'#947246');
      strip(g,-2.55,1.72,4.3,.25,'#837869');
      plate(g,-2.98,3.1,5.24,6.62,.5,'#19191a');
      for (const a of [-2.26,-.93,.4]) {
        strip(g,a,3.65,.88,5.57,'#494848');
        strip(g,a,3.73,.28,5.28,'#79756a');
      }
      casting(g,-3.36,9.36,5.84,7.2,1.1);
      bolt(g,-2.03,10.39);
      plate(g,-2.89,11.43,3.12,2.38,.38,graphite);
      strip(g,-2.28,14.32,2.4,.39,'#9a7039');
      g.restore();
    }
    // Shoulder cup and return lip are part of the casting. They stay
    // fixed in the prop's depth pass even when the jaws reach forward.
    casting(g,x-3.26,y-3.66,7.82,7.6,1.36);
    roundCap(g,x,y,3.31,shadow);
    roundCap(g,x,y,3.08,'#716656');
    roundCap(g,x,y,2.82,graphite);
    for (const a of [-2.16,2.16]) bolt(g,x+3.39,y+a);
  }

  // Rigid plates follow the bearing axis. Keep the flanks and collar
  // widths fixed when the forearm swings towards the camera.
  function beam(g, x, y, u, v, fore) {
    const L = Math.hypot(u-x, v-y), w = fore ? 3.04 : 4.19;
    g.save(); g.translate(x, y); g.rotate(Math.atan2(v-y, u-x));
    plate(g, -.5, -w/2-.38, L+1, w+1.1, .75, shadow);
    plate(g, 0, -w/2, L, w, .65, metal);
    if (fore && kit) {
      // Painted, riveted upper casing from the weld robot.
      g.save();
      g.clip();
      g.scale(L/8.75, 1);
      g.rotate(-.285);
      piece(g, kit.weld, 0, 0, 240, 221, -9.2, -4, 24, 22.1);
      g.restore();
    } else {
      if (kit) piece(g, kit.robot, 7, 247, 215, 51, .4, -w/2+.12, L-.8, w-.24);
      strip(g, .6, -w/2, L-1.2, .33, '#ded4bd');
      strip(g, .65, -w/2+.42, L-1.3, .22, '#aba28f');
      strip(g, .6, w/2-.86, L-1.2, .8, '#373537');
      plate(g, 2, -w/2+.61, L-4, w-1.82, .5, graphite);
      if (kit) piece(g, kit.robot, 8, 255, 189, 37, 2.35, -w/2+.84, L-4.7, w-2.32);
      strip(g, 3.2, -w/2+.64, L-6.4, .17, rim);
      for (const a of [2.86, L-3.6]) {
        strip(g, a-.16, -w/2, .97, w, graphite);
        strip(g, a, -w/2, .59, w-.5, '#cf9a47');
        strip(g, a, -w/2, .59, .43, '#ffe19c');
      }
    }
    g.restore();
  }
  function cable(g, x, y, a, b, u, v, endX, endY) {
    g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(a,b,u,v,endX,endY);
    for (const [width, color] of [[1.68,shadow],[1.1,'#504842'],[.49,'#857663']]) {
      g.lineWidth = width; g.strokeStyle = color; g.stroke();
    }
    g.setLineDash([.24,.45]); g.lineWidth = 1.16; g.strokeStyle = '#302a26'; g.stroke(); g.setLineDash([]);
  }

  function fingers(g, x, y, gap) {
    // Two independent sliding steel fingers. Their inner faces meet the
    // outside edges of the conveyor's nine-unit package.
    const reach = gap + .94;
    plate(g, x-reach, y-6.87, 2*reach, 1.92, .45, shadow);
    plate(g, x-reach+.3, y-6.61, 2*reach-.6, 1.31, .23, metal);
    strip(g, x-reach+.65, y-6.5, 2*reach-1.3, .31, '#f0ddba');
    for (const s of [-1,1]) {
      const a = x + gap*s;
      if (kit) piece(g, kit.robot, s<0 ? 163 : 189, 119, 23, 49, a-1.22, y-5.82, 2.44, 5.97);
      else plate(g, a-1.1, y-5.9, 2.2, 6, .54, metal);
      strip(g, a-.74, y-4.6, .31, 2.87, '#dad0b2');
      strip(g, a+.47, y-4.6, .33, 2.87, '#776c5a');
      strip(g, a-.68, y-1.4, 1.32, .52, '#f5b84a');
      hub(g, a, y-5.7, 1.08, false);
      bolt(g,a,y-5.7);
    }
    plate(g, x-1.75, y-7.14, 3.5, 2.4, .4, graphite);
    strip(g, x-1, y-6.59, 2, .48, '#dfae58');
  }

  function linkage(g, pose) {
    const { x, y, gap } = pose;
    const { x: bx, y: by } = socket;
    // As the tool comes in, the elbow folds back along the side of the
    // display. Leave a readable angle between the two links at full reach.
    const reach = Math.min(1, Math.max(0, (x - 27) / 10));
    // A near-side or lower roller needs the shoulder to turn outwards,
    // folding beside the monitor instead of stretching down from above it.
    const forward = Math.max(0, Math.min(1, (y - 6) / 12));
    const ex = bx + 1.15 + 2.45 * reach + 7 * forward;
    const wy = y - 8.45;
    const clearance = Math.sqrt(Math.max(0, 6.7 ** 2 - (x - ex) ** 2));
    const up = Math.min(-13.8 + .34*(y-rest.y), wy - clearance);
    const ey = up + ((by + wy) / 2 - up) * forward;
    // The moving tool shades the receiving rail. The darkest area meets
    // the tread as the claw descends. Keep this below the package.
    const fall = Math.max(0,Math.min(1,(y+3)/9));
    const span = gap+1.9;
    const rail = Math.max(0, y - 6);
    plate(g,x-span,rail+2.1,span*2,6.8,1.6,'rgba(9,9,12,.15)');
    for (const a of [x-gap, x+gap]) {
      plate(g,a-1.6,rail+4.3+fall,3.7,3.1,.8,'rgba(9,9,12,.24)');
    }
    // Let the casting cover the bottom of the rotating link. The bearing
    // turns inside its seat, clear of both the sign and the roller below.
    g.save();
    if (!forward) { contour(g,[22,-22, 44,-22, 44,by-.1, 22,by-.1]); g.clip(); }
    cable(g,bx-1,by,bx-1.7,by-4,ex-4.3,ey-2.1,ex,ey-1.18);
    g.beginPath(); g.moveTo(bx+2.48,by+1); g.lineTo(ex+2.61,ey+.1);
    g.lineWidth=1.12; g.strokeStyle=shadow; g.stroke();
    g.lineWidth=.5; g.strokeStyle=rim; g.stroke();
    beam(g, bx, by, ex, ey, false);
    g.restore();
    hub(g, bx, by, 2.49, false);
    cable(g,ex,ey-1.18,ex+3.2,ey-3.78,x+2.3,wy-3.55,x,wy);
    beam(g, ex, ey, x, wy, true);
    hub(g, ex, ey, 2.45, true);
    fingers(g, x, y, gap);
    hub(g, x, wy, 2, false);
  }

  function draw(ctx, pose) {
    // Layout and idle frames reuse a single parked paint. Rebuild only
    // the small, transparent moving layer while a real package is leaving.
    if (typeof document === 'undefined' || !ctx.drawImage) return;
    materials();
    // The cached side mount is tightly cropped to its parked sweep.
    // A vertical or compact exit can extend far outside that rectangle.
    if (pose.x - pose.gap < 18 || pose.x + pose.gap > 48 || pose.y > 6 || pose.y < -4) {
      linkage(ctx, pose);
      return;
    }
    let layer = pose === rest ? idle : pose === folded ? tucked : pose === ready ? primed : null;
    if (!layer) {
      layer = (pose === rest || pose === folded || pose === ready) ? surface(34,34) : (moving || (moving = surface(34,34)));
      layer.save(); layer.clearRect(0,0,34,34); layer.translate(-16,24);
      linkage(layer, pose);
      layer.restore();
      if (pose === rest) idle = layer;
      if (pose === folded) tucked = layer;
      if (pose === ready) primed = layer;
    }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(layer.canvas, 16,-24,34,34);
  }
  function surround(ctx, lamp) {
    if (typeof document === 'undefined' || !ctx.drawImage) return;
    materials();
    if (!shell) {
      shell = surface(36,36);
      shell.translate(6,17);
      housing(shell);
    }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(shell.canvas,-6,-17,36,36);
    for (const a of [-2.5, 25]) strip(ctx,a,12.16,1.5,.8,lamp);
  }
  // A sidecar on the computer's existing footprint. In tray coordinates +x
  // always points into the desk. The return rails tuck under its outer edge.
  // Cache the four bearings separately so the ground shadow stays south.
  function buildTray(edge) {
    const g = surface(18,18);
    g.translate(9,9);
    const turn = edge * Math.PI / 2;
    const side = !(edge % 2);
    // Align the top deck with the front edge of the console. A vertical
    // socket stays centered on its tile when the rail meets a short end.
    if (side) g.translate(0,-1.65);
    g.save();
    g.translate(.28,2.05);
    g.rotate(turn);
    plate(g,-5.7,-5.1,13.1,10.5,1.4,'rgba(5,4,6,.58)');
    g.restore();
    // A continuous lower housing, lit from above, under the roller bed.
    g.save();
    g.translate(0,1.23);
    g.rotate(turn);
    casting(g,-5.4,-4.8,12.9,9.9,1.08);
    g.restore();
    g.rotate(turn);
    casting(g,-5.52,-4.95,13.1,9.95,.93);
    plate(g,-4.6,-3.4,12.3,6.72,.33,'#100f10');
    // Axles, inset metal rollers and the dark loading throat.
    for (let x=-3.6; x<6.7; x+=1.66) {
      strip(g,x,-3.22,1.27,6.4,'#353234');
      strip(g,x+.19,-2.95,.79,5.9,'#736e65');
      strip(g,x+.38,-2.83,.22,5.65,'#bdb4a2');
      for (const y of [-2.85,2.22]) strip(g,x-.04,y,1.34,.52,graphite);
    }
    for (const y of [-5.04,3.06]) {
      casting(g,-4.76,y,12.48,2.09,.4);
      bolt(g,-3.8,y+.87); bolt(g,4.77,y+.87);
      strip(g,-2.7,y+.59,5.9,.8,'#191718');
      strip(g,-2.42,y+.82,2.5,.28,'#bb8646');
      strip(g,1.54,y+.82,1.1,.28,'#bba47b');
    }
    // Outboard bumper and recessed indicator underneath the direction lens.
    casting(g,-5.57,-3.83,2.1,7.64,.54);
    bolt(g,-4.54,-2.9); bolt(g,-4.54,2.65);
    plate(g,-5.12,-2.23,1.23,4.46,.25,'#11151a');
    plate(g,-2.36,-2.46,5.28,4.92,.66,'#524c42');
    plate(g,-2.16,-2.26,4.88,4.45,.54,'#101215');
    return g.canvas;
  }
  function tray(ctx, edge) {
    if (typeof document === 'undefined' || !ctx.drawImage) return;
    materials();
    const mount = trays[edge] || (trays[edge] = buildTray(edge));
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(mount,-9,-9,18,18);
  }
  // Only the glass and the direction marks emit light. The loader, axles
  // and rails receive the same room lighting as the rest of the computer.
  function trayLamp(ctx, edge, intake, selected) {
    if (!(edge % 2)) ctx.translate(0,-1.65);
    ctx.rotate(edge * Math.PI / 2);
    const color = intake ? '#83e3ed' : '#ffc067';
    ctx.globalAlpha = selected ? 1 : .82;
    strip(ctx,-4.86,-1.93,.68,3.86,color);
    ctx.translate(.28,0);
    if (!intake) ctx.rotate(Math.PI);
    ctx.strokeStyle = color; ctx.lineWidth = .47; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath();
    for (const x of [-1.48,.1]) {
      ctx.moveTo(x,-1.25); ctx.lineTo(x+1.25,0); ctx.lineTo(x,1.25);
    }
    ctx.stroke();
  }
  return { draw, surround, tray, trayLamp, rest, folded, ready };
});
