<script lang="ts">
    import SEO from '$lib/SEO.svelte';
    import { onMount, onDestroy } from "svelte";
    import { browser } from "$app/environment";
    import { Grid, SandParticle, WaterParticle, RockParticle, FireParticle, SmokeParticle, OilParticle, WoodParticle, LavaParticle, PlantParticle } from "./particle";

    let width = 400;
    let height = 400;
    let background = "#1a1a1a";

    let particleType = 'sand';
    let brushSize = 3;
    let isPressed = false;
    let gameGrid = new Grid(width, height);

    let canvas: HTMLCanvasElement;
    let context: CanvasRenderingContext2D;

    let lastTime = 0;
    let frameId: number;
    let isPaused = false;

    const particles = [
        { type: 'sand', name: 'Sand', color: '#e9d8a6', emoji: '🏖️' },
        { type: 'water', name: 'Water', color: '#2E8BC0', emoji: '💧' },
        { type: 'rock', name: 'Rock', color: '#9c9292', emoji: '🪨' },
        { type: 'fire', name: 'Fire', color: '#ff4500', emoji: '🔥' },
        { type: 'smoke', name: 'Smoke', color: '#808080', emoji: '💨' },
        { type: 'oil', name: 'Oil', color: '#2C1810', emoji: '🛢️' },
        { type: 'wood', name: 'Wood', color: '#8B4513', emoji: '🪵' },
        { type: 'lava', name: 'Lava', color: '#FF4500', emoji: '🌋' },
        { type: 'plant', name: 'Plant', color: '#228B22', emoji: '🌿' }
    ];

    onMount(() => {
        context = canvas.getContext("2d")!;
        frameId = requestAnimationFrame(loop);
    });

    onDestroy(() => {
        // onDestroy also runs during SSR, where rAF does not exist.
        if (!browser) return;
        cancelAnimationFrame(frameId);
    });

    function loop(timestamp: number) {
        const deltaTime = timestamp - lastTime;
        lastTime = timestamp;

        if (!isPaused) {
            update(deltaTime);
        }
        draw();

        frameId = requestAnimationFrame(loop);
    }

    function update(deltaTime: number) {
        if (gameGrid) {
            gameGrid.update();
        }
    }

    function draw() {
        if (context && gameGrid) {
            context.clearRect(0, 0, width, height);
            gameGrid.draw(context);
        }
    }

    const createParticle = (x: number, y: number) => {
        switch (particleType) {
            case 'sand': return new SandParticle(x, y);
            case 'water': return new WaterParticle(x, y);
            case 'rock': return new RockParticle(x, y);
            case 'fire': return new FireParticle(x, y);
            case 'smoke': return new SmokeParticle(x, y);
            case 'oil': return new OilParticle(x, y);
            case 'wood': return new WoodParticle(x, y);
            case 'lava': return new LavaParticle(x, y);
            case 'plant': return new PlantParticle(x, y);
            default: return new SandParticle(x, y);
        }
    };

    const handleMove = (clientX: number, clientY: number) => {
        if (isPressed && gameGrid && canvas) {
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width;
            const scaleY = canvas.height / rect.height;
            const x1 = (clientX - rect.left) * scaleX;
            const y1 = (clientY - rect.top) * scaleY;
            
            const particlesPerFrame = brushSize * 5;
            const spread = brushSize * 2;
            
            for (let i = 0; i < particlesPerFrame; i++) {
                const x2 = Math.floor(x1 + Math.random() * spread - spread / 2);
                const y2 = Math.floor(y1 + Math.random() * spread - spread / 2);
                gameGrid.addParticle(createParticle(x2, y2));
            }
        }
    };

    const clearCanvas = () => {
        gameGrid = new Grid(width, height);
    };

    const togglePause = () => {
        isPaused = !isPaused;
    };
</script>

<SEO 
    title="Sand Game - Falling Sand Simulator | Karl Solgård"
    description="Interactive cellular automata sand simulation game. Experiment with sand, water, fire, lava, and more elements. Create reactions and watch physics in action!"
    url="https://blog.solgard.solutions/demos/sand-game"
    type="website"
/>

