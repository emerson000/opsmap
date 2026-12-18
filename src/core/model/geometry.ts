import { calendarDay, DEFAULT_TZ } from './time';
import { clockRadius, ringInstants } from './rings';
import type { Doc, Order, Ring, Sector, Unit } from './types';
export type Polar = {r:number;theta:number};
export type XY = {x:number;y:number};
export const RING_R = {hq:[0,1],near:[1,2],mid:[2,3],far:[3,4],beyond:[4,4.45]} as const;
/** Rings from HQ outward. An order may target a ring as `ring:<ring>`: that ring in the unit's own sector, at its bearing. */
export const RING_ORDER=['hq','near','mid','far','beyond'] as const satisfies readonly Ring[];
/** The ring an order targets (`ring:far` → `far`), if it targets one. */
export function orderRing(to:string):Ring|undefined {const r=to.startsWith('ring:')?to.slice(5):'';return r!=='hq'&&(RING_ORDER as readonly string[]).includes(r)?r as Ring:undefined;}
export const ringIndex=(r:Ring):number=>RING_ORDER.indexOf(r);
/** A ring as order text names it: `FAR RING`, or `MAP EDGE` for beyond. */
export const ringName=(r:Ring):string=>r==='beyond'?'MAP EDGE':`${r.toUpperCase()} RING`;
/** The radius a ring target's arrow ends at: the middle of its band, or just past the outer ring for beyond. */
export const ringTargetRadius=(r:Ring):number=>r==='beyond'?4.25:(RING_R[r][0]+RING_R[r][1])/2;
/** A ring-target order whose unit has got there: a withdrawal at or past its ring, a move or advance at or inside it. */
export function ringOrderReached(o:Order,u:Unit):boolean {
  const target=orderRing(o.to);if(!target)return false;
  const at=ringIndex(ringForRadius(u.pos.r)),to=ringIndex(target);
  return o.type==='withdraw'?at>=to:at<=to;
}
export const normalizeDeg = (theta:number):number => ((theta%360)+360)%360;
// Polar angles increase clockwise from the positive x axis, matching SVG coordinates.
export function polarToXY(pos:Polar):XY;
export function polarToXY(r:number,theta:number):XY;
export function polarToXY(pos:Polar|number,theta?:number):XY {
  const p=typeof pos==='number'?{r:pos,theta:theta??0}:pos;
  return {x:p.r*Math.cos(p.theta*Math.PI/180),y:p.r*Math.sin(p.theta*Math.PI/180)};
}
export function xyToPolar(pos:XY):Polar;
export function xyToPolar(x:number,y:number):Polar;
export function xyToPolar(pos:XY|number,y?:number):Polar {
  const p=typeof pos==='number'?{x:pos,y:y??0}:pos;
  return {r:Math.hypot(p.x,p.y),theta:normalizeDeg(Math.atan2(p.y,p.x)*180/Math.PI)};
}
function daysUntil(due:string|Date,now:Date,tz:string):number {
 const day=typeof due==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(due)?Date.parse(due+'T00:00:00Z'):calendarDay(new Date(due),tz);
 if(!Number.isFinite(day)||!Number.isFinite(now.getTime()))throw new Error('Invalid date');
 return (day-calendarDay(now,tz))/86400000;
}
/** The ring a due date falls in on the map's ring scale (`rings`: `settings.rings`; absent = the quarter default). */
export function ringForDate(due:string|Date|undefined,now:Date=new Date(),tz=DEFAULT_TZ,rings?:string):Ring {
  if(ringInstants(rings,now,tz))return ringForRadius(radiusForDate(due,now,tz,rings));
  if(!due) return 'far';
  const d=daysUntil(due,now,tz);
  return d<=0?'hq':d<=7?'near':d<=30?'mid':d<=90?'far':'beyond';
}
/** Distance from HQ for a due date on the map's ring scale (`rings`: `settings.rings`; absent = the quarter default). */
export function radiusForDate(due:string|Date|undefined,now:Date=new Date(),tz=DEFAULT_TZ,rings?:string):number {
  const t=ringInstants(rings,now,tz);
  if(t)return clockRadius(due,now,tz,t);
  if(!due) return 3.5;
  const d=daysUntil(due,now,tz);
  if(d<=0) return Math.max(0.25,0.75+d*0.025);
  if(d<=7) return 1+d/7;
  if(d<=30) return 2+(d-7)/23;
  if(d<=90) return 3+(d-30)/60;
  return 4+Math.min(0.45,(d-90)/90);
}
export function sectorAt(theta:number,sectors:readonly Sector[]):Sector|undefined {
  return sectors.find(s=>s.widthDeg>0 && normalizeDeg(theta-s.startDeg)<s.widthDeg);
}
const angularDistance=(a:number,b:number)=>Math.abs(((a-b+540)%360)-180);
export function snap(pos:Polar,sectors:readonly Sector[]):Polar & {sectorId:string} {
  if(!Number.isFinite(pos.r)||!Number.isFinite(pos.theta)) throw new Error('Position must be finite');
  const valid=sectors.filter(s=>s.widthDeg>0 && Number.isFinite(s.startDeg) && Number.isFinite(s.widthDeg));
  if(!valid.length) throw new Error('No valid sector');
  let theta=normalizeDeg(pos.theta);
  let sector=sectorAt(theta,valid);
  if(!sector) {
    const edges=valid.flatMap(s=>[s.startDeg+0.001,s.startDeg+s.widthDeg-0.001].map(t=>({sector:s,theta:normalizeDeg(t)})));
    edges.sort((a,b)=>angularDistance(a.theta,theta)-angularDistance(b.theta,theta));
    sector=edges[0].sector;theta=edges[0].theta;
  }
  return {r:Math.max(0.15,Math.min(RING_R.beyond[1],pos.r)),theta,sectorId:sector.id};
}
/** Ring boundaries match the map: a phase line belongs to the inner band. */
export function ringForRadius(r:number):Ring {return r<=1?'hq':r<=2?'near':r<=3?'mid':r<=4?'far':'beyond';}

