// Printable supports: octagonal pillars (printed lying down, split when long)
// and baseplate tiles with a peg hole on every NODE and jigsaw edges.

import { NODE, SUPPORT, design, type GeometrySettings } from '../units';
import type { MeshData } from './mesh';
import { custom, meshBody, type Prim } from './sdf';

const SQ = Math.SQRT1_2;
/** Distance to a regular octagon (flats on the axes and diagonals), apothem a. */
const oct = (dx: number, dz: number, a: number) => Math.max(Math.abs(dx), Math.abs(dz), (Math.abs(dx) + Math.abs(dz)) * SQ) - a;

export interface PillarSegment {
	mesh: MeshData;
	/** Length along the axis, pegs included. */
	length: number;
}

/** One pillar segment from y0 to y1 (its body), with a peg on top. The first
 * segment has a peg into the baseplate below; later ones a socket for the peg
 * of the segment under them. Octagonal, with the body offset towards +X so
 * the pegs sit flush with its -X face: lying on that face it prints without
 * support and with layers along its length. */
function pillarPart(y0: number, y1: number, first: boolean, g: GeometrySettings, h: number): MeshData {
	g = design(g);
	const aB = SUPPORT.pillarFlat / 2,
		aP = SUPPORT.pegFlat / 2;
	const e = aB - aP;
	const L = SUPPORT.pegLen,
		c = 0.6;
	const R = aB / Math.cos(Math.PI / 8) + e + 1;
	const prims: Prim[] = [
		custom([-R, y0, -R], [R, y1, R], (x, y, z) => Math.max(oct(x - e, z, aB), y0 - y, y - y1), 'add'),
		custom([-aP * 1.1, y1 - 1, -aP * 1.1], [aP * 1.1, y1 + L, aP * 1.1], (x, y, z) => {
			const o = oct(x, z, aP);
			return Math.max(o, y1 - 0.5 - y, y - (y1 + L), (o + y - (y1 + L - c)) * SQ);
		}, 'add')
	];
	if (first) {
		const down = SUPPORT.plateT - 0.6;
		prims.push(
			custom([-aP * 1.1, -down, -aP * 1.1], [aP * 1.1, y0 + 1, aP * 1.1], (x, y, z) => {
				const o = oct(x, z, aP);
				return Math.max(o, y - (y0 + 0.5), -down - y, (o + (-down + c) - y) * SQ);
			}, 'add')
		);
	} else {
		const a = aP + g.tol;
		prims.push(custom([-a * 1.1, y0 - 1, -a * 1.1], [a * 1.1, y0 + L + 0.5, a * 1.1], (x, y, z) => Math.max(oct(x, z, a), y0 - 1 - y, y - (y0 + L + 0.5)), 'sub'));
	}
	return meshBody({ prims, channels: [] }, h);
}

/** Pillar standing on the baseplate (top face at y = 0) up to a socket at
 * height `top`, in one piece (for the view). */
export function pillarMesh(top: number, g: GeometrySettings, h = 0.7): MeshData {
	return pillarPart(0, top, true, g, h);
}

/** The same pillar as printed: split into segments no longer than
 * SUPPORT.pillarMaxLen, each in its own frame starting at y = 0. */
export function pillarSegments(top: number, g: GeometrySettings, h = 0.5): PillarSegment[] {
	const n = Math.max(1, Math.ceil(top / SUPPORT.pillarMaxLen));
	const out: PillarSegment[] = [];
	for (let k = 0; k < n; k++) {
		const len = top / n;
		const m = pillarPart(0, len, k === 0, g, h);
		out.push({ mesh: m, length: len + SUPPORT.pegLen + (k === 0 ? SUPPORT.plateT - 0.6 : 0) });
	}
	return out;
}

export interface PlateEdges {
	/** Which sides have a neighbouring tile: tabs go out on +X / +Z, slots in on -X / -Z. */
	left?: boolean;
	right?: boolean;
	front?: boolean;
	back?: boolean;
}

/** Baseplate tile covering NODE indices [i0, i1] x [j0, j1] (inclusive), one
 * hole per node, top face at y = 0. Sides shared with another tile carry
 * jigsaw dovetails (tabs on +X / +Z, slots on -X / -Z) so the tiles lock. */
