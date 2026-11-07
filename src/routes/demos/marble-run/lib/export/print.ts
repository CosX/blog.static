// Turn a layout into printable units: every part body, pillars (in segments
// when long) and bed-sized baseplate tiles. Each unit is oriented for printing,
// measured for overhang and stability, and packed onto build plates.

import type { Layout } from '../track';
import { cellBounds, supportPlan } from '../track';
import { PART_BY_ID, partGeometry } from '../parts/catalog';
import { meshBody } from '../geometry/sdf';
import { baseplateMesh, bridgeMesh, pillarSegments } from '../geometry/supports';
import {
	bounds,
	mulAffine,
	rotationX,
	rotationY,
	rotationZ,
	scaling,
	transformMesh,
	translation,
	triCount,
	type Affine,
	type MeshData
} from '../geometry/mesh';
import { NODE, SUPPORT, TILE, scaleOf } from '../units';

export interface PrintOptions {
	bed: [number, number, number]; // x, y (depth), z (height), mm
	/** Voxel size for meshing parts, mm. Smaller = smoother, bigger files. */
	resolution: number;
	parts: boolean;
	pillars: boolean;
	baseplate: boolean;
	gap: number;
}

export const DEFAULT_PRINT: PrintOptions = {
	bed: [256, 256, 256],
	resolution: 0.6,
	parts: true,
	pillars: true,
	baseplate: true,
	gap: 5
};

export type UnitKind = 'part' | 'pillar' | 'bridge' | 'baseplate';

/** One distinct printable shape, already oriented (Z up, resting on z = 0,
 * min corner at the origin) and how many to print. */
export interface PrintUnit {
	key: string;
	name: string;
	kind: UnitKind;
	mesh: MeshData; // Z up
	count: number;
	size: [number, number, number];
	note?: string;
	/** As oriented: overhang flatter than 40° from horizontal that needs support, the area
	 * touching the bed, both mm², and the print height, mm. */
	stats: { overhang: number; bed: number; height: number };
	/** What to watch when printing it, if anything. */
	risks: string[];
}

export interface PlateItem {
	unit: number; // index into units
	x: number;
	y: number;
	rotated: boolean; // 90° about Z to fit
}

export interface PrintPlan {
	units: PrintUnit[];
	plates: PlateItem[][];
	warnings: string[];
	/** Assembly notes for the parts list. */
	notes: string[];
}

/** Y-up (editor) to Z-up (printer): (x, y, z) -> (x, -z, y). */
export const Y_TO_Z: Affine = rotationX(Math.PI / 2);

/** Narrowest down-facing patch that counts as needing support: anything
 * thinner (the ridge of a 45° tunnel roof, the tip of a socket) bridges. */
const BRIDGE_W = 2;

function downArea(m: MeshData): { over: number; base: number } {
	const p = m.positions,
		ix = m.indices;
	let minZ = Infinity;
	for (let i = 2; i < p.length; i += 3) minZ = Math.min(minZ, p[i]);
	let base = 0;
	const down: number[] = [];
	const area = new Map<number, number>();
	for (let i = 0; i < ix.length; i += 3) {
		const a = ix[i] * 3,
			b = ix[i + 1] * 3,
			c = ix[i + 2] * 3;
		const ux = p[b] - p[a],
			uy = p[b + 1] - p[a + 1],
			uz = p[b + 2] - p[a + 2];
		const vx = p[c] - p[a],
			vy = p[c + 1] - p[a + 1],
			vz = p[c + 2] - p[a + 2];
		const nx = uy * vz - uz * vy,
			ny = uz * vx - ux * vz,
			nz = ux * vy - uy * vx;
		const len = Math.hypot(nx, ny, nz);
		if (!len) continue;
		const zmax = Math.max(p[a + 2], p[b + 2], p[c + 2]);
		// faces tipped more than 50° from vertical (45° walls print fine)
		if (nz / len < -0.766) {
			if (zmax < minZ + 0.6) base += len / 2;
			else {
				down.push(i);
				area.set(i, len / 2);
			}
		}
	}
	// group the overhanging faces into patches that share an edge; a patch
	// counts when it is wider (area over its length) than a bridge
	const parent = new Map<number, number>(down.map((t) => [t, t]));
	const find = (t: number): number => {
		let r = t;
		while (parent.get(r) !== r) r = parent.get(r)!;
		parent.set(t, r);
		return r;
	};
	const byEdge = new Map<string, number>();
	for (const t of down)
		for (let k = 0; k < 3; k++) {
			const u = ix[t + k],
				v = ix[t + ((k + 1) % 3)];
			const key = u < v ? `${u},${v}` : `${v},${u}`;
			const o = byEdge.get(key);
			if (o === undefined) byEdge.set(key, t);
			else parent.set(find(o), find(t));
		}
	type Patch = { area: number; x0: number; x1: number; y0: number; y1: number };
	const patches = new Map<number, Patch>();
	for (const t of down) {
		const r = find(t);
		let q = patches.get(r);
		if (!q) patches.set(r, (q = { area: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }));
		q.area += area.get(t)!;
		for (let k = 0; k < 3; k++) {
			const v = ix[t + k] * 3;
			q.x0 = Math.min(q.x0, p[v]);
			q.x1 = Math.max(q.x1, p[v]);
			q.y0 = Math.min(q.y0, p[v + 1]);
			q.y1 = Math.max(q.y1, p[v + 1]);
		}
	}
	let over = 0;
	for (const q of patches.values()) if (q.area > BRIDGE_W * Math.max(1, Math.hypot(q.x1 - q.x0, q.y1 - q.y0))) over += q.area;
	return { over, base };
}

