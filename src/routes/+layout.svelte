<script>
	import './styles.css';
	import { page } from '$app/state';
	import ThemeToggle from '$lib/ThemeToggle.svelte';
	import LifeToggle from '$lib/LifeToggle.svelte';

	// Posts get a back link on the same row as the toggles, so the chrome above
	// the article is one line instead of three.
	const isPost = page.url.pathname.startsWith('/posts/');
</script>

<svelte:head>
	<link rel="alternate" type="application/atom+xml" title="Karl Solgård" href="https://blog.solgard.solutions/feed.xml" />
</svelte:head>

<a class="skip-link" href="#main-content">Skip to content</a>

<div class="container w-full md:max-w-3xl mx-auto pt-4 sm:pt-20 px-4 pb-16">
	<header class="site-header flex items-center gap-2 mb-4">
		{#if isPost}
			<nav aria-label="Breadcrumb">
				<a class="back-link" href="/"><span aria-hidden="true">&larr;</span> All posts</a>
			</nav>
		{/if}
		<div class="ml-auto flex gap-2">
			<LifeToggle />
			<ThemeToggle />
		</div>
	</header>

	<!-- Toggle state changes are announced here; the toggle scripts write into it. -->
	<p id="sr-status" class="sr-only" role="status" aria-live="polite"></p>

	<main id="main-content" tabindex="-1">
		<slot />
	</main>
</div>
