import { describe, expect, it } from 'vitest';
import { apply, type ApplyResult } from '../../src/core/commands/apply';
import { parse } from '../../src/core/commands/grammar';
import { suggest } from '../../src/core/commands/suggest';
import { sitrepText } from '../../src/core/commands/sitrep';
import { advanceDay } from '../../src/core/commands/turn';
import { emptyDoc } from '../../src/core/model/seed';
import { exportJson, importJson } from '../../src/core/model/json';
import { radiusForDate, ringForDate, ringForRadius } from '../../src/core/model/geometry';
import { parseRingScale, ringHorizons, ringLines, ringScaleText } from '../../src/core/model/rings';
import { buildScene } from '../../src/lib/map/scene';
import type { Doc } from '../../src/core/model/types';

const TZ = 'America/New_York';
// Friday 18 December 2026, 1500 local: a short weekend operation runs to Sunday 20 December.
const now = new Date('2026-12-18T20:00:00Z');
const ok = (r: ApplyResult) => { if ('error' in r) throw new Error(r.error); return r; };
const exec = (doc: Doc, text: string, at = now) => { const p = parse(text, doc, { now: at }); if (!p.ok) throw new Error(p.error); return ok(apply(doc, p.cmd, at)); };
const run = (doc: Doc, text: string, at = now) => exec(doc, text, at).doc;
const unit = (doc: Doc, d: string) => doc.units.find(u => u.designation === d)!;
const ring = (doc: Doc, d: string) => ringForRadius(unit(doc, d).pos.r);
/** A holiday trip: one task overdue, one due today, one tomorrow, one on the last day, one next week. */
const trip = (doc: Doc = emptyDoc(TZ)) => ['"Book taxi" due 2026-12-17 as LATE', '"Pack bags" due today as PACK', '"Buy gifts" due tmw as GIFTS', '"Drive home" due sun as HOME', '"Return rental" due 2026-12-24 as RENTAL']
  .reduce((d, t) => run(d, `/new hostile ${t}`), doc);

describe('/rings: the default scale', () => {
  it('keeps the long-range calendar rings when no scale is set', () => {
    const tz = 'UTC', at = new Date('2026-11-09T17:00:00Z');
    expect(radiusForDate('2026-11-16', at, tz)).toBe(2);
    expect(radiusForDate('2026-11-16', at, tz, undefined)).toBe(radiusForDate('2026-11-16', at, tz));
    expect([0, 7, 30, 90, 91].map(d => ringForDate(new Date(at.getTime() + d * 86400000), at, tz))).toEqual(['hq', 'near', 'mid', 'far', 'beyond']);
    expect(ringLines(undefined, at, tz).map(l => l.name)).toEqual(['TODAY', 'WEEK', 'MONTH', 'QUARTER']);
    expect(ringHorizons(undefined, at, tz).near).toBe('≤ 7 days');
    const doc = trip();
    expect(doc.settings).not.toHaveProperty('rings');
    expect(['LATE', 'PACK', 'GIFTS', 'HOME', 'RENTAL'].map(d => ring(doc, d))).toEqual(['hq', 'hq', 'near', 'near', 'near']);
  });
});