/** Rest the mesh on z = 0 with its min corner at the origin. */
function settle(m: MeshData): MeshData {
	const b = bounds(m);
	return transformMesh(m, translation(-b.min[0], -b.min[1], -b.min[2]));
}

/** Try a few orientations (as built, upside down, and those tipped so the
 * mesh's lowest broad face lands flat) and keep the one with the least
 * overhang to support. `m` is Z up. */
export function orientForPrint(m: MeshData, extra: Affine[] = []): { mesh: MeshData; note: string } {
	const cands: { t: Affine; note: string }[] = [
		{ t: rotationX(0), note: 'as built' },
		{ t: rotationX(Math.PI), note: 'upside down' },
		{ t: rotationX(Math.PI / 2), note: 'on its side' },
		{ t: rotationX(-Math.PI / 2), note: 'on its side' },
		{ t: rotationY(Math.PI / 2), note: 'on its end' },
		{ t: rotationY(-Math.PI / 2), note: 'on its end' },
		...extra.map((t) => ({ t, note: 'tilted flat' })),
		...extra.map((t) => ({ t: mulAffine(rotationX(Math.PI), t), note: 'tilted, upside down' }))
	];
	let best: { mesh: MeshData; note: string; score: number } | null = null;
	for (const c of cands) {
		const mm = settle(transformMesh(m, c.t));
		const { over, base } = downArea(mm);
		const h = bounds(mm).max[2];
		// standing tall on a small footprint tips over or comes loose mid-print
		const tall = Math.max(0, h - 3 * Math.sqrt(Math.max(base, 1)));
		const score = over - 0.3 * base + h * 2 + tall * 30;
		if (!best || score < best.score) best = { mesh: mm, note: c.note, score };
	}
	return { mesh: best!.mesh, note: best!.note };
}

/** Tilts that bring a part's entry->exit chord level (sloped straights). */
function chordTilts(partId: string): Affine[] {
	const def = PART_BY_ID[partId];
	if (!def || def.paths.length !== 1) return [];
	const p = def.paths[0];
	const n = p.count - 1;
	const dx = p.pts[n * 3] - p.pts[0],
		dy = p.pts[n * 3 + 1] - p.pts[1],
		dz = p.pts[n * 3 + 2] - p.pts[2];
	const run = Math.hypot(dx, dz);
	if (run < 1 || Math.abs(dy) < 2) return [];
	// in Z-up coords the chord runs along (dx, -dz) in plan and dy up
	const yaw = Math.atan2(-dz, dx);
	const pitch = Math.atan2(dy, run);
	// yaw the chord onto +X, then pitch it level about Y, then yaw back
	return [mulAffine(rotationZ(yaw), mulAffine(rotationY(pitch), rotationZ(-yaw)))];
}

function size(m: MeshData): [number, number, number] {
	const b = bounds(m);
	return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
}

/** Lying on the face the pegs sit flush with: pillar axis along X. */
const LYING: Affine = [0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0];