/** How much closer a crowded band packs: when a band cannot give a unit full spacing, its units may sit this much
 *  closer, and the map draws every symbol in that band this much smaller (`denseBands`). Only past that is a band full. */
export const DENSE=1.6;
/** Resolve one footprint, preserving its sector and time band: the free spot nearest the requested one (a fine grid
 * of radii and bearings, ordered by distance), so a drop lands where it was let go when there is room nearby.
 * HQ penetrators use the outer perimeter arc. A band with no room at full spacing packs at dense spacing.
 * The maximum-clearance fallback keeps an overfull wedge usable without changing its time meaning.
 */
export function resolvePlacement(doc:Doc,sectorId:string,requested:Polar,ignoreId?:string):Polar {
  return placement(doc,sectorId,requested,ignoreId).pos;
}
/** Whether a unit at `pos` keeps the full spacing from its neighbors (false: its band is crowded at this AO size). */
export function placementFits(doc:Doc,sectorId:string,pos:Polar,ignoreId?:string):boolean {
  return placement(doc,sectorId,pos,ignoreId,false).room==='full';
}
/** The room a unit at `pos` has: full spacing, dense spacing (its band is crowded and draws smaller), or none (full). */
export function placementRoom(doc:Doc,sectorId:string,pos:Polar,ignoreId?:string):'full'|'dense'|'none' {
  return placement(doc,sectorId,pos,ignoreId,false).room;
}
type Room='full'|'dense'|'none';
function placement(doc:Doc,sectorId:string,requested:Polar,ignoreId?:string,search=true):{pos:Polar;room:Room} {
  const sector=doc.sectors.find(s=>s.id===sectorId);
  if(!sector) throw new Error(`Unknown sector: ${sectorId}`);
  // Bigger AO: symbols draw smaller against the rings, so every clearance shrinks by the same factor.
  const k=aoScale(doc),footprint=0.74/k;
  const ring=ringForRadius(requested.r),[lo,hi]=RING_R[ring];
  const hqMin=Math.max(0.4,0.62/k),hqGap=0.29/k;
  const min=ring==='hq'?hqMin:lo+0.025,max=hi-0.025;
  const radius=ring==='hq'&&requested.r<min?max:Math.max(min,Math.min(max,requested.r));
  const offset=Math.max(2,Math.min(6,sector.widthDeg/12));
  const start=sector.startDeg+offset,end=sector.startDeg+sector.widthDeg-offset;
  const center=sector.startDeg+sector.widthDeg/2;
  const wanted=sector.startDeg+normalizeDeg(requested.theta-sector.startDeg);
  // Inside the sector, a bearing in its edge margin clamps to the margin; it does not jump to the center.
  const preferred=ring==='hq'&&requested.r<min?start:wanted<=sector.startDeg+sector.widthDeg?Math.min(end,Math.max(start,wanted)):center;
  const occupied=doc.units.filter(u=>u.id!==ignoreId&&u.lifecycle!=='dropped').map(u=>({...polarToXY(u.pos),r:u.pos.r,band:u.sectorId===sectorId&&ringForRadius(u.pos.r)===ring}));
  const hqs=doc.sectors.map(s=>polarToXY(1,s.startDeg+s.widthDeg/2));
  const gap=ring==='hq'?Math.min(footprint,0.43/k):footprint;
  /** Clearance at full spacing (dense: false) or dense spacing, where the band's own units sit DENSE times closer
   *  and a unit in another band keeps half the difference (its symbol is full size). */
  const clearance=(p:Polar,dense:boolean)=>{
    const xy=polarToXY(p),f=dense?(o:{band:boolean})=>o.band?1/DENSE:(1+1/DENSE)/2:()=>1;
    return Math.min(p.r/hqMin,...occupied.map(o=>Math.hypot(xy.x-o.x,xy.y-o.y)/((ring==='hq'&&o.r>1?footprint:gap)*f(o))),...hqs.map(o=>Math.hypot(xy.x-o.x,xy.y-o.y)/(hqGap*(dense?1/DENSE:1))));
  };
  const target={r:radius,theta:normalizeDeg(preferred)};
  if(clearance(target,false)>=1)return {pos:target,room:'full'};
  if(!search)return {pos:target,room:clearance(target,true)>=1?'dense':'none'};
  // Candidates every 0.025 ring radially and about 0.025 ring of arc, nearest the target first.
  const txy=polarToXY(target),step=0.025,candidates:{p:Polar;d:number}[]=[];
  const radii=[radius];for(let r=radius-step;r>=min;r-=step)radii.push(r);for(let r=radius+step;r<=max;r+=step)radii.push(r);
  for(const r of radii){
    const da=Math.max(0.25,step/Math.max(r,0.1)*180/Math.PI),angles=[preferred,start,end];
    for(let a=preferred-da;a>=start;a-=da)angles.push(a);
    for(let a=preferred+da;a<=end;a+=da)angles.push(a);
    for(const theta of angles){const p={r,theta:normalizeDeg(theta)},xy=polarToXY(p);candidates.push({p,d:Math.hypot(xy.x-txy.x,xy.y-txy.y)});}
  }
  candidates.sort((a,b)=>a.d-b.d);
  for(const {p} of candidates)if(clearance(p,false)>=1)return {pos:p,room:'full'};
  let best=target,score=-Infinity;
  for(const {p} of candidates){
    const value=clearance(p,true);
    if(value>=1)return {pos:p,room:'dense'};
    if(value>score){score=value;best=p;}
  }
  return {pos:best,room:'none'};
}
/** Place unit `u` (in doc.units or about to be) near `requested`. When its band has no room at full spacing, the
 *  band is packed again at dense spacing (`packBand`). Returns the room the band gave it. */
