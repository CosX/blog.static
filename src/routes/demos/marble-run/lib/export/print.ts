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
	/** Bed areas the printer keeps clear, [x0, y0, x1, y1] mm from the
	 * front-left corner (the Bambu X1 / P1 corner by the purge chute). */
	exclude?: [number, number, number, number][];
}

/** Bambu X1 and P1 refuse parts in the front-left corner, 18 × 28 mm. */
export const BAMBU_X1_EXCLUDE: [number, number, number, number][] = [[0, 0, 18, 28]];

export const DEFAULT_PRINT: PrintOptions = {
	bed: [256, 256, 256],
	resolution: 0.6,
	parts: true,
	pillars: true,
	baseplate: true,
	gap: 5,
	exclude: BAMBU_X1_EXCLUDE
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
	/** Slicer settings it wants: supports under overhangs, a brim for a tall
	 * part on a small footprint. Plates group parts that want the same. */
	needs?: { support: boolean; brim: boolean };
	/** Filament estimate for one print, grams of PLA at 15% infill. */
	grams?: number;
}

export interface PlateItem {
	unit: number; // index into units
	x: number;
	y: number;
	rotated: boolean; // 90° about Z to fit
}

export type PlateSettings = 'plain' | 'brim' | 'support';

/** One recommended build plate: what goes on it, where, and how to slice it. */
export interface Plate {
	items: PlateItem[];
	title: string;
	settings: PlateSettings;
	/** Distinct shapes on the plate with counts, biggest first. */
	contents: { name: string; count: number }[];
	/** Tallest part, mm (sets the print time more than anything else). */
	height: number;
	grams: number;
	/** Share of the bed covered by part footprints, 0..1. */
	fill: number;
	advice: string;
}

