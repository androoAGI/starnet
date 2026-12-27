'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('frontend/app/app.js', 'utf8');
const start = source.indexOf('  function launchRecipe(');
const end = source.indexOf('\n  // R5 "BOTTLE A RUN"', start);
assert.ok(start > 0 && end > start);
const calls = [];
let busy = false, opened = null;
const ctx = {
  agent: {id:'test'}, Recipes: {fillTask:r=>r.task},
  Chat: {isBusy:()=>busy, load:()=>calls.push('load'), send:(text,meta)=>calls.push({text,meta})},
  Workstreams: {create:(title,opts)=>{calls.push('create');opened=opts;return {id:'s'};}},
  ProspectStore: {noteLaunch:()=>calls.push('recipe-interest')},
  refreshUsage(){},renderRail(){},persist(){}
};
vm.createContext(ctx);vm.runInContext(source.slice(start,end),ctx);
const task={id:'template',name:'Research',task:'Research this question',params:[]};
assert.equal(ctx.launchRecipe(task,{},{direct:true}),true);
assert.equal(calls.filter(c=>c==='create').length,1);
assert.equal(calls.includes('recipe-interest'),false);
let sent=calls.find(c=>c && c.meta);
assert.equal(sent.text,task.task);
assert.equal(sent.meta.fromRecipe,false);
assert.equal(sent.meta.recipeId,undefined);
calls.length=0;
ctx.launchRecipe(task,{});
sent=calls.find(c=>c && c.meta);
assert.equal(sent.meta.fromRecipe,true);
assert.equal(sent.meta.recipeId,'template');
assert.equal(calls.includes('recipe-interest'),true);
calls.length=0;busy=true;
assert.equal(ctx.launchRecipe(task,{},{direct:true}),false);
assert.equal(calls.length,0);
// THE LIBRARY NAMES THE AGENT WHO GETS THE JOB (12-24): with a chat of RHEA open it said "RHEA starts it in a new session", and NOVA, the
// lead agent, did. launchRecipe names no agent, so the session is the lead's.
{
  assert.equal(opened.agentId, undefined);
  const { functionSourceIn } = require('./helpers/source.js'), mkt = fs.readFileSync('frontend/app/marketplace.js', 'utf8'), names = { agent: 'NOVA', rhea: 'RHEA' };
  const say = vm.createContext({ ctx: { mode: 'deploy', agentName: 'RHEA', agentId: 'rhea' }, tab: 'recipes', esc: String, App: { agentName: id => names[id] } });
  vm.runInContext(functionSourceIn(mkt, 'subtitleHTML') + '\n' + (functionSourceIn(mkt, 'starterName') || ''), say);
  assert.equal(say.subtitleHTML(), 'Ready-made jobs. Pick one and NOVA starts it in a new session.');
  say.tab = 'agents';
  assert.match(say.subtitleHTML(), /^Re-spec RHEA as a class/, 'a re-spec is about the agent whose chat is open');
  for (const name of ['recipeDossierHTML', 'launchFormHTML']) assert.match(functionSourceIn(mkt, name), /const who = starterName\(\);/, name + ' names the same agent');
}
console.log('direct-work-launch: direct requests preserve text and avoid template attribution; busy launch creates no work');
