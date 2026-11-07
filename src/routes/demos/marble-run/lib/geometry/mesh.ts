// Plain indexed triangle meshes, independent of three.js so they can be built,
// tested and exported without a renderer.

export interface MeshData {
	positions: Float32Array; // xyz, mm
	indices: Uint32Array; // CCW seen from outside
}

export interface Box3 {
	min: [number, number, number];
	max: [number, number, number];
}

export function emptyMesh(): MeshData {
	return { positions: new Float32Array(0), indices: new Uint32Array(0) };
}

export function triCount(m: MeshData): number {
	return m.indices.length / 3;
}

export function bounds(m: MeshData): Box3 {
	const min: [number, number, number] = [Infinity, Infinity, Infinity];
	const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
	const p = m.positions;
	for (let i = 0; i < p.length; i += 3) {
		for (let a = 0; a < 3; a++) {
			const v = p[i + a];
			if (v < min[a]) min[a] = v;
			if (v > max[a]) max[a] = v;
		}
	}
	return { min, max };
}

/** Row-major 3x4 affine transform [r00 r01 r02 tx, r10 r11 r12 ty, r20 r21 r22 tz]. */
export type Affine = number[];

export const IDENTITY: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

export function mulAffine(a: Affine, b: Affine): Affine {
	const o = new Array(12).fill(0);
	for (let r = 0; r < 3; r++) {
		for (let c = 0; c < 4; c++) {
			let s = c === 3 ? a[r * 4 + 3] : 0;
			for (let k = 0; k < 3; k++) s += a[r * 4 + k] * b[k * 4 + c];
			o[r * 4 + c] = s;
		}
	}
	return o;
}

export function translation(x: number, y: number, z: number): Affine {
	return [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
}

export function scaling(k: number): Affine {
	return [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0];
}

export function rotationX(a: number): Affine {
	const c = Math.cos(a),
		s = Math.sin(a);
	return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0];
}

export function rotationY(a: number): Affine {
	const c = Math.cos(a),
		s = Math.sin(a);
	return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0];
}

export function rotationZ(a: number): Affine {
	const c = Math.cos(a),
		s = Math.sin(a);
	return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0];
}

function det3(t: Affine): number {
	return (
		t[0] * (t[5] * t[10] - t[6] * t[9]) -
		t[1] * (t[4] * t[10] - t[6] * t[8]) +
		t[2] * (t[4] * t[9] - t[5] * t[8])
	);
}

export function transformMesh(m: MeshData, t: Affine): MeshData {
	const p = m.positions;
	const out = new Float32Array(p.length);
	for (let i = 0; i < p.length; i += 3) {
		const x = p[i],
			y = p[i + 1],
			z = p[i + 2];
		out[i] = t[0] * x + t[1] * y + t[2] * z + t[3];
		out[i + 1] = t[4] * x + t[5] * y + t[6] * z + t[7];
		out[i + 2] = t[8] * x + t[9] * y + t[10] * z + t[11];
	}
	let idx = m.indices;
	if (det3(t) < 0) {
		// mirroring flips winding; restore outward orientation
		idx = new Uint32Array(m.indices);
		for (let i = 0; i < idx.length; i += 3) {
			const tmp = idx[i + 1];
			idx[i + 1] = idx[i + 2];
			idx[i + 2] = tmp;
		}
	}
	return { positions: out, indices: idx };
}

export function mergeMeshes(meshes: MeshData[]): MeshData {
	let nv = 0,
		ni = 0;
	for (const m of meshes) {
		nv += m.positions.length;
		ni += m.indices.length;
	}
	const positions = new Float32Array(nv);
	const indices = new Uint32Array(ni);
	let vo = 0,
		io = 0;
	for (const m of meshes) {
		positions.set(m.positions, vo);
		const base = vo / 3;
		for (let i = 0; i < m.indices.length; i++) indices[io + i] = m.indices[i] + base;
		vo += m.positions.length;
		io += m.indices.length;
	}
	return { positions, indices };
}

/** Merge vertices closer than `eps` and drop degenerate triangles. */
export function weld(m: MeshData, eps = 1e-4): MeshData {
	const map = new Map<string, number>();
	const remap = new Uint32Array(m.positions.length / 3);
	const pos: number[] = [];
	const inv = 1 / eps;
	for (let i = 0; i < remap.length; i++) {
		const x = m.positions[i * 3],
			y = m.positions[i * 3 + 1],
			z = m.positions[i * 3 + 2];
		const key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`;
		let id = map.get(key);
		if (id === undefined) {
			id = pos.length / 3;
			map.set(key, id);
			pos.push(x, y, z);
		}
		remap[i] = id;
	}
	const idx: number[] = [];
	for (let i = 0; i < m.indices.length; i += 3) {
		const a = remap[m.indices[i]],
			b = remap[m.indices[i + 1]],
			c = remap[m.indices[i + 2]];
		if (a !== b && b !== c && a !== c) idx.push(a, b, c);
	}
	return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

export interface ManifoldReport {
	ok: boolean;
	boundaryEdges: number; // used by one triangle
	overusedEdges: number; // used by 3+ triangles
	flippedEdges: number; // same direction twice (inconsistent winding)
}

/** Every undirected edge must be used by exactly two triangles, once in each direction. */
export function manifoldReport(m: MeshData): ManifoldReport {
	const dir = new Map<number, number>();
	const nv = m.positions.length / 3;
	const key = (a: number, b: number) => a * nv + b;
	for (let i = 0; i < m.indices.length; i += 3) {
		for (let e = 0; e < 3; e++) {
			const a = m.indices[i + e],
				b = m.indices[i + ((e + 1) % 3)];
			const k = key(a, b);
			dir.set(k, (dir.get(k) ?? 0) + 1);
		}
	}
	let boundaryEdges = 0,
		overusedEdges = 0,
		flippedEdges = 0;
	for (const [k, n] of dir) {
		const a = Math.floor(k / nv),
			b = k % nv;
		const back = dir.get(key(b, a)) ?? 0;
		if (n > 1) flippedEdges++;
		if (back === 0) boundaryEdges++;
		else if (n + back > 2) overusedEdges++;
	}
	return {
		ok: boundaryEdges === 0 && overusedEdges === 0 && flippedEdges === 0,
		boundaryEdges,
		overusedEdges,
		flippedEdges
	};
}

/** Signed volume, mm^3 (positive for outward-facing closed meshes). */
export function volume(m: MeshData): number {
	const p = m.positions,
		ix = m.indices;
	let v = 0;
	for (let i = 0; i < ix.length; i += 3) {
		const a = ix[i] * 3,
			b = ix[i + 1] * 3,
			c = ix[i + 2] * 3;
		v +=
			p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
			p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
			p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
	}
	return v / 6;
}

/** Split into connected components (by shared vertices). */
export function components(m: MeshData): number {
	const nv = m.positions.length / 3;
	const parent = new Int32Array(nv).map((_, i) => i);
	const find = (x: number): number => {
		while (parent[x] !== x) {
			parent[x] = parent[parent[x]];
			x = parent[x];
		}
		return x;
	};
	for (let i = 0; i < m.indices.length; i += 3) {
		const a = find(m.indices[i]);
		parent[find(m.indices[i + 1])] = a;
		parent[find(m.indices[i + 2])] = a;
	}
	const roots = new Set<number>();
	for (let i = 0; i < m.indices.length; i++) roots.add(find(m.indices[i]));
	return roots.size;
}
