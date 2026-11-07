// The premade parts. Every part is authored in a local frame where the ball
// enters cell (0, 0) through its west edge at (0, 0, TILE/2) heading +X with
// the axis at height 0. Right-hand variants are written out; left-hand ones
// are mirrored about z = TILE/2.

import { DEFAULT_GEOMETRY, HU, JOINT, LEVER_PIN, NODE, PORT_GRADE, SUPPORT, TILE, design, profileFor, scaleOf, type GeometrySettings, type Profile } from '../units';
import { arc, bezier, buildPath, chain, frameAt, heightAt, line, type Path, type PlanSeg, type V3 } from './paths';
import { box, custom, cylY, gabledSlot, revolve, uSlot, type ChannelSpec, type Prim } from '../geometry/sdf';
import { DIR_VEC, type BodyDef, type Dir, type FootCell, type PartDef, type PartGeometry, type PortDef, type SupportPoint } from './types';

const T = TILE;
const MID = T / 2;

// ---------------------------------------------------------------------------
// helpers

export function channel(path: Path, prof: Profile): ChannelSpec {
	return {
		path,
		outer: uSlot(prof.ro, prof.top),
		// cut well above the walls so anything the channel passes through
		// (rims, frames) leaves headroom for the ball
		inner: uSlot(prof.ri, prof.top + prof.rb + 3),
		reach: Math.max(Math.hypot(prof.ro, prof.top), Math.hypot(prof.ri, prof.top + prof.rb + 3)) + 0.5
	};
}

/** Peg socket opening downward at `yBottom`. Past the peg's chamfered tip it
 * closes in at 45° to a small flat top, so it prints without support and still
 * leaves the channel floor above it thick. */
function socket(x: number, z: number, yBottom: number, g: GeometrySettings): Prim {
	const r = SUPPORT.pegR + g.tol,
		y0 = yBottom - 1,
		yc = yBottom + SUPPORT.pegLen - 0.3, // the 45° taper starts here
		yTop = yc + r - 1.2;
	return custom([x - r, y0, z - r], [x + r, yTop, z + r], (px, py, pz) => {
		const h = Math.hypot(px - x, pz - z);
		return Math.max(h - r, y0 - py, (h + py - yc - r) / Math.SQRT2, py - yTop);
	}, 'sub');
}

/** Boss with a peg socket underneath, merged into whatever sits above `yTop`. */
function boss(x: number, z: number, yTop: number, yBottom: number, g: GeometrySettings): { prims: Prim[]; support: SupportPoint } {
	return {
		prims: [
			cylY(x, z, SUPPORT.padR, yBottom, yTop, 'add'),
			socket(x, z, yBottom, g)
		],
		support: { x, y: yBottom, z }
	};
}

/** Pick pillar spots on the NODE grid close under the centerline, away from
 * the ends (ports are shared with the neighbour and carry a coupler). */
function autoBosses(paths: Path[], prof: Profile, g: GeometrySettings, opts: { endGap?: number; maxOff?: number; base?: number; max?: number } = {}) {
	const endGap = opts.endGap ?? 12;
	const maxOff = opts.maxOff ?? 9;
	type Cand = { x: number; z: number; d: number; y: number };
	const cands = new Map<string, Cand>();
	// the footing pad must stay inside the part's own cells
	const cells = new Set(footprintFromPaths(paths).map((c) => `${c.x},${c.z}`));
	const padInside = (x: number, z: number) => {
		for (let k = 0; k < 16; k++) {
			const a = (k / 16) * 2 * Math.PI;
			const px = x + Math.cos(a) * (SUPPORT.padR + 0.5),
				pz = z + Math.sin(a) * (SUPPORT.padR + 0.5);
			if (!cells.has(`${Math.floor(px / T)},${Math.floor(pz / T)}`)) return false;
		}
		return true;
	};
	for (const p of paths) {
		for (let i = 0; i < p.count; i++) {
			if (p.s[i] < endGap || p.planLength - p.s[i] < endGap) continue;
			const x = p.pts[i * 3],
				y = p.pts[i * 3 + 1],
				z = p.pts[i * 3 + 2];
			const nx = Math.round(x / NODE) * NODE,
				nz = Math.round(z / NODE) * NODE;
			const d = Math.hypot(x - nx, z - nz);
			if (d > maxOff || !padInside(nx, nz)) continue;
			const key = `${nx},${nz}`;
			const c = cands.get(key);
			if (!c || d < c.d) cands.set(key, { x: nx, z: nz, d, y });
		}
	}
	// nothing of this part may hang below a boss (a solid base has nothing below it)
	const ok = [...cands.values()].filter((c) => {
		if (opts.base !== undefined) return true;
		for (const p of paths)
			for (let i = 0; i < p.count; i++) {
				const hd = Math.hypot(p.pts[i * 3] - c.x, p.pts[i * 3 + 2] - c.z);
				if (hd < prof.ro + SUPPORT.bossR && p.pts[i * 3 + 1] < c.y - prof.ro) return false;
			}
		return true;
	});
	ok.sort((a, b) => a.d - b.d);
	const chosen: Cand[] = [];
	for (const c of ok) if (chosen.every((o) => Math.hypot(o.x - c.x, o.z - c.z) >= 15)) chosen.push(c);
	// keep at most `max`, spread as far apart as possible
	if (opts.max !== undefined && chosen.length > opts.max) {
		const keep = [chosen[0]];
		const rest = chosen.slice(1);
		while (keep.length < opts.max) {
			let bi = 0,
				bd = -1;
			rest.forEach((c, i) => {
				const d = Math.min(...keep.map((o) => Math.hypot(o.x - c.x, o.z - c.z)));
				if (d > bd) [bi, bd] = [i, d];
			});
			keep.push(rest.splice(bi, 1)[0]);
		}
		chosen.splice(0, chosen.length, ...keep);
	}
	const prims: Prim[] = [];
	const supports: SupportPoint[] = [];
	for (const c of chosen) {
		const under = c.y - Math.sqrt(Math.max(0, prof.ro * prof.ro - c.d * c.d));
		const b = boss(c.x, c.z, under + 1.5, opts.base ?? c.y - prof.ro - SUPPORT.bossDepth, g);
		prims.push(...b.prims);
		supports.push(b.support);
	}
	return { prims, supports };
}

/** Lowest point of a set of centerlines. */
const minPathY = (paths: Path[]) => Math.min(...paths.map((p) => p.pts.reduce((m, v, i) => (i % 3 === 1 ? Math.min(m, v) : m), Infinity)));

/** How far a solid base reaches below the lowest centerline (room for the pillar
 * sockets under the channel), and the same in the fixed footprint units. */
const baseDepth = (prof: Profile) => prof.ro + SUPPORT.bossDepth;
const FOOT_BASE = 18;

/** Solid base under the channels, from their centerline down to the flat level
 * `base`, as wide as the channel. It turns a track piece into something that
 * prints channel-up on one flat face with nothing to support, layers running
 * along the track. The ends stop square at the ports. */
function skirt(paths: Path[], prof: Profile, base: number): Prim {
	const r = prof.ro;
	let x0 = Infinity,
		x1 = -Infinity,
		z0 = Infinity,
		z1 = -Infinity,
		y1 = -Infinity;
	for (const p of paths)
		for (let i = 0; i < p.count; i++) {
			x0 = Math.min(x0, p.pts[i * 3]);
			x1 = Math.max(x1, p.pts[i * 3]);
			y1 = Math.max(y1, p.pts[i * 3 + 1]);
			z0 = Math.min(z0, p.pts[i * 3 + 2]);
			z1 = Math.max(z1, p.pts[i * 3 + 2]);
		}
	return custom([x0 - r, base, z0 - r], [x1 + r, y1, z1 + r], (x, y, z) => {
		let best = Infinity;
		for (const p of paths) {
			const P = p.pts,
				n = p.count;
			// beyond a port's plane only the square end cap counts
			const beyond = (i: number, j: number) => {
				const dx = P[j * 3] - P[i * 3],
					dz = P[j * 3 + 2] - P[i * 3 + 2];
				return (x - P[i * 3]) * dx + (z - P[i * 3 + 2]) * dz < 0;
			};
			const pastStart = beyond(0, 1),
				pastEnd = beyond(n - 1, n - 2);
			for (let i = 0; i < n - 1; i++) {
				const ax = P[i * 3],
					az = P[i * 3 + 2];
				const dx = P[i * 3 + 3] - ax,
					dz = P[i * 3 + 5] - az;
				const len2 = dx * dx + dz * dz;
				if (len2 < 1e-9) continue;
				const len = Math.sqrt(len2);
				const t = ((x - ax) * dx + (z - az) * dz) / len2;
				const tc = Math.min(1, Math.max(0, t));
				let plan: number;
				if (t < 0 && i === 0) plan = Math.max(Math.abs(((x - ax) * dz - (z - az) * dx) / len) - r, -t * len);
				else if (t > 1 && i === n - 2) plan = Math.max(Math.abs(((x - ax) * dz - (z - az) * dx) / len) - r, (t - 1) * len);
				else if ((t < 0 && pastStart) || (t > 1 && pastEnd)) continue;
				else plan = Math.hypot(x - (ax + dx * tc), z - (az + dz * tc)) - r;
				if (plan > best) continue;
				const yc = P[i * 3 + 1] + (P[i * 3 + 4] - P[i * 3 + 1]) * tc;
				best = Math.min(best, Math.max(plan, base - y, y - yc));
			}
		}
		return best;
	}, 'add');
}

