// Signed-distance solids meshed with surface nets.
//
// A body is (union of additive solids) minus (union of subtractive solids).
// Every part is built this way, so junctions (Y-splitters, funnels feeding a
// channel, bosses rising into a floor) union and cut cleanly with no mesh CSG,
// and the output is a closed, consistently wound surface.
//
// Primitives only evaluate inside their own bounding box (expanded by a couple
// of voxels), which keeps big parts cheap: the sign and the near-surface
// distance are all surface nets needs.

import { manifoldReport, type MeshData } from './mesh';
import type { Path, V3 } from '../parts/paths';
import { frameAt } from '../parts/paths';

export type Target = 'add' | 'sub';

export interface Prim {
	target: Target;
	min: V3;
	max: V3;
	dist(x: number, y: number, z: number): number;
}

export type Profile2D = (u: number, v: number) => number;

export interface ChannelSpec {
	path: Path;
	/** 2D distance of the additive cross-section (omit for subtract-only). */
	outer?: Profile2D;
	/** 2D distance of the subtractive cross-section (omit for add-only). */
	inner?: Profile2D;
	/** Largest |u|,|v| either profile reaches (sets the evaluation radius). */
	reach: number;
	/** How far the subtractive part runs past each end, mm. */
	extStart?: number;
	extEnd?: number;
}

export interface BodySpec {
	prims: Prim[];
	channels: ChannelSpec[];
}

// ---------------------------------------------------------------------------
// primitives

export function cylY(cx: number, cz: number, r: number, y0: number, y1: number, target: Target): Prim {
	return {
		target,
		min: [cx - r, y0, cz - r],
		max: [cx + r, y1, cz + r],
		dist: (x, y, z) => Math.max(Math.hypot(x - cx, z - cz) - r, y0 - y, y - y1)
	};
}

export function box(min: V3, max: V3, target: Target): Prim {
	const c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
	const e = [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2];
	return {
		target,
		min,
		max,
		dist: (x, y, z) => {
			const qx = Math.abs(x - c[0]) - e[0],
				qy = Math.abs(y - c[1]) - e[1],
				qz = Math.abs(z - c[2]) - e[2];
			const o = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
			return o + Math.min(Math.max(qx, qy, qz), 0);
		}
	};
}

export function capsule(a: V3, b: V3, r: number, target: Target): Prim {
	const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
	const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1;
	return {
		target,
		min: [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r],
		max: [Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r],
		dist: (x, y, z) => {
			const px = x - a[0],
				py = y - a[1],
				pz = z - a[2];
			const t = Math.max(0, Math.min(1, (px * d[0] + py * d[1] + pz * d[2]) / dd));
			return Math.hypot(px - d[0] * t, py - d[1] * t, pz - d[2] * t) - r;
		}
	};
}

/** Solid of revolution about a vertical axis: `fn(r, y)` is a 2D distance. */
export function revolve(cx: number, cz: number, rMax: number, y0: number, y1: number, fn: (r: number, y: number) => number, target: Target): Prim {
	return {
		target,
		min: [cx - rMax, y0, cz - rMax],
		max: [cx + rMax, y1, cz + rMax],
		dist: (x, y, z) => fn(Math.hypot(x - cx, z - cz), y)
	};
}

export function custom(min: V3, max: V3, dist: Prim['dist'], target: Target): Prim {
	return { target, min, max, dist };
}

/** Rotate a primitive about the vertical axis through (px, pz). */
export function rotateY(p: Prim, px: number, pz: number, angle: number): Prim {
	const c = Math.cos(angle),
		s = Math.sin(angle);
	// conservative bbox: rotate the 4 corners
	const xs: number[] = [],
		zs: number[] = [];
	for (const x of [p.min[0], p.max[0]])
		for (const z of [p.min[2], p.max[2]]) {
			const dx = x - px,
				dz = z - pz;
			xs.push(px + c * dx - s * dz);
			zs.push(pz + s * dx + c * dz);
		}
	return {
		target: p.target,
		min: [Math.min(...xs), p.min[1], Math.min(...zs)],
		max: [Math.max(...xs), p.max[1], Math.max(...zs)],
		dist: (x, y, z) => {
			const dx = x - px,
				dz = z - pz;
			// inverse rotation
			return p.dist(px + c * dx + s * dz, y, pz - s * dx + c * dz);
		}
	};
}

