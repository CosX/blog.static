// Starter runs. Built by chaining parts so they always connect.

import { chainParts, emptyLayout, piecePorts, placementForExit, type Layout } from './track';
import { PART_BY_ID } from './parts/catalog';

function attach(l: Layout, uid: number, exitIndex: number, parts: string[]): Layout {
	const piece = l.pieces.find((p) => p.uid === uid)!;
	const exit = piecePorts(piece).filter((p) => p.kind === 'exit')[exitIndex];
	const pl = placementForExit(PART_BY_ID[parts[0]], exit)!;
	return chainParts(l, { ...pl, part: parts[0] }, parts.slice(1));
}

export interface Example {
	name: string;
	description: string;
	build(): Layout;
}

export const EXAMPLES: Example[] = [
	{
		name: 'First run',
		description: 'Hopper, a few curves, a helix and an end tray.',
		build: () =>
			chainParts(emptyLayout('First run'), { part: 'hopper', x: 0, z: 0, h: 34, rot: 0 }, [
				'straight',
				'slope',
				'curve-r',
				'wide-curve-l',
				'helix-1-r',
				'straight',
				'banked-curve-r',
				'slope',
				'catch'
			])
	},
	{
		name: 'Flip-flop',
		description: 'A switch that sends balls left and right in turn.',
		build: () => {
			let l = chainParts(emptyLayout('Flip-flop'), { part: 'hopper', x: 0, z: 2, h: 34, rot: 0 }, ['straight', 'slope', 'switch']);
			const sw = l.pieces[l.pieces.length - 1].uid;
			l = attach(l, sw, 0, ['curve-l', 'slope', 'catch']);
			l = attach(l, sw, 1, ['curve-r', 'slope', 'catch']);
			return l;
		}
	},
	{
		name: 'Endless loop',
		description: 'A step lift carries balls back up to the top of a helix.',
		build: () =>
			chainParts(emptyLayout('Endless loop'), { part: 'hopper', x: 0, z: 0, h: 22, rot: 0 }, [
				'straight',
				'lift-24',
				'straight',
				'curve-r',
				'helix-2-r',
				'curve-r',
				'catch'
			])
	}
];
