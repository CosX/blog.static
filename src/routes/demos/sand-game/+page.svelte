<script lang="ts">
    import { onMount, onDestroy } from "svelte";
    import { Grid, SandParticle } from "./particle";

    export let width = 440;
    export let height = 780;
    export let background = "#333";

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
    });

    // onDestroy(() => {
    //     cancelAnimationFrame(frameId);
    // });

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
        gameGrid.draw(context);
    }

    const handleStart = ({ offsetX: x, offsetY: y }: MouseEvent) => {
        gameGrid.addParticle(new SandParticle(x, y));
    };

    const handleMove = ({ offsetX: x1, offsetY: y1 }: MouseEvent) => {
        gameGrid.addParticle(new SandParticle(x1, y1));
    };

    const handleSize = () => {
        const { top, left } = canvas.getBoundingClientRect();
        t = top;
        l = left;
    };
</script>

<svelte:window on:resize={handleSize} />

<canvas
    {width}
    {height}
    style:background
    bind:this={canvas}
    on:mousedown={handleStart}
    on:touchstart={(e) => {
        const { clientX, clientY } = e.touches[0];
        handleStart({
            offsetX: clientX - l,
            offsetY: clientY - t,
        });
    }}
    on:mousemove={handleMove}
    on:touchmove={(e) => {
        const { clientX, clientY } = e.touches[0];
        handleMove({
            offsetX: clientX - l,
            offsetY: clientY - t,
        });
    }}
/>
