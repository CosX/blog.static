// Placed pieces, ports in world space, connectivity and validation. Pure data;
// no three.js.

import { HU, MIN_PORT_H, NODE, PORT_GRADE, TILE, DEFAULT_GEOMETRY, SUPPORT, type GeometrySettings } from './units';
import { PART_BY_ID, fitGrade, partGeometry, variantId } from './parts/catalog';
import { DIR_VEC, type Dir, type PartDef, type PortDef } from './parts/types';
import type { Affine } from './geometry/mesh';

export interface PlacedPiece {
	uid: number;
	part: string;
	x: number; // anchor cell
	z: number;
	h: number; // anchor height, HU
	rot: number; // quarter turns, +X towards +Z
}

export interface Layout {
	version: 1;
	name: string;
	pieces: PlacedPiece[];
	settings: GeometrySettings;
}

export function emptyLayout(name = 'Untitled run'): Layout {
	return { version: 1, name, pieces: [], settings: { ...DEFAULT_GEOMETRY } };
}

export function nextUid(l: Layout): number {
	return l.pieces.reduce((m, p) => Math.max(m, p.uid), 0) + 1;
}

// ---------------------------------------------------------------------------
// transforms

/** Rotate a cell index about cell (0, 0). */
export function rotCell(x: number, z: number, rot: number): [number, number] {
	let a = x,
		b = z;
	for (let i = 0; i < ((rot % 4) + 4) % 4; i++) [a, b] = [-b, a];
	return [a, b];
}

export function rotDir(d: Dir, rot: number): Dir {
	return (((d + rot) % 4) + 4) % 4 as Dir;
}

/** Local mm -> world mm for a placed piece. Rotation is about the centre of
 * local cell (0, 0). */
export function pieceAffine(p: Pick<PlacedPiece, 'x' | 'z' | 'h' | 'rot'>): Affine {
	const r = ((p.rot % 4) + 4) % 4;
	const c = TILE / 2;
	// +X -> +Z per quarter turn: (x, z) -> (-z, x)
	const cos = [1, 0, -1, 0][r],
		sin = [0, 1, 0, -1][r];
	// x' = c + cos*(x-c) - sin*(z-c);  z' = c + sin*(x-c) + cos*(z-c)
	const tx = c - cos * c + sin * c + p.x * TILE;
	const tz = c - sin * c - cos * c + p.z * TILE;
	return [cos, 0, -sin, tx, 0, 1, 0, p.h * HU, sin, 0, cos, tz];
}

export function applyAffine(t: Affine, v: [number, number, number]): [number, number, number] {
	return [
		t[0] * v[0] + t[1] * v[1] + t[2] * v[2] + t[3],
		t[4] * v[0] + t[5] * v[1] + t[6] * v[2] + t[7],
		t[8] * v[0] + t[9] * v[1] + t[10] * v[2] + t[11]
	];
}

export interface WorldPort {
	piece: number; // uid
	kind: 'entry' | 'exit';
	index: number;
	cell: [number, number];
	dir: Dir;
	h: number;
	/** Edge key shared by an exit and the entry that continues it. */
	key: string;
	/** World position of the port point (axis at the cell edge), mm. */
	pos: [number, number, number];
}

function edgeKey(cx: number, cz: number, dir: Dir, h: number, side: 1 | -1): string {
	const [dx, dz] = DIR_VEC[dir];
	return `${2 * cx + 1 + side * dx},${2 * cz + 1 + side * dz},${h},${dir}`;
}

export function worldPort(p: PlacedPiece, port: PortDef, kind: 'entry' | 'exit', index: number): WorldPort {
	const [lx, lz] = rotCell(port.x, port.z, p.rot);
	const cx = p.x + lx,
		cz = p.z + lz;
	const dir = rotDir(port.dir, p.rot);
	const h = p.h + port.h;
	const [dx, dz] = DIR_VEC[dir];
	const side = kind === 'exit' ? 1 : -1;
	return {
		piece: p.uid,
		kind,
		index,
		cell: [cx, cz],
		dir,
		h,
		key: edgeKey(cx, cz, dir, h, side),
		pos: [(cx + 0.5 + (side * dx) / 2) * TILE, h * HU, (cz + 0.5 + (side * dz) / 2) * TILE]
	};
}

