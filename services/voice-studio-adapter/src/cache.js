import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function cacheKey(parts) {
  const canonical = JSON.stringify(parts, Object.keys(parts).sort());
  return createHash('sha256').update(canonical).digest('hex');
}

export class AudioCache {
  constructor({ dir, maxBytes = 64 * 1024 * 1024, fs = { mkdir, readFile, writeFile, readdir, stat, rm } }) {
    if (!dir) throw new Error('cache dir is required');
    this.dir = dir;
    this.maxBytes = maxBytes;
    this.fs = fs;
  }

  path(key) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('invalid cache key');
    return join(this.dir, `${key}.audio`);
  }

  async get(key) {
    try {
      return await this.fs.readFile(this.path(key));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async set(key, buffer) {
    if (this.maxBytes === 0) return;
    await this.fs.mkdir(this.dir, { recursive: true });
    await this.fs.writeFile(this.path(key), buffer);
    await this.evict();
  }

  async evict() {
    let names;
    try {
      names = await this.fs.readdir(this.dir);
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw err;
    }
    const entries = [];
    for (const name of names) {
      if (!name.endsWith('.audio')) continue;
      const info = await this.fs.stat(join(this.dir, name));
      entries.push({ name, size: info.size, mtimeMs: info.mtimeMs });
    }
    let total = entries.reduce((sum, entry) => sum + entry.size, 0);
    if (total <= this.maxBytes) return;
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const entry of entries) {
      if (total <= this.maxBytes) break;
      await this.fs.rm(join(this.dir, entry.name), { force: true });
      total -= entry.size;
    }
  }
}
