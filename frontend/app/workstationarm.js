/* Articulated workstation loader. Sample the station's own south-facing
   machines through the remaster, keeping their exposure and surface wear.
   All coordinates below are world units except the source cut lines. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.WorkstationArm = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const D = 6;   // same staging density as the projection props
  const rest = Object.freeze({ x: 41, y: -2.7, gap: 3.1 });
  const graphite = '#282425', metal = '#676059', rim = '#beb19c', shadow = '#19191b';
  const ready = Object.freeze({ x: 36.4, y: -.45, gap: 5.8 });
  let kit, idle, primed, moving, shell;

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
    g.filter = 'brightness(1.24)';   // both castings stand in the shadow of the monitor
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
        idle = primed = shell = null;   // discard the untextured first paint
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
      else piece(g, kit.weld, 31, 91, 40, 40, x-radius, y-radius, radius*2, radius*2);
      g.restore();
      if (radius > 1.5) {
        // The circlip catches the same overhead light as the desk bezel.
        g.beginPath();
        for (let i = 0; i <= 7; i++) {
          const a = 3.47 + i * .21;
          g.lineTo(x + radius * .9 * Math.cos(a), y + radius * .9 * Math.sin(a));
        }
        g.strokeStyle = '#e1c998'; g.lineWidth = .2; g.stroke();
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

  // The pedestal, shoulder housings and cable supports stay bolted to the
  // console. The front corners take their warning paint from the same base.
  function housing(g) {
    for (const side of [0, 1]) {
      const x = side ? 22 : -4.6, u = side ? 18.3 : 3.5;
      plate(g, u, -4.8, 2.2, 8, .45, graphite);
      strip(g, u + .28, -4, .36, 6, rim); strip(g, u + .7, -4, .86, 6, metal);
      plate(g, x, -.75, 6.5, 21.8, 1.1, shadow);
      plate(g, x+.35, -.43, 5.8, 20.8, .8, metal);
      plate(g, x+.58, -.16, 5.35, 19.8, .6, '#494541');
      if (kit) piece(g, kit.robot, 7, 251, 217, 45, x+.7, .2, 5, 3);
      strip(g, x+1.1, .06, 4.1, .25, rim);
      plate(g, x+.4, 3, 5.7, 6, .5, graphite);
      plate(g, x+.85, 3.55, 4.65, 2.3, .36, shadow);
      for (let j = 0; j < 3; j++) strip(g, x+1.15, 6.28+j*.78, 3.9, .38, '#161619');
      plate(g, x-.35, 9.1, 7.1, 11.5, .95, shadow);
      plate(g, x+.06, 9.48, 6.22, 10.4, .8, metal);
      strip(g, x+.6, 9.6, 5, .22, rim);
      if (kit) {
        piece(g, kit.robot, 9, 251, 110, 44, x+.48, 10, 5.43, 3.55);
        piece(g, kit.weld, 7, 175, 94, 42, x+.21, 13.45, 5.9, 3.15);
      }
      plate(g, x+.55, 16.9, 5.3, 2.5, .53, graphite);
      for (const i of [1.3, 5]) hub(g, x+i, 18, .48, false);
    }
  }

  // Rigid plates follow the bearing axis. Keep the flanks and collar
  // widths fixed when the forearm swings towards the camera.
  function beam(g, x, y, u, v, fore) {
    const L = Math.hypot(u-x, v-y), w = fore ? 3.65 : 5.25;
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
      strip(g, 4.3, -w/2+.64, L-8.6, .17, rim);
      for (const a of [4, L-4.95]) {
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
      strip(g, a-.56, y-4.54, .25, 2.35, rim);
      strip(g, a-.68, y-1.4, 1.32, .52, '#f5b84a');
      hub(g, a, y-5.7, 1.08, false);
    }
    plate(g, x-1.75, y-7.14, 3.5, 2.4, .4, graphite);
    strip(g, x-1, y-6.59, 2, .48, '#dfae58');
  }

  function linkage(g, pose) {
    const { x, y, gap } = pose;
    const bx = 27, by = 1.6;
    const angle = .30 + (rest.x - x) * .018 + (y - rest.y) * .026;
    const ex = bx + Math.sin(angle) * 16.8, wy = y - 8.45;
    // The shoulder ram extends when the wrist folds under the elbow.
    // Maintain at least 7.8 units between the projected bearing centres.
    const clearance = Math.sqrt(Math.max(0, 7.8 ** 2 - (x - ex) ** 2));
    const ey = Math.min(by - Math.cos(angle) * 16.8, wy - clearance);
    if (kit) piece(g, kit.weld, 4, 123, 101, 98, 21.9, -.94, 10.6, 9.63);
    else plate(g, 21.9, -.9, 10.6, 9.65, 1, graphite);
    // The cable feeds from the back of the plinth, bends around the elbow
    // and follows the wrist. A thin return piston tracks the lower link.
    cable(g, bx-2, by, bx-4, by-7, ex-6, ey-4.6, ex, ey-1.25);
    cable(g, ex, ey-1.25, ex+4, ey-4.1, x+2.5, wy-3.9, x, wy);
    g.beginPath(); g.moveTo(bx+3.5,by+1); g.lineTo(ex+3.4,ey+.1);
    g.lineWidth=1.35; g.strokeStyle=shadow; g.stroke();
    g.lineWidth=.67; g.strokeStyle=rim; g.stroke();
    beam(g, bx, by, ex, ey, false);
    hub(g, bx, by, 3.84, false);
    beam(g, ex, ey, x, wy, true);
    hub(g, ex, ey, 3.17, true);
    fingers(g, x, y, gap);
    hub(g, x, wy, 2.48, false);
  }

  function draw(ctx, pose) {
    // Layout and idle frames reuse a single parked paint. Rebuild only
    // the small, transparent moving layer while a real package is leaving.
    if (typeof document === 'undefined' || !ctx.drawImage) return;
    materials();
    let layer = pose === rest ? idle : pose === ready ? primed : null;
    if (!layer) {
      layer = (pose === rest || pose === ready) ? surface(34,34) : (moving || (moving = surface(34,34)));
      layer.save(); layer.clearRect(0,0,34,34); layer.translate(-16,24);
      linkage(layer, pose);
      layer.restore();
      if (pose === rest) idle = layer;
      if (pose === ready) primed = layer;
    }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(layer.canvas, 16,-24,34,34);
  }
  function surround(ctx, lamp) {
    if (typeof document === 'undefined' || !ctx.drawImage) return;
    materials();
    if (!shell) {
      shell = surface(36,28);
      shell.translate(6,5);
      housing(shell);
    }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(shell.canvas,-6,-5,36,28);
    for (const a of [-3.35, 23.25]) strip(ctx,a,4.2,3.8,.72,lamp);
  }
  return { draw, surround, rest, ready };
});
