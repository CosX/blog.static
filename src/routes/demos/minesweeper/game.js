// @ts-check
import settings from './settings';

/**
 * @param {Array<{width: number, height: number}>} bombPositions
 * @param {number} width
 * @param {number} height
 */
const containsBombsAtElement = (bombPositions, width, height) =>
    bombPositions.some(bomb => bomb.width === width && bomb.height === height);

/**
 * @param {number | undefined} slot
 */
const applyNearbyBomb = (slot) => typeof (slot) !== 'undefined' ? slot + 1 : 1;

const createBombPositions = () => {
    /** @type {Array<{width: number, height: number}>} */
    const positions = [];
    while (positions.length < settings.bombs) {
        const width = Math.floor(Math.random() * settings.board.width);
        const height = Math.floor(Math.random() * settings.board.height);
        if (!containsBombsAtElement(positions, width, height)) {
            positions.push({ width, height });
        }
    }
    return positions;
};

export const createMinesweeperBoard = () => {
    const minesweeperSlot = {
        isFlagged: false,
        isBomb: false,
        isOpen: false,
        isNearbyBomb: false,
        numberOfBombsNearby: 0
    };

    const bombPositions = createBombPositions();
    const nearbyBombsMap = bombPositions.reduce((/** @type {Record<string, number>} */ acc, currentvalue) => {
        for (let i = -1; i <= 1; i++) {
            for (let ii = -1; ii <= 1; ii++) {
                if (i === 0 && ii === 0) continue;
                if (currentvalue.width + i < 0 || currentvalue.height + ii < 0) continue;
                if (currentvalue.width + i >= settings.board.width || currentvalue.height + ii >= settings.board.height) continue;
                acc[`${currentvalue.width + i},${currentvalue.height + ii}`] =
                    applyNearbyBomb(acc[`${currentvalue.width + i},${currentvalue.height + ii}`]);
            }
        }
        return acc;
    }, /** @type {Record<string, number>} */ ({}));

    const board = new Array(settings.board.height).fill(null)
        .map(() => new Array(settings.board.width).fill(minesweeperSlot));

    return board.map((row, rowIndex) =>
        row.map((slot, slotIndex) => {
            const newSlot = { ...slot };
            if (typeof (nearbyBombsMap[`${slotIndex},${rowIndex}`]) !== 'undefined') {
                newSlot.numberOfBombsNearby = nearbyBombsMap[`${slotIndex},${rowIndex}`];
                newSlot.isNearbyBomb = true;
            }
            return containsBombsAtElement(bombPositions, slotIndex, rowIndex) ? { ...newSlot, isBomb: true } : newSlot
        }
        ));
}

/**
 * @param {any} board
 * @param {number} ri
 * @param {number} si
 * @param {Array<{ri: number, si: number}>} toCrawl
 */
const crawl = (board, ri, si, toCrawl) => {
    if (ri < 0 || ri > settings.board.width + 1) return;
    if (si < 0 || si > settings.board.height + 1) return;
    const slot = board[ri][si];
    if (typeof (slot) === 'undefined') return;
    if (!slot.isNearbyBomb && !slot.isOpen && !slot.isBomb) {
        slot.isOpen = true;
        toCrawl.push({ ri, si });
    }
    if (slot.isNearbyBomb) {
        slot.isOpen = true;
    }
}

/**
 * @param {any} board
 * @param {number} ri
 * @param {number} si
 */
export const crawlOpenSlots = (board, ri, si) => {
    let toCrawl = [{ ri, si }];
    while (toCrawl.length) {
        const { ri, si } = toCrawl[0];
        crawl(board, ri - 1, si, toCrawl);
        crawl(board, ri, si - 1, toCrawl);
        crawl(board, ri, si + 1, toCrawl);
        crawl(board, ri + 1, si, toCrawl);

        toCrawl = toCrawl.filter(position => position.ri !== ri || position.si !== si);
    }

    return board;
}

/**
 * @param {any} board
 */
export const reveal = board => board.map((/** @type {any} */ row) => row.map((/** @type {any} */ slot) => { slot.isOpen = true; return slot; }));