import { SYNC_FIELDS, type Command, type Doc, type SyncField, type Unit } from '../model/types';
import { apply, boundElsewhere, FIELD_HELP, functions, identities, NOT_BOUND, sizes, TASK_REQUESTS } from './apply';
import { aliases, VERBS } from './syntax';
export { TASK_REQUESTS };
export { aliases, helpText, SYNTAX, VERBS } from './syntax';
import { AO_SIZES, AREA_SIZES } from '../model/geometry';
import { nearestHostile, resolveMeasure, resolveSector, resolveTarget, resolveUnit } from './resolve';
import { CommandError, localDay, parseDate, tokenize, type Token } from './tokenize';
import { parseRingScale, ringScaleText } from '../model/rings';
export type ParseResult={ok:true;cmd:Command;preview:string}|{ok:false;error:string;at:number};
const rings=['hq','near','mid','far','beyond'];
/** The inspector's plain ring words, accepted as aliases. */
export const ringAliases:Record<string,string>={close:'near',deep:'mid',aoi:'far'};
const ringWord=(v:string)=>ringAliases[v.toLowerCase()]??v.toLowerCase();
const RING_HELP='hq, near (close), mid (deep), far (aoi) or beyond';
/** A task service the server has configured, as the grammar sees it: its aliases work as verbs (`/‹alias›` = `/tasks`
 *  with that provider), and `/tasks bind ‹id or alias› "‹project›"` names it. */
export interface ProviderInfo { id:string; label:string; aliases:string[]; rootNoun:string }
export interface ParseContext { selectedId?:string|null; now?:Date; /** The task services configured on the server: /tasks is available when any is. */ providers?:ProviderInfo[]; }
/** The provider an id or alias names, if any. */
export function providerNamed(word:string,providers:readonly ProviderInfo[]=[]):ProviderInfo|undefined {const w=word.toLowerCase();return providers.find(p=>p.id===w||p.aliases.includes(w));}

