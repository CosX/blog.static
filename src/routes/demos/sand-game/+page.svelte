<script lang="ts">
    import { onMount } from "svelte";
    import { Grid, SandParticle, WaterParticle, RockParticle } from "./particle";

    export let width = 240;
    export let height = 240;
    export let background = "#333";

    let particleType = 'sand';
    let isPressed = false;
    let gameGrid = new Grid(width, height);

    let canvas: HTMLCanvasElement;
    let context: CanvasRenderingContext2D;

    let lastTime = 0;
    let frameId: number;

    let t: number, l: number;

    onMount(() => {
        context = canvas.getContext("2d")!;
        frameId = requestAnimationFrame(loop);
        handleSize();
        window.addEventListener('resize', handleSize);
    });

    function loop(timestamp: number) {
        const deltaTime = timestamp - lastTime;
        lastTime = timestamp;

        update(deltaTime);
        draw();

        frameId = requestAnimationFrame(loop);
    }

    function update(deltaTime: number) {
        gameGrid.update();
    }

    function draw() {
        context.clearRect(0, 0, width, height);
        gameGrid.draw(context);
    }

    const handleMove = ({ offsetX: x1, offsetY: y1 }: MouseEvent) => {
        if (isPressed) {
            for (let i = 0; i < 20; i++) {
                const x2 = Math.floor(x1 + Math.random() * 10 - 5);
                const y2 = Math.floor(y1 + Math.random() * 10 - 5);
                if (particleType === 'sand') gameGrid.addParticle(new SandParticle(x2, y2));
                if (particleType === 'water') gameGrid.addParticle(new WaterParticle(x2, y2));
                if (particleType === 'rock') gameGrid.addParticle(new RockParticle(x2, y2));
            }
        }
    };

    const handleSize = () => {
        const { top, left } = canvas.getBoundingClientRect();
        t = top;
        l = left;
    };
</script>

<svelte:window on:resize={handleSize} />
<h1>WIP Sand Game</h1>
<canvas
    {width}
    {height}
    style:background
    bind:this={canvas}
    on:mousedown={() => {
        isPressed = true;
    }}
    on:mouseup={() => {
        isPressed = false;
    }}
    on:mousemove={handleMove}
    on:touchstart={() => {
        isPressed = true;
    }}
    on:touchmove={(e) => {
        const { clientX, clientY } = e.touches[0];
        handleMove({
            offsetX: clientX - l,
            offsetY: clientY - t,
        });
    }}
    on:touchend={() => {
        isPressed = false;
    }}
    on:touchcancel={() => {
        isPressed = false;
    }}
/>

<div class="particle-picker">
    <button on:click={() => particleType = 'sand'}>Sand</button>
    <button on:click={() => particleType = 'water'}>Water</button>
    <button on:click={() => particleType = 'rock'}>Rock</button>
</div>

<style>
  .particle-picker {
    margin-top: 10px;
  }
</style>
