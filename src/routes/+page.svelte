<script>
	import SEO from '$lib/SEO.svelte';
	
	export let data;
	const posts = data.posts;
	
	const siteUrl = 'https://blog.solgard.solutions';
	const description = 'Norwegian software developer blog. Learn about Kubernetes, Raspberry Pi, .NET, web development, and more. Sharing technical knowledge and projects.';
</script>

<SEO 
	title="Karl Solgård - Software Developer Blog"
	description={description}
	url={siteUrl}
	type="website"
/>
<div>
	<!-- Decorative: the name is in the adjacent heading. -->
	<img class="avatar w-40 h-40 rounded-full mb-4" src="/images/karl-solgard-modified.png" alt="" height="160" width="160">
</div>
<h1>Karl Solgård</h1>
<p class="mb-4">Norwegian software developer. Eager to learn and to share knowledge. Sharing is caring! Follow on social: <a href="https://twitter.com/KarlSolgard">Twitter</a> and <a href="https://www.linkedin.com/in/karl-solg%C3%A5rd-2203228b/">LinkedIn</a>. Email me: <a href="mailto:karl@solgard.solutions">karl@solgard.solutions</a>. Subscribe with the <a href="/feed.xml">Atom feed</a>.</p>
<hr class="rule" />

<nav aria-labelledby="posts-heading">
	<h2 id="posts-heading" class="section-label">Posts</h2>
	<ul>
		{#each posts as post}
		<li>
			<a href="posts/{post.slug}">{post.title}</a>
		</li>
		{/each}
	</ul>
</nav>

<nav class="mt-8" aria-labelledby="demos-heading">
	<h2 id="demos-heading" class="section-label">Demos</h2>
	<ul>
		<li>
			<a href="/demos/sand-game">Cellular automata: Sand simulation</a>
		</li>
		<li>
			<a href="/demos/minesweeper">Minesweeper made with svelte</a>
		</li>
		<li>
			<a href="/demos/3d-cellular-automata">3D cellular automata (WebGPU)</a>
		</li>
		<li>
			<a href="/demos/marble-run">Marble run builder: simulate and 3D print</a>
		</li>
	</ul>
</nav>