export function placeUnit(doc:Doc,u:Unit,requested:Polar):Room {
  const {pos,room}=placement(doc,u.sectorId,requested,u.id);
  u.pos=pos;
  if(room==='full')return room;
  return packBand(doc,u.sectorId,ringForRadius(pos.r))?'dense':'none';
}
/** Pack every band that cannot give its units full spacing (after a change of AO size, for example). */
export function packCrowdedBands(doc:Doc):void {
  const bands=new Set<string>();
  for(const u of doc.units)if(u.lifecycle!=='dropped'&&!placementFits(doc,u.sectorId,u.pos,u.id))bands.add(`${u.sectorId}\u0000${ringForRadius(u.pos.r)}`);
  for(const key of bands){const [sectorId,ring]=key.split('\u0000');packBand(doc,sectorId,ring as Ring);}
}
/** Lay one sector's ring out again at dense spacing: rows from the inside out, the earliest due in the innermost row,
 *  each row in bearing order and spread across the sector. Units in other bands stay where they are.
 *  Returns false when some unit still has no room (the band is full). */
export function packBand(doc:Doc,sectorId:string,ring:Ring):boolean {
  const sector=doc.sectors.find(s=>s.id===sectorId);if(!sector||ring==='beyond')return true;
  const band=doc.units.filter(u=>u.sectorId===sectorId&&u.lifecycle!=='dropped'&&ringForRadius(u.pos.r)===ring);
  if(band.length<2)return true;
  const k=aoScale(doc),footprint=0.74/k,[lo,hi]=RING_R[ring];
  const hqMin=Math.max(0.4,0.62/k),hqGap=0.29/k/DENSE;
  const min=ring==='hq'?hqMin:lo+0.025,max=hi-0.025,gap=(ring==='hq'?Math.min(footprint,0.43/k):footprint)/DENSE;
  // Packed rows run closer to the sector edges than a single placement does; units across the edge still keep clear.
  const offset=Math.max(1.5,Math.min(3,sector.widthDeg/24)),start=sector.startDeg+offset,end=sector.startDeg+sector.widthDeg-offset;
  const ids=new Set(band.map(u=>u.id));
  const others=doc.units.filter(u=>!ids.has(u.id)&&u.lifecycle!=='dropped').map(u=>({...polarToXY(u.pos),r:u.pos.r}));
  const hqs=doc.sectors.map(s=>polarToXY(1,s.startDeg+s.widthDeg/2));
  const placed:XY[]=[];
  const clear=(p:Polar)=>{const xy=polarToXY(p);
    return placed.every(o=>Math.hypot(xy.x-o.x,xy.y-o.y)>=gap)
      &&others.every(o=>Math.hypot(xy.x-o.x,xy.y-o.y)>=(ring==='hq'&&o.r>1?footprint:gap*DENSE)*(1+1/DENSE)/2)
      &&hqs.every(o=>Math.hypot(xy.x-o.x,xy.y-o.y)>=hqGap);};
  const rows=Math.max(1,Math.floor((max-min)/(gap*0.87))+1);
  const radii=rows===1?[(min+max)/2]:Array.from({length:rows},(_,j)=>min+(max-min)*j/(rows-1));
  const queue=[...band].sort((a,b)=>a.pos.r-b.pos.r||normalizeDeg(a.pos.theta-sector.startDeg)-normalizeDeg(b.pos.theta-sector.startDeg));
  for(const r of radii){
    if(!queue.length)break;
    // The most this row holds: sweep from the start edge, taking every spot clear of what is placed so far.
    const fine=Math.max(0.1,0.01/r*180/Math.PI),slots:Polar[]=[],taken:XY[]=[];
    for(let a=start;a<=end+1e-9;a+=fine){const p={r,theta:normalizeDeg(a)},xy=polarToXY(p);if(taken.every(o=>Math.hypot(xy.x-o.x,xy.y-o.y)>=gap)&&clear(p)){slots.push(p);taken.push(xy);}}
    if(!slots.length)continue;
    const n=Math.min(queue.length,slots.length),row=queue.splice(0,n).sort((a,b)=>normalizeDeg(a.pos.theta-sector.startDeg)-normalizeDeg(b.pos.theta-sector.startDeg));
    // Fewer units than spots: spread them across the row.
    row.forEach((u,i)=>{const p=slots[n===slots.length?i:Math.round(i*(slots.length-1)/Math.max(1,n-1)+(n===1?(slots.length-1)/2:0))];u.pos={r:p.r,theta:p.theta};placed.push(polarToXY(p));});
  }
  // No room left anywhere in the band: the rest take the most open spots, and the band reports full.
  for(const u of queue)u.pos=resolvePlacement(doc,sectorId,{r:(min+max)/2,theta:u.pos.theta},u.id);
  return queue.length===0;
}
/** Units in bands (one sector's ring) packed at dense spacing: two of the band's units are closer than full spacing.
 *  The map draws every symbol in such a band DENSE times smaller, so they do not overlap. */