/** Bosses and supports for a piece sitting on a solid base. */
function baseAndBosses(paths: Path[], prof: Profile, g: GeometrySettings, opts: { endGap?: number; max?: number; drop?: number } = {}) {
	const base = minPathY(paths) - baseDepth(prof) - (opts.drop ?? 0);
	const b = autoBosses(paths, prof, g, { ...opts, base });
	return { base, prims: [skirt(paths, prof, base), ...b.prims], supports: b.supports };
}

/** Footprint cells swept by the centerlines (plus channel depth and boss). */
export function footprintFromPaths(paths: Path[], extra: FootCell[] = [], solidBase = false, baseDrop = 0): FootCell[] {
	const cells = new Map<string, FootCell>();
	const add = (x: number, z: number, h0: number, h1: number) => {
		const k = `${x},${z}`;
		const c = cells.get(k);
		if (c) {
			c.h0 = Math.min(c.h0, h0);
			c.h1 = Math.max(c.h1, h1);
		} else cells.set(k, { x, z, h0, h1 });
	};
	for (const p of paths) {
		for (let i = 0; i < p.count; i++) {
			if (p.s[i] < 1 || p.planLength - p.s[i] < 1) continue;
			const x = p.pts[i * 3],
				y = p.pts[i * 3 + 1],
				z = p.pts[i * 3 + 2];
			add(Math.floor(x / T), Math.floor(z / T), Math.floor((y - 18) / HU), Math.ceil((y + 6) / HU));
		}
	}
	for (const e of extra) add(e.x, e.z, e.h0, e.h1);
	if (solidBase) {
		const h0 = Math.floor((minPathY(paths) - FOOT_BASE - baseDrop) / HU);
		for (const c of cells.values()) c.h0 = Math.min(c.h0, h0);
	}
	return [...cells.values()];
}

function mirrorPath(p: Path): Path {
	const pts = new Float64Array(p.pts),
		tan = new Float64Array(p.tan),
		bank = new Float64Array(p.bank);
	for (let i = 0; i < p.count; i++) {
		pts[i * 3 + 2] = T - pts[i * 3 + 2];
		tan[i * 3 + 2] = -tan[i * 3 + 2];
		bank[i] = -bank[i];
	}
	return { ...p, pts, tan, bank };
}

function mirrorPort(p: PortDef): PortDef {
	const dir = (p.dir === 1 ? 3 : p.dir === 3 ? 1 : p.dir) as Dir;
	return { ...p, z: -p.z, dir };
}

const yAt = (p: Path, end: boolean) => p.pts[(end ? p.count - 1 : 0) * 3 + 1];

function checkPortHeight(p: Path, h: number, id: string) {
	const y = yAt(p, true);
	if (Math.abs(y - h * HU) > 1e-6) throw new Error(`${id}: path ends at ${y}, port says ${h * HU}`);
}

// ---------------------------------------------------------------------------
// plain track pieces (one or more channels + automatic bosses)

interface TrackSpec {
	id: string;
	name: string;
	description: string;
	plans: PlanSeg[];
	dropU: number;
	bank?: number;
	exits: PortDef[];
	mirrorable?: boolean;
	family?: PartDef['family'];
	extraBuild?: (paths: Path[], prof: Profile, g: GeometrySettings) => { prims: Prim[]; bodies?: BodyDef[] };
}

/** Joint grades a fitted variant was made for; undefined = PORT_GRADE both ends. */
type Grades = [number, number];

const specGrade = (t: TrackSpec) => (t.dropU * HU) / t.plans[0].length;

/** Steepest joint grade a part can be fitted with (see jointGrade in track.ts:
 * the mean with a neighbour, at most 2.5x the gentler one, or its own grade
 * at an open end). */
function maxJointGrade(t: TrackSpec): number {
	const own = specGrade(t);
	const steepest = Math.max(...TRACKS.filter((x) => x.plans.length === 1).map(specGrade));
	return Math.min((own + steepest) / 2, 2.5 * own);
}

const pct = (g: number) => `${Math.round(g * 100)}%`;

function trackPart(spec: TrackSpec, mirrored: boolean, grades?: Grades): PartDef {
	let paths = spec.plans.map((pl) => buildPath(pl, { drop: spec.dropU * HU, bank: spec.bank, grades }));
	if (mirrored) paths = paths.map(mirrorPath);
	const exits = mirrored ? spec.exits.map(mirrorPort) : spec.exits;
	exits.forEach((e, i) => checkPortHeight(paths[Math.min(i, paths.length - 1)], e.h, spec.id));
	const baseId = spec.id + (spec.mirrorable ? (mirrored ? '-l' : '-r') : '');
	const id = grades ? variantId(baseId, grades) : baseId;
	const name = spec.name + (spec.mirrorable ? (mirrored ? ' (L)' : ' (R)') : '');
	// variants print differently, so the printed name says which ends it has
	const bodyName = grades ? `${name}, ${pct(grades[0])} in, ${pct(grades[1])} out` : name;
	return {
		id,
		name,
		family: spec.family ?? 'track',
		description: spec.description,
		// the same footprint for every variant (the deepest base any of them can
		// need), so refitting a neighbour never changes what a piece occupies
		footprint: footprintFromPaths(paths, [], true, jointBaseDrop(maxJointGrade(spec))),
		entry: { x: 0, z: 0, dir: 0, h: 0 },
		exits,
		paths,
		build(g) {
			const prof = profileFor(g);
			const b = baseAndBosses(paths, prof, g, { drop: jointBaseDrop(grades?.[1] ?? PORT_GRADE) });
			const extra = spec.extraBuild?.(paths, prof, g);
			const bodies: BodyDef[] = [
				{
					name: bodyName,
					role: 'static',
					print: true,
					spec: { prims: [...b.prims, ...(extra?.prims ?? [])], channels: paths.map((p) => channel(p, prof)) }
				},
				...(extra?.bodies ?? [])
			];
			return { bodies, supports: b.supports, spawns: [], catches: [] };
		}
	};
}

const TRACKS: TrackSpec[] = [
	{
		id: 'level',
		name: 'Level',
		description: 'One tile, no drop. Dead flat between plain track; the ball rolls on its own speed.',
		plans: [line([0, MID], [T, MID])],
		dropU: 0,
		exits: [{ x: 0, z: 0, dir: 0, h: 0 }]
	},
	{
		id: 'straight',
		name: 'Gentle',
		description: 'One tile, 1 step down.',
		plans: [line([0, MID], [T, MID])],
		dropU: 1,
		exits: [{ x: 0, z: 0, dir: 0, h: -1 }]
	},
	{
		id: 'slope',
		name: 'Slope',
		description: 'One tile, 3 steps down.',
		plans: [line([0, MID], [T, MID])],
		dropU: 3,
		exits: [{ x: 0, z: 0, dir: 0, h: -3 }]
	},
	{
		id: 'steep',
		name: 'Steep slope',
		description: 'One tile, 7 steps down. Eases in and out.',
		plans: [line([0, MID], [T, MID])],
		dropU: 7,
		exits: [{ x: 0, z: 0, dir: 0, h: -7 }]
	},
	{
		id: 'long-slope',
		name: 'Long slope',
		description: 'Two tiles, 8 steps down.',
		plans: [line([0, MID], [2 * T, MID])],
		dropU: 8,
		exits: [{ x: 1, z: 0, dir: 0, h: -8 }]
	},
	{
		id: 'curve',
		name: 'Curve',
		description: 'Tight quarter turn in one tile.',
		plans: [arc([0, T], MID, -Math.PI / 2, Math.PI / 2)],
		dropU: 1,
		mirrorable: true,
		exits: [{ x: 0, z: 0, dir: 1, h: -1 }]
	},
	{
		id: 'wide-curve',
		name: 'Wide curve',
		description: 'Quarter turn over 2x2 tiles.',
		plans: [arc([0, 2 * T], T + MID, -Math.PI / 2, Math.PI / 2)],
		dropU: 2,
		mirrorable: true,
		exits: [{ x: 1, z: 1, dir: 1, h: -2 }]
	},
	{
		id: 'banked-curve',
		name: 'Banked curve',
		description: 'Wide quarter turn, banked 20° mid-turn.',
		plans: [arc([0, 2 * T], T + MID, -Math.PI / 2, Math.PI / 2)],
		dropU: 3,
		bank: (20 * Math.PI) / 180,
		mirrorable: true,
		exits: [{ x: 1, z: 1, dir: 1, h: -3 }]
	},
	{
		id: 's-bend',
		name: 'S-bend',
		description: 'Shifts one lane sideways over two tiles.',
		plans: [bezier([0, MID], [T, MID], [T, T + MID], [2 * T, T + MID])],
		dropU: 3,
		mirrorable: true,
		exits: [{ x: 1, z: 1, dir: 0, h: -3 }]
	},
	{
		id: 'u-turn',
		name: 'U-turn',
		description: 'Half turn into the neighbouring lane.',
		plans: [chain([line([0, MID], [MID, MID]), arc([MID, T], MID, -Math.PI / 2, Math.PI), line([MID, T + MID], [0, T + MID])])],
		dropU: 3,
		mirrorable: true,
		exits: [{ x: 0, z: 1, dir: 2, h: -3 }]
	}
];

