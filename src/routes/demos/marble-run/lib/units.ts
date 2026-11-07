// Shared dimensions. Geometry is authored in millimetres with Y up; physics
// runs in metres; exports convert to Z up.

/** Grid tile edge, mm. */
export const TILE = 40;
/** One height step, mm. */
export const HU = 4;
/** Baseplate hole / pillar grid pitch, mm (half a tile, so cell centres, edge
 * midpoints and cell corners are all valid pillar spots). */
export const NODE = TILE / 2;
/** Grade every port leaves at (dy per horizontal mm). Pieces join with the
 * same tangent, so the swept end faces line up flush. */
export const PORT_GRADE = HU / TILE;
/** Lowest height (in HU) a port may sit at, so the channel, boss and a short
 * pillar fit above the baseplate. */
export const MIN_PORT_H = 6;

export interface GeometrySettings {
	/** Marble the run is built for, mm. Everything is designed around a
	 * REF_BALL marble and printed at ballDia / REF_BALL scale. */
	ballDia: number;
	/** Fit clearance for printed joints (dovetails, pegs, pins), mm as printed. */
	tol: number;
	/** Set only on design settings (see `design`): the print scale they were made for. */
	scale?: number;
}

export const DEFAULT_GEOMETRY: GeometrySettings = { ballDia: 16, tol: 0.25 };

/** Marble every part is designed around. The editor, the grid (TILE, HU,
 * NODE) and all part geometry are in mm at this size; prints, the simulation
 * and printed sizes shown to the user are scaled by `scaleOf`. */
export const REF_BALL = 16;

/** Standard marble sizes to build for, mm. */
export const MARBLE_SIZES: { dia: number; name: string }[] = [
	{ dia: 12.7, name: '½″ steel' },
	{ dia: 14, name: 'Small' },
	{ dia: 16, name: 'Standard' },
	{ dia: 19, name: '¾″' },
	{ dia: 22, name: 'Large' },
	{ dia: 25, name: 'Shooter' }
];

/** Print scale: real mm per design mm. */
export function scaleOf(g: GeometrySettings): number {
	return g.scale ?? g.ballDia / REF_BALL;
}

/** Settings in design units: the reference marble, and the tolerance divided
 * by the scale so it comes out right once the print is scaled. Idempotent. */
export function design(g: GeometrySettings): GeometrySettings {
	if (g.scale !== undefined) return g;
	const s = g.ballDia / REF_BALL;
	return { ballDia: REF_BALL, tol: g.tol / s, scale: s };
}

/** Channel cross-section, derived from the design ball size. The channel is a
 * U: a round-bottomed tube of inner radius `ri` around the axis, open above
 * the axis, with straight walls up to `top` above the axis. */
export interface Profile {
	rb: number; // design ball radius
	ri: number; // inner radius
	ro: number; // outer radius
	top: number; // wall top height above the axis
	wall: number;
}

export function profileFor(g: GeometrySettings): Profile {
	const rb = g.ballDia / 2;
	const wall = 2;
	const ri = rb + 1.5;
	return { rb, ri, ro: ri + wall, top: Math.max(3, rb * 0.5), wall };
}

/** Pillar / boss / peg dimensions. */
export const SUPPORT = {
	bossR: 5,
	bossDepth: 6, // boss extends this far below the channel underside
	pegR: 2.4,
	pegLen: 4.5,
	/** Octagonal pillar, across flats. Printed lying on a flat face. */
	pillarFlat: 10,
	/** Octagonal peg, across flats (its corners clear the round socket). */
	pegFlat: 4.4,
	/** Furthest a pillar reaches from its peg axis (the body is offset so the
	 * pegs sit flush with the face it prints on). */
	pillarR: 8.2,
	/** Round footing around every socket, wide enough that the pillar top sits
	 * under the part whichever way the part is turned. */
	padR: 9.4,
	/** Pillars longer than this print in segments joined by a peg. */
	pillarMaxLen: 100,
	plateT: 4,
	/** The baseplate is a lattice, not a slab: a collar round each peg hole,
	 * ribs along the hole grid and a solid rim (about a third of the plastic). */
	plateCollar: 2.4,
	plateRib: 3.2,
	plateRim: 4,
	/** Bridge beam carrying a support over a lower track: height and width. */
	beamH: 8,
	beamW: 10,
	/** Gap kept between a beam and the track it crosses (above the occupied height). */
	beamClear: 6,
	/** Baseplate jigsaw tabs between tiles. */
	tabLen: 6,
	tabNeck: 3,
	tabHead: 5
};

/** Dovetail joint between neighbouring pieces: a tab under every exit, a slot
 * under every entry. The next piece drops onto the tab from above and rests on
 * it, which lines the floors up. */
export const JOINT = {
	len: 3.5, // how far the tab reaches past the port
	neck: 2.5, // half-width at the port
	head: 4, // half-width at the tip
	depth: 6, // below the channel underside
	gap: 0.5 // between the channel underside and the tab's top
};

/** Pin for the switch lever: a short piece of filament. */
export const LEVER_PIN = { dia: 1.75 };

export type BallMaterial = 'plastic' | 'glass' | 'steel' | 'brass' | 'aluminium' | 'wood' | 'rubber';

export interface BallSpec {
	material: BallMaterial;
	dia: number; // mm
	density: number; // kg/m^3
	restitution: number;
	friction: number;
	/** Rolling drag (angular damping); softer balls lose more. */
	rolling?: number;
}

export const BALL_PRESETS: Record<BallMaterial, BallSpec> = {
	plastic: { material: 'plastic', dia: 16, density: 1200, restitution: 0.55, friction: 0.35 },
	glass: { material: 'glass', dia: 16, density: 2500, restitution: 0.6, friction: 0.22, rolling: 0.1 },
	steel: { material: 'steel', dia: 16, density: 7850, restitution: 0.4, friction: 0.18 },
	brass: { material: 'brass', dia: 16, density: 8500, restitution: 0.35, friction: 0.2 },
	aluminium: { material: 'aluminium', dia: 16, density: 2700, restitution: 0.45, friction: 0.25 },
	wood: { material: 'wood', dia: 16, density: 700, restitution: 0.45, friction: 0.45, rolling: 0.25 },
	rubber: { material: 'rubber', dia: 16, density: 1100, restitution: 0.85, friction: 0.9, rolling: 0.4 }
};

/** Name and one line on how each ball behaves, for the picker. */
export const BALL_INFO: Record<BallMaterial, { name: string; about: string }> = {
	plastic: { name: 'Plastic', about: 'Light and grippy, a fair bounce. Printed or bought.' },
	glass: { name: 'Glass', about: 'The classic marble: hard, smooth, rolls far.' },
	steel: { name: 'Steel', about: 'Heavy bearing ball: barely bounces, rolls on and on.' },
	brass: { name: 'Brass', about: 'Heaviest here, dead on impact, golden.' },
	aluminium: { name: 'Aluminium', about: 'Metal at a third of the weight of steel.' },
	wood: { name: 'Wood', about: 'Very light and slow; grips and loses speed in curves.' },
	rubber: { name: 'Rubber', about: 'Super-bouncy and sticky: jumps out of steep drops.' }
};
