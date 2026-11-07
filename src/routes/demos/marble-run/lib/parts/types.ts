import type { BodySpec } from '../geometry/sdf';
import type { GeometrySettings } from '../units';
import type { Path, V3 } from './paths';

/** 0 = +X (east), 1 = +Z (south), 2 = -X (west), 3 = -Z (north). */
export type Dir = 0 | 1 | 2 | 3;

export const DIR_VEC: Record<Dir, [number, number]> = {
	0: [1, 0],
	1: [0, 1],
	2: [-1, 0],
	3: [0, -1]
};

/** A port in part-local cell coordinates. For an exit, the ball leaves cell
 * (x, z) through its `dir` side; for an entry, it enters cell (x, z) moving in
 * `dir`. `h` is the axis height in HU relative to the part anchor. */
export interface PortDef {
	x: number;
	z: number;
	dir: Dir;
	h: number;
}

export interface FootCell {
	x: number;
	z: number;
	h0: number; // HU, relative to anchor
	h1: number;
}

/** Where a pillar plugs in: socket bottom at local (x, y, z). */
export interface SupportPoint {
	x: number;
	y: number;
	z: number;
}

export type BodyRole = 'static' | 'gate' | 'slider' | 'cosmetic';

export interface GateInfo {
	pivot: V3; // local, axis is vertical through it
	/** Lever extent along its own axis from the pivot (negative = upstream). */
	from: number;
	to: number;
	halfThickness: number;
	y0: number; // lever bottom/top relative to pivot.y
	y1: number;
	limit: number; // rad, symmetric
	/** Heading of the lever's +axis when at angle 0 (radians in XZ, from +X towards +Z). */
	heading: number;
}

/** Turns with the drive (cams, cranks). Mesh is built around `origin`. */
export interface SpinInfo {
	center: V3;
	axis: 'y' | 'z';
}

/** Moves straight up and down with the drive; mesh is in its lowest position. */
export interface SliderInfo {
	stroke: number;
}

export interface BodyDef {
	name: string;
	role: BodyRole;
	spec: BodySpec;
	/** Included in print exports. */
	print: boolean;
	/** Gets the dovetail joints at the ports (default: the first body only). */
	joints?: boolean;
	/** Mesh-space origin for moving bodies; mesh is built relative to it. */
	origin?: V3;
	gate?: GateInfo;
	spin?: SpinInfo;
	slider?: SliderInfo;
}

export type Family = 'track' | 'start-end' | 'mechanical';

export interface PartGeometry {
	bodies: BodyDef[];
	supports: SupportPoint[];
	/** Ball spawn points (hoppers). */
	spawns: V3[];
	/** Axis-aligned catch zones (end trays). */
	catches: { min: V3; max: V3 }[];
	/** Assembly notes for the parts list (e.g. a pin to cut). */
	notes?: string[];
}

export interface PartDef {
	id: string;
	name: string;
	family: Family;
	description: string;
	footprint: FootCell[];
	entry?: PortDef;
	exits: PortDef[];
	/** Ball centerlines (for previews and tests). */
	paths: Path[];
	/** Accepts balls dropped from above (funnels, hoppers). */
	catchesFromAbove?: boolean;
	build(g: GeometrySettings): PartGeometry;
}
