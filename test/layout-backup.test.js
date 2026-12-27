'use strict';
/* node test/layout-backup.test.js: RESTORE PREVIOUS keeps the layout before the last change (12-24).
   A station build the floor refused ("Layout unchanged") had already written the present floor over the backup, so the only way
   back to the layout before was gone. The two real handlers of build.js run here on real floors (worldmodel.js, buildshare.js). */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { fnBody } = require('./_fnbody.js');
const M = require('../frontend/app/worldmodel.js'), BuildShare = require('../frontend/app/buildshare.js');
const build = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'build.js'), 'utf8');
const code = fnBody(build, 'apply.onclick = () => {') + ';\n' + fnBody(build, 'backupButton.onclick = () => {');
A.ok(code.length > 800 && code.length < 6000, 'both handlers are found');

const file = (size, name) => {   // a shared build: one room of that size
  const d = M.defaultDoc(123), room = d.rooms[d.order[0]]; d.meta.name = room.name = name;
  room.rects = [{ x1: 0, y1: 0, x2: size - 1, y2: size - 1 }];
  return { name, file: BuildShare.exportBuild(M.create(d).serialize(), M, { name }).text };
};
const large = file(13, 'SECOND FLOOR'), small = file(3, 'COMPACT'), title = doc => doc.rooms[doc.order[0]].name;
function station(crew) {
  const st = M.create(M.defaultDoc(222)), kept = new Map(), key = 'starnet.layoutBackup.' + st.doc().meta.createdAt;
  for (let i = 0; i < crew; i++) A.ok(st.ensureWorkstation('crew' + i).ok, 'crew ' + i + ' has a desk');
  const panel = selected => {
    const c = { apply: {}, backupButton: {}, status: {}, armed: false, selected, station: st, backupKey: key, WorldModel: M, BuildShare, opts: null, fitCamera() {}, closeP() {}, sfx() {}, currentPresetExample: () => null,
      localStorage: { getItem: k => kept.has(k) ? kept.get(k) : null, setItem: (k, v) => kept.set(k, v), removeItem: k => kept.delete(k) } };
    vm.runInNewContext(code, c); return c;
  };
  return { floor: () => title(st.serialize()), backup: () => kept.has(key) ? title(JSON.parse(kept.get(key))) : null,
    use: b => { const p = panel(b); p.apply.onclick(); p.apply.onclick(); return p.status.textContent; }, restore: () => { const p = panel(null); p.backupButton.onclick(); return p.status.textContent; } };
}
const s = station(4), first = s.floor();
s.use(large); A.eq([s.floor(), s.backup()], [large.name, first], 'a build that fits lands, and the floor before it is kept');
A.ok(/^Layout unchanged/.test(s.use(small)), 'a build with too little room for the crew is refused');
A.eq([s.floor(), s.backup()], [large.name, first], 'then the floor and the kept one are both as they were');
s.restore(); A.eq([s.floor(), s.backup()], [first, large.name], 'RESTORE PREVIOUS leads back, and the other way round is kept');
const fresh = station(4); fresh.use(small);
A.eq(fresh.backup(), null, 'a refused first build leaves nothing to restore, because nothing was replaced');
A.report('layout-backup.test');