export function piecePorts(p: PlacedPiece): WorldPort[] {
	const def = PART_BY_ID[p.part];
	if (!def) return [];
	const out: WorldPort[] = [];
	if (def.entry) out.push(worldPort(p, def.entry, 'entry', 0));
	def.exits.forEach((e, i) => out.push(worldPort(p, e, 'exit', i)));
	return out;
}

/** Placement that continues an open exit with `def`'s entry. */
export function placementForExit(def: PartDef, exit: WorldPort): Omit<PlacedPiece, 'uid' | 'part'> | null {
	if (!def.entry) return null;
	const rot = (((exit.dir - def.entry.dir) % 4) + 4) % 4;
	const [dx, dz] = DIR_VEC[exit.dir];
	const [ex, ez] = rotCell(def.entry.x, def.entry.z, rot);
	return { x: exit.cell[0] + dx - ex, z: exit.cell[1] + dz - ez, h: exit.h - def.entry.h, rot };
}

// ---------------------------------------------------------------------------
// occupancy

export interface Occ {
	x: number;
	z: number;
	h0: number;
	h1: number;
}

export function occupancy(p: Pick<PlacedPiece, 'part' | 'x' | 'z' | 'h' | 'rot'>): Occ[] {
	const def = PART_BY_ID[p.part];
	if (!def) return [];
	return def.footprint.map((c) => {
		const [lx, lz] = rotCell(c.x, c.z, p.rot);
		return { x: p.x + lx, z: p.z + lz, h0: p.h + c.h0, h1: p.h + c.h1 };
	});
}

export function overlaps(a: Occ[], b: Occ[]): boolean {
	for (const o of a) for (const q of b) if (o.x === q.x && o.z === q.z && o.h0 < q.h1 && q.h0 < o.h1) return true;
	return false;
}

export interface PlacementCheck {
	ok: boolean;
	reason?: string;
	collidesWith?: number[];
}

export function checkPlacement(l: Layout, cand: Omit<PlacedPiece, 'uid'>, ignore?: number): PlacementCheck {
	const def = PART_BY_ID[cand.part];
	if (!def) return { ok: false, reason: 'Unknown part' };
	const minH = Math.min(...def.exits.map((e) => e.h), def.entry?.h ?? Infinity) + cand.h;
	if (minH < MIN_PORT_H) return { ok: false, reason: 'Too low: raise the track or add a lift' };
	const occ = occupancy(cand);
	if (occ.some((o) => o.h0 < 0)) return { ok: false, reason: 'Too low: this part needs more room underneath' };
	const hits = l.pieces.filter((p) => p.uid !== ignore && overlaps(occ, occupancy(p))).map((p) => p.uid);
	if (hits.length) return { ok: false, reason: 'Collides with another piece', collidesWith: hits };
	return { ok: true };
}

// ---------------------------------------------------------------------------
// connectivity / validation

export interface Connections {
	/** exit key -> entry piece uid */
	linked: Map<string, { from: WorldPort; to: WorldPort }>;
	openExits: WorldPort[];
	openEntries: WorldPort[];
}

export function connections(l: Layout): Connections {
	const entries = new Map<string, WorldPort>();
	const exits: WorldPort[] = [];
	for (const p of l.pieces)
		for (const port of piecePorts(p)) {
			if (port.kind === 'entry') entries.set(port.key, port);
			else exits.push(port);
		}
	const linked = new Map<string, { from: WorldPort; to: WorldPort }>();
	const openExits: WorldPort[] = [];
	const used = new Set<string>();
	for (const e of exits) {
		const to = entries.get(e.key);
		if (to) {
			linked.set(e.key, { from: e, to });
			used.add(e.key);
		} else openExits.push(e);
	}
	const openEntries = [...entries.values()].filter((e) => !used.has(e.key));
	return { linked, openExits, openEntries };
}

/** Grade where two plain track pieces meet: their average grade, but flat
 * wherever a level piece is involved, and never more than 2.5x the gentler
 * one (keeps the height profile from overshooting into an uphill). */
