<script lang="ts">
    import SEO from '$lib/SEO.svelte';
    import Slot from "./slot.svelte";
    import { createMinesweeperBoard, crawlOpenSlots, reveal } from "./game";
    import settings from "./settings";

    export let board = createMinesweeperBoard();
    export let gameOver = false;
    export let suspense = false;
    export let flagsPlaced = 0;

    const slotClicked = (event: CustomEvent) => {
        const slotClicked = event.detail;
        suspense = false;
        if (
            slotClicked.isOpen &&
            !slotClicked.isNearbyBomb &&
            !slotClicked.isBomb
        ) {
            board = crawlOpenSlots(board, slotClicked.ri, slotClicked.si);
        }
        if (slotClicked.isBomb) {
            board = reveal(board);
            gameOver = true;
        }
    };

    const slotRightClicked = () => {
        suspense = false;
        flagsPlaced++;
    };

    const slotDown = () => {
        suspense = true;
    };

    const resetGame = () => {
        board = createMinesweeperBoard();
        gameOver = false;
        flagsPlaced = 0;
    };
</script>

<SEO 
    title="Minesweeper Game - Play Online | Karl Solgård"
    description="Play Minesweeper online! A classic puzzle game built with Svelte. Test your logic and strategy skills by clearing the board without hitting any mines."
    url="https://blog.solgard.solutions/demos/minesweeper"
    type="website"
/>

<div class="middle">
    <h1>Sveltesweeper / Minesvelter</h1>
    <div class="emo">
        {#if gameOver}
            😵
        {:else if suspense}
            😮
        {:else}
            😊
        {/if}
    </div>
    <div>{flagsPlaced}/{settings.bombs} 🚩</div>

    <table class="middle">
        <tbody>
            {#each board as row, ri}
                <tr>
                    {#each row as slot, si}
                        <Slot
                            current={slot}
                            {ri}
                            {si}
                            on:slotClicked={slotClicked}
                            on:slotRightClicked={slotRightClicked}
                            on:slotDown={slotDown}
                        />
                    {/each}
                </tr>
            {/each}
        </tbody>
    </table>

    <button on:click={resetGame}>Reset game</button>
</div>

<style>
    .middle {
        text-align: center;
        margin-left: auto;
        margin-right: auto;
    }

    .emo {
        font-size: 2em;
    }
</style>