// ---------------------------------------------------------------------------
// helix: lead-in, n turns around the shared corner of a 2x2 block, lead-out.
// An open channel winding round a central post, so the ball stays in sight.
// Each turn rests on a 45° bracket sloping down and in to the post, and the
// lowest stretches stand on a solid base: the whole thing prints upright with
// no support. The leads stay at the port grade and the turns take the drop,
// which leaves room to look in between turns.

/** Re-grade a path: PORT_GRADE at both ends, easing over `lead` mm into a
 * constant grade that makes up the rest of `drop`. */
function leadGraded(p: Path, drop: number, lead: number): Path {
	const L = p.planLength,
		g0 = PORT_GRADE;
	const G = g0 + (drop - g0 * L) / (L - lead);
	// integral of the smoothstep ramp from 0 to s (s <= lead)
	const ramp = (s: number) => {
		const t = Math.min(1, Math.max(0, s / lead));
		return lead * (t * t * t - (t * t * t * t) / 2);
	};
	const w = (s: number) => {
		const t = Math.min(1, s / lead, (L - s) / lead);
		return t * t * (3 - 2 * t);
	};
	const W = (s: number) => (s <= lead ? ramp(s) : s >= L - lead ? L - lead - ramp(L - s) : s - lead / 2);
	const pts = new Float64Array(p.pts),
		tan = new Float64Array(p.tan);
	for (let i = 0; i < p.count; i++) {
		const s = p.s[i];
		pts[i * 3 + 1] = -(g0 * s + (G - g0) * W(s));
		const dy = -(g0 + (G - g0) * w(s));
		const hx = p.tan[i * 3],
			hz = p.tan[i * 3 + 2];
		const hl = Math.hypot(hx, hz) || 1;
		const nl = Math.hypot(1, dy);
		tan[i * 3] = hx / hl / nl;
		tan[i * 3 + 1] = dy / nl;
		tan[i * 3 + 2] = hz / hl / nl;
	}
	return { ...p, pts, tan };
}

/** Samples [i0, i1] of a path as a path of their own. */
function slicePath(p: Path, i0: number, i1: number): Path {
	return {
		pts: p.pts.slice(i0 * 3, i1 * 3 + 3),
		tan: p.tan.slice(i0 * 3, i1 * 3 + 3),
		bank: p.bank.slice(i0, i1 + 1),
		s: p.s.slice(i0, i1 + 1).map((v) => v - p.s[i0]),
		count: i1 - i0 + 1,
		planLength: p.s[i1] - p.s[i0]
	};
}

function helixPart(turns: number, dropU: number, mirrored: boolean): PartDef {
	const plan = chain([
		line([0, MID], [T, MID]),
		arc([T, T], MID, -Math.PI / 2, 2 * Math.PI * turns),
		line([T, MID], [2 * T, MID])
	]);
	let path = leadGraded(buildPath(plan, { drop: dropU * HU, step: 1.2 }), dropU * HU, T);
	if (mirrored) path = mirrorPath(path);
	const exit: PortDef = { x: 1, z: 0, dir: 0, h: -dropU };
	checkPortHeight(path, exit.h, 'helix');
	const id = `helix-${turns}${mirrored ? '-l' : '-r'}`;
	const name = `Helix ${turns}× ${mirrored ? '(L)' : '(R)'}`;
	const paths = [path];
	const core: [number, number] = [T, mirrored ? 0 : T];
	const fp = footprintFromPaths(paths, [], true);
	for (const c of fp) c.h1 += 1; // the outer lip stands a little higher than plain track
	return {
		id,
		name,
		family: 'track',
		description: `${turns} full turn${turns > 1 ? 's' : ''} round a post on a 2x2 footprint, ${dropU} steps down. Open, so you can watch the ball; prints without support.`,
		footprint: fp,
		entry: { x: 0, z: 0, dir: 0, h: 0 },
		exits: [exit],
		paths,
		build(g) {
			const prof = profileFor(g);
			const { ri, ro, rb } = prof;
			const P = path.pts,
				n = path.count;
			const rho = (x: number, z: number) => Math.hypot(x - core[0], z - core[1]);
			// the outer wall stands above the ball's centre: it rides against it round the turns
			const lip = rb + 1;
			// which side of travel the post is on
			const mid = Math.floor(n / 2);
			const fr = frameAt(path, mid);
			const inSign = Math.sign((core[0] - P[mid * 3]) * fr.u[0] + (core[1] - P[mid * 3 + 2]) * fr.u[2]);
			// a sample has track under it if a stretch further on passes below in plan
			const below = new Uint8Array(n);
			for (let i = 0; i < n; i++)
				for (let j = 0; j < n; j++)
					if (P[j * 3 + 1] < P[i * 3 + 1] - 5 && Math.hypot(P[i * 3] - P[j * 3], P[i * 3 + 2] - P[j * 3 + 2]) < 2 * ro + 1) {
						below[i] = 1;
						break;
					}
			// where the lead-in drifts off the ring a bracket in to the post would cut
			// through the turn below, so it stands on a wall down to the base instead,
			// and the stretch of channel under that wall is roofed over at 45°
			const wall = new Uint8Array(n);
			for (let i = 0; i < n && path.s[i] < T; i++) if (rho(P[i * 3], P[i * 3 + 2]) - MID > 3) wall[i] = 1;
			const covered = new Uint8Array(n);
			for (let j = 0; j < n; j++)
				for (let i = 0; i < n; i++)
					if (wall[i] && P[j * 3 + 1] < P[i * 3 + 1] - 5 && Math.hypot(P[i * 3] - P[j * 3], P[i * 3 + 2] - P[j * 3 + 2]) < ro + ri + 1) {
						covered[j] = 1;
						break;
					}
			const runs = (flag: (i: number) => boolean): [number, number][] => {
				const out: [number, number][] = [];
				for (let i = 0; i < n; ) {
					if (!flag(i)) {
						i++;
						continue;
					}
					let j = i;
					while (j + 1 < n && flag(j + 1)) j++;
					if (j > i) out.push([i, j]);
					i = j + 1;
				}
				return out;
			};
			const base = minPathY(paths) - baseDepth(prof);
			const rCore = MID - ri;
			const yTop = Math.max(...Array.from({ length: n }, (_, i) => P[i * 3 + 1])) + prof.top;
			const prims: Prim[] = [cylY(core[0], core[1], rCore, base, yTop, 'add')];
			// solid down to the base under every stretch with nothing below it
			for (const [i, j] of runs((i) => !below[i] || !!wall[i])) prims.push(skirt([slicePath(path, i, j)], prof, base));
			// 45° brackets: under a stretch with track below, solid from the channel's
			// underside down and in to the post (at 45° in the plane through the post)
			const k = ro / Math.SQRT2;
			const step = 3;
			for (let a = 0; a + 1 < n; a += step) {
				const b = Math.min(n - 1, a + step);
				if ((!below[a] && !below[b]) || (wall[a] && wall[b])) continue;
				const ax = P[a * 3],
					az = P[a * 3 + 2],
					bx = P[b * 3],
					bz = P[b * 3 + 2];
				const ya = P[a * 3 + 1],
					yb = P[b * 3 + 1];
				const tha = Math.atan2(az - core[1], ax - core[0]);
				let dth = Math.atan2(bz - core[1], bx - core[0]) - tha;
				if (dth > Math.PI) dth -= 2 * Math.PI;
				if (dth < -Math.PI) dth += 2 * Math.PI;
				const rMax = Math.max(rho(ax, az), rho(bx, bz)) + k + 1;
				const yHi = Math.max(ya, yb),
					yLo = Math.max(base, Math.min(ya, yb) - 2 * k - rMax);
				prims.push(
					custom([core[0] - rMax, yLo, core[1] - rMax], [core[0] + rMax, yHi, core[1] + rMax], (x, y, z) => {
						let d = Math.atan2(z - core[1], x - core[0]) - tha;
						if (d > Math.PI) d -= 2 * Math.PI;
						if (d < -Math.PI) d += 2 * Math.PI;
						const t = d / dth;
						// a little overlap with the neighbouring brackets
						if (t < -0.15 || t > 1.15) return 1;
						const tc = Math.min(1, Math.max(0, t));
						const cx = ax + (bx - ax) * tc,
							cz = az + (bz - az) * tc,
							yc = ya + (yb - ya) * tc;
						const rc = rho(cx, cz),
							rp = rho(x, z);
						return Math.max((yc - 2 * k - (rc - rp) - y) / Math.SQRT2, y - yc, rp - (rc + k), base - y);
					}, 'add')
				);
			}
			// pillar sockets under the post and the two leads
			const supports: SupportPoint[] = [];
			for (const [nx, nz] of [core, [MID, MID], [T + MID, MID]]) {
				const b = boss(nx, nz, base + SUPPORT.pegLen + 2, base, g);
				prims.push(...b.prims);
				supports.push(b.support);
			}
			// open channel, the wall away from the post standing up to `lip`; on
			// the post side the cut stops at the usual wall height, so the bracket
			// above keeps its 45° underside
			const ch = channel(path, prof);
			const outside = (u: number) => u * inSign <= 0;
			const slot = (r: number, u: number, v: number) => (v <= 0 ? Math.hypot(u, v) - r : Math.abs(u) - r);
			ch.outer = (u, v) => Math.max(slot(ro, u, v), v - (outside(u) ? lip : prof.top));
			ch.inner = (u, v) => Math.max(slot(ri, u, v), v - (outside(u) ? lip + 1 : prof.top + 0.5));
			ch.reach = Math.hypot(ro, lip + 1) + 0.5;
			const tunnels: ChannelSpec[] = runs((i) => !!covered[i]).map(([i, j]) => ({
				path: slicePath(path, i, j),
				inner: gabledSlot(ri, lip),
				reach: Math.hypot(ri, lip + ri) + 0.5,
				extStart: 2,
				extEnd: 2
			}));
			return {
				bodies: [{ name, role: 'static', print: true, spec: { prims, channels: [ch, ...tunnels] } }],
				supports,
				spawns: [],
				catches: []
			};
		}
	};
}

