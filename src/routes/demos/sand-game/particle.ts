interface Particle {
    x: number;
    y: number;
    color: string;
    label: string;
    dead: boolean;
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
    dead = false;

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
    dead = false;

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

        // Fall down if space below is empty
        if (!grid.particles.has(keyBelow)) {
            this.y += 1;
            return;
        }

        // Try to spread horizontally (randomize direction for more natural flow)
        const tryLeft = Math.random() < 0.5;
        const keyLeft = `${this.x - 1},${this.y}`;
        const keyRight = `${this.x + 1},${this.y}`;
        
        if (tryLeft) {
            if (this.x > 0 && !grid.particles.has(keyLeft)) {
                this.x -= 1;
            } else if (this.x < grid.width - 1 && !grid.particles.has(keyRight)) {
                this.x += 1;
            }
        } else {
            if (this.x < grid.width - 1 && !grid.particles.has(keyRight)) {
                this.x += 1;
            } else if (this.x > 0 && !grid.particles.has(keyLeft)) {
                this.x -= 1;
            }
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
    dead = false;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = getRandomElement(['#cccccc', '#9c9292', '#6c6c6c']);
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

export class FireParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;
    dead = false;
    life: number;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = getRandomElement(['#ff4500', '#ff6347', '#ffa500', '#ffff00']);
        this.label = 'fire';
        this.life = Math.floor(Math.random() * 50) + 30;
    }

    update(grid: Grid) {
        this.life--;
        
        if (this.life <= 0) {
            this.dead = true;
            return;
        }

        // Fire rises
        if (Math.random() < 0.7) {
            const keyAbove = `${this.x},${this.y - 1}`;
            if (this.y > 0 && !grid.particles.has(keyAbove)) {
                this.y -= 1;
            } else {
                // Spread horizontally
                const direction = Math.random() < 0.5 ? -1 : 1;
                const keyHorizontal = `${this.x + direction},${this.y}`;
                if (!grid.particles.has(keyHorizontal)) {
                    this.x += direction;
                }
            }
        }

        // Update color based on life
        if (this.life < 15) {
            this.color = getRandomElement(['#8B0000', '#B22222', '#DC143C']);
        }
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.fillStyle = this.color;
        ctx.fillRect(this.x, this.y, 1, 1);
    }
}

export class SmokeParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;
    dead = false;
    life: number;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = getRandomElement(['#808080', '#696969', '#A9A9A9', '#D3D3D3']);
        this.label = 'smoke';
        this.life = Math.floor(Math.random() * 60) + 40;
    }

    update(grid: Grid) {
        this.life--;
        
        if (this.life <= 0 || this.y < 0) {
            this.dead = true;
            return;
        }

        // Smoke rises slowly and spreads
        if (Math.random() < 0.6) {
            const keyAbove = `${this.x},${this.y - 1}`;
            if (this.y > 0 && !grid.particles.has(keyAbove)) {
                this.y -= 1;
            }
        }
        
        // Drift horizontally
        if (Math.random() < 0.4) {
            const direction = Math.random() < 0.5 ? -1 : 1;
            const keyHorizontal = `${this.x + direction},${this.y}`;
            if (!grid.particles.has(keyHorizontal)) {
                this.x += direction;
            }
        }

        // Fade out
        if (this.life < 30) {
            this.color = '#D3D3D3';
        }
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.fillStyle = this.color;
        ctx.fillRect(this.x, this.y, 1, 1);
    }
}

export class OilParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;
    dead = false;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = getRandomElement(['#2C1810', '#3D2817', '#4A3520']);
        this.label = 'oil';
    }

    update(grid: Grid) {
        if (this.y >= grid.height - 1) {
            this.y = grid.height - 1;
            return;
        }

        const keyBelow = `${this.x},${this.y + 1}`;

        if (!grid.particles.has(keyBelow)) {
            this.y += 1;
            return;
        }

        // Check for fire nearby and ignite
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const nearbyKey = `${this.x + dx},${this.y + dy}`;
                const nearbyParticle = grid.particles.get(nearbyKey);
                if (nearbyParticle?.label === 'fire') {
                    grid.particles.delete(`${this.x},${this.y}`);
                    grid.addParticle(new FireParticle(this.x, this.y));
                    return;
                }
            }
        }

        // Spread like water but slower
        if (Math.random() < 0.7) {
            const tryLeft = Math.random() < 0.5;
            const keyLeft = `${this.x - 1},${this.y}`;
            const keyRight = `${this.x + 1},${this.y}`;
            
            if (tryLeft) {
                if (this.x > 0 && !grid.particles.has(keyLeft)) {
                    this.x -= 1;
                } else if (this.x < grid.width - 1 && !grid.particles.has(keyRight)) {
                    this.x += 1;
                }
            } else {
                if (this.x < grid.width - 1 && !grid.particles.has(keyRight)) {
                    this.x += 1;
                } else if (this.x > 0 && !grid.particles.has(keyLeft)) {
                    this.x -= 1;
                }
            }
        }
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.fillStyle = this.color;
        ctx.fillRect(this.x, this.y, 1, 1);
    }
}

