import { describe, expect, it } from 'vitest';
import { getPosts, parsePost } from './posts.js';

describe('parsePost', () => {
	it('reads frontmatter and body', () => {
		const post = parsePost('---\ntitle: "A: b"\npublishedAt: 2024-09-04\ntags: [azure]\n---\n\nHi\n\n---\n\nthere\n', 'a-b');
		expect(post).toEqual({
			slug: 'a-b',
			title: 'A: b',
			publishedAt: '2024-09-04T00:00:00.000Z',
			updatedAt: '2024-09-04T00:00:00.000Z',
			tags: ['azure'],
			metaDescription: undefined,
			body: 'Hi\n\n---\n\nthere'
		});
	});

	it('names the file when a field is missing', () => {
		expect(() => parsePost('no frontmatter', 'x')).toThrow('x.md: missing frontmatter');
		expect(() => parsePost('---\npublishedAt: 2024-09-04\n---\n', 'x')).toThrow('x.md: missing title');
		expect(() => parsePost('---\ntitle: T\n---\n', 'x')).toThrow('x.md: missing or invalid publishedAt');
	});
});

it('loads every post in content/, newest first', () => {
	const dates = getPosts().map((post) => post.publishedAt);
	expect(dates.length).toBeGreaterThan(0);
	expect(dates).toEqual([...dates].sort().reverse());
});
