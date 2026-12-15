<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{NAME_HTML}}</title>
<style>
  main { max-width:58rem; margin:auto; padding:2px 6px; }
  h2,p { margin:0; overflow-wrap:anywhere; }
  .lead { display:flex; flex-wrap:wrap; gap:4px 12px; align-items:baseline; }
  .lead .when { margin-left:auto; }
  .sn-panel.latest { padding:10px 12px; }
  article,details { margin-bottom:8px; }
  summary { cursor:pointer; }
  summary:hover, summary:focus-visible { text-decoration:underline; }
  .when { display:block; margin-top:4px; }
  .output { white-space:pre-wrap; line-height:1.32; overflow-wrap:anywhere; margin-top:6px; user-select:text; }
  .older { text-transform:uppercase; letter-spacing:.1em; margin:18px 0 8px; }
</style>
</head>
<body>
<main>
  <div id="feed" aria-live="polite" aria-busy="true"><p class="sn-hint">Reading results…</p></div>
</main>
<script>
  'use strict';
  const feed=document.getElementById('feed');
  let seq=0;
  function add(parent,tag,text,cls) {
    const node=document.createElement(tag);
    if(cls) node.className=cls;
    if(text) node.textContent=text;
    parent.appendChild(node);
    return node;
  }
  async function update() {
    const ticket=++seq;
    try {
      const data=await starnet.store.get('starnet.workflowResults.v1');
      if(ticket!==seq)return;
      const rows=data?.items||[];
      const open=new Set([...feed.querySelectorAll('details[open]')].map(d=>d.dataset.job));
      feed.replaceChildren();
      if(!rows.length) add(feed,'p','No results yet. In Work, choose “When done…” to send results here.','sn-empty');
      rows.forEach((row,i)=>{
        if(i===1)add(feed,'p','Earlier results','sn-muted older');
        const card=add(feed,i?'details':'article','',i?'sn-panel':'sn-panel latest');
        if(i) {card.dataset.job=row.jobId;card.open=open.has(row.jobId);}
        const heading=add(card,i?'summary':'div','','lead');
        add(heading,'span',row.name===document.title?(i?'Previous result':'Latest result'):(row.name||'Workflow result'),'sn-title');
        add(heading,'span',new Date(row.at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}),'sn-muted when');
        add(card,'p',row.output,'output');
      });
    } catch (_) {
      if(ticket!==seq)return;
      feed.replaceChildren();
      add(feed,'p','Couldn’t load results.','sn-hint');
      add(feed,'button','Try again','sn-btn').onclick=update;
    } finally { if(ticket===seq)feed.setAttribute('aria-busy','false'); }
  }
  starnet.onData(update);
  update();
</script>
</body>
</html>