export function denseBands(doc:Pick<Doc,'units'|'settings'>,include:(u:Unit)=>boolean=()=>true):Set<string> {
  const k=aoScale(doc),out=new Set<string>(),groups=new Map<string,Unit[]>();
  for(const u of doc.units){if(u.lifecycle==='dropped'||!include(u))continue;const key=`${u.sectorId}:${ringForRadius(u.pos.r)}`;groups.set(key,[...groups.get(key)??[],u]);}
  for(const [key,units] of groups){
    const gap=(key.endsWith(':hq')?0.43:0.74)/k-1e-6,pts=units.map(u=>polarToXY(u.pos));
    const close=pts.some((p,i)=>pts.some((q,j)=>j>i&&Math.hypot(p.x-q.x,p.y-q.y)<gap));
    if(close)for(const u of units)out.add(u.id);
  }
  return out;
}
export function freeSpot(doc:Doc,sectorId:string,ring:Ring):Polar {
  const sector=doc.sectors.find(s=>s.id===sectorId);
  if(!sector)throw new Error(`Unknown sector: ${sectorId}`);
  const [,hi]=RING_R[ring];
  return resolvePlacement(doc,sectorId,{r:hi-0.05,theta:sector.startDeg+Math.min(6,sector.widthDeg/12)});
}