export class WoodParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;
    dead = false;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = getRandomElement(['#8B4513', '#A0522D', '#654321']);
        this.label = 'wood';
    }

    update(grid: Grid) {
        this.y = Math.min(Math.max(this.y, 0), grid.height - 1);
        this.x = Math.min(Math.max(this.x, 0), grid.width - 1);

        // Check for fire nearby and ignite
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const nearbyKey = `${this.x + dx},${this.y + dy}`;
                const nearbyParticle = grid.particles.get(nearbyKey);
                if (nearbyParticle?.label === 'fire') {
                    if (Math.random() < 0.3) {
                        grid.particles.delete(`${this.x},${this.y}`);
                        grid.addParticle(new FireParticle(this.x, this.y));
                        return;
                    }
                }
            }
        }
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.fillStyle = this.color;
        ctx.fillRect(this.x, this.y, 1, 1);
    }
}

export class LavaParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;
    dead = false;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = getRandomElement(['#FF4500', '#FF6347', '#CD5C5C', '#8B0000']);
        this.label = 'lava';
    }

    update(grid: Grid) {
        if (this.y >= grid.height - 1) {
            this.y = grid.height - 1;
            return;
        }

        const keyBelow = `${this.x},${this.y + 1}`;

        if (!grid.particles.has(keyBelow)) {
            this.y += 1;
            return;
        }

        const particleBelow = grid.particles.get(keyBelow);
        // Lava burns through water
        if (particleBelow?.label === 'water') {
            grid.particles.delete(keyBelow);
            if (Math.random() < 0.3) {
                grid.addParticle(new SmokeParticle(this.x, this.y - 1));
            }
            this.y += 1;
            return;
        }

        // Ignite wood and oil
        if (particleBelow?.label === 'wood' || particleBelow?.label === 'oil') {
            grid.particles.delete(keyBelow);
            grid.addParticle(new FireParticle(particleBelow.x, particleBelow.y));
        }

        // Spread like water but slower
        if (Math.random() < 0.4) {
            const tryLeft = Math.random() < 0.5;
            const keyLeft = `${this.x - 1},${this.y}`;
            const keyRight = `${this.x + 1},${this.y}`;
            
            if (tryLeft) {
                if (this.x > 0 && !grid.particles.has(keyLeft)) {
                    this.x -= 1;
                } else if (this.x < grid.width - 1 && !grid.particles.has(keyRight)) {
                    this.x += 1;
                }
            } else {
                if (this.x < grid.width - 1 && !grid.particles.has(keyRight)) {
                    this.x += 1;
                } else if (this.x > 0 && !grid.particles.has(keyLeft)) {
                    this.x -= 1;
                }
            }
        }

        // Generate smoke occasionally
        if (Math.random() < 0.02) {
            const keyAbove = `${this.x},${this.y - 1}`;
            if (!grid.particles.has(keyAbove)) {
                grid.addParticle(new SmokeParticle(this.x, this.y - 1));
            }
        }
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.fillStyle = this.color;
        ctx.fillRect(this.x, this.y, 1, 1);
    }
}

export class PlantParticle implements Particle {
    x: number;
    y: number;
    color: string;
    label: string;
    dead = false;

    constructor(x: number, y: number) {
        this.x = x;
        this.y = y;
        this.color = getRandomElement(['#228B22', '#32CD32', '#90EE90']);
        this.label = 'plant';
    }

    update(grid: Grid) {
        this.y = Math.min(Math.max(this.y, 0), grid.height - 1);
        this.x = Math.min(Math.max(this.x, 0), grid.width - 1);

        // Check for fire nearby
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const nearbyKey = `${this.x + dx},${this.y + dy}`;
                const nearbyParticle = grid.particles.get(nearbyKey);
                if (nearbyParticle?.label === 'fire' || nearbyParticle?.label === 'lava') {
                    if (Math.random() < 0.5) {
                        grid.particles.delete(`${this.x},${this.y}`);
                        grid.addParticle(new FireParticle(this.x, this.y));
                        return;
                    }
                }
            }
        }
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
        const shuffledParticles = Array.from(this.particles.entries())
            .sort(() => Math.random() - 0.5); // Randomize update order
        
        shuffledParticles.forEach(([key, particle]) => {
            const oldX = particle.x;
            const oldY = particle.y;
            
            particle.update(this);
            
            // Skip dead particles (fire/smoke that expired)
            if (particle.dead) return;
            
            const newKey = `${particle.x},${particle.y}`;
            
            // If new position is already occupied, revert to old position
            if (updatedParticles.has(newKey) && (particle.x !== oldX || particle.y !== oldY)) {
                particle.x = oldX;
                particle.y = oldY;
                updatedParticles.set(`${particle.x},${particle.y}`, particle);
            } else {
                updatedParticles.set(newKey, particle);
            }
        });
        this.particles = updatedParticles;
    }

    draw(ctx: CanvasRenderingContext2D) {
        ctx.clearRect(0, 0, this.width, this.height);
        this.particles.forEach(particle => particle.draw(ctx));
    }
}