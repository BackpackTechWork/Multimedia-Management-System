const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const sharp = require('sharp');

// All inputs are local, authorized files. Never let a media playlist fetch URLs.
const inputOptions = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
  '-protocol_whitelist', 'file,pipe', '-threads', '2'];

class MediaPreviewService {
  constructor() {
    this.jobs = new Map();
    this.pending = [];
    this.active = new Set();
  }

  async target(file, storageRoot, suffix) {
    const source = path.join(storageRoot, file.path);
    const stats = await fs.promises.stat(source);
    const key = crypto.createHash('sha256').update(JSON.stringify([
      file.id, file.path, stats.size, stats.mtimeMs, suffix
    ])).digest('hex');
    const output = path.join(storageRoot, '.thumbnails', `media_${key}.${suffix}`);
    return { source, output };
  }

  run(args, timeout) {
    return new Promise((resolve, reject) => {
      const executable = process.env.FFMPEG_PATH || require('ffmpeg-static');
      execFile(executable, args, { windowsHide: true, timeout, maxBuffer: 1024 * 1024 },
        (error) => error ? reject(error) : resolve());
    });
  }

  // Deduplicate work across viewers and bound CPU use on the web server.
  schedule(key, work, lane = 'thumbnail') {
    const existing = this.jobs.get(key);
    if (existing && (existing.state === 'processing'
      || (existing.state === 'failed' && Date.now() - existing.finished < 60000))) return existing;
    if (this.pending.length >= 32) throw new Error('Media preview queue is busy');
    const job = { state: 'processing' };
    job.promise = new Promise(resolve => {
      this.pending.push({ lane, run: async () => {
        try { await work(); job.state = 'ready'; }
        catch (error) {
          job.state = 'failed';
          console.warn('Media preview generation failed:', error.code || 'unsupported media');
        }
        finally { job.finished = Date.now(); resolve(); }
      } });
    });
    this.jobs.set(key, job);
    // Keep recent failures briefly to avoid retry storms, without retaining every file forever.
    for (const [name, previous] of this.jobs) {
      if (previous.finished && Date.now() - previous.finished > 60000) this.jobs.delete(name);
    }
    this.drain();
    return job;
  }

  drain() {
    for (const lane of ['thumbnail', 'video']) {
      if (this.active.has(lane)) continue;
      const index = this.pending.findIndex(item => item.lane === lane);
      if (index < 0) continue;
      this.active.add(lane);
      const [job] = this.pending.splice(index, 1);
      job.run().finally(() => { this.active.delete(lane); this.drain(); });
    }
  }

  async atomic(output, build) {
    const temporary = `${output}.${crypto.randomUUID()}.tmp`;
    await fs.promises.mkdir(path.dirname(output), { recursive: true });
    try {
      await build(temporary);
      if (!(await fs.promises.stat(temporary)).size) throw new Error('Empty preview');
      await fs.promises.rename(temporary, output);
    } finally { await fs.promises.rm(temporary, { force: true }).catch(() => {}); }
  }

  async thumbnail(file, storageRoot, size) {
    const { source, output } = await this.target(file, storageRoot, `${size}.jpg`);
    if (fs.existsSync(output)) return output;
    const job = this.schedule(output, () => this.atomic(output, async temporary => {
      if (file.mimeType?.startsWith('video/')) {
        await this.run([...inputOptions, '-i', source, '-map', '0:v:0', '-frames:v', '1',
          '-vf', `scale=${size}:${size}:force_original_aspect_ratio=decrease,thumbnail=30`,
          '-threads', '2', '-f', 'image2', '-c:v', 'mjpeg', temporary], 60000);
      } else {
        await sharp(source).rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true })
          .jpeg().toFile(temporary);
      }
    }));
    await job.promise;
    if (job.state !== 'ready') throw new Error('Thumbnail unavailable');
    return output;
  }

  async compatible(file, storageRoot, { start = true } = {}) {
    const { source, output } = await this.target(file, storageRoot, 'mp4');
    if (fs.existsSync(output)) return { state: 'ready', path: output };
    if (!start) return { state: 'missing' };
    const job = this.schedule(output, () => this.atomic(output, temporary => this.run([
      ...inputOptions, '-i', source, '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', 'scale=trunc(min(iw\\,1280)/2)*2:-2',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-threads', '2', '-c:a', 'aac', '-ac', '2', '-b:a', '128k',
      '-movflags', '+faststart', '-f', 'mp4', temporary
    ], 30 * 60 * 1000)), 'video');
    return { state: job.state, ...(job.state === 'ready' ? { path: output } : {}) };
  }
}

module.exports = new MediaPreviewService();