/** AO sizes for `/ao size`: how much room the rings give each symbol. Medium (1) is the default;
 *  large and xl draw symbols smaller against the rings and pack them closer, small does the reverse. */
export const AO_SIZES={small:0.8,medium:1,large:1.35,xl:1.75} as const;
export type AoSize=keyof typeof AO_SIZES;
export const aoScale=(doc:{settings?:{aoSize?:number}}):number=>doc.settings?.aoSize??1;
/** The preset closest to a scale. */
export function aoSizeName(scale:number|undefined):AoSize {
  const value=scale??1;let best:AoSize='medium';
  for(const key of Object.keys(AO_SIZES) as AoSize[])if(Math.abs(AO_SIZES[key]-value)<Math.abs(AO_SIZES[best]-value))best=key;
  return best;
}

/** Area sizes for `/obj|/ea|/nai size`: the minimum radius in map units. Medium is the default. */
export const AREA_SIZES={small:0.25,medium:0.35,large:0.5,xl:0.7} as const;
export type AreaSize=keyof typeof AREA_SIZES;
export const DEFAULT_AREA_SIZE=AREA_SIZES.medium;
/** Room around a member's center, so the outline encloses its symbol (the renderer widens it when zoomed out). */
export const AREA_MARGIN=0.4;
/** The size preset closest to a radius. */
export function areaSizeName(size:number|undefined):AreaSize {
  const value=size??DEFAULT_AREA_SIZE;
  let best:AreaSize='medium';
  for(const key of Object.keys(AREA_SIZES) as AreaSize[])if(Math.abs(AREA_SIZES[key]-value)<Math.abs(AREA_SIZES[best]-value))best=key;
  return best;
}
/** The units an area holds, in order. `include` filters (e.g. to visible units); dropped units never count. */
export function areaMembers(doc:Pick<Doc,'units'>,m:{members?:string[]},include?:(u:Doc['units'][number])=>boolean) {
  const byId=new Map(doc.units.map(u=>[u.id,u]));
  return (m.members??[]).map(id=>byId.get(id)).filter((u):u is Doc['units'][number]=>Boolean(u&&u.lifecycle!=='dropped'&&(!include||include(u))));
}
/** Drawn center and radius of an area in map units: centered on its members and enclosing them with a margin,
 *  never smaller than its size; without members, its own position and size. */
export function areaShape(doc:Pick<Doc,'units'|'sectors'>,m:Pick<import('./types').ControlMeasure,'pos'|'size'|'members'|'sectorId'>,include?:(u:Doc['units'][number])=>boolean,margin=AREA_MARGIN):{center:XY;radius:number;members:number} {
  const size=m.size??DEFAULT_AREA_SIZE;
  const sector=doc.sectors.find(s=>s.id===m.sectorId);
  const own=polarToXY(m.pos??{r:2.5,theta:sector?sector.startDeg+sector.widthDeg/2:0});
  const members=areaMembers(doc,m,include).map(u=>polarToXY(u.pos));
  if(!members.length)return {center:own,radius:size,members:0};
  const center={x:members.reduce((n,p)=>n+p.x,0)/members.length,y:members.reduce((n,p)=>n+p.y,0)/members.length};
  const reach=Math.max(...members.map(p=>Math.hypot(p.x-center.x,p.y-center.y)));
  return {center,radius:Math.max(size,reach+Math.max(AREA_MARGIN,margin)),members:members.length};
}