// ---------------------------------------------------------------------------
// hopper / funnel: a cone draining into an outlet channel

function conePart(opts: {
	id: string;
	name: string;
	description: string;
	center: [number, number];
	rIn: number;
	slope: number;
	rim: number;
	outletTo: [number, number];
	exit: PortDef;
	cells: number;
	supportNodes: [number, number][];
	spawn: boolean;
}): PartDef {
	const outLen = Math.hypot(opts.outletTo[0] - opts.center[0], opts.outletTo[1] - opts.center[1]);
	const y0 = PORT_GRADE * outLen; // so the outlet ends at height 0 with port grade
	const outlet = buildPath(line(opts.center, opts.outletTo), { y0, drop: y0 });
	const fp: FootCell[] = [];
	for (let x = 0; x < opts.cells; x++) for (let z = 0; z < opts.cells; z++) fp.push({ x, z, h0: -6, h1: Math.ceil((opts.rIn * opts.slope + 8) / HU) });
	// a solid drum under the cone, flat at the bottom: prints upright, no support
	return {
		id: opts.id,
		name: opts.name,
		family: 'start-end',
		description: opts.description,
		footprint: footprintFromPaths([outlet], fp, true),
		exits: [opts.exit],
		paths: [outlet],
		catchesFromAbove: true,
		build(g) {
			const prof = profileFor(g);
			const [cx, cz] = opts.center;
			const k = opts.slope,
				sec = Math.sqrt(1 + k * k);
			const yA = y0 - prof.ri; // cone meets the outlet floor at the centre
			const top = yA + opts.rIn * k + opts.rim;
			const rOut = opts.rIn + 2;
			const base = minPathY([outlet]) - baseDepth(prof);
			const prims: Prim[] = [
				revolve(cx, cz, rOut, base, top, (r, y) => Math.max(r - rOut, base - y, y - top), 'add'),
				skirt([outlet], prof, base),
				revolve(cx, cz, opts.rIn, yA - 1, top + 4, (r, y) => Math.max(r - opts.rIn, (yA + r * k - y) / sec, y - top - 3), 'sub')
			];
			const supports: SupportPoint[] = [];
			for (const [nx, nz] of opts.supportNodes) {
				const b = boss(nx, nz, base + SUPPORT.pegLen + 2, base, g);
				prims.push(...b.prims);
				supports.push(b.support);
			}
			const ch = channel(outlet, prof);
			ch.extStart = 4;
			// open the outlet right up through the drum rim: a strip of rim left
			// over it would be a bridge with nothing under it when printing
			const hi = top + 1 - Math.min(...outlet.pts.filter((_, i) => i % 3 === 1));
			ch.inner = uSlot(prof.ri, Math.max(prof.top + prof.rb + 3, hi));
			ch.reach = Math.max(ch.reach, Math.hypot(prof.ri, hi) + 0.5);
			return {
				bodies: [{ name: opts.name, role: 'static', print: true, spec: { prims, channels: [ch] } }],
				supports,
				spawns: opts.spawn ? [[cx, top + 15, cz]] : [],
				catches: []
			};
		}
	};
}

const hopper = conePart({
	id: 'hopper',
	name: 'Start hopper',
	description: 'Balls are released here. Exits east.',
	center: [MID, MID],
	rIn: MID - 3,
	slope: 0.5,
	rim: 7,
	outletTo: [T, MID],
	exit: { x: 0, z: 0, dir: 0, h: 0 },
	cells: 1,
	supportNodes: [[MID, MID]],
	spawn: true
});

const funnel = conePart({
	id: 'funnel',
	name: 'Funnel',
	description: 'Big 3x3 catch funnel for balls dropping off open track ends.',
	center: [T + MID, T + MID],
	rIn: T + MID - 4,
	slope: 0.32,
	rim: 5,
	outletTo: [3 * T, T + MID],
	exit: { x: 2, z: 1, dir: 0, h: 0 },
	cells: 3,
	supportNodes: [
		[T + MID, T + MID],
		[MID, T + MID],
		[T + MID, MID],
		[T + MID, 2 * T + MID],
		[2 * T + MID, T + MID]
	],
	spawn: false
});

// ---------------------------------------------------------------------------
// end tray

const catchTray: PartDef = (() => {
	const lead = buildPath(line([0, MID], [12, MID]), { drop: 12 * PORT_GRADE });
	return {
		id: 'catch',
		name: 'End tray',
		family: 'start-end',
		description: 'Collects balls at the end of the run. Times each ball.',
		footprint: [{ x: 0, z: 0, h0: -8, h1: 4 }],
		// box and lead-in stand on one flat base: prints upright, no support
		entry: { x: 0, z: 0, dir: 0, h: 0 },
		exits: [],
		paths: [lead],
		build(g) {
			const prof = profileFor(g);
			const fl = -prof.ri - 10;
			const base = fl - 2 - SUPPORT.bossDepth;
			const prims: Prim[] = [
				box([4, base, 1], [T - 1, prof.top + 4, T - 1], 'add'),
				skirt([lead], prof, base),
				box([6, fl, 3], [T - 3, prof.top + 20, T - 3], 'sub')
			];
			const b = boss(MID + 4, MID, base + SUPPORT.pegLen + 2, base, g);
			prims.push(...b.prims);
			const ch = channel(lead, prof);
			ch.extEnd = 8;
			return {
				bodies: [{ name: 'End tray', role: 'static', print: true, spec: { prims, channels: [ch] } }],
				supports: [b.support],
				spawns: [],
				catches: [{ min: [6, fl - 1, 3], max: [T - 3, prof.top + 4, T - 3] }]
			};
		}
	};
})();

// ---------------------------------------------------------------------------
// vertical drop: the ball rolls off the inlet into a round shaft, falls
// straight down, and a quarter-round elbow at the bottom turns it out east at
// the port grade. One tile; a solid tower that prints upright (the opening over
// the elbow has a 45° roof).

export const DROP = { xs: 15, R: 11 };

