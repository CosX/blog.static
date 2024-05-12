interface Particle {
    x: number;
    y: number;
    color: string;
    label: string;
    update: (grid: Grid) => void;
    draw: (ctx: CanvasRenderingContext2D) => void;
}

// class AirParticle implements Particle {
//     x: number;
//     y: number;
//     vx: number;
//     vy: number;
//     color: string;

//     constructor(x: number, y: number, vx: number, vy: number, color: string) {
//         this.x = x;
//         this.y = y;
//         this.vx = vx;
//         this.vy = vy;
//         this.color = color;
//     }

//     update(grid: Grid) {
//         this.vy += 0.1;
//         this.x += this.vx;
//         this.y += this.vy;
//         if (this.y >= grid.height - 1) {
//             this.y = grid.height - 1;
//             this.vy = -this.vy * 0.5;
//         }
//         if (this.x < 0) {
//             this.x = 0;
//             this.vx = -this.vx;
//         }
//         if (this.x >= grid.width) {
//             this.x = grid.width - 1;
//             this.vx = -this.vx;
//         }
//     }

//     draw(ctx: CanvasRenderingContext2D) {
//         ctx.fillStyle = this.color;
//         ctx.fillRect(this.x, this.y, 1, 1);
//     }

// }

export class SandParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = '#e9d8a6';
        this.label = 'sand';
    }

    update(grid: Grid) {
        if (this.y >= grid.height - 1) {
            this.y = grid.height - 1;
        }
        if (this.x >= grid.width) {
            this.x = grid.width - 1;
        }

        if (this.y < 0) {
            this.y = 0;
        }
        if (this.x < 0) {
            this.x = 0;
        }
        const particleBelow = grid.particles[this.x][this.y + 1];

        if (particleBelow === null || typeof(particleBelow) === undefined) {
            this.y += 1;
            return;
        }
        const particleLeft = grid.particles[this.x - 1][this.y];
        const particleRight = grid.particles[this.x + 1][this.y];

        if (particleLeft === null){
            this.x -= 1;
        }
        if (particleRight === null){
            this.x += 1;
        }
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.fillStyle = this.color;
        ctx.fillRect(this.x, this.y, 1, 1);
    }
}

// class WaterParticle implements Particle {
//     x: number;
//     y: number;
//     vx: number;
//     vy: number;
//     color: string;
//     label: string;

//     constructor(x: number, y: number, vx: number, vy: number, age: number, maxAge: number, color: string, size: number, density: number) {
//         this.x = x;
//         this.y = y;
//         this.vx = vx;
//         this.vy = vy;
//         this.color = color;
//     }

//     update(grid: Grid) {
//         this.vy += 0.1;
//         this.x += this.vx;
//         this.y += this.vy;
//         if (this.y >= grid.height - 1) {
//             this.y = grid.height - 1;
//             this.vy = -this.vy * 0.5;
//         }
//         if (this.x < 0) {
//             this.x = 0;
//             this.vx = -this.vx;
//         }
//         if (this.x >= grid.width) {
//             this.x = grid.width - 1;
//             this.vx = -this.vx;
//         }
//     }

//     draw(ctx: CanvasRenderingContext2D) {
//         ctx.fillStyle = this.color;
//         ctx.fillRect(this.x, this.y, 1, 1);
//     }
// }

export class Grid {
    width: number;
    height: number;
    particles: Particle[][] | null[][];
    newParticles: Particle[][] | null[][];

    constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        this.particles = new Array(width).fill(null).map(() => new Array(height).fill(null));
        this.newParticles = new Array(width).fill(null).map(() => new Array(height).fill(null));
    }

    addParticle(particle: Particle) {
        this.particles[particle.x][particle.y] = particle;
    }

    removeParticle(particle: Particle) {
        this.particles[particle.x][particle.y] = null;
    }

    update() {
        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                const particle = this.particles[x][y];
                if (particle) {
                    particle.update(this);
                }
                this.newParticles[x][y] = particle;
            }
        }
        this.particles = this.newParticles;
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.clearRect(0, 0, this.width, this.height);
        for (let y = 0; y < this.height; y++) {
            for (let x = 0; x < this.width; x++) {
                const particle = this.particles[x][y];
                if (particle) {
                    particle.draw(ctx);
                }
            }
        }
    }
}
