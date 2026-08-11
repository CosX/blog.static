<script>
	import SEO from '$lib/SEO.svelte';
	
	export let data;
	const tags = data.post.tags ?? [];
	
	const siteUrl = 'https://blog.solgard.solutions';
	const postUrl = `${siteUrl}/posts/${data.post.slug}`;
	const publishedDate = data.post.publishedAt.split('T')[0];
</script>

<SEO 
	title={data.post.title}
	description={data.metaDescription}
	url={postUrl}
	type="article"
	publishedTime={data.post.publishedAt}
/>

<svelte:head>
    <link href="https://cdnjs.cloudflare.com/ajax/libs/prism/1.29.0/themes/prism.min.css" rel="stylesheet" />
</svelte:head>

<nav class="mb-6" aria-label="Breadcrumb">
    <a class="back-link" href="/"><span aria-hidden="true">&larr;</span> All posts</a>
</nav>

<article>
    {#if tags.length}
        <ul class="tag-list">
            <li class="sr-only">Tags:</li>
            {#each tags as tag}
                <li class="tag">{tag}</li>
            {/each}
        </ul>
    {/if}
    <h1 class="font-bold break-words pb-2">{data.post.title}</h1>
    <p class="published-at muted mono pb-2">
        Published at <time datetime={data.post.publishedAt}>{publishedDate}</time>
    </p>
    <div class="post-body">
        {@html data.content}
    </div>
</article>

<hr class="rule" />

<footer class="flex w-full items-center py-4">
    <!-- Decorative: the name is spelled out beside it. -->
    <img class="avatar w-10 h-10 rounded-full mr-4" src="/images/karl-solgard-modified.png" alt="" height="40" width="40">
    <div class="flex-1 px-2">
        <p class="font-bold leading-none mb-2">Karl Solgård</p>
        <p class="muted text-xs md:text-base">Norwegian software developer. Eager to learn and to share knowledge. Sharing is caring! Follow on social: <a href="https://twitter.com/KarlSolgard">Twitter</a> and <a href="https://www.linkedin.com/in/karl-solg%C3%A5rd-2203228b/">LinkedIn</a>. Email me: <a href="mailto:karl@solgard.solutions">karl@solgard.solutions</a></p>
    </div>
</footer>

<nav class="pb-8" aria-label="End of post">
    <a class="back-link" href="/"><span aria-hidden="true">&larr;</span> All posts</a>
</nav>
