interface Particle {
    x: number;
    y: number;
    color: string;
    label: string;
    update: (grid: Grid) => void;
    draw: (ctx: CanvasRenderingContext2D) => void;
}

function getRandomElement(arr: string[]) {
    const randomIndex = Math.floor(Math.random() * arr.length);
    return arr[randomIndex];
}

export class SandParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = getRandomElement(['#e9d8a6', '#c7bb96', '#d9d1ba']);
        this.label = 'sand';
    }

    update(grid: Grid) {
        if (this.y >= grid.height - 1) {
            this.y = grid.height - 1;
            return;
        }
        if (this.x > grid.width - 1) {
            this.x = grid.width - 1;
            return;
        }
        if (this.y < 0) {
            this.y = 0;
            return;
        }
        if (this.x < 0) {
            this.x = 0;
            return;
        }

        const keyBelow = `${this.x},${this.y + 1}`;

        if (!grid.particles.has(keyBelow)) {
            this.y += 1;
            return;
        }

        const particleBelow = grid.particles.get(keyBelow);
        if (particleBelow?.label === 'water') {
            particleBelow.y -= 1;
            grid.particles.set(`${particleBelow.x},${particleBelow.y}`, particleBelow);
            this.y += 1;
            return;
        }

        const keyLeft = `${this.x - 1},${this.y + 1}`;
        const keyRight = `${this.x + 1},${this.y + 1}`;
        if (!grid.particles.has(keyLeft)) this.x -= 1;
        if (!grid.particles.has(keyRight)) this.x += 1;
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.fillStyle = this.color;
        ctx.fillRect(this.x, this.y, 1, 1);
    }
}

export class WaterParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = '#2E8BC0';
        this.label = 'water';
    }

    update(grid: Grid) {
        // Ensure the particle stays within bounds
        if (this.y >= grid.height - 1) {
            this.y = grid.height - 1;
            return;
        }
        if (this.x > grid.width - 1) {
            this.x = grid.width - 1;
            return;
        }
        if (this.y < 0) {
            this.y = 0;
            return;
        }
        if (this.x < 0) {
            this.x = 0;
            return;
        }

        const keyBelow = `${this.x},${this.y + 1}`;

        if (!grid.particles.has(keyBelow)) {
            this.y += 1;
            return;
        }

        const keyLeft = `${this.x - 1},${this.y}`;
        const keyRight = `${this.x + 1},${this.y}`;
        if (!grid.particles.has(keyLeft)){
            this.x -= 1
        } 
        else if (!grid.particles.has(keyRight)){
            this.x += 1;
        } 
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.fillStyle = this.color;
        ctx.fillRect(this.x, this.y, 1, 1);
    }
}


export class RockParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = getRandomElement(['#cccccc', '#9c9292', '#6c6c6c']);;
        this.label = 'rock';
    }

    update(grid: Grid) {
        this.y = Math.min(Math.max(this.y, 0), grid.height - 1);
        this.x = Math.min(Math.max(this.x, 0), grid.width - 1);
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.fillStyle = this.color;
        ctx.fillRect(this.x, this.y, 1, 1);
    }
}

export class Grid {
    width: number;
    height: number;
    particles: Map<string, Particle>;

    constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        this.particles = new Map<string, Particle>();
    }

    addParticle(particle: Particle) {
        const key = `${particle.x},${particle.y}`;
        this.particles.set(key, particle);
    }

    update() {
        const updatedParticles = new Map<string, Particle>();
        this.particles.forEach((particle, key) => {
            particle.update(this);
            const newKey = `${particle.x},${particle.y}`;
            updatedParticles.set(newKey, particle);
        });
        this.particles = updatedParticles;
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.clearRect(0, 0, this.width, this.height);
        this.particles.forEach(particle => particle.draw(ctx));
    }
}