// Centerline builders. A path is designed as a plan-view (XZ) curve plus a
// height profile over its plan arclength. Paths leave and arrive at
// PORT_GRADE so adjacent pieces meet with identical tangents, except plain
// track fitted to its neighbours (see `fitGrades` in track.ts), which agrees
// on a grade at each joint instead.

import { PORT_GRADE } from '../units';

export type V2 = [number, number];
export type V3 = [number, number, number];

export interface PlanSeg {
	length: number;
	at(s: number): V2; // s in [0, length]
}

export function line(a: V2, b: V2): PlanSeg {
	const dx = b[0] - a[0],
		dz = b[1] - a[1];
	const length = Math.hypot(dx, dz);
	return { length, at: (s) => [a[0] + (dx * s) / length, a[1] + (dz * s) / length] };
}

/** Arc around `c` of radius `r` from angle `a0` sweeping `sweep` radians
 * (angle measured from +X towards +Z, so positive sweep turns right when
 * viewed from above with +Z pointing down the screen). */
export function arc(c: V2, r: number, a0: number, sweep: number): PlanSeg {
	const length = Math.abs(sweep) * r;
	return {
		length,
		at: (s) => {
			const a = a0 + (sweep * s) / length;
			return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
		}
	};
}

/** Cubic Bezier, reparametrised by arclength through a lookup table. */
export function bezier(p0: V2, p1: V2, p2: V2, p3: V2): PlanSeg {
	const N = 256;
	const pt = (t: number): V2 => {
		const u = 1 - t;
		const a = u * u * u,
			b = 3 * u * u * t,
			c = 3 * u * t * t,
			d = t * t * t;
		return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
	};
	const lut = new Float64Array(N + 1);
	let prev = pt(0);
	for (let i = 1; i <= N; i++) {
		const q = pt(i / N);
		lut[i] = lut[i - 1] + Math.hypot(q[0] - prev[0], q[1] - prev[1]);
		prev = q;
	}
	const length = lut[N];
	return {
		length,
		at: (s) => {
			if (s <= 0) return pt(0);
			if (s >= length) return pt(1);
			let lo = 0,
				hi = N;
			while (hi - lo > 1) {
				const mid = (lo + hi) >> 1;
				if (lut[mid] < s) lo = mid;
				else hi = mid;
			}
			const f = (s - lut[lo]) / (lut[hi] - lut[lo]);
			return pt((lo + f) / N);
		}
	};
}

export function chain(segs: PlanSeg[]): PlanSeg {
	const length = segs.reduce((a, s) => a + s.length, 0);
	return {
		length,
		at: (s) => {
			let rem = s;
			for (const seg of segs) {
				if (rem <= seg.length) return seg.at(Math.max(0, rem));
				rem -= seg.length;
			}
			const last = segs[segs.length - 1];
			return last.at(last.length);
		}
	};
}

export interface Path {
	/** Sample positions, xyz interleaved. */
	pts: Float64Array;
	/** Unit tangents, xyz interleaved. */
	tan: Float64Array;
	/** Bank angle per sample (rad, positive lowers the right-hand wall, i.e.
	 * leans into a right turn). */
	bank: Float64Array;
	/** Plan arclength per sample. */
	s: Float64Array;
	count: number;
	planLength: number;
}

export interface PathOpts {
	/** Height at the start (mm). */
	y0?: number;
	/** Total drop over the path, mm (positive = downhill). */
	drop: number;
	/** Peak bank angle (rad), eased in from and back to zero at the ends. */
	bank?: number;
	/** Max sample spacing, mm. */
	step?: number;
	/** Grade at both ends; defaults to PORT_GRADE. */
	grade?: number;
	/** Grades at the start and the end, overriding `grade` (downhill positive). */
	grades?: [number, number];
}

/** Height profile: a cubic Hermite from 0 to -drop, leaving at -g0 and
 * arriving at -g1. With g0 = g1 = drop / L it is a straight line. */