function jointGrade(a: number, b: number): number {
	const lo = Math.min(a, b);
	if (lo <= 1e-9) return 0;
	return Math.min((a + b) / 2, 2.5 * lo);
}

/** Swap every plain track piece for the variant fitted to its neighbours:
 * joints between two plain pieces share a grade (so a row of the same slope is
 * one straight line), joints with anything else stay at PORT_GRADE, and open
 * ends take the piece's own grade. Returns `l` itself when nothing changes. */
export function fitGrades(l: Layout): Layout {
	const c = connections(l);
	const part = new Map(l.pieces.map((p) => [p.uid, p.part]));
	const ins = new Map<number, number>(),
		outs = new Map<number, number>();
	for (const { from, to } of c.linked.values()) {
		const a = fitGrade(part.get(from.piece)!),
			b = fitGrade(part.get(to.piece)!);
		const j = a === null || b === null ? PORT_GRADE : jointGrade(a, b);
		outs.set(from.piece, j);
		ins.set(to.piece, j);
	}
	let changed = false;
	const pieces = l.pieces.map((p) => {
		const own = fitGrade(p.part);
		if (own === null) return p;
		const id = variantId(p.part, [ins.get(p.uid) ?? own, outs.get(p.uid) ?? own]);
		if (id === p.part) return p;
		changed = true;
		return { ...p, part: id };
	});
	return changed ? { ...l, pieces } : l;
}

export interface Issue {
	level: 'warn' | 'error';
	message: string;
	piece?: number;
}

export function validate(l: Layout): Issue[] {
	const issues: Issue[] = [];
	const c = connections(l);
	const funnels = l.pieces.filter((p) => PART_BY_ID[p.part]?.catchesFromAbove);
	for (const e of c.openExits) {
		// an open end above a funnel is a deliberate drop
		const overFunnel = funnels.some((f) => occupancy(f).some((o) => o.x === e.cell[0] + DIR_VEC[e.dir][0] && o.z === e.cell[1] + DIR_VEC[e.dir][1] && o.h1 <= e.h));
		if (!overFunnel) issues.push({ level: 'warn', message: 'Open track end: balls will fall off here', piece: e.piece });
	}
	for (const e of c.openEntries) issues.push({ level: 'warn', message: 'Nothing feeds this piece', piece: e.piece });
	for (let i = 0; i < l.pieces.length; i++)
		for (let j = i + 1; j < l.pieces.length; j++)
			if (overlaps(occupancy(l.pieces[i]), occupancy(l.pieces[j])))
				issues.push({ level: 'error', message: 'Pieces overlap', piece: l.pieces[j].uid });
	for (const m of supportPlan(l).missing) issues.push({ level: 'warn', message: 'No room for a support under this piece (a track below is in the way)', piece: m.piece });
	for (const p of l.pieces)
		if (fitGrade(p.part) === 0 && p.part !== variantId(p.part, [0, 0]))
			issues.push({ level: 'warn', message: 'Level track joined straight to a mechanism, hopper or helix dips and climbs a little: put a gentle or slope piece between', piece: p.uid });
	if (!l.pieces.some((p) => PART_BY_ID[p.part]?.id === 'hopper')) issues.push({ level: 'warn', message: 'No start hopper: add one to release balls' });
	return issues;
}

// ---------------------------------------------------------------------------
// supports

export interface Pillar {
	piece: number;
	x: number; // world mm
	z: number;
	top: number; // socket bottom height, mm (pillar body ends here, peg continues up)
}

/** A beam across a lower track, on two pillar legs. It carries the support
 * that had no straight way down, and any neighbour whose pillar stood where a
 * leg goes: each carried support gets a peg on top of the beam, raised on a
 * pedestal to its socket. The legs' pegs go into sockets under the beam ends. */
export interface Bridge {
	piece: number;
	x: number; // beam centre, world mm
	z: number;
	top: number; // beam top, mm
	angle: number; // beam direction in plan: (cos, sin) along (x, z)
	span: number; // leg to leg, mm
	pegs: { at: number; rise: number }[]; // along the beam from its centre; pedestal height
}