function dropPart(dropU: number): PartDef {
	const { xs, R } = DROP;
	const g = PORT_GRADE;
	const inlet = buildPath(line([0, MID], [xs, MID]), { drop: g * xs });
	const yIn = -g * xs;
	// elbow: ball centre on an arc around (cx, cy), from straight down to the port grade
	const al = Math.atan(g);
	const cx = xs + R;
	const xe = cx - R * Math.sin(al);
	const outLen = T - xe;
	const ye = -dropU * HU + g * outLen;
	const cy = ye + R * Math.cos(al);
	const outlet = buildPath(line([xe, MID], [T, MID]), { y0: ye, drop: g * outLen });
	const paths = [inlet, outlet];
	const id = `drop-${dropU}`;
	const name = `Drop (${dropU})`;
	const ref = profileFor(design(DEFAULT_GEOMETRY));
	const refBase = -dropU * HU - baseDepth(ref);
	const refTop = yIn + 2 * ref.rb + 2;
	return {
		id,
		name,
		family: 'track',
		description: `Falls straight down ${dropU} steps inside one tile, then turns out the far side.`,
		footprint: [{ x: 0, z: 0, h0: Math.floor(refBase / HU), h1: Math.ceil(refTop / HU) + 1 }],
		entry: { x: 0, z: 0, dir: 0, h: 0 },
		exits: [{ x: 0, z: 0, dir: 0, h: -dropU }],
		paths,
		build(gs) {
			const prof = profileFor(gs);
			const { ri, ro, rb } = prof;
			const base = minPathY(paths) - baseDepth(prof);
			// the far wall stands higher than a fast ball can jump
			const top = yIn + 2 * rb + 2;
			const yLow = ye + prof.top;
			// ball centre height along the elbow and outlet
			const pathY = (x: number) => (x <= xe ? cy - Math.sqrt(Math.max(0, R * R - (cx - x) ** 2)) : ye - g * (x - xe));
			const th0 = Math.PI,
				th1 = 1.5 * Math.PI - al;
			const elbow = (r: number): Prim =>
				custom([xs - r, ye - r - 1, MID - r], [xe + r, cy + r, MID + r], (x, y, z) => {
					let th = Math.atan2(y - cy, x - cx);
					if (th < 0) th += 2 * Math.PI;
					const dz = z - MID;
					if (th >= th0 && th <= th1) return Math.hypot(Math.hypot(x - cx, y - cy) - R, dz) - r;
					const end = th > th1 || th < Math.PI / 2 ? th1 : th0;
					return Math.hypot(x - (cx + R * Math.cos(end)), y - (cy + R * Math.sin(end)), dz) - r;
				}, 'sub');
			const slotTop = cy + 2;
			const prims: Prim[] = [
				// tower around the shaft and a lower block around the elbow
				box([xs - ro, base, MID - ro], [xs + ro, top, MID + ro], 'add'),
				box([xs - ro, base, MID - ro], [xe + 1, yLow, MID + ro], 'add'),
				// a foot over the whole tile, so the tall tower stands firm on the bed
				box([1, base, 1], [T - 1, base + 4, T - 1], 'add'),
				skirt([inlet], prof, base),
				skirt([outlet], prof, base),
				// shaft, elbow, and the inlet side of the tower open above the axis
				cylY(xs, MID, ri, cy, top + 1, 'sub'),
				elbow(ri),
				box([xs - ro - 1, yIn, MID - ri], [xs, top + 1, MID + ri], 'sub'),
				// open over the elbow and out to the port, under a 45° roof
				custom([xs, ye - 20, MID - ri], [T + 1, slotTop + ri + 1, MID + ri], (x, y, z) => {
					const dz = Math.abs(z - MID);
					return Math.max(xs - x, x - (T + 1), dz - ri, pathY(Math.max(xs, Math.min(T, x))) - y, (y - (slotTop + ri - dz)) / Math.SQRT2);
				}, 'sub')
			];
			const b = boss(MID, MID, base + SUPPORT.pegLen + 2, base, gs);
			prims.push(...b.prims);
			const chIn = { ...channel(inlet, prof), extEnd: 2 };
			const chOut = { ...channel(outlet, prof), extStart: 2 };
			return {
				bodies: [{ name, role: 'static', print: true, spec: { prims, channels: [chIn, chOut] } }],
				supports: [b.support],
				spawns: [],
				catches: []
			};
		}
	};
}

// ---------------------------------------------------------------------------
// peg board: the inlet opens onto a wide sloping board studded with staggered
// pegs, so every ball takes its own way down; a funnel with a V floor gathers
// them back into the channel. 3 tiles wide, 4 long, one solid block that
// prints upright.

export const PEGBOARD = { xb0: 10, x1: 92, x2: 140, W: 50, pitch: 25, pegR: 2.5, rows: [24, 44, 64, 84], shift: 1.5, dropU: 12 };

function pegboardPart(): PartDef {
	const P = PEGBOARD;
	const g = PORT_GRADE;
	const L = 4 * T;
	const inlet = buildPath(line([0, MID], [P.xb0, MID]), { drop: g * P.xb0 });
	const yA = -g * P.xb0,
		yB = -P.dropU * HU + g * (L - P.x2);
	const outlet = buildPath(line([P.x2, MID], [L, MID]), { y0: yB, drop: g * (L - P.x2) });
	const paths = [inlet, outlet];
	const Lb = P.x2 - P.xb0;
	/** Ball axis height along the board (inlet and outlet grade beyond it). */
	const yc = (x: number) =>
		x < P.xb0 ? -g * x : x > P.x2 ? yB - g * (x - P.x2) : yA + heightAt(x - P.xb0, Lb, yA - yB, g, g);
	const hw = (x: number, ri: number) => (x <= P.x1 ? P.W : x >= P.x2 ? ri : P.W + ((ri - P.W) * (x - P.x1)) / (P.x2 - P.x1));
	const ref = profileFor(design(DEFAULT_GEOMETRY));
	const wallH = (p: Profile) => 2 * p.rb + 2;
	const refBase = -P.dropU * HU - baseDepth(ref);
	const footprint: FootCell[] = [];
	for (let cx = 0; cx < 4; cx++)
		for (let cz = -1; cz <= 1; cz++) {
			if (cz !== 0 && cx * T >= P.x2) continue;
			footprint.push({ x: cx, z: cz, h0: Math.floor(refBase / HU), h1: Math.ceil((yc(cx * T) + wallH(ref)) / HU) + 1 });
		}
	return {
		id: 'pegboard',
		name: 'Peg board',
		family: 'track',
		description: `Wide sloping board of pegs: every ball bounces its own way down, then a funnel gathers them back into the track. 3 tiles wide, 4 long, ${P.dropU} steps down.`,
		footprint,
		entry: { x: 0, z: 0, dir: 0, h: 0 },
		exits: [{ x: 3, z: 0, dir: 0, h: -P.dropU }],
		paths,
		build(gs) {
			const prof = profileFor(gs);
			const { ri, ro, wall } = prof;
			const base = minPathY(paths) - baseDepth(prof);
			const wh = wallH(prof);
			const pegH = wh;
			// V floor in the funnel, nothing on the board
			const vee = (x: number) => 0.25 * Math.min(1, Math.max(0, (x - P.x1) / (P.x2 - P.x1)));
			const floor = (x: number, dz: number) => yc(x) - ri + vee(x) * dz;
			const outerHw = (x: number) => (x < P.xb0 - wall || x > P.x2 ? ro : hw(x, ri) + wall);
			// walls stay tall (and the floor a V) right out to the port: a ball still
			// circling when it leaves the funnel would hop out of a plain channel
			const outerTop = (x: number) => (x < P.xb0 - wall ? yc(x) + prof.top : yc(Math.max(x, P.xb0)) + wh);
			const zw = P.W + wall + 1;
			// pegs (and, in rows whose outer peg leaves too narrow a gap at the wall,
			// a slanted fence from the wall to it, so no ball wedges there) as 2D
			// distances with a height band; they are left standing in the board cut
			type Post = (x: number, y: number, z: number) => number;
			const posts: Post[] = [];
			const fence = (ax: number, az: number, bx: number, bz: number, r: number, y0: number, y1: number): Post => {
				const dx = bx - ax,
					dz = bz - az,
					dd = dx * dx + dz * dz || 1;
				return (x, y, z) => {
					const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / dd));
					return Math.max(Math.hypot(x - ax - dx * t, z - az - dz * t) - r, y0 - y, y - y1);
				};
			};
			const minGap = 2 * prof.rb + 2;
			P.rows.forEach((xr, i) => {
				const yf = yc(xr) - ri;
				const offs = i % 2 === 0 ? [-1.5, -0.5, 0.5, 1.5] : [-2, -1, 0, 1, 2];
				const outer = Math.max(...offs.map(Math.abs));
				for (const o of offs) {
					const z = MID + o * P.pitch + P.shift;
					if (Math.abs(z - MID) + P.pegR > P.W - 1) continue;
					posts.push(fence(xr, z, xr, z, P.pegR, yf - 2, yf + pegH));
					if (Math.abs(o) === outer && P.W - Math.abs(z - MID) - P.pegR < minGap) {
						const xa = xr - 12;
						posts.push(fence(xa, MID + Math.sign(z - MID) * (P.W + 1), xr, z, P.pegR, yf - 2, yc(xa) - ri + pegH));
					}
				}
			});
			const prims: Prim[] = [
				custom([0, base, MID - zw], [L, yA + wh + 1, MID + zw], (x, y, z) => Math.max(-x, x - L, base - y, y - outerTop(x), Math.abs(z - MID) - outerHw(x)), 'add'),
				custom([P.xb0, base, MID - P.W - 1], [L + 1, yA + wh + 8, MID + P.W + 1], (x, y, z) => {
					const dz = Math.abs(z - MID);
					const cut = Math.max(P.xb0 - x, x - (L + 1), dz - hw(x, ri), floor(x, dz) - y, y - (yc(x) + wh + 6));
					if (cut > 2) return cut;
					let post = Infinity;
					for (const f of posts) post = Math.min(post, f(x, y, z));
					return Math.max(cut, -post);
				}, 'sub')
			];
			const supports: SupportPoint[] = [];
			for (const [nx, nz] of [
				[MID, MID],
				[2 * T, -MID],
				[2 * T, MID],
				[2 * T, T + MID],
				[P.x2, MID]
			]) {
				const b = boss(nx, nz, base + SUPPORT.pegLen + 2, base, gs);
				prims.push(...b.prims);
				supports.push(b.support);
			}
			const chIn = { ...channel(inlet, prof), extEnd: 2 };
			const chOut = { ...channel(outlet, prof), extStart: 2 };
			return {
				bodies: [{ name: 'Peg board', role: 'static', print: true, spec: { prims, channels: [chIn, chOut] } }],
				supports,
				spawns: [],
				catches: []
			};
		}
	};
}