export function baseplateMesh(i0: number, i1: number, j0: number, j1: number, g: GeometrySettings, edges: PlateEdges = {}, h = 0.5): MeshData {
	g = design(g);
	const T = SUPPORT.plateT;
	const hr = SUPPORT.pegR + g.tol;
	const N = NODE;
	const X0 = i0 * N - N / 2,
		X1 = i1 * N + N / 2,
		Z0 = j0 * N - N / 2,
		Z1 = j1 * N + N / 2;
	const { tabLen: L, tabNeck: n0, tabHead: n1 } = SUPPORT;
	const tol = g.tol;
	const cx = (X0 + X1) / 2,
		cz = (Z0 + Z1) / 2,
		ex = (X1 - X0) / 2,
		ez = (Z1 - Z0) / 2;
	// tab centres sit between two nodes, every other gap, in world terms so neighbours agree
	const centre = (v: number, lo: number, hi: number) => {
		const c = (Math.round((v / N - 0.5) / 2) * 2 + 0.5) * N;
		return c > lo + 8 && c < hi - 8 ? c : NaN;
	};
	const width = (a: number, extra: number) => n0 + (n1 - n0) * Math.min(1, Math.max(0, a / L)) + extra;
	const dist = (x: number, y: number, z: number) => {
		const qx = Math.abs(x - cx) - ex,
			qy = Math.abs(y + T / 2) - T / 2,
			qz = Math.abs(z - cz) - ez;
		let d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);
		const hx = Math.min(i1, Math.max(i0, Math.round(x / N))) * N,
			hz = Math.min(j1, Math.max(j0, Math.round(z / N))) * N;
		// lattice: collars, ribs between them, the rim, and pads round the slots
		let lat = Math.min(
			Math.hypot(x - hx, z - hz) - (hr + SUPPORT.plateCollar),
			Math.min(Math.abs(x - hx), Math.abs(z - hz)) - SUPPORT.plateRib / 2,
			Math.min(-qx, -qz) - SUPPORT.plateRim
		);
		const pad = SUPPORT.plateCollar;
		if (edges.left) {
			const zc = centre(z, Z0, Z1);
			if (zc === zc) lat = Math.min(lat, Math.max(x - X0 - (L + tol + pad), Math.abs(z - zc) - (n1 + tol + pad)));
		}
		if (edges.front) {
			const xc = centre(x, X0, X1);
			if (xc === xc) lat = Math.min(lat, Math.max(z - Z0 - (L + tol + pad), Math.abs(x - xc) - (n1 + tol + pad)));
		}
		d = Math.max(d, lat, hr - Math.hypot(x - hx, z - hz));
		const slab = Math.max(y, -T - y);
		// tabs out of +X and +Z
		if (edges.right) {
			const zc = centre(z, Z0, Z1);
			if (zc === zc) {
				const a = x - X1;
				d = Math.min(d, Math.max(a - L, -a - 0.5, Math.abs(z - zc) - width(a, 0), slab));
			}
		}
		if (edges.back) {
			const xc = centre(x, X0, X1);
			if (xc === xc) {
				const a = z - Z1;
				d = Math.min(d, Math.max(a - L, -a - 0.5, Math.abs(x - xc) - width(a, 0), slab));
			}
		}
		// slots into -X and -Z
		if (edges.left) {
			const zc = centre(z, Z0, Z1);
			if (zc === zc) {
				const a = x - X0;
				d = Math.max(d, -Math.max(a - (L + tol), -a - 1, Math.abs(z - zc) - width(a, tol)));
			}
		}
		if (edges.front) {
			const xc = centre(x, X0, X1);
			if (xc === xc) {
				const a = z - Z0;
				d = Math.max(d, -Math.max(a - (L + tol), -a - 1, Math.abs(x - xc) - width(a, tol)));
			}
		}
		return d;
	};
	return meshBody({ prims: [custom([X0 - 1, -T - 1, Z0 - 1], [X1 + L + 1, 1, Z1 + L + 1], dist, 'add')], channels: [] }, h);
}

/** Bridge beam in its own frame: runs along X centred on x = 0, top face at
 * y = 0. Each peg (at `at` along X) stands on a square pedestal `rise` high
 * and goes into the socket of a piece above; a socket at each end underneath
 * takes a leg's peg. The sockets close in at 45°, so it prints the right way
 * up with nothing to support. */
export function bridgeMesh(span: number, pegs: { at: number; rise: number }[], g: GeometrySettings, h = 0.5): MeshData {
	g = design(g);
	const { beamH: H, beamW: W } = SUPPORT;
	const half = span / 2 + W / 2;
	const aP = SUPPORT.pegFlat / 2,
		L = SUPPORT.pegLen,
		c = 0.6;
	const r = SUPPORT.pegR + g.tol,
		yc = -H + SUPPORT.pegLen - 0.3,
		yTop = yc + r - 1.2;
	const boxDist = (x: number, y: number, z: number, c: [number, number, number], e: [number, number, number]) => {
		const qx = Math.abs(x - c[0]) - e[0],
			qy = Math.abs(y - c[1]) - e[1],
			qz = Math.abs(z - c[2]) - e[2];
		return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);
	};
	const prims: Prim[] = [custom([-half, -H, -W / 2], [half, 0, W / 2], (x, y, z) => boxDist(x, y, z, [0, -H / 2, 0], [half, H / 2, W / 2]), 'add')];
	for (const { at, rise } of pegs) {
		if (rise > 0.05) prims.push(custom([at - W / 2, -1, -W / 2], [at + W / 2, rise, W / 2], (x, y, z) => boxDist(x, y, z, [at, (rise - 1) / 2, 0], [W / 2, (rise + 1) / 2, W / 2]), 'add'));
		prims.push(
			custom([at - aP * 1.1, rise - 1, -aP * 1.1], [at + aP * 1.1, rise + L, aP * 1.1], (x, y, z) => {
				const o = oct(x - at, z, aP);
				return Math.max(o, rise - 0.5 - y, y - rise - L, (o + y - rise - (L - c)) * SQ);
			}, 'add')
		);
	}
	for (const sx of [-span / 2, span / 2])
		prims.push(
			custom([sx - r, -H - 1, -r], [sx + r, yTop, r], (x, y, z) => {
				const d = Math.hypot(x - sx, z);
				return Math.max(d - r, -H - 1 - y, (d + y - yc - r) / Math.SQRT2, y - yTop);
			}, 'sub')
		);
	return meshBody({ prims, channels: [] }, h);
}
