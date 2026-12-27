import { messageOf } from '../core/types.js';
const absolute = (p, a) => ({ x: p.x + a.x, y: p.y + a.y, z: p.z + a.z });
const containerPositions = (chest) => chest.positions?.length ? chest.positions : [chest.position];
export class BuildEngine {
    plan;
    adapter;
    busy = false;
    cancelled = false;
    constructor(plan, adapter) {
        this.plan = plan;
        this.adapter = adapter;
    }
    get isBusy() { return this.busy; }
    cancel() { if (this.busy)
        this.cancelled = true; }
    check() { if (this.cancelled)
        throw new Error('Cancelled by the host. No automatic restart will occur.'); this.adapter.assertBuildAllowed(); }
    validateAnchor(anchor) {
        if (!Object.values(anchor).every(Number.isSafeInteger) || anchor.x % 16 !== 0 || anchor.z % 16 !== 0 || Math.abs(anchor.x) > 1000000 || Math.abs(anchor.z) > 1000000 || anchor.y < -64 || anchor.y + this.plan.bounds.maxY > 319)
            throw new Error('Anchor must be chunk-aligned, within safe world coordinates and the Overworld height range.');
    }
    async walk(mode, anchor, resume, start = 0, journal) {
        let work = 0;
        for (let ci = start; ci < this.plan.chunks.length; ci++) {
            this.check();
            const chunk = this.plan.chunks[ci];
            await this.adapter.loadChunk(chunk.x, chunk.z, anchor);
            const groundSeen = new Set();
            if (journal && mode === 'build') {
                journal.nextChunk = ci;
                this.adapter.setJournal({ ...journal });
            }
            for (let i = 0; i < chunk.cells.length; i += 4) {
                this.check();
                const local = { x: chunk.cells[i], y: chunk.cells[i + 1], z: chunk.cells[i + 2] };
                const expected = this.plan.palette[chunk.cells[i + 3]];
                const target = absolute(local, anchor);
                if (mode === 'preflight') {
                    const column = `${local.x},${local.z}`;
                    if (!groundSeen.has(column)) {
                        const ground = this.adapter.readBlock({ x: target.x, y: anchor.y, z: target.z });
                        if (!this.adapter.groundAllowed(ground))
                            throw new Error(`Flat-ground check failed at ${target.x}, ${anchor.y}, ${target.z}. Use a new flat world and stand on its original grass surface.`);
                        groundSeen.add(column);
                    }
                }
                const actual = this.adapter.readBlock(target);
                if (mode === 'verify') {
                    if (!this.adapter.matches(actual, expected))
                        throw new Error(`Verification mismatch at ${target.x}, ${target.y}, ${target.z}: expected ${expected.id}, found ${actual.id}.`);
                }
                else if (mode === 'preflight') {
                    if (!this.adapter.isAir(actual) && !(resume && this.adapter.matches(actual, expected)))
                        throw new Error(`Occupied terrain at ${target.x}, ${target.y}, ${target.z}: ${actual.id}. Nothing is allowed to overwrite it.`);
                }
                else {
                    // Recheck immediately before every write. A prior preflight is not permission to destroy later changes.
                    if (!this.adapter.isAir(actual) && !(resume && this.adapter.matches(actual, expected)))
                        throw new Error(`Build stopped: unexpected block at ${target.x}, ${target.y}, ${target.z}.`);
                    if (!this.adapter.matches(actual, expected) && !this.adapter.isAir(expected))
                        this.adapter.writeBlock(target, expected);
                }
                if (++work >= this.plan.safety.cellsPerTick) {
                    work = 0;
                    await this.adapter.yieldTick();
                }
            }
            if (journal && mode === 'build') {
                journal.nextChunk = ci + 1;
                this.adapter.setJournal({ ...journal });
            }
            this.adapter.report(`${mode.toUpperCase()} ${ci + 1}/${this.plan.chunks.length} chunks`);
            await this.adapter.yieldTick();
        }
    }
    async build(anchor, resume = false) {
        if (this.busy)
            throw new Error('A build or verification is already running.');
        this.validateAnchor(anchor);
        const existing = this.adapter.getJournal();
        if (existing?.planHash !== undefined && existing.planHash !== this.plan.planHash)
            throw new Error('This world belongs to a different build hash. Restore a fresh world copy; cross-build overwrite is blocked.');
        if (existing?.phase === 'ready')
            throw new Error('This exact arena is already built. It will not be generated twice.');
        if (existing && !resume)
            throw new Error('An interrupted build exists. Use explicit Resume after inspecting the failure, or discard the test world.');
        if (resume && !existing)
            throw new Error('No interrupted build is available to resume.');
        if (existing && (existing.anchor.x !== anchor.x || existing.anchor.y !== anchor.y || existing.anchor.z !== anchor.z))
            throw new Error('Resume must use the recorded original anchor.');
        this.busy = true;
        this.cancelled = false;
        let journal;
        try {
            this.check();
            this.adapter.validateMaterials(this.plan);
            // Preflight completes before the first world block is changed.
            await this.walk('preflight', anchor, resume);
            journal = existing ? { ...existing, anchor: { ...existing.anchor } } : { version: 1, planHash: this.plan.planHash, anchor: { ...anchor }, phase: 'building', resumePhase: 'building', nextChunk: 0, error: '' };
            journal.phase = 'building';
            journal.resumePhase = 'building';
            journal.error = '';
            this.adapter.setJournal({ ...journal });
            // Resume verifies and fills all expected cells, rather than trusting a checkpoint to imply durability.
            await this.walk('build', anchor, resume, 0, journal);
            journal.phase = 'populating';
            journal.resumePhase = 'populating';
            this.adapter.setJournal({ ...journal });
            for (const chest of this.plan.containers) {
                this.check();
                await this.adapter.loadChunk(Math.floor(chest.position.x / 16), Math.floor(chest.position.z / 16), anchor);
                this.adapter.fillChest(chest, anchor);
                await this.adapter.yieldTick();
            }
            journal.phase = 'verifying';
            journal.resumePhase = 'verifying';
            this.adapter.setJournal({ ...journal });
            await this.walk('verify', anchor, true);
            for (const chest of this.plan.containers) {
                this.check();
                await this.adapter.loadChunk(Math.floor(chest.position.x / 16), Math.floor(chest.position.z / 16), anchor);
                this.adapter.verifyChest(chest, anchor);
                await this.adapter.yieldTick();
            }
            // Cleanup is part of success: never announce READY while a temporary area remains active.
            await this.adapter.unloadChunk();
            journal.phase = 'ready';
            journal.error = '';
            this.adapter.setJournal({ ...journal });
            this.adapter.report(`READY ${this.plan.planHash.slice(0, 12)}. Geometry and all chests verified. Export a world backup before playing.`);
        }
        catch (error) {
            if (journal) {
                journal.phase = 'failed';
                journal.error = messageOf(error).slice(0, 1500);
                this.adapter.setJournal({ ...journal });
            }
            this.adapter.report(`STOPPED: ${messageOf(error)}`);
            throw error;
        }
        finally {
            try {
                await this.adapter.unloadChunk();
            }
            finally {
                this.busy = false;
            }
        }
    }
    async verify() {
        if (this.busy)
            throw new Error('A build or verification is already running.');
        const journal = this.adapter.getJournal();
        if (!journal || journal.phase !== 'ready' || journal.planHash !== this.plan.planHash)
            throw new Error('No matching completed build to verify.');
        this.busy = true;
        this.cancelled = false;
        try {
            await this.walk('verify', journal.anchor, true);
            for (const chest of this.plan.containers) {
                this.check();
                await this.adapter.loadChunk(Math.floor(chest.position.x / 16), Math.floor(chest.position.z / 16), journal.anchor);
                this.adapter.verifyChest(chest, journal.anchor);
            }
            await this.adapter.unloadChunk();
            this.adapter.report('Verification passed. All planned cells and chest slots match the build.');
        }
        finally {
            try {
                await this.adapter.unloadChunk();
            }
            finally {
                this.busy = false;
            }
        }
    }
    async refill() {
        if (this.busy)
            throw new Error('A build or verification is already running.');
        const journal = this.adapter.getJournal();
        if (!journal || journal.phase !== 'ready' || journal.planHash !== this.plan.planHash)
            throw new Error('A matching completed build is required.');
        this.busy = true;
        this.cancelled = false;
        try {
            this.adapter.validateMaterials(this.plan);
            // Validate every chest before changing the first one; refilling never recreates missing chests.
            for (const chest of this.plan.containers) {
                this.check();
                await this.adapter.loadChunk(Math.floor(chest.position.x / 16), Math.floor(chest.position.z / 16), journal.anchor);
                for (const position of containerPositions(chest)) {
                    if (this.adapter.readBlock(absolute(position, journal.anchor)).id !== 'minecraft:chest')
                        throw new Error(`Missing chest ${chest.id}. Restore your world backup to repair geometry.`);
                }
            }
            for (const chest of this.plan.containers) {
                this.check();
                await this.adapter.loadChunk(Math.floor(chest.position.x / 16), Math.floor(chest.position.z / 16), journal.anchor);
                this.adapter.fillChest(chest, journal.anchor);
                this.adapter.verifyChest(chest, journal.anchor);
                await this.adapter.yieldTick();
            }
            await this.adapter.unloadChunk();
            this.adapter.report('All starting chests refilled and verified. Existing chest contents were replaced.');
        }
        finally {
            try {
                await this.adapter.unloadChunk();
            }
            finally {
                this.busy = false;
            }
        }
    }
}
//# sourceMappingURL=engine.js.map