export interface SupportPlan {
	pillars: Pillar[]; // includes bridge legs
	bridges: Bridge[];
	/** Supports with no way down (no straight pillar, no bridge fits). */
	missing: { piece: number; x: number; z: number }[];
}

export type PieceOcc = { uid: number; occ: Occ[] };

/** Would a pillar at (x, z) up to `top` mm pass through a piece? */
function pillarBlocked(occs: PieceOcc[], x: number, z: number, top: number, skip: number): boolean {
	const r = SUPPORT.pillarR + 0.5;
	const topH = top / HU;
	return occs.some(
		(o) =>
			o.uid !== skip &&
			o.occ.some((c) => {
				const nx = Math.max(c.x * TILE, Math.min(x, (c.x + 1) * TILE));
				const nz = Math.max(c.z * TILE, Math.min(z, (c.z + 1) * TILE));
				return Math.hypot(nx - x, nz - z) < r && c.h0 < topH;
			})
	);
}

/** Does a beam (segment a-b in plan, from `bottom` to `top` mm) run through
 * any piece not in `skip`, or too close over one for a ball to pass under? */
function beamBlocked(occs: PieceOcc[], a: [number, number], b: [number, number], bottom: number, top: number, skip: Set<number>): boolean {
	const w = SUPPORT.beamW / 2;
	const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
	const ux = (b[0] - a[0]) / len,
		uz = (b[1] - a[1]) / len;
	return occs.some(
		(o) =>
			!skip.has(o.uid) &&
			o.occ.some((c) => {
				if (c.h0 * HU >= top || c.h1 * HU + SUPPORT.beamClear <= bottom) return false;
				// sample along the beam, ends included (they reach w past the legs)
				for (let t = -w; t <= len + w; t += 2) {
					const x = a[0] + ux * t,
						z = a[1] + uz * t;
					const nx = Math.max(c.x * TILE, Math.min(x, (c.x + 1) * TILE));
					const nz = Math.max(c.z * TILE, Math.min(z, (c.z + 1) * TILE));
					if (Math.hypot(nx - x, nz - z) < w) return true;
				}
				return false;
			})
	);
}

/** Does a column at (x, z) of radius `r`, between `bottom` and `top` mm, run
 * through any piece other than `skip`? */
export function columnBlocked(occs: PieceOcc[], x: number, z: number, r: number, bottom: number, top: number, skip: number): boolean {
	return occs.some(
		(o) =>
			o.uid !== skip &&
			o.occ.some((c) => {
				if (c.h0 * HU >= top || c.h1 * HU <= bottom) return false;
				const nx = Math.max(c.x * TILE, Math.min(x, (c.x + 1) * TILE));
				const nz = Math.max(c.z * TILE, Math.min(z, (c.z + 1) * TILE));
				return Math.hypot(nx - x, nz - z) < r;
			})
	);
}

/** Leg offsets from the centre (half the beam), shortest first. */
const LEG_OFFSETS: [number, number][] = (() => {
	const out: [number, number][] = [];
	for (let i = -2; i <= 2; i++)
		for (let j = 0; j <= 2; j++) {
			if (j === 0 && i <= 0) continue;
			out.push([i * NODE, j * NODE]);
		}
	return out.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
})();

/** Tallest pedestal a beam may carry a peg on. */
const MAX_RISE = 40;

/** Pillars from the baseplate (top at y = 0) to every support point. Where a
 * straight pillar would pass through another piece (track over track), a
 * bridge spans the piece below instead. */