export function parse(input:string,doc:Doc,context:ParseContext={}):ParseResult {
 const now=context.now??new Date();
 let at=0;
 try {
  if(!input.trimStart().startsWith('/'))throw new CommandError('Start commands with /',0);
  const tokens=tokenize(input);let i=0;
  const first=tokens[i++];if(!first)throw new CommandError('Enter a command',input.length);
  const typed=first.value.slice(1).toLowerCase(),implied=aliases[typed]?undefined:providerNamed(typed,context.providers),verb=aliases[typed]??(implied&&!(VERBS as readonly string[]).includes(typed)?'tasks':typed);
  if(!(VERBS as readonly string[]).includes(verb))throw new CommandError(`Unknown command: ${typed}`,first.start+1);
  const a:Record<string,unknown>={};
  const peek=()=>tokens[i];
  const take=(label:string):Token=>{const token=tokens[i++];at=token?.start??input.length;if(!token)throw new CommandError(`Expected ${label}`,input.length);return token;};
  const is=(value:string)=>peek()?.quoted===false&&peek().value.toLowerCase()===value;
  const eat=(value:string)=>{if(is(value)){take(value);return true;}return false;};
  const expect=(value:string)=>{if(!eat(value))throw new CommandError(`Expected ${value}`,peek()?.start??input.length);};
  const selected=doc.units.find(u=>u.id===context.selectedId);
  const subject=():Unit=>{const t=take('unit');const u=resolveUnit(t.value,doc,t.start,selected?.sectorId);a.unit=u.id;return u;};
  const sector=()=>{eat('sector');const t=take('sector');return resolveSector(t.value,doc,t.start).id;};
  /** `hq` (the center), `sector hq` (the source's own sector HQ) or `<sector> hq` (that sector's HQ, as `hq:<id>`). */
  const sectorHq=(source?:Unit):string|undefined=>{
   const t=peek(),next=tokens[i+1];
   if(!t||!next||next.value.toLowerCase()!=='hq')return;
   if(t.value.toLowerCase()==='sector'){const owner=source??selected;if(!owner)throw new CommandError('Name the sector: ‹sector› hq',t.start);take('sector');take('hq');return `hq:${owner.sectorId}`;}
   const sec=doc.sectors.find(s=>s.name.toLowerCase()===t.value.toLowerCase()||s.id===t.value.toLowerCase());
   if(!sec)return;take('sector');take('hq');return `hq:${sec.id}`;
  };
  /** A bare ring word in a target slot is that ring in the unit's own sector, at its bearing (`ring:<ring>`); quote it to name a unit. */
  const ringTarget=():string|undefined=>{const t=peek();if(!t||t.quoted)return;const r=ringWord(t.value);if(r==='hq'||!rings.includes(r))return;take('ring');return `ring:${r}`;};
  const target=(source?:Unit)=>{const shq=sectorHq(source);if(shq)return shq;if(eat('hq'))return 'hq';const ring=ringTarget();if(ring)return ring;const type=peek()?.value.toLowerCase();if(['obj','ea','nai','pl'].includes(type??'')){take('type');const t=take('control measure');return resolveMeasure(t.value,doc,type as 'obj',t.start).id;}const t=take('target');return resolveTarget(t.value,doc,t.start,source?.sectorId??selected?.sectorId).id;};
  const date=()=>{const t=take('date');try{return parseDate(t.value,now,doc.settings.tz);}catch(e){throw new CommandError((e as Error).message,t.start);}};
  const quoted=(label:string)=>{const t=take(label);if(!t.quoted)throw new CommandError(`Quote the ${label}`,t.start);return t.value;};
  switch(verb){
   case 'new': {
    let title=false,identity=false,size=false,fn=false;
    while(peek()){
     const t=peek(),key=t.value.toLowerCase();
     if(t.quoted&&!title){a.title=take('title').value;title=true;}
     else if(eat('in')){if(a.sectorId)throw new CommandError('Sector already specified',t.start);a.sectorId=sector();}
     else if(eat('due')){if(a.dueAt)throw new CommandError('Date already specified',t.start);a.dueAt=date();}
     else if(eat('as')){a.designation=take('designation').value;}
     else if(eat('confirm'))a.confirm=true;
     else if(!title&&!identity&&Object.hasOwn(identities,key)){a.affiliation=identities[key];identity=true;take('identity');}
     else if(eat('unit')){ /* optional noise after identity */ }
     else if(!title&&!size&&Object.hasOwn(sizes,key)){a.echelon=sizes[key];size=true;take('echelon');}
     else if(!title&&!fn&&Object.hasOwn(functions,key)&&a.sectorId===undefined&&a.dueAt===undefined){a.fn=functions[key];fn=true;take('function');}
     else if(!t.quoted&&rings.includes(ringWord(key))){if(a.ring)throw new CommandError('Ring already specified',t.start);a.ring=ringWord(take('ring').value);}
     else throw new CommandError(`Unexpected token: ${t.value}`,t.start);
    }
    if(!title&&!identity&&!size&&!fn)throw new CommandError('Expected a title or identity',input.length);
    a.sectorId??=selected?.sectorId??doc.sectors.find(s=>s.name.toLowerCase()==='household')?.id??doc.sectors[0]?.id;
    break;
   }
   case 'id':subject();{const t=take('identity');a.affiliation=identities[t.value.toLowerCase()];if(!a.affiliation)throw new CommandError('Unknown identity',t.start);a.confirm=eat('confirm');}break;
   case 'size':subject();{const t=take('echelon');a.echelon=sizes[t.value.toLowerCase()];if(!a.echelon)throw new CommandError('Unknown echelon',t.start);}break;
   case 'fn':subject();{const t=take('function');a.fn=functions[t.value.toLowerCase()];if(!a.fn)throw new CommandError('Unknown function',t.start);a.confirm=eat('confirm');}break;
   case 'rename':subject();a.title=quoted('title');if(eat('as'))a.designation=take('designation').value;break;
   case 'move': {
    subject();if(eat('to'))a.sectorId=sector();
    const t=take('ring');if(!rings.includes(ringWord(t.value)))throw new CommandError(`Expected ${RING_HELP}`,t.start);
    if(t.value.toLowerCase()==='near'&&peek()){const ref=take('unit');a.nearUnit=resolveUnit(ref.value,doc,ref.start,selected?.sectorId).id;}else a.ring=ringWord(t.value);break;
   }
   case 'attack': {const u=subject();a.target=target(u);a.role='main';if(is('main')||is('support'))a.role=take('role').value.toLowerCase();a.planned=eat('planned');break;}
   case 'moving': {const u=subject();expect('to');if(eat('nearest')){expect('hostile');a.target=nearestHostile(doc,u).id;}else a.target=target(u);if(doc.units.some(x=>x.id===a.target&&(x.affiliation==='hostile'||x.affiliation==='suspect'))){const hasMain=doc.orders.some(o=>o.type==='attack'&&o.role==='main'&&doc.units.find(x=>x.id===o.from)?.sectorId===u.sectorId);a.role=hasMain?'support':'main';}break;}
   case 'axis': {subject();expect('to');eat('obj');const t=take('objective');a.target=resolveMeasure(t.value,doc,'obj',t.start).id;const via:string[]=[];if(eat('via')){do{eat('pl');const p=take('phase line');via.push(resolveMeasure(p.value,doc,'pl',p.start).id);}while(eat(','));}a.via=via;break;}
   case 'advancing':{const u=subject();expect('on');a.target=target(u);break;}
   case 'withdraw':{subject();if(eat('to')){const t=peek(),r=ringTarget();if(!r)throw new CommandError('Expected near, mid, far or beyond',t?.start??input.length);a.target=r;}break;}
   case 'bda': {subject();const t=take('strength or condition'),key=t.value.toLowerCase();if(/^\d+(?:\.\d+)?%$/.test(key))a.strength=Number(key.slice(0,-1));else if(key==='clear')a.strength=null;else{const conditions:Record<string,string>={fc:'fully-capable',dmg:'damaged',des:'destroyed',full:'full',ftc:'full',none:'none',destroyed:'destroyed',damaged:'damaged','fully-capable':'fully-capable'};a.condition=conditions[key];if(!a.condition)throw new CommandError('Expected 0–100%, clear, fc, dmg, des, full or none',t.start);}break;}
   case 'block':subject();if(eat('by'))a.note=quoted('reason');break;
   case 'unblock':case 'unpin':case 'reopen':case 'done':case 'detach':case 'key':subject();break;
   case 'find': {
    // /find ‹unit›, /find obj|ea|nai|pl ‹name› or /find sector ‹name›: a type word counts only with a name after it.
    const k=peek()?.quoted===false&&tokens[i+1]?peek().value.toLowerCase():'';
    if(['obj','ea','nai','pl'].includes(k)){take('type');const t=take('control measure');a.measure=resolveMeasure(t.value,doc,k as 'obj',t.start).id;}
    else if(k==='sector'){take('sector');const t=take('sector');a.sectorId=resolveSector(t.value,doc,t.start).id;}
    else subject();break;
   }
   case 'drop':subject();a.bypassed=eat('bypassed');break;
   case 'reinforce':subject();if(eat('with')||(peek()&&!peek().quoted)){const t=take('unit');a.with=resolveUnit(t.value,doc,t.start,selected?.sectorId).id;}break;
   case 'reduce':subject();if(peek())a.note=quoted('scope cut');break;
   case 'collapse':case 'expand':if(is('all')){take('all');a.all=true;}else subject();break;
   case 'attach':subject();expect('to');{const t=take('task force');a.parent=resolveUnit(t.value,doc,t.start,selected?.sectorId).id;}break;
   case 'link':subject();{const t=take('unit');a.target=resolveUnit(t.value,doc,t.start,selected?.sectorId).id;}if(eat('as'))a.kind=take('dependency or handoff').value.toLowerCase();break;
   case 'due':subject();a.dueAt=eat('none')?null:date();break;
   case 'note':subject();a.note=quoted('text');break;
   case 'rate':subject();a.rating=take('rating').value;break;
   case 'support':subject();{const t=take('supported unit');a.target=resolveUnit(t.value,doc,t.start).id;}break;
   case 'halt':subject();if(peek()){const t=take('order kind');const k=({advancing:'advance',moving:'move',withdrawing:'withdraw',retreat:'withdraw'} as Record<string,string>)[t.value.toLowerCase()]??t.value.toLowerCase();if(!['advance','move','attack','axis','link','support','withdraw'].includes(k))throw new CommandError('Expected advance, move, attack, axis, link, support or withdraw',t.start);a.kind=k;}break;
   case 'cp':subject();{const t=take('command post');const v=t.value.toLowerCase();if(!['main','tac','alt','rear','none'].includes(v))throw new CommandError('Expected main, tac, alt, rear or none',t.start);a.cp=v==='none'?null:v;}break;
   case 'sector': {
    const action=take('sector action').value.toLowerCase();a.action=action;
    if(action==='add')a.name=take('sector name').value;
    else if(action==='size'){const t=take('AO size');const v=t.value.toLowerCase();if(!(v in AO_SIZES))throw new CommandError('Expected small, medium, large or xl',t.start);a.size=v;}
    else {a.sectorId=sector();if(action==='rename'){eat('to');a.name=take('new sector name').value;}else if(action==='width')a.degrees=Number(take('degrees').value);else if(action==='remove'){if(eat('reassign'))a.reassign=sector();}else throw new CommandError('Expected add, rename, remove, width, or size',at);}
    break;
   }
   case 'rings': {
    const t=take('quarter, week, operation, until ‹date› or three boundaries');
    if(t.value.toLowerCase()==='until'){const d=date();a.scale=`until ${localDay(new Date(d),doc.settings.tz)}`;}
    else {const words=[t.value];while(peek()&&words.length<3)words.push(take('ring boundary').value);a.scale=words.join(' ');}
    try{a.scale=ringScaleText(parseRingScale(String(a.scale)))||'quarter';}catch(e){throw new CommandError((e as Error).message,t.start);}
    break;
   }
   case 'pl':case 'obj':case 'ea':case 'nai': {
    const actions=verb==='pl'?'add, date, rename, or remove':'add, move, join, leave, size, rename, or remove';
    const action=take(actions).value.toLowerCase();a.action=action;
    if(action==='remove'){const t=take('name');a.measure=resolveMeasure(t.value,doc,verb,t.start).id;}
    else if(action==='rename'){const t=take('name');a.measure=resolveMeasure(t.value,doc,verb,t.start).id;a.name=quoted('new name');}
    else if(action==='add'){a.name=take('name').value;if(verb==='pl')a.date=date();else{expect('in');a.sectorId=sector();if(peek())a.ring=ringWord(take('ring').value);}}
    else if((action==='join'||action==='leave')&&verb!=='pl'){
     const t=take('name');a.measure=resolveMeasure(t.value,doc,verb,t.start).id;
     const units:string[]=[];
     do{const u=take('unit');const id=resolveUnit(u.value,doc,u.start,selected?.sectorId).id;if(!units.includes(id))units.push(id);}while(peek());
     a.units=units;
    }
    else if(action==='size'&&verb!=='pl'){
     const t=take('name');a.measure=resolveMeasure(t.value,doc,verb,t.start).id;
     const z=take('size');const key=z.value.toLowerCase();
     if(!Object.hasOwn(AREA_SIZES,key))throw new CommandError('Expected small, medium, large or xl',z.start);
     a.size=key;
    }
    else if(action==='date'&&verb==='pl'){const t=take('name');a.measure=resolveMeasure(t.value,doc,'pl',t.start).id;a.date=date();}
    else if(action==='move'&&verb!=='pl'){
     const t=take('name');a.measure=resolveMeasure(t.value,doc,verb,t.start).id;
     if(eat('to'))a.sectorId=sector();
     const r=take('ring');const ring=ringWord(r.value);
     if(!['hq','near','mid','far'].includes(ring))throw new CommandError('Expected hq, near (close), mid (deep) or far (aoi)',r.start);
     if(ring==='near'&&peek()&&a.sectorId===undefined){const ref=take('unit');a.nearUnit=resolveUnit(ref.value,doc,ref.start,selected?.sectorId).id;}else a.ring=ring;
    }
    else throw new CommandError(`Expected ${actions}`,at);break;
   }
   case 'tasks': {
    const providers=context.providers??[];
    if(!providers.length)throw new CommandError('No task service is configured on this server',first.start+1);
    const t=take('bind, unbind, sync, status or field'),action=t.value.toLowerCase();a.action=action;
    const field=():SyncField=>{const f=take(FIELD_HELP.slice('Expected '.length)),name=f.value.toLowerCase();if(f.quoted||!(SYNC_FIELDS as readonly string[]).includes(name))throw new CommandError(FIELD_HELP,f.start);return name as SyncField;};
    if(action==='bind'){
     const named=!implied&&peek()&&!peek().quoted&&tokens[i+1]?providerNamed(peek().value,providers):undefined;if(named)take('task service');
     const provider=implied??named??(providers.length===1?providers[0]:undefined);
     if(!provider)throw new CommandError(`Name the task service: /tasks bind ‹${providers.map(p=>p.id).join('|')}› "‹project›"`,peek()?.start??input.length);
     a.provider=provider.id;a.name=take(`${provider.label} ${provider.rootNoun} name`).value;
     // `without identity,state` (spaces after the commas are fine): bound with those fields already off (D21).
     if(eat('without')){const off=[field()];while(eat(','))off.push(field());a.off=SYNC_FIELDS.filter(f=>off.includes(f));}
    }
    else if(action==='field'){a.field=field();const v=take('on or off'),on=v.value.toLowerCase();if(v.quoted||on!=='on'&&on!=='off')throw new CommandError('Expected on or off',v.start);a.on=on==='on';}
    else if(!['unbind','sync','status'].includes(action))throw new CommandError('Expected bind, unbind, sync, status or field',t.start);
    break;
   }
   case 'intent':a.text=quoted('intent');break;
   case 'view':a.view=take('view').value.toLowerCase();break;
   case 'sidc':subject();a.sidc=take('20-digit SIDC').value;break;
   case 'sitrep':a.copy=eat('copy');break;
   case 'help':if(peek()){const t=take('command'),typed=t.value.replace(/^\//,'').toLowerCase(),v=aliases[typed]??(!(VERBS as readonly string[]).includes(typed)&&providerNamed(typed,context.providers)?'tasks':typed);if(!(VERBS as readonly string[]).includes(v))throw new CommandError(`Unknown command: ${typed}`,t.start);a.verb=v;}break;
   case 'map':if(peek())a.name=take('map name').value;break;
   case 'turn':case 'undo':case 'redo':case 'export':case 'import':break;
  }
  if(peek())throw new CommandError(`Unexpected token: ${peek().value}`,peek().start);
  // Normalize moving sugar before execution, preserving the chosen default role.
  let canonical=verb;
  if(verb==='moving'&&doc.units.some(u=>u.id===a.target&&(u.affiliation==='hostile'||u.affiliation==='suspect')))canonical='attack';
  const cmd:Command={verb:canonical,args:a,raw:input};
  if(verb==='tasks'&&(a.action==='unbind'||a.action==='field')&&implied&&doc.settings.taskSync&&doc.settings.taskSync.provider!==implied.id)throw new CommandError(boundElsewhere(doc.settings.taskSync),at);
  if(verb==='tasks'&&(TASK_REQUESTS as readonly string[]).includes(String(a.action))){
   const bound=doc.settings.taskSync;
   // An alias names its service: on a map bound to another one it is a mistake, not a synonym of /tasks.
   if(implied&&bound&&bound.provider!==implied.id)throw new CommandError(boundElsewhere(bound),at);
   if(a.action==='bind'&&bound&&(bound.provider!==a.provider||bound.title.toLowerCase()!==String(a.name).toLowerCase()))throw new CommandError(boundElsewhere(bound),at);
   if(a.action!=='bind'&&!bound)throw new CommandError(NOT_BOUND,at);
   const label=(a.action==='bind'?providerNamed(String(a.provider),context.providers)?.label:bound?.label)??'';
   return {ok:true,cmd,preview:a.action==='bind'?`${label.toUpperCase()} BIND ${String(a.name).toUpperCase()}`:`${label.toUpperCase()} ${String(a.action).toUpperCase()}`};
  }
  const validation=apply(doc,cmd,now);
  if('error'in validation)throw new CommandError(validation.error,at);
  return {ok:true,cmd,preview:validation.log};
 }catch(error){return {ok:false,error:error instanceof Error?error.message:'Invalid command',at:error instanceof CommandError?error.at:at};}
}
