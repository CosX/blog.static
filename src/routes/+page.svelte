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
	<img class="w-40 h-40 rounded-full mb-4" src="/images/karl-solgard-modified.png" alt="Avatar of Author" height="40" width="40">
</div>
<h1>Karl Solgård</h1>
<p class="mb-4">Norwegian software developer. Eager to learn and to share knowledge. Sharing is caring! Follow on social: <a href="https://twitter.com/KarlSolgard">Twitter</a> and <a href="https://www.linkedin.com/in/karl-solg%C3%A5rd-2203228b/">LinkedIn</a>. Email me: <a href="mailto:karl@solgard.solutions">karl@solgard.solutions</a></p>
<section>
	<p>Posts:</p>
	<ul>
		{#each posts as post}
		<li>
			<a class="nav-link" href="posts/{post.slug}">{post.title}</a>
		</li>
		{/each}
	</ul>
</section>

<section>
	<p>Demos:</p>
	<ul>
		<li>
			<a class="nav-link" href="/demos/sand-game">Cellular automata: Sand simulation</a>
		</li>
		<li>
			<a class="nav-link" href="/demos/minesweeper">Minesweeper made with svelte</a>
		</li>
		<li>
			<a class="nav-link" href="/demos/3d-cellular-automata">3D cellular automata (WebGPU)</a>
		</li>
	</ul>
</section>