// Meshes per (part, body, settings, resolution). Parts are identical wherever
// they are placed, so each is meshed once and instanced.

import { meshBody } from './sdf';
import type { MeshData } from './mesh';
import { PART_BY_ID, partGeometry } from '../parts/catalog';
import type { GeometrySettings } from '../units';

/** Voxel size for on-screen and physics meshes, mm. */
export const VIEW_RES = 0.9;

const cache = new Map<string, MeshData>();

export function bodyMesh(partId: string, body: number, g: GeometrySettings, h = VIEW_RES): MeshData {
	const key = `${partId}|${body}|${g.ballDia}|${g.tol}|${h}`;
	let m = cache.get(key);
	if (!m) {
		const part = PART_BY_ID[partId];
		const geo = partGeometry(part, g);
		m = meshBody(geo.bodies[body].spec, h);
		cache.set(key, m);
	}
	return m;
}

export function isCached(partId: string, g: GeometrySettings, h = VIEW_RES): boolean {
	const part = PART_BY_ID[partId];
	const n = partGeometry(part, g).bodies.length;
	for (let i = 0; i < n; i++) if (!cache.has(`${partId}|${i}|${g.ballDia}|${g.tol}|${h}`)) return false;
	return true;
}
