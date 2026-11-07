import { describe, it, expect } from 'vitest';
import { EXAMPLES } from './examples';
import { validate, serialize, deserialize } from './track';

describe('examples', () => {
	for (const ex of EXAMPLES)
		it(`${ex.name} builds without collisions and round-trips`, () => {
			const l = ex.build();
			expect(validate(l).filter((i) => i.level === 'error')).toEqual([]);
			expect(deserialize(serialize(l))).toEqual(l);
		});
});