<svelte:head>
    <title>Sand Game - Falling Sand Simulator</title>
</svelte:head>

<div class="sandbox">
    <h1>Sand Game</h1>
    <p class="subtitle">Click and drag to place particles. Mix elements to see reactions!</p>

    <div class="particles-grid">
        {#each particles as particle}
            <button 
                class="particle-btn" 
                class:active={particleType === particle.type}
                style:--accent={particle.color}
                on:click={() => particleType = particle.type}
                title={particle.name}
            >
                <span class="emoji">{particle.emoji}</span>
                <span class="name">{particle.name}</span>
            </button>
        {/each}
    </div>

    <div class="controls">
        <label class="brush-control">
            Brush size: {brushSize}
            <input 
                type="range" 
                min="1" 
                max="10" 
                bind:value={brushSize}
            />
        </label>
        
        <button class="btn" on:click={togglePause}>
            {isPaused ? '▶ Play' : '⏸ Pause'}
        </button>
        
        <button class="btn btn-danger" on:click={clearCanvas}>
            Clear
        </button>
    </div>

    <canvas
        {width}
        {height}
        style:background
        bind:this={canvas}
        on:mousedown={() => isPressed = true}
        on:mouseup={() => isPressed = false}
        on:mouseleave={() => isPressed = false}
        on:mousemove={(e) => handleMove(e.clientX, e.clientY)}
        on:touchstart={() => isPressed = true}
        on:touchmove={(e) => {
            e.preventDefault();
            const { clientX, clientY } = e.touches[0];
            handleMove(clientX, clientY);
        }}
        on:touchend={() => isPressed = false}
        on:touchcancel={() => isPressed = false}
    ></canvas>
</div>

<style>
    .sandbox {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 1.25rem;
    }

    h1 {
        margin: 0;
        font-size: 2.5rem;
    }

    .subtitle {
        margin: -0.75rem 0 0;
        color: #666;
        font-size: 1rem;
    }

    .particles-grid {
        display: flex;
        gap: 0.5rem;
        flex-wrap: wrap;
        justify-content: center;
    }

    .particle-btn {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.2rem;
        padding: 0.5rem 0.6rem;
        background: #fff;
        border: 2px solid #e5e7eb;
        border-radius: 8px;
        color: #333;
        cursor: pointer;
        transition: all 0.15s ease;
        min-width: 62px;
        font-family: inherit;
    }

    .particle-btn:hover {
        border-color: var(--accent);
        background: #fafafa;
    }

    .particle-btn.active {
        border-color: var(--accent);
        background: #f9fafb;
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent);
    }

    .particle-btn .emoji {
        font-size: 1.4rem;
        line-height: 1;
    }

    .particle-btn .name {
        font-size: 0.7rem;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        color: #555;
    }

    .controls {
        display: flex;
        gap: 1rem;
        align-items: center;
        flex-wrap: wrap;
        justify-content: center;
    }

    .brush-control {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        font-size: 0.9rem;
        color: #555;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }

    input[type="range"] {
        width: 100px;
        accent-color: #1e40af;
    }

    .btn {
        padding: 0.45rem 1rem;
        background: #fff;
        border: 1.5px solid #d1d5db;
        border-radius: 6px;
        color: #333;
        cursor: pointer;
        font-size: 0.85rem;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        transition: all 0.15s ease;
    }

    .btn:hover {
        background: #f3f4f6;
        border-color: #9ca3af;
    }

    .btn-danger {
        color: #dc2626;
        border-color: #fca5a5;
    }

    .btn-danger:hover {
        background: #fef2f2;
        border-color: #dc2626;
    }

    canvas {
        display: block;
        max-width: 100%;
        height: auto;
        cursor: crosshair;
        image-rendering: pixelated;
        image-rendering: -moz-crisp-edges;
        image-rendering: crisp-edges;
        border-radius: 6px;
        border: 1.5px solid #e5e7eb;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
    }

    @media (max-width: 768px) {
        h1 {
            font-size: 2rem;
        }

        .particle-btn {
            min-width: 54px;
            padding: 0.4rem 0.5rem;
        }

        .particle-btn .emoji {
            font-size: 1.2rem;
        }
    }
</style>
