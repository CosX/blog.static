<script>
	import './styles.css';
	import ThemeToggle from '$lib/ThemeToggle.svelte';
</script>

<a class="skip-link" href="#main-content">Skip to content</a>

<div class="container w-full md:max-w-3xl mx-auto pt-4 sm:pt-20 px-4 pb-16">
	<header class="site-header flex justify-end mb-4">
		<ThemeToggle />
	</header>

	<!-- Theme changes are announced here; app.html writes into it. -->
	<p id="theme-status" class="sr-only" role="status" aria-live="polite"></p>

	<main id="main-content" tabindex="-1">
		<slot />
	</main>
</div>