// ---------------------------------------------------------------------------
// channel cross-sections

/** Round-bottomed slot of radius r, open upwards, cut off at v = cap. */
export function uSlot(r: number, cap: number): Profile2D {
	return (u, v) => Math.max(v <= 0 ? Math.hypot(u, v) - r : Math.abs(u) - r, v - cap);
}

/** U-slot whose sides stand straight up to `wall`, then close in a 45° roof
 * (a tunnel through solid material that prints without support). */
export function gabledSlot(r: number, wall: number): Profile2D {
	return (u, v) => {
		const side = v <= 0 ? Math.hypot(u, v) - r : Math.abs(u) - r;
		return Math.max(side, (Math.abs(u) + v - wall - r) / Math.SQRT2);
	};
}

/** U-channel band between radii r0 < r1 (used for couplers). */
export function uBand(r0: number, r1: number, cap: number): Profile2D {
	const outer = uSlot(r1, cap);
	const inner = uSlot(r0, cap + 50);
	return (u, v) => Math.max(outer(u, v), -inner(u, v));
}

// ---------------------------------------------------------------------------
// meshing

export interface Grid {
	ox: number;
	oy: number;
	oz: number;
	h: number;
	nx: number;
	ny: number;
	nz: number;
}

function bodyBounds(body: BodySpec): { min: V3; max: V3 } {
	const min: V3 = [Infinity, Infinity, Infinity];
	const max: V3 = [-Infinity, -Infinity, -Infinity];
	const grow = (a: V3, b: V3) => {
		for (let i = 0; i < 3; i++) {
			min[i] = Math.min(min[i], a[i]);
			max[i] = Math.max(max[i], b[i]);
		}
	};
	for (const p of body.prims) if (p.target === 'add') grow(p.min, p.max);
	for (const c of body.channels) {
		if (!c.outer) continue;
		const b = pathBox(c);
		grow(b.min, b.max);
	}
	return { min, max };
}

function pathBox(c: ChannelSpec): { min: V3; max: V3 } {
	const min: V3 = [Infinity, Infinity, Infinity];
	const max: V3 = [-Infinity, -Infinity, -Infinity];
	const p = c.path.pts;
	for (let i = 0; i < p.length; i += 3)
		for (let a = 0; a < 3; a++) {
			min[a] = Math.min(min[a], p[i + a] - c.reach);
			max[a] = Math.max(max[a], p[i + a] + c.reach);
		}
	return { min, max };
}

/** Evaluate the body on a voxel grid of spacing h. Returns the field and grid. */
export function sampleBody(body: BodySpec, h: number, shift = 0): { f: Float32Array; grid: Grid } {
	const b = bodyBounds(body);
	const pad = 2 * h;
	const ox = b.min[0] - pad - shift * h,
		oy = b.min[1] - pad - shift * 0.71 * h,
		oz = b.min[2] - pad - shift * 0.37 * h;
	const nx = Math.ceil((b.max[0] + pad - ox) / h) + 1;
	const ny = Math.ceil((b.max[1] + pad - oy) / h) + 1;
	const nz = Math.ceil((b.max[2] + pad - oz) / h) + 1;
	const N = nx * ny * nz;
	const fA = new Float32Array(N).fill(1e9);
	const fB = new Float32Array(N).fill(1e9);
	const grid: Grid = { ox, oy, oz, h, nx, ny, nz };

	const range = (lo: number, hi: number, o: number, n: number): [number, number] => [
		Math.max(0, Math.floor((lo - o) / h) - 2),
		Math.min(n - 1, Math.ceil((hi - o) / h) + 2)
	];

	for (const p of body.prims) {
		const tgt = p.target === 'add' ? fA : fB;
		const [x0, x1] = range(p.min[0], p.max[0], ox, nx);
		const [y0, y1] = range(p.min[1], p.max[1], oy, ny);
		const [z0, z1] = range(p.min[2], p.max[2], oz, nz);
		for (let k = z0; k <= z1; k++) {
			const z = oz + k * h;
			for (let j = y0; j <= y1; j++) {
				const y = oy + j * h;
				let idx = x0 + nx * (j + ny * k);
				for (let i = x0; i <= x1; i++, idx++) {
					const d = p.dist(ox + i * h, y, z);
					if (d < tgt[idx]) tgt[idx] = d;
				}
			}
		}
	}

	if (body.channels.length) {
		const best = new Float32Array(N);
		const par = new Float32Array(N);
		for (const c of body.channels) splatChannel(c, grid, best, par, fA, fB);
	}

	for (let i = 0; i < N; i++) {
		const nb = -fB[i];
		if (nb > fA[i]) fA[i] = nb;
	}
	return { f: fA, grid };
}

