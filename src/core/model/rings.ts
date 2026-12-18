// Ring time scales (`/rings`): what the HQ, near, mid and far rings mean in time. Absent (`quarter`) is the
// long-range default: by calendar day, the rings end today, in 7 days, in 30 days and in 90 days. Every other scale
// runs on clock time: HQ holds what is overdue, and the near, mid and far rings end at three instants after now.
import { calendarDay, DEFAULT_TZ, localDay, parts, zonedTime } from './time';
/** Named scales. `quarter` is the default and is stored as no setting. */
export const RING_PRESETS={quarter:'',week:'1d 2d 7d',operation:'1d 2d 3d'} as const;
export type RingPreset=keyof typeof RING_PRESETS;
/** One custom boundary: `‹N›h` (N hours from now), `‹N›d` (through the end of the Nth calendar day, today = 1d)
 *  or `‹N›w` (7N days). */
const BOUND=/^(\d+(?:\.\d+)?)([hdw])$/;
const HOUR=3600000,DAY=86400000;
export type RingSpec={kind:'calendar'}|{kind:'bounds';bounds:[string,string,string]}|{kind:'until';date:string};
/** Parse a stored or typed scale: a preset name, three boundaries, or `until YYYY-MM-DD`. Throws with a user-facing message. */
export function parseRingScale(text:string|undefined):RingSpec {
  const words=(text??'').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if(!words.length||words.length===1&&(words[0]==='quarter'||words[0]==='default'))return {kind:'calendar'};
  if(words.length===1&&(words[0]==='week'||words[0]==='operation'))return parseRingScale(RING_PRESETS[words[0]]);
  if(words[0]==='until'){
    if(words.length!==2||!/^\d{4}-\d{2}-\d{2}$/.test(words[1])||!Number.isFinite(Date.parse(words[1]+'T00:00:00Z'))||new Date(words[1]+'T00:00:00Z').toISOString().slice(0,10)!==words[1])throw new Error('Expected until YYYY-MM-DD');
    return {kind:'until',date:words[1]};
  }
  if(words.length!==3)throw new Error('Expected quarter, week, operation, until ‹date›, or three boundaries such as 1d 2d 3d');
  const hours=words.map(w=>{const m=BOUND.exec(w);if(!m||Number(m[1])<=0)throw new Error(`Invalid ring boundary: ${w} (use hours, days or weeks, such as 12h, 2d or 1w)`);return Number(m[1])*(m[2]==='h'?1:m[2]==='d'?24:168);});
  if(!(hours[0]<hours[1]&&hours[1]<hours[2]))throw new Error('Ring boundaries must increase outward: near, mid, far');
  if(hours[2]>24*366)throw new Error('The far ring must end within a year');
  return {kind:'bounds',bounds:words as [string,string,string]};
}
/** The canonical text a scale is stored as (`settings.rings`); '' for the default. */
export function ringScaleText(spec:RingSpec):string {
  if(spec.kind==='calendar')return '';
  if(spec.kind==='until')return `until ${spec.date}`;
  const text=spec.bounds.join(' ');
  return (Object.keys(RING_PRESETS) as RingPreset[]).find(k=>RING_PRESETS[k]===text)??text;
}
/** The preset a stored scale is, or 'custom'. */
export function ringScaleName(rings:string|undefined):RingPreset|'custom'|'until' {
  const text=ringScaleText(safeSpec(rings));
  if(!text)return 'quarter';
  if(text.startsWith('until '))return 'until';
  return text in RING_PRESETS?text as RingPreset:'custom';
}
function safeSpec(rings:string|undefined):RingSpec {try {return parseRingScale(rings);}catch{return {kind:'calendar'};}}
/** The end of the local day `offset` days after now's (as an instant). */
function endOfDay(now:Date,offset:number,tz:string):number {return zonedTime(new Date(calendarDay(now,tz)+(offset+1)*DAY),tz).getTime();}
function boundInstant(bound:string,now:Date,tz:string):number {
  const m=BOUND.exec(bound)!,n=Number(m[1]);
  if(m[2]==='h')return now.getTime()+n*HOUR;
  return endOfDay(now,Math.ceil(n*(m[2]==='w'?7:1))-1,tz);
}
/** Clock-time scales: the instants the near, mid and far rings end at, now first. Undefined for the calendar default. */
export function ringInstants(rings:string|undefined,now:Date,tz=DEFAULT_TZ):[number,number,number,number]|undefined {
  const spec=safeSpec(rings),t0=now.getTime();
  if(spec.kind==='calendar')return;
  let t:number[];
  if(spec.kind==='until'){const end=zonedTime(new Date(Date.parse(spec.date+'T00:00:00Z')+DAY),tz).getTime(),span=Math.max(3*HOUR,end-t0);t=[t0+span/3,t0+2*span/3,t0+span];}
  else t=spec.bounds.map(b=>boundInstant(b,now,tz));
  // Each ring keeps some width even when two boundaries land close together (`12h 1d` late in the day).
  for(let i=0;i<3;i++)t[i]=Math.max(t[i],(i?t[i-1]:t0)+HOUR);
  return [t0,t[0],t[1],t[2]];
}
/** A due date's instant: a bare YYYY-MM-DD is due at 1700 local, as a typed date is. */
export function dueInstant(due:string|Date,tz=DEFAULT_TZ):number {
  if(typeof due==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(due))return zonedTime(new Date(Date.parse(due+'T17:00:00Z')),tz).getTime();
  return new Date(due).getTime();
}
/** Radius on a clock-time scale. HQ (0.25–1) holds what is overdue; each ring runs linearly between its boundaries. */
export function clockRadius(due:string|Date|undefined,now:Date,tz:string,t:[number,number,number,number]):number {
  if(due===undefined)return 3.5;
  const at=dueInstant(due,tz);
  if(!Number.isFinite(at)||!Number.isFinite(now.getTime()))throw new Error('Invalid date');
  if(at<=t[0])return Math.max(0.25,0.75+0.5*(at-t[0])/(t[1]-t[0]));
  for(let i=1;i<4;i++)if(at<=t[i])return i+(at-t[i-1])/(t[i]-t[i-1]);
  return 4+Math.min(0.45,(at-t[3])/(t[3]-t[0]));
}
/** A ring line: the boundary drawn at radius 1 (HQ), 2, 3 and 4 (the map edge), its name and the instant it marks. */
export interface RingLine {name:string;at:Date;/** Show the date only (a day boundary), or the time too. */ dayOnly:boolean;}
const CALENDAR:[string,number][]=[['TODAY',0],['WEEK',7],['MONTH',30],['QUARTER',90]];
/** The four ring lines of a scale, HQ outward. Calendar lines fall at local noon of their day. */
export function ringLines(rings:string|undefined,now:Date,tz=DEFAULT_TZ):RingLine[] {
  const t=ringInstants(rings,now,tz);
  if(!t)return CALENDAR.map(([name,days])=>({name,at:zonedTime(new Date(calendarDay(now,tz)+days*DAY+12*HOUR),tz),dayOnly:true}));
  const spec=safeSpec(rings);
  const names=spec.kind==='until'?['ONE THIRD','TWO THIRDS','END']:(spec as {bounds:string[]}).bounds.map(b=>{
    const m=BOUND.exec(b)!,n=Number(m[1]);
    return m[2]==='h'?`+${n}H`:m[2]==='w'?(n===1?'WEEK':`${n} WEEKS`):n===1?'TODAY':n===2?'TOMORROW':`DAY ${n}`;
  });
  const day=(i:number)=>spec.kind==='bounds'&&/d$|w$/.test(spec.bounds[i]);
  return [{name:'NOW',at:new Date(t[0]),dayOnly:false},...names.map((name,i)=>({name,at:new Date(day(i)?t[i+1]-1:t[i+1]),dayOnly:day(i)}))];
}
/** Plain words for what a ring holds on this scale, for the sidebar and the legend. */
export function ringHorizons(rings:string|undefined,now:Date,tz=DEFAULT_TZ):Record<'hq'|'near'|'mid'|'far'|'beyond',string> {
  if(!ringInstants(rings,now,tz))return {hq:'today / overdue',near:'≤ 7 days',mid:'8–30 days',far:'31–90 days',beyond:'> 90 days'};
  const l=ringLines(rings,now,tz),when=(x:RingLine)=>{const p=parts(x.at,tz);return x.dayOnly?`end of ${localDay(x.at,tz)}`:`${p.year}-${p.month}-${p.day} ${p.hour}${p.minute}`;};
  return {hq:'overdue',near:`until ${when(l[1])}`,mid:`until ${when(l[2])}`,far:`until ${when(l[3])}`,beyond:`after ${when(l[3])}`};
}