export function supportPlan(l: Layout): SupportPlan {
	const plan: SupportPlan = { pillars: [], bridges: [], missing: [] };
	const occs: PieceOcc[] = l.pieces.map((p) => ({ uid: p.uid, occ: occupancy(p) }));
	const key = (x: number, z: number) => `${Math.round(x)},${Math.round(z)}`;
	// node -> what stands there: a straight pillar (may be taken over by a beam) or a leg
	const at = new Map<string, { pillar: Pillar; leg: boolean }>();
	const blocked: Pillar[] = [];
	for (const p of l.pieces) {
		const def = PART_BY_ID[p.part];
		if (!def) continue;
		const geo = partGeometry(def, l.settings);
		const t = pieceAffine(p);
		for (const s of geo.supports) {
			const [x, y, z] = applyAffine(t, [s.x, s.y, s.z]);
			if (y < 1) continue;
			const pl = { piece: p.uid, x, z, top: y };
			if (pillarBlocked(occs, x, z, y, p.uid)) blocked.push(pl);
			else if (!at.has(key(x, z))) at.set(key(x, z), { pillar: pl, leg: false });
		}
	}
	const { beamH } = SUPPORT;
	for (const b of blocked) {
		let done = false;
		for (const [dx, dz] of LEG_OFFSETS) {
			const legs: [number, number][] = [
				[b.x - dx, b.z - dz],
				[b.x + dx, b.z + dz]
			];
			const taken = legs.map(([x, z]) => at.get(key(x, z)));
			if (taken.some((t) => t?.leg)) continue;
			const carried = [b, ...taken.filter((t) => t).map((t) => t!.pillar)];
			const top = Math.min(...carried.map((c) => c.top));
			const legTop = top - beamH;
			if (legTop < 2 || carried.some((c) => c.top - top > MAX_RISE)) continue;
			if (legs.some(([x, z]) => pillarBlocked(occs, x, z, legTop, -1))) continue;
			// the beam passes under everything it carries; it must clear the rest
			if (beamBlocked(occs, legs[0], legs[1], legTop, top, new Set(carried.map((c) => c.piece)))) continue;
			// each pedestal climbs from the beam to its piece without touching another
			const pr = (SUPPORT.beamW / 2) * Math.SQRT2 + 0.5;
			if (carried.some((c) => c.top - top > 0.05 && columnBlocked(occs, c.x, c.z, pr, top, c.top, c.piece))) continue;
			const half = Math.hypot(dx, dz);
			const angle = Math.atan2(dz, dx);
			const pegs = carried.map((c) => ({ at: Math.round(((c.x - b.x) * dx + (c.z - b.z) * dz) / half), rise: Math.round((c.top - top) * 10) / 10 }));
			plan.bridges.push({ piece: b.piece, x: b.x, z: b.z, top, angle, span: 2 * half, pegs });
			for (const [x, z] of legs) at.set(key(x, z), { pillar: { piece: b.piece, x, z, top: legTop }, leg: true });
			done = true;
			break;
		}
		if (!done) plan.missing.push({ piece: b.piece, x: b.x, z: b.z });
	}
	plan.pillars = [...at.values()].map((v) => v.pillar);
	return plan;
}

/** Every pillar, bridge legs included. */
export function pillars(l: Layout): Pillar[] {
	return supportPlan(l).pillars;
}

/** Bounding box of all pieces in cells. */
export function cellBounds(l: Layout): { x0: number; z0: number; x1: number; z1: number } | null {
	if (!l.pieces.length) return null;
	let x0 = Infinity,
		z0 = Infinity,
		x1 = -Infinity,
		z1 = -Infinity;
	for (const p of l.pieces)
		for (const o of occupancy(p)) {
			x0 = Math.min(x0, o.x);
			z0 = Math.min(z0, o.z);
			x1 = Math.max(x1, o.x);
			z1 = Math.max(z1, o.z);
		}
	return { x0, z0, x1, z1 };
}

// ---------------------------------------------------------------------------
// serialisation

export function serialize(l: Layout): string {
	return JSON.stringify(l, null, 1);
}

export function deserialize(text: string): Layout {
	const raw = JSON.parse(text);
	if (!raw || raw.version !== 1 || !Array.isArray(raw.pieces)) throw new Error('Not a marble run file');
	const settings: GeometrySettings = {
		ballDia: clampNum(raw.settings?.ballDia, 10, 25, DEFAULT_GEOMETRY.ballDia),
		tol: clampNum(raw.settings?.tol, 0, 1, DEFAULT_GEOMETRY.tol)
	};
	const pieces: PlacedPiece[] = [];
	for (const p of raw.pieces) {
		if (!PART_BY_ID[p.part]) continue;
		pieces.push({ uid: p.uid | 0, part: p.part, x: p.x | 0, z: p.z | 0, h: p.h | 0, rot: ((p.rot | 0) % 4 + 4) % 4 });
	}
	return fitGrades({ version: 1, name: String(raw.name ?? 'Untitled run').slice(0, 80), pieces, settings });
}