function splatChannel(c: ChannelSpec, g: Grid, best: Float32Array, par: Float32Array, fA: Float32Array, fB: Float32Array) {
	const { ox, oy, oz, h, nx, ny, nz } = g;
	const P = c.path.pts;
	const n = c.path.count;
	const reach = c.reach + 2 * h;
	const box = pathBox({ ...c, reach });
	const i0 = Math.max(0, Math.floor((box.min[0] - ox) / h)),
		i1 = Math.min(nx - 1, Math.ceil((box.max[0] - ox) / h));
	const j0 = Math.max(0, Math.floor((box.min[1] - oy) / h)),
		j1 = Math.min(ny - 1, Math.ceil((box.max[1] - oy) / h));
	const k0 = Math.max(0, Math.floor((box.min[2] - oz) / h)),
		k1 = Math.min(nz - 1, Math.ceil((box.max[2] - oz) / h));
	for (let k = k0; k <= k1; k++)
		for (let j = j0; j <= j1; j++) {
			const base = nx * (j + ny * k);
			best.fill(Infinity, base + i0, base + i1 + 1);
		}

	// nearest point on the polyline, per voxel
	for (let s = 0; s < n - 1; s++) {
		const ax = P[s * 3],
			ay = P[s * 3 + 1],
			az = P[s * 3 + 2];
		const dx = P[s * 3 + 3] - ax,
			dy = P[s * 3 + 4] - ay,
			dz = P[s * 3 + 5] - az;
		const dd = dx * dx + dy * dy + dz * dz || 1;
		const sx0 = Math.max(i0, Math.floor((Math.min(ax, ax + dx) - reach - ox) / h)),
			sx1 = Math.min(i1, Math.ceil((Math.max(ax, ax + dx) + reach - ox) / h));
		const sy0 = Math.max(j0, Math.floor((Math.min(ay, ay + dy) - reach - oy) / h)),
			sy1 = Math.min(j1, Math.ceil((Math.max(ay, ay + dy) + reach - oy) / h));
		const sz0 = Math.max(k0, Math.floor((Math.min(az, az + dz) - reach - oz) / h)),
			sz1 = Math.min(k1, Math.ceil((Math.max(az, az + dz) + reach - oz) / h));
		const r2 = reach * reach;
		for (let k = sz0; k <= sz1; k++) {
			const pz = oz + k * h - az;
			for (let j = sy0; j <= sy1; j++) {
				const py = oy + j * h - ay;
				let idx = sx0 + nx * (j + ny * k);
				for (let i = sx0; i <= sx1; i++, idx++) {
					const px = ox + i * h - ax;
					let t = (px * dx + py * dy + pz * dz) / dd;
					t = t < 0 ? 0 : t > 1 ? 1 : t;
					const ex = px - dx * t,
						ey = py - dy * t,
						ez = pz - dz * t;
					const d2 = ex * ex + ey * ey + ez * ez;
					if (d2 < best[idx] && d2 < r2) {
						best[idx] = d2;
						par[idx] = s + t;
					}
				}
			}
		}
	}

	// frames per sample
	const U = new Float64Array(n * 3),
		V = new Float64Array(n * 3),
		T = c.path.tan;
	for (let s = 0; s < n; s++) {
		const fr = frameAt(c.path, s);
		U.set(fr.u, s * 3);
		V.set(fr.v, s * 3);
	}
	const last = n - 1;
	const extS = c.extStart ?? 1.5 * h,
		extE = c.extEnd ?? 1.5 * h;
	// end planes stand vertical (normal = the tangent's plan direction), like the
	// port faces of bases and joint blocks; tilted ones would leave a wedge of
	// base in the floor on steep ends. Two pieces meeting with the same tangent
	// still meet flush. Near-vertical ends keep the tangent plane.
	const endNormal = (i: number): V3 => {
		const tx = T[i * 3],
			ty = T[i * 3 + 1],
			tz = T[i * 3 + 2];
		const hl = Math.hypot(tx, tz);
		return hl > 0.3 ? [tx / hl, 0, tz / hl] : [tx, ty, tz];
	};
	const N0 = endNormal(0),
		N1 = endNormal(last);

	for (let k = k0; k <= k1; k++) {
		const z = oz + k * h;
		for (let j = j0; j <= j1; j++) {
			const y = oy + j * h;
			let idx = i0 + nx * (j + ny * k);
			for (let i = i0; i <= i1; i++, idx++) {
				if (best[idx] === Infinity) continue;
				const x = ox + i * h;
				const pr = par[idx];
				let s = Math.floor(pr);
				if (s >= last) s = last - 1;
				const t = pr - s;
				const a = s * 3,
					b = a + 3;
				const cx = P[a] + (P[b] - P[a]) * t,
					cy = P[a + 1] + (P[b + 1] - P[a + 1]) * t,
					cz = P[a + 2] + (P[b + 2] - P[a + 2]) * t;
				const qx = x - cx,
					qy = y - cy,
					qz = z - cz;
				const ux = U[a] + (U[b] - U[a]) * t,
					uy = U[a + 1] + (U[b + 1] - U[a + 1]) * t,
					uz = U[a + 2] + (U[b + 2] - U[a + 2]) * t;
				const vx = V[a] + (V[b] - V[a]) * t,
					vy = V[a + 1] + (V[b + 1] - V[a + 1]) * t,
					vz = V[a + 2] + (V[b + 2] - V[a + 2]) * t;
				const u = qx * ux + qy * uy + qz * uz;
				const v = qx * vx + qy * vy + qz * vz;
				// signed distance past the end planes (negative inside)
				const w0 = -((x - P[0]) * N0[0] + (y - P[1]) * N0[1] + (z - P[2]) * N0[2]);
				const l3 = last * 3;
				const w1 = (x - P[l3]) * N1[0] + (y - P[l3 + 1]) * N1[1] + (z - P[l3 + 2]) * N1[2];
				if (c.outer) {
					const d = Math.max(c.outer(u, v), w0, w1);
					if (d < fA[idx]) fA[idx] = d;
				}
				if (c.inner) {
					const d = Math.max(c.inner(u, v), w0 - extS, w1 - extE);
					if (d < fB[idx]) fB[idx] = d;
				}
			}
		}
	}
}

