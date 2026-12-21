import { error } from '@sveltejs/kit';
import md from 'markdown-it';
import prism from 'markdown-it-prism';
import strip from 'remove-markdown';
import { getPosts } from '$lib/posts.js';

// Prerender every file in content/posts, whether or not a page links to it.
export function entries() {
	return getPosts().map(({ slug }) => ({ slug }));
}

export function load({ params }: { params: { slug: string } }) {
	const found = getPosts().find(({ slug }) => slug === params.slug);
	if (!found) error(404, 'Post not found');

	const { body, ...post } = found;
	const content = new md().use(prism).render(body);
	const metaDescription = post.metaDescription || strip(body).slice(0, 150) + '...';

	return { post, content, metaDescription };
}