function clampNum(v: unknown, lo: number, hi: number, def: number): number {
	const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
	return Math.max(lo, Math.min(hi, n));
}

/** Append pieces by chaining parts from an open exit (for examples/tests). */
export function chainParts(l: Layout, start: Omit<PlacedPiece, 'uid'>, parts: string[]): Layout {
	let uid = nextUid(l);
	const pieces = [...l.pieces, { ...start, uid: uid++ }];
	let cur = pieces[pieces.length - 1];
	for (const id of parts) {
		const def = PART_BY_ID[id];
		const exit = piecePorts(cur).find((p) => p.kind === 'exit');
		if (!def || !exit) throw new Error(`cannot chain ${id}`);
		const pl = placementForExit(def, exit);
		if (!pl) throw new Error(`${id} has no entry`);
		cur = { ...pl, part: id, uid: uid++ };
		pieces.push(cur);
	}
	return fitGrades({ ...l, pieces });
}

// ---------------------------------------------------------------------------
// sections: moving many pieces at once

export interface GroupMove {
	dx?: number;
	dz?: number;
	dh?: number;
	/** quarter turns about the section's middle cell */
	turn?: number;
}

/** The selected pieces after a move, keyed by uid. A turn rotates every anchor
 * about one pivot cell and adds the turn to each piece, so joints inside the
 * section stay joined. */
export function moveGroup(l: Layout, uids: number[], m: GroupMove): Map<number, PlacedPiece> {
	const sel = new Set(uids);
	const pieces = l.pieces.filter((p) => sel.has(p.uid));
	const out = new Map<number, PlacedPiece>();
	if (!pieces.length) return out;
	const turn = (((m.turn ?? 0) % 4) + 4) % 4;
	const px = Math.round(pieces.reduce((s, p) => s + p.x, 0) / pieces.length);
	const pz = Math.round(pieces.reduce((s, p) => s + p.z, 0) / pieces.length);
	for (const p of pieces) {
		const [rx, rz] = rotCell(p.x - px, p.z - pz, turn);
		out.set(p.uid, {
			...p,
			x: px + rx + (m.dx ?? 0),
			z: pz + rz + (m.dz ?? 0),
			h: p.h + (m.dh ?? 0),
			rot: (p.rot + turn) % 4
		});
	}
	return out;
}

/** Can the moved section go there? Checked against everything outside it. */
export function checkGroup(l: Layout, moved: Map<number, PlacedPiece>): PlacementCheck {
	const rest: Layout = { ...l, pieces: l.pieces.filter((p) => !moved.has(p.uid)) };
	for (const p of moved.values()) {
		const c = checkPlacement(rest, p);
		if (!c.ok) return { ...c, reason: `${PART_BY_ID[p.part]?.name ?? 'A piece'}: ${c.reason}` };
	}
	return { ok: true };
}

export function applyGroup(l: Layout, moved: Map<number, PlacedPiece>): Layout {
	return { ...l, pieces: l.pieces.map((p) => moved.get(p.uid) ?? p) };
}

/** Pieces joined to `uid`: the whole connected run, or only what the ball
 * reaches after it (`downstream`, the piece itself included). */
export function section(l: Layout, uids: number[], scope: 'run' | 'downstream'): number[] {
	const next = new Map<number, number[]>();
	const add = (a: number, b: number) => next.set(a, [...(next.get(a) ?? []), b]);
	for (const { from, to } of connections(l).linked.values()) {
		add(from.piece, to.piece);
		if (scope === 'run') add(to.piece, from.piece);
	}
	const seen = new Set(uids);
	const queue = [...uids];
	while (queue.length) {
		const u = queue.shift()!;
		for (const v of next.get(u) ?? [])
			if (!seen.has(v)) {
				seen.add(v);
				queue.push(v);
			}
	}
	return l.pieces.filter((p) => seen.has(p.uid)).map((p) => p.uid);
}