// cube corners: bit 0 = +x, bit 1 = +y, bit 2 = +z
const EDGES: [number, number][] = [
	[0, 1], [2, 3], [4, 5], [6, 7], // along x
	[0, 2], [1, 3], [4, 6], [5, 7], // along y
	[0, 4], [1, 5], [2, 6], [3, 7] // along z
];
// faces as corner cycles with the edge between consecutive corners
const FACES: { corners: number[]; edges: number[] }[] = [
	{ corners: [0, 1, 3, 2], edges: [0, 5, 1, 4] },
	{ corners: [4, 5, 7, 6], edges: [2, 7, 3, 6] },
	{ corners: [0, 1, 5, 4], edges: [0, 9, 2, 8] },
	{ corners: [2, 3, 7, 6], edges: [1, 11, 3, 10] },
	{ corners: [0, 2, 6, 4], edges: [4, 10, 6, 8] },
	{ corners: [1, 3, 7, 5], edges: [5, 11, 7, 9] }
];

/** Per corner mask: sheet id (0..3) for each of the 12 edges, -1 if no crossing.
 * On a face with four crossings the inside corners are cut off (outside stays
 * connected); the choice depends only on the face, so neighbouring cells agree
 * and the mesh comes out 2-manifold. */
const SHEETS: Int8Array = (() => {
	const t = new Int8Array(256 * 12).fill(-1);
	for (let m = 1; m < 255; m++) {
		const parent = [...Array(12).keys()];
		const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
		const union = (a: number, b: number) => (parent[find(a)] = find(b));
		const inside = (c: number) => (m >> c) & 1;
		const cross = EDGES.map(([a, b]) => inside(a) !== inside(b));
		for (const f of FACES) {
			const ce = f.edges.filter((e) => cross[e]);
			if (ce.length === 2) union(ce[0], ce[1]);
			else if (ce.length === 4) {
				for (let k = 0; k < 4; k++) if (inside(f.corners[k])) union(f.edges[(k + 3) % 4], f.edges[k]);
			}
		}
		const ids = new Map<number, number>();
		for (let e = 0; e < 12; e++) {
			if (!cross[e]) continue;
			const r = find(e);
			if (!ids.has(r)) ids.set(r, ids.size);
			t[m * 12 + e] = ids.get(r)!;
		}
	}
	return t;
})();

