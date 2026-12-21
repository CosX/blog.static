import { getPosts } from '$lib/posts.js';

export function load() {
	return { posts: getPosts().map(({ slug, title }) => ({ slug, title })) };
}
