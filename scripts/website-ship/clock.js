(() => { const rp = performance.now.bind(performance), rr = window.requestAnimationFrame.bind(window), RD = Date.now, sT = window.setTimeout.bind(window), sI = window.setInterval.bind(window); let man = false, t = 0, base = 0, q = [], tm = [], tid = 1e9;
performance.now = () => man ? t : rp(); Date.now = () => man ? Math.round(base + t) : RD();
window.requestAnimationFrame = f => { if (man) { q.push(f); return q.length; } return rr(ts => { if (man) q.push(f); else f(ts); }); };
window.__at = (ms, f) => tm.push([t + ms, f]);
window.__step = dt => { t += dt; tm.sort((a, b) => a[0] - b[0]); while (tm.length && tm[0][0] <= t) { try { tm.shift()[1](); } catch (e) { console.error(e); } } const l = q; q = []; for (const f of l) { try { f(t); } catch (e) { console.error(e); } } };
window.__manual = () => { t = rp(); base = RD() - t; man = true; }; window.__now = () => t; })();

;(() => { const f = window.fetch; window.fetch = function (u) { if (String(u && u.url || u).includes('/api/state/snapshot') && window.__work) return Promise.reject(new TypeError('off for the take')); return f.apply(this, arguments); }; })();