describe('/rings: short operations', () => {
  it('parses presets, boundaries and until, and stores the canonical text', () => {
    const doc = emptyDoc(TZ);
    expect(parse('/rings operation', doc, { now })).toMatchObject({ ok: true, cmd: { verb: 'rings', args: { scale: 'operation' } }, preview: 'RINGS OPERATION (1D 2D 3D)' });
    expect(parse('/rings 1d 2d 3d', doc, { now })).toMatchObject({ ok: true, cmd: { args: { scale: 'operation' } } });
    expect(parse('/scale Week', doc, { now })).toMatchObject({ ok: true, cmd: { verb: 'rings', args: { scale: 'week' } } });
    expect(parse('/rings 12h 1D 2w', doc, { now })).toMatchObject({ ok: true, cmd: { args: { scale: '12h 1d 2w' } }, preview: 'RINGS 12H 1D 2W' });
    expect(parse('/rings until sun', doc, { now })).toMatchObject({ ok: true, cmd: { args: { scale: 'until 2026-12-20' } } });
    expect(parse('/rings quarter', doc, { now })).toMatchObject({ ok: false, error: 'Rings are already QUARTER' });
    expect(parse('/rings 3d 2d 1d', doc, { now })).toMatchObject({ ok: false, error: 'Ring boundaries must increase outward: near, mid, far' });
    expect(parse('/rings 1d 2d', doc, { now })).toMatchObject({ ok: false, error: 'Expected quarter, week, operation, until ‹date›, or three boundaries such as 1d 2d 3d' });
    expect(parse('/rings 1d 2x 3d', doc, { now })).toMatchObject({ ok: false });
    expect(parse('/rings 1d 2d 3d 4d', doc, { now })).toMatchObject({ ok: false, error: 'Unexpected token: 4d' });
    expect(parse('/rings until someday', doc, { now })).toMatchObject({ ok: false, error: 'Invalid date: someday' });
    expect(suggest('/rings ', 7, doc).items.map(i => i.insert)).toEqual(['quarter', 'week', 'operation', 'until']);
    expect(suggest('/rings until ', 13, doc).items.map(i => i.insert)).toContain('sun');
    expect(ringScaleText(parseRingScale('1D 2D 7D'))).toBe('week');
  });

  it('places due dates across the rings of the operation, by clock time', () => {
    const doc = run(trip(), '/rings operation');
    expect(doc.settings.rings).toBe('operation');
    // Overdue in HQ; due today (1700) in near; tomorrow in mid; Sunday in far; next week past the edge.
    expect(['LATE', 'PACK', 'GIFTS', 'HOME', 'RENTAL'].map(d => ring(doc, d))).toEqual(['hq', 'near', 'mid', 'far', 'beyond']);
    expect(ringLines(doc.settings.rings, now, TZ).map(l => l.name)).toEqual(['NOW', 'TODAY', 'TOMORROW', 'DAY 3']);
    expect(ringForDate('2026-12-19', now, TZ, 'operation')).toBe('mid');
    // A new capture and /due follow the scale.
    expect(ring(run(doc, '/new "Fuel up" due tmw as FUEL'), 'FUEL')).toBe('mid');
    expect(ring(run(doc, '/due RENTAL sun'), 'RENTAL')).toBe('far');
  });

  it('logs the change, moves dated units that are not pinned, and goes back to the default', () => {
    let doc = run(trip(), '/move GIFTS far');
    const r = exec(doc, '/rings operation');
    expect(r.log).toBe('RINGS OPERATION (1D 2D 3D) — 4 UNITS PLACED BY DUE DATE');
    expect(ring(r.doc, 'GIFTS')).toBe('far');
    expect(r.doc.units.every(u => u.updatedAt === unit(doc, u.designation).updatedAt)).toBe(true);
    doc = run(r.doc, '/rings quarter');
    expect(doc.settings).not.toHaveProperty('rings');
    expect(ring(doc, 'PACK')).toBe('hq');
    expect(exec(doc, '/rings week').log).toContain('RINGS WEEK (1D 2D 7D)');
  });

  it('splits the time to an end date evenly with until', () => {
    const doc = run(trip(), '/rings until 2026-12-20');
    expect(doc.settings.rings).toBe('until 2026-12-20');
    const lines = ringLines(doc.settings.rings, now, TZ);
    expect(lines.map(l => l.name)).toEqual(['NOW', 'ONE THIRD', 'TWO THIRDS', 'END']);
    const span = lines[3].at.getTime() - now.getTime();
    expect(lines[3].at.toISOString()).toBe('2026-12-21T05:00:00.000Z');
    expect(lines[1].at.getTime() - now.getTime()).toBeCloseTo(span / 3, -3);
    expect(['LATE', 'PACK', 'HOME', 'RENTAL'].map(d => ring(doc, d))).toEqual(['hq', 'near', 'far', 'beyond']);
  });

  it('accepts hours, and keeps each ring some width when boundaries meet', () => {
    const doc = run(trip(), '/rings 2h 1d 1w');
    expect(ring(doc, 'PACK')).toBe('near');
    expect(ring(doc, 'GIFTS')).toBe('far');
    expect(ring(doc, 'RENTAL')).toBe('far');
    const late = new Date('2026-12-19T04:30:00Z');
    const [t0, t1, t2] = ringLines('20h 1d 2d', late, TZ).map(l => l.at.getTime());
    expect(t1).toBeGreaterThan(t0);
    expect(t2).toBeGreaterThan(t1);
  });

  it('survives export and import, and rejects a bad stored scale', () => {
    const doc = run(emptyDoc(TZ), '/rings 12h 2d 1w');
    expect(importJson(exportJson(doc)).settings.rings).toBe('12h 2d 1w');
    expect(() => importJson(JSON.stringify({ ...doc, settings: { ...doc.settings, rings: 'sometimes' } }))).toThrow();
    expect(() => importJson(JSON.stringify({ ...doc, settings: { ...doc.settings, rings: '1d 2d 3d' } }))).toThrow();
    expect(importJson(JSON.stringify({ ...doc, settings: { ...doc.settings, rings: undefined } })).settings).not.toHaveProperty('rings');
  });

  it('names the ring lines on the map, in the morning turn and in the SITREP', () => {
    const doc = run(trip(), '/rings operation');
    const scene = buildScene(doc, { view: 'commander', now });
    expect(scene.rings.map(r => r.label)).toEqual(['PL NOW', 'PL TODAY', 'PL TOMORROW', 'PL DAY 3']);
    expect(scene.rings.map(r => r.date)).toEqual(['18DEC 1500', '18DEC', '19DEC', '20DEC']);
    expect(sitrepText(doc, now)).toContain('Inside PL TODAY (2): LATE 100%, PACK 100%.');
    const morning = advanceDay(doc, new Date('2026-12-19T09:30:00Z'));
    expect(morning.log).toContain('crossed');
    expect(morning.crossings.map(c => c.pl)).toContain('TODAY');
    expect(ring(morning.doc, 'GIFTS')).toBe('near');
  });
});