/** Joints that were connected before and are not after. */
export function brokenJoints(before: Layout, after: Layout): number {
	const a = connections(after).linked;
	const pairs = new Set([...a.values()].map((x) => `${x.from.piece}>${x.to.piece}`));
	let n = 0;
	for (const x of connections(before).linked.values()) if (!pairs.has(`${x.from.piece}>${x.to.piece}`)) n++;
	return n;
}

/** How many height units a candidate is short of the floor (0 if it fits). */
export function floorShortfall(cand: Omit<PlacedPiece, 'uid'>): number {
	const def = PART_BY_ID[cand.part];
	if (!def) return 0;
	const minH = Math.min(...def.exits.map((e) => e.h), def.entry?.h ?? Infinity) + cand.h;
	const minOcc = Math.min(...occupancy(cand).map((o) => o.h0));
	return Math.max(0, MIN_PORT_H - minH, -minOcc);
}

/** When the next piece would go below the floor, raise the whole run it joins
 * (every piece connected to `fromUid`) just enough for it to fit. Returns the
 * raised layout and the raised candidate, or why it can't. */
export function raiseToFit(
	l: Layout,
	cand: Omit<PlacedPiece, 'uid'>,
	fromUid: number
): { ok: true; layout: Layout; cand: Omit<PlacedPiece, 'uid'>; dh: number } | { ok: false; reason: string } {
	const dh = floorShortfall(cand);
	if (!dh) return { ok: false, reason: 'Fits already' };
	const uids = section(l, [fromUid], 'run');
	const moved = moveGroup(l, uids, { dh });
	const g = checkGroup(l, moved);
	if (!g.ok) return { ok: false, reason: `Too low, and the run can't be raised: ${g.reason?.toLowerCase() ?? 'blocked'}` };
	const next = applyGroup(l, moved);
	const raised = { ...cand, h: cand.h + dh };
	const c = checkPlacement(next, raised);
	if (!c.ok) return { ok: false, reason: `Too low, and raising the run makes it collide: ${c.reason?.toLowerCase() ?? 'blocked'}` };
	return { ok: true, layout: next, cand: raised, dh };
}

/** How many height units a piece could go down before it hits the floor. */
export function floorSlack(p: Omit<PlacedPiece, 'uid'>): number {
	const def = PART_BY_ID[p.part];
	if (!def) return 0;
	const minH = Math.min(...def.exits.map((e) => e.h), def.entry?.h ?? Infinity) + p.h;
	const minOcc = Math.min(...occupancy(p).map((o) => o.h0));
	return Math.max(0, Math.min(minH - MIN_PORT_H, minOcc));
}

/** Auto-bottom: lower every connected run as far as it goes, so the pillars
 * under it are as short as they can be. Runs go lowest first (one stacked on
 * another can then follow it down). A run stops above anything it would hit,
 * and short of turning a deliberate drop into a funnel into an open end.
 * Returns the layout and how many runs moved. */
export function settleRuns(l: Layout): { layout: Layout; moved: number } {
	let cur = l;
	let moved = 0;
	const warns = (x: Layout) => validate(x).length;
	for (let pass = 0; pass < 4; pass++) {
		const seen = new Set<number>();
		const runs: number[][] = [];
		for (const p of cur.pieces) {
			if (seen.has(p.uid)) continue;
			const run = section(cur, [p.uid], 'run');
			run.forEach((u) => seen.add(u));
			runs.push(run);
		}
		const byUid = new Map(cur.pieces.map((p) => [p.uid, p]));
		const low = (run: number[]) => Math.min(...run.map((u) => byUid.get(u)!.h));
		runs.sort((a, b) => low(a) - low(b));
		let changed = false;
		for (const run of runs) {
			const pieces = run.map((u) => cur.pieces.find((p) => p.uid === u)!);
			const slack = Math.min(...pieces.map(floorSlack));
			if (slack <= 0) continue;
			const before = warns(cur);
			for (let d = slack; d > 0; d--) {
				const m = moveGroup(cur, run, { dh: -d });
				if (!checkGroup(cur, m).ok) continue;
				const next = applyGroup(cur, m);
				if (warns(next) > before) continue;
				cur = next;
				moved++;
				changed = true;
				break;
			}
		}
		if (!changed) break;
	}
	return { layout: cur, moved };
}