// ---------------------------------------------------------------------------
// Y splitter and flip-flop switch (same fork, the switch adds a lever)

function forkPaths(): Path[] {
	const drop = 3 * HU;
	return [
		buildPath(bezier([0, MID], [T, MID], [T, -MID], [2 * T, -MID]), { drop }),
		buildPath(bezier([0, MID], [T, MID], [T, T + MID], [2 * T, T + MID]), { drop })
	];
}

function splitterPart(): PartDef {
	const paths = forkPaths();
	const exits: PortDef[] = [
		{ x: 1, z: -1, dir: 0, h: -3 },
		{ x: 1, z: 1, dir: 0, h: -3 }
	];
	return {
		id: 'splitter',
		name: 'Y splitter',
		family: 'mechanical',
		description: 'Fork with a sharp divider: balls split depending on how they arrive.',
		footprint: footprintFromPaths(paths, [], true),
		entry: { x: 0, z: 0, dir: 0, h: 0 },
		exits,
		paths,
		build(g) {
			const prof = profileFor(g);
			const b = baseAndBosses(paths, prof, g);
			return {
				bodies: [{ name: 'Y splitter', role: 'static', print: true, spec: { prims: b.prims, channels: paths.map((p) => channel(p, prof)) } }],
				supports: b.supports,
				spawns: [],
				catches: []
			};
		}
	};
}

/** Flip-flop: the entry opens into a flat-floored chamber wide enough for a
 * ball to pass either side of a lever on a vertical pin. The lever's front arm
 * steers the ball to one side; on the way past, the ball pushes the rear arm
 * across, which swings the front arm over for the next ball. */
export const SWITCH = { x0: 12, x1: 52, pivotX: 30, front: 14, rear: 18, branchX: 48, lane: 10, exitDrop: 4 };

function switchPart(): PartDef {
	const S = SWITCH;
	const lead = buildPath(line([0, MID], [S.x0 + 2, MID]), { drop: (S.x0 + 2) * PORT_GRADE });
	const by = -PORT_GRADE * S.branchX;
	const branch = (side: -1 | 1) =>
		buildPath(bezier([S.branchX, MID + side * S.lane], [S.branchX + 35, MID + side * S.lane], [S.branchX + 35, MID + side * T], [3 * T, MID + side * T]), {
			y0: by,
			drop: S.exitDrop * HU + by
		});
	const branches = [branch(-1), branch(1)];
	const exits: PortDef[] = [
		{ x: 2, z: -1, dir: 0, h: -S.exitDrop },
		{ x: 2, z: 1, dir: 0, h: -S.exitDrop }
	];
	const paths = [lead, ...branches];
	const fp = footprintFromPaths(paths, [], true);
	const fpBase = Math.min(...fp.map((c) => c.h0));
	for (let x = 0; x < 2; x++) if (!fp.some((c) => c.x === x && c.z === 0)) fp.push({ x, z: 0, h0: fpBase, h1: 2 });
	return {
		id: 'switch',
		name: 'Flip-flop switch',
		family: 'mechanical',
		description: 'Sends balls left, right, left… A lever on a pin flips each time a ball passes.',
		footprint: fp,
		entry: { x: 0, z: 0, dir: 0, h: 0 },
		exits,
		paths,
		build(g) {
			const prof = profileFor(g);
			const ht = 1.25;
			const halfW = 2 * prof.rb + ht + 1.5;
			const floor = (x: number) => -PORT_GRADE * x - prof.ri;
			const k = 1 / Math.sqrt(1 + PORT_GRADE * PORT_GRADE);
			// full width is only needed where the ball rolls past the lever near the pivot; ahead of
			// it the front arm sweeps a narrow band, so the chamber tapers in from the channel
			const taper = 0.45;
			const hw = (x: number) => Math.min(halfW, Math.max(prof.ri + 1, halfW - taper * (S.pivotX - 2 - x)));
			const kz = 1 / Math.sqrt(1 + taper * taper);
			const chamber = (grow: number, cap: number, target: 'add' | 'sub', x0: number, x1: number): Prim =>
				custom([x0, floor(x1) - grow - 1, MID - halfW - grow], [x1, cap + 1, MID + halfW + grow], (x, y, z) =>
					Math.max((Math.abs(z - MID) - hw(x) - grow) * kz, (floor(x) - grow - y) * k, x0 - x, x - x1, y - cap), target);
			// one flat base under the channels and the chamber, so it prints chamber-up
			const base = minPathY(paths) - baseDepth(prof);
			const cw = (x: number) => hw(x) + prof.wall;
			const prims: Prim[] = [
				chamber(prof.wall, prof.top - PORT_GRADE * S.x0, 'add', S.x0, S.x1 + 2),
				chamber(0, prof.top + 2 * prof.rb, 'sub', S.x0 - 2, S.x1),
				skirt(paths, prof, base),
				custom([S.x0, base, MID - halfW - prof.wall], [S.x1 + 2, 0, MID + halfW + prof.wall], (x, y, z) =>
					Math.max((Math.abs(z - MID) - cw(x)) * kz, S.x0 - x, x - (S.x1 + 2), base - y, y - (floor(x) + 0.5)), 'add')
			];
			const supports: SupportPoint[] = [];
			const addBoss = (x: number, z: number) => {
				const b = boss(x, z, floor(x) - 0.5, base, g);
				prims.push(...b.prims);
				supports.push(b.support);
			};
			addBoss(S.x0 + 8, MID);
			addBoss(S.x1 - 4, MID);
			const bb = autoBosses(branches, prof, g, { endGap: 20, base });
			prims.push(...bb.prims);
			supports.push(...bb.supports);

			// the lever turns on a short piece of filament: a snug hole in the floor
			// holds it, the lever's hole spins freely on it
			const px = S.pivotX,
				py = -PORT_GRADE * px;
			// the filament doesn't scale with the print
			const pinR = LEVER_PIN.dia / 2 / scaleOf(g);
			const fl = floor(px) - py; // floor relative to pivot height
			const socketDepth = 6;
			prims.push(cylY(px, MID, pinR + 0.05, py + fl - socketDepth, py + fl + 0.5, 'sub'));
			const gate = {
				pivot: [px, py, MID] as V3,
				from: -S.front,
				to: S.rear,
				halfThickness: ht,
				y0: fl + 2.2 + S.front * PORT_GRADE, // clears the sloped floor across its swing
				y1: fl + 2 * prof.rb - 1,
				limit: (30 * Math.PI) / 180,
				heading: 0
			};
			const lever: Prim[] = [
				box([gate.from, gate.y0, -ht], [gate.to, gate.y1, ht], 'add'),
				cylY(0, 0, 3, gate.y0, gate.y1, 'add'),
				cylY(0, 0, pinR + g.tol + 0.1, gate.y0 - 1, gate.y1 + 1, 'sub')
			];
			const pinLen = Math.ceil((gate.y1 - (fl - socketDepth)) * scaleOf(g));
			const ch = paths.map((p) => channel(p, prof));
			ch[0].extEnd = 4;
			ch[1].extStart = 6;
			ch[2].extStart = 6;
			return {
				bodies: [
					{ name: 'Flip-flop switch', role: 'static', print: true, spec: { prims, channels: ch } },
					{ name: 'Switch lever', role: 'gate', print: true, origin: gate.pivot, gate, spec: { prims: lever, channels: [] } }
				],
				supports,
				spawns: [],
				catches: [],
				notes: [`Flip-flop switch: cut a ${pinLen} mm piece of ${LEVER_PIN.dia} mm filament, push it through the lever into the hole in the floor.`]
			};
		}
	};
}

// ---------------------------------------------------------------------------
// step lift: alternating fixed and moving slabs between two side walls. Every
// slab top slopes forward. With the moving comb down, a ball rolls from a fixed
// slab onto the next moving one; the comb rises past the following fixed slab
// and the ball rolls onto it. One step per cycle, any ball that fits the
// channel, no tight clearances for a ball to wedge in. A cam under the comb
// beam lifts it (gravity returns it); turn the crank or fit a small motor.

export interface LiftDims {
	steps: number; // fixed slabs above the entry
	t: number; // slab pitch along X
	x0: number; // first slab
	s: number; // height gained per fixed slab
	d: number; // slope drop across one slab top
	delta: number; // overlap margin at hand-over
	stroke: number;
	b0: number; // back-edge height of the virtual fixed slab F0 (the entry floor)
	half: number; // half the inner width between walls
	beamTop: number; // comb beam top (comb down)
	beamH: number;
	camE: number; // cam eccentricity (= stroke / 2)
	camR: number;
	camY: number; // cam axle height
	camX: number;
	baseB: number; // frame bottom
	wallTop: number;
	exitX: number;
	exitFloor: number;
	fixedH: number;
}