export interface PrintPlan {
	units: PrintUnit[];
	plates: Plate[];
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

/** Rough filament use: three 0.4 mm perimeters plus top/bottom skins
 * (about 1.2 mm of the surface) solid, the rest at 15% infill, PLA 1.24 g/cm³. */
export function filamentGrams(m: MeshData): number {
	const p = m.positions,
		ix = m.indices;
	let vol = 0,
		area = 0;
	for (let i = 0; i < ix.length; i += 3) {
		const a = ix[i] * 3,
			b = ix[i + 1] * 3,
			c = ix[i + 2] * 3;
		const ax = p[a],
			ay = p[a + 1],
			az = p[a + 2];
		const ux = p[b] - ax,
			uy = p[b + 1] - ay,
			uz = p[b + 2] - az;
		const vx = p[c] - ax,
			vy = p[c + 1] - ay,
			vz = p[c + 2] - az;
		const nx = uy * vz - uz * vy,
			ny = uz * vx - ux * vz,
			nz = ux * vy - uy * vx;
		area += Math.hypot(nx, ny, nz) / 2;
		vol += (ax * nx + ay * ny + az * nz) / 6;
	}
	vol = Math.abs(vol);
	const shell = Math.min(vol, area * 1.2);
	return ((shell + 0.15 * (vol - shell)) * 1.24) / 1000;
}

function measure(m: MeshData): Pick<PrintUnit, 'stats' | 'risks' | 'needs' | 'grams'> {
	const { over, base } = downArea(m);
	const height = bounds(m).max[2];
	const risks: string[] = [];
	const support = over > 150;
	const brim = height > 25 && height > 4 * Math.sqrt(Math.max(base, 1));
	if (support) risks.push(`needs support under about ${Math.round(over / 100)} cm²`);
	if (brim) risks.push(`${Math.round(height)} mm tall on ${Math.round(base)} mm² of bed: use a brim`);
	return { stats: { overhang: over, bed: base, height }, risks, needs: { support, brim }, grams: filamentGrams(m) };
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
			// largest tile count that fits the free bed with its jigsaw tabs
			const [fw, fd] = freeArea(opts);
			const nx = Math.max(1, Math.floor((fw - SUPPORT.tabLen * s) / (NODE * s)));
			const nz = Math.max(1, Math.floor((fd - SUPPORT.tabLen * s) / (NODE * s)));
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

// --- plates ---------------------------------------------------------------

/** Clear border kept round each plate, mm (bed clips, brim, first-layer skirt). */
const PLATE_MARGIN = 3;
/** Extra spacing between parts that get a brim or supports, so neither fuses. */
const GAP_FOR: Record<PlateSettings, number> = { plain: 0, brim: 8, support: 6 };
const SETTINGS_ORDER: PlateSettings[] = ['plain', 'brim', 'support'];
/** How far parts stay from an exclusion area, mm (slicers warn when closer). */
const EXCLUDE_CLEAR = 5;

export function plateSettings(u: Pick<PrintUnit, 'needs'>): PlateSettings {
	return u.needs?.support ? 'support' : u.needs?.brim ? 'brim' : 'plain';
}

type Rect = { x: number; y: number; w: number; h: number };

type Fit = 'short-side' | 'area' | 'bottom-left';

/** MaxRects bin, the usual near-optimal rectangle packer. */
class Bin {
	free: Rect[];
	constructor(
		readonly W: number,
		readonly H: number,
		readonly fit: Fit = 'short-side'
	) {
		this.free = [{ x: 0, y: 0, w: W, h: H }];
	}
	/** Best spot for a w×h box, trying both turns; lower score is better. */
	find(w: number, h: number): { x: number; y: number; rot: boolean; score: number } | null {
		let best: { x: number; y: number; rot: boolean; score: number } | null = null;
		for (const rot of [false, true]) {
			const bw = rot ? h : w,
				bh = rot ? w : h;
			for (const f of this.free) {
				if (bw > f.w + 1e-9 || bh > f.h + 1e-9) continue;
				const score =
					this.fit === 'short-side'
						? Math.min(f.w - bw, f.h - bh) * 1e6 + f.y * 1e3 + f.x
						: this.fit === 'area'
							? (f.w * f.h - bw * bh) * 1e3 + Math.min(f.w - bw, f.h - bh)
							: (f.y + bh) * 1e4 + f.x;
				if (!best || score < best.score) best = { x: f.x, y: f.y, rot, score };
			}
		}
		return best;
	}
	use(r: Rect) {
		const out: Rect[] = [];
		for (const f of this.free) {
			if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) {
				out.push(f);
				continue;
			}
			if (r.x > f.x) out.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
			if (r.x + r.w < f.x + f.w) out.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, h: f.h });
			if (r.y > f.y) out.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
			if (r.y + r.h < f.y + f.h) out.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - r.y - r.h });
		}
		const inside = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
		this.free = out.filter((a, i) => a.w > 0.5 && a.h > 0.5 && !out.some((b, j) => j !== i && inside(a, b) && (!inside(b, a) || j < i)));
	}
}

type Kind = 'baseplate' | 'track' | 'supports';
const KIND_OF: Record<UnitKind, Kind> = { baseplate: 'baseplate', part: 'track', bridge: 'supports', pillar: 'supports' };
const KIND_ORDER: Kind[] = ['baseplate', 'track', 'supports'];

const ADVICE: Record<PlateSettings, string> = {
	plain: 'Default settings, no supports.',
	brim: 'Add a 5 mm brim: tall parts stand on a small footprint.',
	support: 'Turn on supports (tree, from the build plate only) for this plate.'
};

type Box = { unit: number; w: number; d: number };

/** Ways to order boxes before packing; the best result wins. */
const ORDERS: ((a: Box, b: Box) => number)[] = [
	(a, b) => b.w * b.d - a.w * a.d,
	(a, b) => Math.max(b.w, b.d) - Math.max(a.w, a.d),
	(a, b) => b.w + b.d - (a.w + a.d),
	(a, b) => Math.min(b.w, b.d) - Math.min(a.w, a.d)
];