function measure(m: MeshData): Pick<PrintUnit, 'stats' | 'risks'> {
	const { over, base } = downArea(m);
	const height = bounds(m).max[2];
	const risks: string[] = [];
	if (over > 150) risks.push(`needs support under about ${Math.round(over / 100)} cm²`);
	if (height > 25 && height > 4 * Math.sqrt(Math.max(base, 1))) risks.push(`${Math.round(height)} mm tall on ${Math.round(base)} mm² of bed: use a brim`);
	return { stats: { overhang: over, bed: base, height }, risks };
}

export interface PlanProgress {
	(done: number, total: number, label: string): void;
}

export function buildPrintPlan(layout: Layout, opts: PrintOptions, progress?: PlanProgress): PrintPlan {
	const g = layout.settings;
	// geometry is designed around the reference marble; prints are scaled to the
	// chosen one, meshed at the voxel size asked for in printed mm
	const s = scaleOf(g);
	const OUT = mulAffine(Y_TO_Z, scaling(s));
	const res = (r: number) => r / s;
	const units: PrintUnit[] = [];
	const warnings: string[] = [];
	const byKey = new Map<string, PrintUnit>();
	const notes = new Set<string>();
	const add = (key: string, make: () => Omit<PrintUnit, 'count' | 'key' | 'size' | 'stats' | 'risks'>) => {
		const u = byKey.get(key);
		if (u) {
			u.count++;
			return;
		}
		const v = make();
		const nu: PrintUnit = { ...v, ...measure(v.mesh), key, count: 1, size: size(v.mesh) };
		byKey.set(key, nu);
		units.push(nu);
	};

	// distinct part bodies first (the slow bit), with progress
	const wanted: { part: string; body: number }[] = [];
	if (opts.parts)
		for (const p of layout.pieces) {
			const def = PART_BY_ID[p.part];
			if (!def) continue;
			const geo = partGeometry(def, g);
			geo.notes?.forEach((n) => notes.add(n));
			geo.bodies.forEach((b, i) => b.print && wanted.push({ part: def.id, body: i }));
		}
	const distinct = [...new Map(wanted.map((w) => [`${w.part}|${w.body}`, w])).values()];
	let done = 0;
	for (const w of wanted) {
		const key = `part|${w.part}|${w.body}`;
		add(key, () => {
			const def = PART_BY_ID[w.part];
			const body = partGeometry(def, g).bodies[w.body];
			progress?.(done++, distinct.length, body.name);
			const raw = transformMesh(meshBody(body.spec, res(opts.resolution)), OUT);
			const o = orientForPrint(raw, body.role === 'static' && w.body === 0 ? chordTilts(w.part) : []);
			return { name: body.name, kind: 'part', mesh: o.mesh, note: o.note };
		});
	}

	if (opts.pillars) {
		const segs = new Map<number, ReturnType<typeof pillarSegments>>();
		const sp = supportPlan(layout);
		for (const b of sp.bridges) {
			const span = Math.round(b.span * s);
			add(`bridge|${b.span}|${b.pegs.map((p) => p.at + ':' + p.rise).join(',')}`, () => ({
				name: `Bridge beam ${span} mm` + (b.pegs.length > 1 ? `, ${b.pegs.length} pegs` : ''),
				kind: 'bridge',
				mesh: settle(transformMesh(bridgeMesh(b.span, b.pegs, g, res(Math.min(0.5, opts.resolution))), OUT)),
				note: 'as built'
			}));
			notes.add('Where a track crosses over another, a bridge carries the piece above: two legs into the plate either side of the lower track, the beam on top of the legs, the pieces above on its pegs.');
		}
		if (sp.missing.length) warnings.push(`${sp.missing.length} support${sp.missing.length > 1 ? 's' : ''} had no room (a track below is in the way); those pieces hang on their joints.`);
		for (const p of sp.pillars) {
			const h = Math.round(p.top * 2) / 2;
			if (!segs.has(h)) segs.set(h, pillarSegments(h, g, res(Math.min(0.5, opts.resolution))));
			const parts = segs.get(h)!;
			const len = Math.round(h * s * 2) / 2;
			parts.forEach((seg, k) =>
				add(`pillar|${h}|${k}`, () => ({
					name: parts.length > 1 ? `Pillar ${len} mm, part ${k + 1} of ${parts.length}` : `Pillar ${len} mm`,
					kind: 'pillar',
					mesh: settle(transformMesh(seg.mesh, mulAffine(LYING, scaling(s)))),
					note: 'lying down'
				}))
			);
			if (parts.length > 1) notes.add(`Pillars over ${Math.round(SUPPORT.pillarMaxLen * s)} mm come in parts: push the peg of the lower part into the socket of the next.`);
		}
	}

	if (opts.baseplate) {
		const cb = cellBounds(layout);
		if (cb) {
			const per = TILE / NODE;
			const i0 = cb.x0 * per,
				i1 = (cb.x1 + 1) * per,
				j0 = cb.z0 * per,
				j1 = (cb.z1 + 1) * per;
			// largest tile count that fits the bed with its jigsaw tabs (keep 2 mm margin)
			const nx = Math.max(1, Math.floor((opts.bed[0] - 2 - SUPPORT.tabLen * s) / (NODE * s)));
			const nz = Math.max(1, Math.floor((opts.bed[1] - 2 - SUPPORT.tabLen * s) / (NODE * s)));
			let k = 0;
			for (let a = i0; a <= i1; a += nx)
				for (let b = j0; b <= j1; b += nz) {
					const a1 = Math.min(i1, a + nx - 1),
						b1 = Math.min(j1, b + nz - 1);
					k++;
					const edges = { left: a > i0, right: a1 < i1, front: b > j0, back: b1 < j1 };
					const m = settle(transformMesh(baseplateMesh(a, a1, b, b1, g, edges, res(Math.max(0.5, opts.resolution))), OUT));
					units.push({ key: `plate|${a}|${b}`, name: `Baseplate ${k}`, kind: 'baseplate', mesh: m, count: 1, size: size(m), note: 'flat', ...measure(m) });
					if (edges.left || edges.right || edges.front || edges.back) notes.add('Baseplate tiles lock together with jigsaw tabs: press them in from above.');
				}
		}
	}

	for (const u of units) {
		const fits = (u.size[0] <= opts.bed[0] && u.size[1] <= opts.bed[1]) || (u.size[1] <= opts.bed[0] && u.size[0] <= opts.bed[1]);
		if (!fits || u.size[2] > opts.bed[2]) warnings.push(`${u.name} (${u.size.map((v) => v.toFixed(0)).join('×')} mm) does not fit the bed`);
	}

	return { units, plates: pack(units, opts), warnings, notes: [...notes] };
}

