'use strict';
// Dedicated result contract validator: shared event schemas are deliberately untouched.
// Lazy-load ajv only when a caller actually validates a structured resultSchema (~140 ms saved at boot).
let AjvCtor = null;
function getAjv() { if (!AjvCtor) AjvCtor = require('ajv'); return AjvCtor; }
const cache=new Map();
const MAX_VALUE_DEPTH=64;
function isLinearEmail(s) {
 if(typeof s!=='string' || s.length<3 || s.length>254 || /\s/.test(s))return false;
 const at=s.indexOf('@');
 if(at<=0 || at!==s.lastIndexOf('@') || at>64 || at===s.length-1)return false;
 const local=s.slice(0,at), domain=s.slice(at+1);
 if(local.startsWith('.') || local.endsWith('.') || local.includes('..'))return false;
 if(domain.startsWith('.') || domain.endsWith('.') || domain.includes('..') || !domain.includes('.'))return false;
 return domain.split('.').every(lbl=>lbl.length>0 && lbl.length<=63 && !lbl.startsWith('-') && !lbl.endsWith('-') && /^[A-Za-z0-9-]+$/.test(lbl));
}
function withinDepth(v,depth) {
 if(depth>MAX_VALUE_DEPTH)return false;
 if(!v || typeof v!=='object')return true;
 if(Array.isArray(v))return v.every(x=>withinDepth(x,depth+1));
 for(const k of Object.keys(v))if(!withinDepth(v[k],depth+1))return false;
 return true;
}
function prepare(schema) {
 if(schema==null)return {ok:true,schema:null};
 try {
  const raw=JSON.stringify(schema);
  if(!schema || typeof schema!=='object' || Array.isArray(schema) || raw.length>12000)throw Error('resultSchema must be a bounded JSON object');
  if(cache.has(raw))return {ok:true,schema:JSON.parse(raw),validate:cache.get(raw)};
  let nodes=0;
  const visited=new Set();
  function walk(s,depth,directChain) {
   if(typeof s==='boolean')return;
   if(!s || typeof s!=='object' || Array.isArray(s))throw Error('Schema node must be an object');
   if(directChain.has(s))throw Error('resultSchema is too complex or recursive');
   if(visited.has(s))return;
   if(++nodes>120 || depth>16)throw Error('resultSchema is too complex or recursive');
   visited.add(s);
   if(s.$id || s.$async || s.$dynamicRef || s.$recursiveRef)throw Error('Dynamic or external schema resolution is unsupported');
   if(s.pattern!==undefined) {
    // Single variable repetition, no groups/alternation/backreferences: bounded linear
    // patterns cover identifiers without allowing user-supplied catastrophic regexes.
    const p=String(s.pattern);
    if(p.length>256 || /[()|]/.test(p) || /\\[1-9]/.test(p) || (p.match(/(?<!\\)[+*]|\{\d+,\d*\}/g)||[]).length>1)throw Error('pattern exceeds the supported safe pattern subset');
   }
   if(s.patternProperties)throw Error('patternProperties is unsupported');
   if(s.$ref) {
    if(s.$ref!=='#' && !/^#\//.test(s.$ref))throw Error('Only local JSON Pointer references are supported');
    let target=schema;
    if(s.$ref!=='#')for(const part of s.$ref.slice(2).split('/')){const k=part.replace(/~1/g,'/').replace(/~0/g,'~');if(!target || !Object.prototype.hasOwnProperty.call(target,k))throw Error('Unresolved local reference');target=target[k];}
    const nextDirect=new Set(directChain); nextDirect.add(s);
    if(nextDirect.has(target))throw Error('resultSchema is too complex or recursive');
    if(!visited.has(target))walk(target,depth+1,nextDirect);
   }
   const fresh=new Set();
   for(const k of ['properties','$defs','definitions'])if(s[k])for(const child of Object.values(s[k]))walk(child,depth+1,fresh);
   for(const k of ['items','additionalItems','additionalProperties','propertyNames','not','if','then','else','contains'])if(s[k]!==undefined)walk(s[k],depth+1,fresh);
   if(s.dependencies)for(const child of Object.values(s.dependencies))if(!Array.isArray(child))walk(child,depth+1,fresh);
   for(const k of ['oneOf','anyOf','allOf'])if(s[k])for(const child of s[k])walk(child,depth+1,new Set([...directChain,s]));
  }
  walk(schema,0,new Set());
  const Ajv=getAjv();
  const ajv=new Ajv({allErrors:false,strictSchema:true,strictTypes:false,strictTuples:false,strictRequired:false,allowUnionTypes:true,validateFormats:true,coerceTypes:false,useDefaults:false,removeAdditional:false,inlineRefs:false});
  ajv.addFormat('email',isLinearEmail);
  const validate=ajv.compile(schema);
  if(cache.size>=32)cache.delete(cache.keys().next().value);
  cache.set(raw,validate);return {ok:true,schema:JSON.parse(raw),validate};
 }catch(e){return {ok:false,error:String(e.message)};}
}
function inspect(schema,text) {
 if(!schema)return {ok:true,value:null,errors:[]};
 const ready=prepare(schema);if(!ready.ok)return {ok:false,value:null,errors:[ready.error]};
 try {
  if(String(text).length>1048576)throw Error('Structured result exceeds 1 MiB validation limit');
  const value=JSON.parse(String(text).trim());
  if(!withinDepth(value,0))return {ok:false,value:null,errors:['Structured result exceeds maximum nesting depth ('+MAX_VALUE_DEPTH+')']};
  if(ready.validate(value))return {ok:true,value,errors:[]};
  return {ok:false,value:null,errors:(ready.validate.errors||[]).slice(0,10).map(e=>(e.instancePath||'$')+' '+e.message)};
 }catch(e){return {ok:false,value:null,errors:['result is not strict JSON: '+e.message]};}
}
function responseContract(format) {
 if(format==null || format.type==='text')return {ok:true,schema:null};
 if(format.type==='json_object')return prepare({type:'object'});
 if(format.type==='json_schema' && format.json_schema && format.json_schema.schema)return prepare(format.json_schema.schema);
 return {ok:false,error:'Unsupported response_format; use text, json_object, or json_schema with a schema'};
}
module.exports={prepare,inspect,responseContract};