/** Pack boxes onto as few beds as possible, keeping a border where it fits. */
function packBoxes(boxes: Box[], W: number, D: number, gap: number, zones: Rect[]): PlateItem[][] {
	let best: { plates: PlateItem[][]; score: number } | null = null;
	for (const order of ORDERS)
		for (const fit of ['short-side', 'area', 'bottom-left'] as Fit[]) {
			const items = [...boxes].sort((a, b) => order(a, b) || a.unit - b.unit);
			// boxes carry the gap on two sides, the bin gets it back once
			const bins: { bin: Bin; m: number; items: PlateItem[]; area: number }[] = [];
			const mk = (m: number) => {
				const bin = new Bin(W - 2 * m + gap, D - 2 * m + gap, fit);
				for (const z of zones) bin.use({ ...z, x: z.x - m, y: z.y - m });
				return { bin, m, items: [] as PlateItem[], area: 0 };
			};
			const put = (b: (typeof bins)[number], it: Box): boolean => {
				const bw = it.w + gap,
					bd = it.d + gap;
				const f = b.bin.find(bw, bd);
				if (!f) return false;
				b.bin.use({ x: f.x, y: f.y, w: f.rot ? bd : bw, h: f.rot ? bw : bd });
				b.items.push({ unit: it.unit, x: f.x + b.m, y: f.y + b.m, rotated: f.rot });
				b.area += it.w * it.d;
				return true;
			};
			for (const it of items) {
				if (bins.some((b) => put(b, it))) continue;
				// a fresh plate: with the border if it fits, else edge to edge, else
				// on its own hanging over (the plan warns about it)
				const b = [PLATE_MARGIN, 0].map(mk).find((b) => put(b, it));
				if (b) bins.push(b);
				else bins.push({ bin: new Bin(0, 0), m: 0, items: [{ unit: it.unit, x: 0, y: 0, rotated: false }], area: it.w * it.d });
			}
			// fewest plates, then the fullest early plates (an emptier last one)
			const score = bins.length * 1e6 - bins.reduce((a, b) => a + (b.area / (W * D)) ** 2, 0);
			if (!best || score < best.score - 1e-9) best = { plates: bins.map((b) => b.items), score };
		}
	return best?.plates ?? [];
}

const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Exclusion areas grown by the clearance parts keep from them. */
function exclusionZones(opts: Pick<PrintOptions, 'exclude'>): Rect[] {
	return (opts.exclude ?? []).map(([x0, y0, x1, y1]) => ({ x: x0 - EXCLUDE_CLEAR, y: y0 - EXCLUDE_CLEAR, w: x1 - x0 + 2 * EXCLUDE_CLEAR, h: y1 - y0 + 2 * EXCLUDE_CLEAR }));
}

/** Biggest clear rectangle on the bed inside the plate border, [w, d] mm. */
export function freeArea(opts: Pick<PrintOptions, 'bed' | 'exclude'>): [number, number] {
	const m = PLATE_MARGIN;
	const bin = new Bin(opts.bed[0] - 2 * m, opts.bed[1] - 2 * m);
	for (const z of exclusionZones(opts)) bin.use({ ...z, x: z.x - m, y: z.y - m });
	const r = bin.free.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a), { x: 0, y: 0, w: 0, h: 0 });
	return [r.w, r.h];
}

/**
 * Recommended build plates. Parts that want the same slicer settings share
 * plates (no supports, brim, supports), so each plate slices with one profile.
 * Baseplate tiles get plates of their own when that costs no extra plate;
 * otherwise track and pillars fill the space round them. Biggest parts go
 * first and smaller ones fill the gaps (MaxRects, either way round, best of a
 * few orderings). Each plate's parts are centred on the bed with a clear
 * border, kept off the printer's exclusion areas. Parts too big for the bed
 * get a plate of their own.
 */