export function liftDims(riseU: number, prof: Profile): LiftDims {
	const steps = 4;
	const t = Math.max(9, prof.rb * 1.25);
	const x0 = 14;
	const d = t * Math.tan((8 * Math.PI) / 180);
	const delta = 1.5;
	const entryFloor = -PORT_GRADE * x0 - prof.ri;
	const exitX = x0 + 2 * steps * t;
	const exitFloor = riseU * HU + PORT_GRADE * (3 * T - exitX) - prof.ri;
	const b0 = entryFloor + d;
	const s = (exitFloor + 0.5 + d - b0) / steps;
	const stroke = s + 2 * delta + 2 * d;
	// fixed slabs reach below the moving slab tops beside them, so there is never
	// a gap under a step for a ball to drop into
	const fixedH = s + d + delta + 4;
	const beamH = 6;
	const beamTop = b0 + s - fixedH - 1.5 - stroke;
	const camE = stroke / 2;
	const camR = camE + 7;
	const camY = beamTop - beamH - camR + camE; // cam top touches the beam with the eccentric down
	const baseB = camY - camR - camE - 3;
	return {
		steps,
		t,
		x0,
		s,
		d,
		delta,
		stroke,
		b0,
		half: prof.ri,
		beamTop,
		beamH,
		camE,
		camR,
		camY,
		camX: x0 + steps * t,
		baseB,
		wallTop: b0 + steps * s + 2 * prof.rb + 4,
		exitX,
		exitFloor,
		fixedH
	};
}

/** Horizontal cylinder along Z. */
function cylZ(cx: number, cy: number, r: number, z0: number, z1: number, target: 'add' | 'sub'): Prim {
	return custom([cx - r, cy - r, z0], [cx + r, cy + r, z1], (x, y, z) => Math.max(Math.hypot(x - cx, y - cy) - r, z0 - z, z - z1), target);
}

/** Slab with a forward-sloping top (back edge at `top`, x from xa to xb). */
function slab(xa: number, xb: number, y0: number, top: number, d: number, z0: number, z1: number, target: 'add' | 'sub'): Prim {
	const k = d / (xb - xa);
	const n = Math.sqrt(1 + k * k);
	return custom([xa, y0, z0], [xb, top, z1], (x, y, z) => Math.max(xa - x, x - xb, y0 - y, (y - (top - k * (x - xa))) / n, z0 - z, z - z1), target);
}

function liftPart(riseU: number): PartDef {
	const id = `lift-${riseU}`;
	const name = `Step lift (+${riseU})`;
	const ref = liftDims(riseU, profileFor(DEFAULT_GEOMETRY));
	const fp: FootCell[] = [];
	for (let x = 0; x < 3; x++) fp.push({ x, z: 0, h0: Math.floor(ref.baseB / HU) - 1, h1: Math.ceil(ref.wallTop / HU) + 1 });
	const entryPath = buildPath(line([0, MID], [ref.x0, MID]), { drop: PORT_GRADE * ref.x0 });
	const exitPath = buildPath(line([ref.exitX, MID], [3 * T, MID]), { y0: riseU * HU + PORT_GRADE * (3 * T - ref.exitX), drop: PORT_GRADE * (3 * T - ref.exitX) });
	return {
		id,
		name,
		family: 'mechanical',
		description: `Step lift raising balls ${riseU} steps over 3 tiles. A cam lifts the moving comb; turn the crank or fit a small motor.`,
		footprint: fp,
		entry: { x: 0, z: 0, dir: 0, h: 0 },
		exits: [{ x: 2, z: 0, dir: 0, h: riseU }],
		paths: [entryPath, exitPath],
		build(g) {
			const prof = profileFor(g);
			const D = liftDims(riseU, prof);
			const { t, x0, d, half } = D;
			const gap = 0.3 + g.tol;
			const zi0 = MID - half,
				zi1 = MID + half;
			const zo0 = zi0 - prof.wall,
				zo1 = zi1 + prof.wall;
			const xEnd = D.exitX;
			const frame: Prim[] = [
				// side walls
				box([x0 - 1, D.baseB, zo0], [xEnd + 1, D.wallTop, zi0], 'add'),
				box([x0 - 1, D.baseB, zi1], [xEnd + 1, D.wallTop, zo1], 'add'),
				// end walls below the channels, so the frame is one piece
				box([x0 - 3, D.baseB, zo0], [x0 - 1, D.b0 - 12, zo1], 'add'),
				box([xEnd + 1, D.baseB, zo0], [xEnd + 3, D.exitFloor - 4, zo1], 'add'),
				// cam axle through both walls
				cylZ(D.camX, D.camY, 2 + g.tol, zo0 - 1, zo1 + 1, 'sub')
			];
			for (let i = 1; i <= D.steps; i++) {
				const xa = x0 + (2 * i - 1) * t + gap / 2,
					xb = x0 + 2 * i * t - gap / 2;
				const top = D.b0 + i * D.s;
				frame.push(slab(xa, xb, top - D.fixedH, top, d, zi0 - 0.5, zi1 + 0.5, 'add'));
			}
			// channel stubs beyond the end walls get a square bottom, so the
			// halves below print lying down without a curved overhang
			frame.push(skirt([entryPath], prof, minPathY([entryPath]) - prof.ro), skirt([exitPath], prof, minPathY([exitPath]) - prof.ro));
			const chIn = { ...channel(entryPath, prof), extEnd: 2 };
			const chOut = { ...channel(exitPath, prof), extStart: 2 };

			// The frame prints as two halves split down the middle (z = MID), each
			// lying on its outer wall: the step slabs then grow straight up off the
			// wall instead of hanging between the walls. Pegs in the slabs line the
			// halves up; glue them.
			const pegR = 1.5,
				pegL = 3;
			const pegs: [number, number][] = [];
			for (let i = 1; i <= D.steps; i++) pegs.push([x0 + (2 * i - 0.5) * t, D.b0 + i * D.s - D.fixedH / 2 - 1]);
			const lo: V3 = [-10, D.baseB - 10, 0],
				hi: V3 = [3 * T + 10, D.wallTop + 30, 0];
			const pegDist = (x: number, y: number, z: number, r: number, len: number) =>
				Math.min(...pegs.map(([px, py]) => Math.max(Math.hypot(x - px, y - py) - r, MID - 0.5 - z, z - (MID + len))));
			const nearHalf = custom([lo[0], lo[1], MID], [hi[0], hi[1], zo1 + 10], (x, y, z) => Math.max(MID - z, -pegDist(x, y, z, pegR, pegL)), 'sub');
			const farHalf = custom([lo[0], lo[1], zo0 - 10], [hi[0], hi[1], MID], (x, y, z) => z - MID, 'sub');
			const sockets = pegs.map(([px, py]) => cylZ(px, py, pegR + g.tol, MID - 1, MID + pegL + 0.5, 'sub'));

			// moving comb, modelled in its lowest position
			const comb: Prim[] = [box([x0 + gap / 2, D.beamTop - D.beamH, zi0 + gap], [xEnd - t - gap / 2, D.beamTop, zi1 - gap], 'add')];
			for (let i = 0; i < D.steps; i++) {
				const xa = x0 + 2 * i * t + gap / 2,
					xb = x0 + (2 * i + 1) * t - gap / 2;
				const top = D.b0 + i * D.s - d - D.delta;
				comb.push(slab(xa, xb, D.beamTop - 1, top, d, zi0 + gap, zi1 - gap, 'add'));
			}

			// base plate with pillar sockets; frame walls sit on it
			const base: Prim[] = [box([x0 - 3, D.baseB - 4, zo0], [xEnd + 3, D.baseB, zo1], 'add')];
			const supports: SupportPoint[] = [];
			for (let nx = NODE; nx < 3 * T; nx += NODE) {
				if (nx < x0 + 4 || nx > xEnd - 4) continue;
				base.push(cylY(nx, MID, SUPPORT.pegR + g.tol, D.baseB - 5, D.baseB - 4 + SUPPORT.pegLen, 'sub'));
				supports.push({ x: nx, y: D.baseB - 4, z: MID });
			}
			// the base is only 4 mm thick: give the sockets bosses
			for (const sp of supports) base.push(cylY(sp.x, sp.z, Math.min(SUPPORT.padR, half + prof.wall), sp.y, sp.y + SUPPORT.pegLen + 1.5, 'add'));

			// cam (eccentric disc) and crank, both on the axle
			const cam: Prim[] = [
				cylZ(D.camE, 0, D.camR, zi0 + gap, zi1 - gap, 'add'),
				cylZ(0, 0, 1.9 + g.tol / 2, zi0, zi1, 'sub')
			];
			const crank: Prim[] = [
				// axle through both walls (slides in from the crank side; the cam is a
				// snug fit on it)
				cylZ(0, 0, 1.9, zo0 - 1, zo1 + 5, 'add'),
				box([-4, -4, zo1 + 1], [22, 4, zo1 + 5], 'add'),
				custom([16, -3, zo1 + 4], [22, 3, zo1 + 18], (x, y, z) => Math.max(Math.hypot(x - 19, y) - 3, zo1 + 4 - z, z - zo1 - 18), 'add')
			];
			const spin = { center: [D.camX, D.camY, 0] as V3, axis: 'z' as const };
			return {
				bodies: [
					{ name: `${name} frame, half A`, role: 'static', print: true, joints: true, spec: { prims: [...frame, nearHalf], channels: [chIn, chOut] } },
					{ name: `${name} frame, half B`, role: 'static', print: true, joints: true, spec: { prims: [...frame, farHalf, ...sockets], channels: [chIn, chOut] } },
					{ name: `${name} base`, role: 'static', print: true, spec: { prims: base, channels: [] } },
					{ name: `${name} comb`, role: 'slider', print: true, slider: { stroke: D.stroke }, spec: { prims: comb, channels: [] } },
					{ name: `${name} cam`, role: 'cosmetic', print: true, origin: [D.camX, D.camY, 0], spin, spec: { prims: cam, channels: [] } },
					{ name: `${name} crank`, role: 'cosmetic', print: true, origin: [D.camX, D.camY, 0], spin, spec: { prims: crank, channels: [] } }
				],
				supports,
				spawns: [],
				catches: [],
				notes: [`${name}: glue the two frame halves together, pegs into sockets.`]
			};
		}
	};
}