/** Surface nets with one vertex per surface sheet in each cell (not one per
 * cell), which keeps thin walls and saddles 2-manifold. Output is closed when
 * the field is positive on the grid border (sampleBody pads for that). */
export function surfaceNets(f: Float32Array, g: Grid): MeshData {
	const { ox, oy, oz, h, nx, ny, nz } = g;
	const cx = nx - 1,
		cy = ny - 1,
		cz = nz - 1;
	const cellBase = new Map<number, number>(); // cell -> first vertex id
	const cellMask = new Map<number, number>();
	const pos: number[] = [];
	const sx = 1,
		sy = nx,
		sz = nx * ny;
	const v = new Float64Array(8);
	const acc = new Float64Array(16); // up to 4 sheets: x, y, z, count
	for (let k = 0; k < cz; k++)
		for (let j = 0; j < cy; j++)
			for (let i = 0; i < cx; i++) {
				const base = i * sx + j * sy + k * sz;
				let mask = 0;
				for (let c = 0; c < 8; c++) {
					v[c] = f[base + (c & 1 ? sx : 0) + (c & 2 ? sy : 0) + (c & 4 ? sz : 0)];
					if (v[c] < 0) mask |= 1 << c;
				}
				if (mask === 0 || mask === 255) continue;
				acc.fill(0);
				let nSheets = 0;
				for (let e = 0; e < 12; e++) {
					const sh = SHEETS[mask * 12 + e];
					if (sh < 0) continue;
					const [a, b] = EDGES[e];
					const t = v[a] / (v[a] - v[b]);
					acc[sh * 4] += (a & 1) + ((b & 1) - (a & 1)) * t;
					acc[sh * 4 + 1] += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
					acc[sh * 4 + 2] += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t;
					acc[sh * 4 + 3]++;
					if (sh + 1 > nSheets) nSheets = sh + 1;
				}
				const cell = i + cx * (j + cy * k);
				cellBase.set(cell, pos.length / 3);
				cellMask.set(cell, mask);
				for (let s = 0; s < nSheets; s++) {
					const n = acc[s * 4 + 3];
					pos.push(ox + (i + acc[s * 4] / n) * h, oy + (j + acc[s * 4 + 1] / n) * h, oz + (k + acc[s * 4 + 2] / n) * h);
				}
			}

	const idx: number[] = [];
	const vert = (i: number, j: number, k: number, edge: number): number => {
		const cell = i + cx * (j + cy * k);
		return cellBase.get(cell)! + SHEETS[cellMask.get(cell)! * 12 + edge];
	};
	const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
		if (flip) idx.push(a, c, b, a, d, c);
		else idx.push(a, b, c, a, c, d);
	};
	for (let k = 1; k < nz - 1; k++)
		for (let j = 1; j < ny - 1; j++)
			for (let i = 1; i < nx - 1; i++) {
				const p = i * sx + j * sy + k * sz;
				const f0 = f[p] < 0;
				if (f0 !== f[p + sx] < 0) quad(vert(i, j - 1, k - 1, 3), vert(i, j, k - 1, 2), vert(i, j, k, 0), vert(i, j - 1, k, 1), !f0);
				if (f0 !== f[p + sy] < 0) quad(vert(i - 1, j, k - 1, 7), vert(i - 1, j, k, 5), vert(i, j, k, 4), vert(i, j, k - 1, 6), !f0);
				if (f0 !== f[p + sz] < 0) quad(vert(i - 1, j - 1, k, 11), vert(i, j - 1, k, 10), vert(i, j, k, 8), vert(i - 1, j, k, 9), !f0);
			}
	return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** Mesh a body. A tunnel through an ambiguous face can still pinch two sheets
 * together in rare cases; nudging the grid by a fraction of a voxel moves the
 * samples off the degenerate spot, so retry a few times until clean. */
export function meshBody(body: BodySpec, h: number): MeshData {
	let m: MeshData | null = null;
	for (const shift of [0, 0.37, 0.61, 0.83]) {
		const { f, grid } = sampleBody(body, h, shift);
		m = surfaceNets(f, grid);
		if (manifoldReport(m).ok) return m;
	}
	return m!;
}