export function pack(units: PrintUnit[], opts: Pick<PrintOptions, 'bed' | 'gap' | 'exclude'>): Plate[] {
	const [W, D] = opts.bed;
	const zones = exclusionZones(opts);
	const raw: { settings: PlateSettings; items: PlateItem[] }[] = [];
	for (const settings of SETTINGS_ORDER) {
		const gap = opts.gap + GAP_FOR[settings];
		const boxes: Box[] = [];
		units.forEach((u, i) => {
			if (plateSettings(u) === settings) for (let c = 0; c < u.count; c++) boxes.push({ unit: i, w: u.size[0], d: u.size[1] });
		});
		if (!boxes.length) continue;
		const isBase = (b: Box) => units[b.unit].kind === 'baseplate';
		const mixed = packBoxes(boxes, W, D, gap, zones);
		const apart = [...packBoxes(boxes.filter(isBase), W, D, gap, zones), ...packBoxes(boxes.filter((b) => !isBase(b)), W, D, gap, zones)];
		for (const items of apart.length <= mixed.length ? apart : mixed) raw.push({ settings, items });
	}

	const plates = raw.map(({ settings, items }) => {
		const dims = (it: PlateItem) => {
			const s = units[it.unit].size;
			return it.rotated ? [s[1], s[0]] : [s[0], s[1]];
		};
		// centre the group on the bed, or as near as the exclusion areas allow
		let x0 = Infinity,
			y0 = Infinity,
			x1 = -Infinity,
			y1 = -Infinity;
		for (const it of items) {
			const [w, d] = dims(it);
			x0 = Math.min(x0, it.x);
			y0 = Math.min(y0, it.y);
			x1 = Math.max(x1, it.x + w);
			y1 = Math.max(y1, it.y + d);
		}
		const cx = Math.max(0, (W - (x1 - x0)) / 2) - x0,
			cy = Math.max(0, (D - (y1 - y0)) / 2) - y0;
		const clear = (dx: number, dy: number) =>
			items.every((it) => {
				const [w, d] = dims(it);
				return zones.every((z) => !hits({ x: it.x + dx, y: it.y + dy, w, h: d }, z));
			});
		const [dx, dy] = [[cx, cy], [cx, 0], [0, cy]].find(([a, b]) => clear(a, b)) ?? [0, 0];
		const placed = items.map((it) => ({ ...it, x: it.x + dx, y: it.y + dy }));
		const counts = new Map<number, number>();
		let area = 0,
			grams = 0,
			height = 0;
		for (const it of placed) {
			const u = units[it.unit];
			counts.set(it.unit, (counts.get(it.unit) ?? 0) + 1);
			area += u.size[0] * u.size[1];
			grams += u.grams ?? 0;
			height = Math.max(height, u.size[2]);
		}
		const order = [...counts.keys()].sort((a, b) => units[b].size[0] * units[b].size[1] - units[a].size[0] * units[a].size[1]);
		const kinds = KIND_ORDER.filter((k) => order.some((i) => KIND_OF[units[i].kind] === k));
		const word = (k: Kind) => (k === 'supports' ? (order.some((i) => units[i].kind === 'bridge') ? 'pillars and bridges' : 'pillars') : k);
		const title = kinds.map(word).join(' + ').replace(/^./, (c) => c.toUpperCase());
		const plate: Plate = {
			items: placed,
			title,
			settings,
			contents: order.map((i) => ({ name: units[i].name, count: counts.get(i)! })),
			height,
			grams,
			fill: Math.min(1, area / (W * D)),
			advice: ADVICE[settings]
		};
		// print order: baseplate first (you build on it), then track, then
		// supports; plates needing special settings after the plain ones
		return { plate, rank: SETTINGS_ORDER.indexOf(settings) * 10 + KIND_ORDER.indexOf(kinds[0]) };
	});
	return plates.map((p, i) => ({ ...p, i })).sort((a, b) => a.rank - b.rank || a.i - b.i).map((p) => p.plate);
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