/** Shelf packing, biggest first. Items that don't fit any bed get a plate of their own. */
export function pack(units: PrintUnit[], opts: Pick<PrintOptions, 'bed' | 'gap'>): PlateItem[][] {
	const [W, D] = opts.bed;
	const gap = opts.gap;
	const items: { unit: number; w: number; d: number }[] = [];
	units.forEach((u, i) => {
		for (let c = 0; c < u.count; c++) items.push({ unit: i, w: u.size[0], d: u.size[1] });
	});
	items.sort((a, b) => Math.max(b.w, b.d) - Math.max(a.w, a.d));
	type Shelf = { y: number; h: number; x: number };
	const plates: { items: PlateItem[]; shelves: Shelf[]; top: number }[] = [];
	const place = (it: (typeof items)[number]): boolean => {
		for (const pl of plates) {
			for (const rot of [false, true]) {
				const w = rot ? it.d : it.w,
					d = rot ? it.w : it.d;
				for (const sh of pl.shelves) {
					if (d <= sh.h && sh.x + w <= W) {
						pl.items.push({ unit: it.unit, x: sh.x, y: sh.y, rotated: rot });
						sh.x += w + gap;
						return true;
					}
				}
				if (pl.top + d <= D && w <= W) {
					pl.shelves.push({ y: pl.top, h: d, x: w + gap });
					pl.items.push({ unit: it.unit, x: 0, y: pl.top, rotated: rot });
					pl.top += d + gap;
					return true;
				}
			}
		}
		return false;
	};
	for (const it of items) {
		if (place(it)) continue;
		plates.push({ items: [], shelves: [], top: 0 });
		if (!place(it)) plates[plates.length - 1].items.push({ unit: it.unit, x: 0, y: 0, rotated: false });
	}
	return plates.map((p) => p.items);
}

export function planStats(plan: PrintPlan): { objects: number; triangles: number } {
	let objects = 0,
		triangles = 0;
	for (const u of plan.units) {
		objects += u.count;
		triangles += triCount(u.mesh) * u.count;
	}
	return { objects, triangles };
}
