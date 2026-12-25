/* Work owns the steps. The station owns future delivery settings. Only a job
   receipt can mark one particular result saved. App IDs can be reused. */
const WorkflowApps = (() => {
  'use strict';
  const ready = a => a && a.builtAt && a.digest && typeof a.id === 'string' &&
    /^[a-z0-9][a-z0-9-]{0,47}$/.test(a.id) && Number.isSafeInteger(a.createdAt) && a.createdAt > 0;
  const matches = (a, dest) => a.id === dest.appId && a.createdAt === dest.appCreatedAt;
  // Mirror the visible fields checked by LineJobs.canDeliverToApp. The
  // server re-reads the job and verifies review/continuation state on save.
  const results = typeof WorkHome !== 'undefined' ? WorkHome : require('./workhome.js');
  const canSave = j => !!(j?.id && j.status === 'delivered' && j.outcome === 'delivered' && j.endedAt &&
    ['channel','schedule','manual','trigger','sendto','sample'].includes(j.entry) &&
    !j.stop && !j.error && !j.unapproved && !j.from?.unapproved && !j.entryIssue && !j.continuationIssue &&
    results.checkpointStatus(j,true)==='delivered' && !j.simulation && !j.simulated && j.runs?.length && typeof j.output === 'string' && j.output.trim());
  function create({apps, post, esc, paint, focus, current, assign}) {
    let panel;
    const close = () => { panel = null; };
    const same = p => p === panel && current(p.d) && (!p.single ||
      p.jobId === p.d.job?.id && canSave(p.d.job) && !p.d.dirty);
    const label = dest => apps.list().find(a => matches(a,dest))?.name || dest.appId;
    const button = (action, html, tip, disabled=false) =>
      '<button type="button" data-work-app="'+action+'" title="'+esc(tip)+'"'+
      (disabled?' disabled':'')+'>'+html+'</button>';
    const screen = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">'+
      '<path d="M2 3h12v10H2zM2 6h12M4 4.5h1m1 0h1"/></svg>';
    function target(d) {
      const name = d.appId && label(d);
      return button('target', screen+(name ? esc(name)+' ▾' : 'When done…'),
        name ? 'Future results go to '+name+'. Change or remove this app.' : 'Also save finished results in an app');
    }
    const pending = j => j?.appDelivery?.state === 'pending' && canSave(j);
    function result(j,waiting,dirty) {
      if (!canSave(j)) return '';
      const receipt = j.appDelivery;
      // A draft can still open an existing app or show a save in flight.
      if (dirty && receipt?.state !== 'saved' && !(pending(j) && waiting)) return '';
      if (pending(j)) return waiting ? button('pending','Saving…','Waiting for the app',true) :
        button('single','Check save','Save unconfirmed. Choose the app to retry.');
      if (receipt?.state === 'failed') return button('single','Retry save',receipt.error || 'Choose an app and retry');
      if (receipt?.state === 'saved') return button('view','View app','Saved to '+label(receipt));
      return button('single','Save to app','Save just this result to an app');
    }
    function picker(d) {
      const p = panel;
      if (!p || d !== p.d || !same(p)) return '';
      const selected = p.single ? d.job.appDelivery : d;
      const title = p.single ? 'Save this result' : 'When this workflow finishes';
      const help = p.single ? 'Choose an app for this result only. Future runs stay the same.' :
        'Also save the final result to an app, including on scheduled runs. Work keeps a copy.';
      const row = (key,name,detail,disabled=false) =>
        button(key,'<b>'+esc(name)+'</b>'+(detail?'<small>'+esc(detail)+'</small>':''),name,disabled || !!p.busy);
      return '<section class="ws-strip ws-studio ws-app-picker"><div class="ws-toolbar">'+
        button('back','‹ Back','Back to the workflow',p.busy && !!p.items)+'<strong>'+title+'</strong></div>'+
        '<div class="ws-app-hint" role="status">'+esc(p.busy || help)+'</div>'+
        (p.error ? '<div class="ws-save-notice ws-warn" role="alert">'+esc(p.error)+'</div>' : '')+
        '<div class="ws-choices">'+
          (!p.single && d.appId ? row('clear','Keep in Work only','Stop sending future results to '+label(d)+'.') : '')+
          (!p.items ? (p.busy?'':row('reload','Try again','')) :
            row('new','+ New app','Keep these results together in a new app.')+
            p.items.map((a,i)=>{
              const chosen = selected && matches(a,selected);
              return row(String(i),a.name,!ready(a)?'Unavailable until the app is built.':
                chosen?(p.single?(selected.state==='saved'?'Already saved here':'Retry this save'):'Selected for future runs'):'',!ready(a));
            }).join(''))+'</div></section>';
    }
    async function choose(d,single,error='') {
      const jobId = single && d.job.id;
      const p = panel = {d,single,jobId,error,busy:'Loading apps…'};
      paint();
      try {
        if (!await apps.load()) throw new Error('Couldn’t load apps.');
        if (!same(p)) return;
        p.items = apps.list();
        if (single && d.job.appDelivery?.state === 'failed')
          p.error = d.job.appDelivery.error || 'The app did not confirm this save.';
      } catch (e) { p.error = e.message || 'Couldn’t load apps.'; }
      if (same(p)) { p.busy=''; paint(); focus('.ws-app-picker .ws-choices button:enabled'); }
    }
    async function click(action,d) {
      if (!d || !current(d)) return;
      if (action === 'back') {
        const previous = panel?.single ? 'single' : 'target';
        close(); paint(); focus('[data-work-app="'+previous+'"]'); return;
      }
      if (panel?.busy) return;
      if (action === 'target') return choose(d,false);
      if (action === 'single' && canSave(d.job) && !d.dirty) return choose(d,true);
      if (action === 'view') {
        const dest = d.job?.appDelivery;
        if (dest?.state === 'saved' && canSave(d.job)) {
          try {
            if (await apps.openResults(dest.appId,dest.appCreatedAt) === false) throw new Error('This app is no longer available.');
          } catch (e) {
            if (current(d) && d.job?.appDelivery===dest)
              return choose(d,true,(e.message || 'Couldn’t open this app.')+' You can save the result to another app.');
          }
        }
        return;
      }
      const p = panel;
      if (!p || !same(p)) return;
      if (action === 'reload') return choose(d,p.single);
      if (!p.single && action === 'clear') { close(); return assign(null); }
      let a = p.items?.[action];
      p.error = '';
      try {
        if (action === 'new') {
          p.busy='Creating an app…'; paint();
          a = await apps.createResultsApp(d.name.trim().slice(0,40).replace(/[\uD800-\uDBFF]$/,'') || 'Workflow results');
          if (!same(p)) return;
          if (!a) return;
          p.items = [a,...p.items.filter(item => item.id !== a.id)];
        }
        if (!ready(a)) throw new Error('Choose an available app.');
        if (!p.single) { close(); return assign(a); }
        p.busy='Saving this result…'; paint();
        const r = await post('/api/apps/deliver',{jobId:p.jobId,appId:a.id,appCreatedAt:a.createdAt});
        if (!same(p)) return;
        const saved = r?.j?.delivery;
        if (!r?.ok || !r.j?.ok || saved?.state !== 'saved' || !matches(a,saved))
          throw new Error(r?.j?.error || 'Save unconfirmed. Choose the app to retry.');
        d.job.appDelivery = saved;
        close(); paint(); focus('[data-work-app="view"]');
      } catch (e) { p.error = e.message || 'Couldn’t save to the app. Try again.'; }
      finally { if (same(p)) { p.busy=''; paint(); } }
    }
    return {close,target,result,picker,click,pending};
  }
  return {create};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WorkflowApps;