describe('crowded bands', () => {
  const crowd = (n: number, sectors = 5) => {
    let doc = emptyDoc('UTC');
    while (doc.sectors.length > sectors) doc = run(doc, `/sector remove ${doc.sectors.at(-1)!.name}`);
    const logs: string[] = [];
    for (let i = 0; i < n; i++) { const r = exec(doc, `/new hostile "Item ${i}" in Work near due 2026-12-19 as IT${i}`, new Date('2026-12-18T16:50:00Z')); doc = r.doc; logs.push(r.log); }
    return { doc, logs };
  };
  it('holds well over seven units in one sector’s near ring at medium before BAND FULL', () => {
    const five = crowd(12);
    expect(five.logs.filter(l => l.includes('BAND FULL'))).toEqual([]);
    expect(five.doc.units.every(u => ringForRadius(u.pos.r) === 'near' && u.sectorId === 'work')).toBe(true);
    const four = crowd(15, 4);
    expect(four.logs.filter(l => l.includes('BAND FULL'))).toEqual([]);
  });
  it('draws a packed band smaller and keeps the other bands full size', () => {
    let { doc } = crowd(12);
    doc = run(doc, '/new hostile "Elsewhere" in Family near as AWAY');
    const scene = buildScene(doc, { view: 'commander', now });
    expect(scene.units.filter(u => u.dense).map(u => u.unit.designation).sort()).toEqual(doc.units.filter(u => u.sectorId === 'work').map(u => u.designation).sort());
    expect(scene.units.find(u => u.unit.designation === 'AWAY')!.dense).toBe(false);
    expect(buildScene(crowd(3).doc, { view: 'commander', now }).units.some(u => u.dense)).toBe(false);
  });
  it('names /sector size in the BAND FULL hint', () => {
    const { logs } = crowd(30);
    expect(logs.find(l => l.includes('BAND FULL'))).toContain('BAND FULL: TRY /sector size large');
    expect(logs.join('\n')).not.toContain('/ao size');
  });
});

describe('/new friendly', () => {
  it('accepts friendly as an alias of friend', () => {
    const doc = emptyDoc('UTC');
    expect(parse('/new friendly "Pack the car"', doc, { now })).toMatchObject({ ok: true, cmd: { args: { affiliation: 'friend' } } });
    expect(unit(run(doc, '/new friendly sqd "Pack the car" as CAR'), 'CAR').affiliation).toBe('friend');
    expect(unit(run(run(doc, '/new "Helper" as HELP'), '/id HELP friendly'), 'HELP').affiliation).toBe('friend');
  });
});