export function heightAt(s: number, L: number, drop: number, g0 = PORT_GRADE, g1 = g0): number {
	const t = L > 0 ? Math.min(1, Math.max(0, s / L)) : 0;
	const h10 = t * (1 - t) * (1 - t),
		h11 = t * t * (t - 1),
		h01 = t * t * (3 - 2 * t);
	return -L * (g0 * h10 + g1 * h11) - drop * h01;
}

export function slopeAt(s: number, L: number, drop: number, g0 = PORT_GRADE, g1 = g0): number {
	const t = L > 0 ? Math.min(1, Math.max(0, s / L)) : 0;
	const d10 = 3 * t * t - 4 * t + 1,
		d11 = 3 * t * t - 2 * t,
		d01 = 6 * t * (1 - t);
	return -(g0 * d10 + g1 * d11) - (L > 0 ? (drop * d01) / L : 0);
}

export function buildPath(plan: PlanSeg, opts: PathOpts): Path {
	const L = plan.length;
	const step = opts.step ?? 1.5;
	const n = Math.max(2, Math.ceil(L / step) + 1);
	const pts = new Float64Array(n * 3);
	const tan = new Float64Array(n * 3);
	const bank = new Float64Array(n);
	const s = new Float64Array(n);
	const [g0, g1] = opts.grades ?? [opts.grade ?? PORT_GRADE, opts.grade ?? PORT_GRADE];
	const y0 = opts.y0 ?? 0;
	const eps = Math.min(0.05, L / 1000);
	for (let i = 0; i < n; i++) {
		const si = (L * i) / (n - 1);
		const p = plan.at(si);
		const a = plan.at(Math.max(0, si - eps));
		const b = plan.at(Math.min(L, si + eps));
		let tx = b[0] - a[0],
			tz = b[1] - a[1];
		const tl = Math.hypot(tx, tz) || 1;
		tx /= tl;
		tz /= tl;
		const dy = slopeAt(si, L, opts.drop, g0, g1);
		const nl = Math.hypot(1, dy);
		pts[i * 3] = p[0];
		pts[i * 3 + 1] = y0 + heightAt(si, L, opts.drop, g0, g1);
		pts[i * 3 + 2] = p[1];
		tan[i * 3] = tx / nl;
		tan[i * 3 + 1] = dy / nl;
		tan[i * 3 + 2] = tz / nl;
		s[i] = si;
		const t = si / L;
		bank[i] = (opts.bank ?? 0) * Math.sin(Math.PI * t) ** 2;
	}
	return { pts, tan, bank, s, count: n, planLength: L };
}

/** Right/up frame at a sample, including bank. */
export function frameAt(path: Path, i: number): { t: V3; u: V3; v: V3 } {
	const t: V3 = [path.tan[i * 3], path.tan[i * 3 + 1], path.tan[i * 3 + 2]];
	return frameFromTangent(t, path.bank[i]);
}

export function frameFromTangent(t: V3, bank: number): { t: V3; u: V3; v: V3 } {
	// u = t x Y (horizontal, right of travel), v = u x t (up)
	let ux = -t[2],
		uz = t[0];
	const ul = Math.hypot(ux, uz) || 1;
	ux /= ul;
	uz /= ul;
	const u0: V3 = [ux, 0, uz];
	const v0: V3 = [u0[1] * t[2] - u0[2] * t[1], u0[2] * t[0] - u0[0] * t[2], u0[0] * t[1] - u0[1] * t[0]];
	const c = Math.cos(bank),
		sn = Math.sin(bank);
	const u: V3 = [u0[0] * c - v0[0] * sn, u0[1] * c - v0[1] * sn, u0[2] * c - v0[2] * sn];
	const v: V3 = [u0[0] * sn + v0[0] * c, u0[1] * sn + v0[1] * c, u0[2] * sn + v0[2] * c];
	return { t, u, v };
}

export function pathPoint(path: Path, i: number): V3 {
	return [path.pts[i * 3], path.pts[i * 3 + 1], path.pts[i * 3 + 2]];
}

export function pathEnd(path: Path): V3 {
	return pathPoint(path, path.count - 1);
}