// ---------------------------------------------------------------------------

function buildCatalog(): PartDef[] {
	const parts: PartDef[] = [hopper, funnel, catchTray];
	for (const t of TRACKS) {
		parts.push(trackPart(t, false));
		if (t.mirrorable) parts.push(trackPart(t, true));
	}
	parts.push(helixPart(1, 12, false), helixPart(1, 12, true), helixPart(2, 20, false), helixPart(2, 20, true));
	parts.push(dropPart(12), dropPart(24), pegboardPart());
	parts.push(splitterPart(), switchPart(), liftPart(12), liftPart(24));
	return parts;
}

export const PARTS: PartDef[] = buildCatalog();

// Fitted variants. Plain track (one channel, no mechanism) is made in a variant
// per pair of joint grades, so two slopes in a row join as one straight line
// and a level piece stays flat. Variant ids are `base~in~out`, grades in
// thousandths; the base id is the PORT_GRADE-both-ends version.

const FITTABLE = new Map<string, { spec: TrackSpec; mirrored: boolean; grade: number }>();
for (const t of TRACKS)
	if (t.plans.length === 1)
		for (const mirrored of t.mirrorable ? [false, true] : [false]) {
			const id = t.id + (t.mirrorable ? (mirrored ? '-l' : '-r') : '');
			FITTABLE.set(id, { spec: t, mirrored, grade: specGrade(t) });
		}

export function baseId(id: string): string {
	const i = id.indexOf('~');
	return i < 0 ? id : id.slice(0, i);
}

/** Average grade (drop per plan mm) of a plain track part, or null for parts
 * that always meet at PORT_GRADE (mechanisms, helices, start and end). */
export function fitGrade(id: string): number | null {
	return FITTABLE.get(baseId(id))?.grade ?? null;
}

const q = (g: number) => Math.round(g * 1000);

export function variantId(id: string, [g0, g1]: Grades): string {
	const b = baseId(id);
	const p = q(PORT_GRADE);
	if (!FITTABLE.has(b) || (q(g0) === p && q(g1) === p)) return b;
	return `${b}~${q(g0)}~${q(g1)}`;
}

const byId: Record<string, PartDef> = Object.fromEntries(PARTS.map((p) => [p.id, p]));
export const PART_BY_ID: Record<string, PartDef> = new Proxy(byId, {
	get(target, key) {
		if (typeof key !== 'string') return undefined;
		const hit = target[key];
		if (hit || !key.includes('~')) return hit;
		const [b, a, c] = key.split('~');
		const f = FITTABLE.get(b);
		const g0 = Number(a) / 1000,
			g1 = Number(c) / 1000;
		if (!f || !Number.isFinite(g0) || !Number.isFinite(g1) || g0 < 0 || g1 < 0 || g0 > 2 || g1 > 2) return undefined;
		const def = trackPart(f.spec, f.mirrored, [g0, g1]);
		if (def.id !== key) return undefined; // not in canonical form
		target[key] = def;
		return def;
	}
});

// Cached geometry per part + settings
const geoCache = new Map<string, PartGeometry>();
/** Dovetail joints at a part's ports: a tab under every exit and a matching
 * slot under every entry, each on a block under the channel end (so parts
 * without a solid base carry them too). The next piece drops onto the tab from
 * above; its slot's roof rests on the tab, which lines the two floors up. */
/** A joint at a grade other than PORT_GRADE (fitted track): its tab and slot
 * tilt with the channel. */
function isFitted(gr: number): boolean {
	return Math.abs(gr - PORT_GRADE) > 1e-3;
}

/** How much lower than usual a piece's base has to reach so the level bottom
 * of a tab tilted down at `gr` stays flush with it. Zero at PORT_GRADE. */
export function jointBaseDrop(gr: number): number {
	if (!isFitted(gr) || gr <= 0) return 0;
	const ro = profileFor(DEFAULT_GEOMETRY).ro;
	return ro * (Math.hypot(1, gr) - 1) + gr * JOINT.len;
}

/** Downhill grade of the channel at a port (where a path starts, for an
 * entry, or ends, for an exit); PORT_GRADE if no path ends there. */
function portGrade(part: PartDef, px: number, py: number, pz: number, exit: boolean): number {
	for (const p of part.paths) {
		const i = exit ? p.count - 1 : 0;
		if (Math.hypot(p.pts[i * 3] - px, p.pts[i * 3 + 1] - py, p.pts[i * 3 + 2] - pz) > 0.5) continue;
		const tx = p.tan[i * 3],
			ty = p.tan[i * 3 + 1],
			tz = p.tan[i * 3 + 2];
		return -ty / Math.max(1e-6, Math.hypot(tx, tz));
	}
	return PORT_GRADE;
}

export function jointPrims(part: PartDef, g: GeometrySettings): Prim[] {
	g = design(g);
	const prof = profileFor(g);
	const { len, neck, head, depth, gap } = JOINT;
	const tol = g.tol;
	const width = (a: number) => neck + (head - neck) * Math.min(1, Math.max(0, a / len));
	const ports: { port: PortDef; exit: boolean }[] = [...(part.entry ? [{ port: part.entry, exit: false }] : []), ...part.exits.map((port) => ({ port, exit: true }))];
	const prims: Prim[] = [];
	for (const { port, exit } of ports) {
		const [ux, uz] = DIR_VEC[port.dir];
		const side = exit ? 1 : -1;
		const px = (port.x + 0.5 + (side * ux) / 2) * T,
			pz = (port.z + 0.5 + (side * uz) / 2) * T,
			py = port.h * HU;
		// fitted track meets at its own grade: the joint follows the channel's
		// underside down the slope instead of sitting level
		const gr = portGrade(part, px, py, pz, exit);
		const fitted = isFitted(gr);
		const tilt = fitted ? gr : 0;
		const under = fitted ? prof.ro * Math.hypot(1, gr) : prof.ro;
		const top = py - under - gap,
			blockTop = py - under + 1;
		// bottoms stay level, at the tab tip's depth, flush with the base (which
		// fitted track lowers by jointBaseDrop to match)
		const bottom = py - prof.ro - depth - (exit ? jointBaseDrop(tilt) : 0);
		// a: along travel from the port, b: sideways; y lifted by the slope so the
		// shapes below are written as if the joint were level
		const ab = (x: number, y: number, z: number): [number, number, number] => {
			const a = (x - px) * ux + (z - pz) * uz;
			return [a, Math.abs(-(x - px) * uz + (z - pz) * ux), y + tilt * a];
		};
		const ext = prof.ro + 10;
		const min: V3 = [px - ext, bottom - 5 - tilt * 10, pz - ext],
			max: V3 = [px + ext, blockTop + 1 + tilt * 10, pz + ext];
		// block inside the piece behind the port
		const [b0, b1] = exit ? [-8, 0] : [0, 8];
		prims.push(
			custom(min, max, (x, y0, z) => {
				const [a, b, y] = ab(x, y0, z);
				return Math.max(b0 - a, a - b1, b - prof.ro, bottom - y0, y - blockTop);
			}, 'add')
		);
		if (exit)
			prims.push(
				custom(min, max, (x, y0, z) => {
					const [a, b, y] = ab(x, y0, z);
					return Math.max(-a - 0.5, a - len, b - width(a), bottom - y0, y - top);
				}, 'add')
			);
		else
			prims.push(
				custom(min, max, (x, y0, z) => {
					const [a, b, y] = ab(x, y0, z);
					return Math.max(-a - 1, a - (len + tol), b - width(a) - tol, bottom - 4 - y0, y - (top + tol));
				}, 'sub')
			);
	}
	return prims;
}

/** A part's bodies in design units (see REF_BALL), for any settings. */
export function partGeometry(part: PartDef, g: GeometrySettings): PartGeometry {
	g = design(g);
	const key = `${part.id}|${g.tol}|${g.scale}`;
	let v = geoCache.get(key);
	if (!v) {
		const raw = part.build(g);
		const flagged = raw.bodies.some((b) => b.joints);
		const jp = jointPrims(part, g);
		const bodies = raw.bodies.map((b, i) => ((flagged ? b.joints : i === 0) ? { ...b, spec: { ...b.spec, prims: [...b.spec.prims, ...jp] } } : b));
		v = { ...raw, bodies };
		geoCache.set(key, v);
	}
	return v;
}
