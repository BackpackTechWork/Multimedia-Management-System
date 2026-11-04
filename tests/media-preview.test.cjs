const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { test } = require('node:test');
const express = require('express');
const sharp = require('sharp');
const { JSDOM } = require('jsdom');
const ffmpeg = require('ffmpeg-static');
const service = require('../services/MediaPreviewService');
const root = path.resolve(__dirname, '..');

function load(relativePath, mocks) {
  const filename = path.join(root, relativePath);
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded.require = name => Object.hasOwn(mocks, name) ? mocks[name] : Module.createRequire(filename)(name);
  loaded._compile(fs.readFileSync(filename, 'utf8'), filename);
  return loaded.exports;
}

test('ProRes video gets a real thumbnail, H.264/AAC preview, byte ranges and shared authorization', async () => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mms-media-'));
  let server;
  try {
    const source = path.join(directory, 'sample.mov');
    await execFile(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=162x98:rate=6:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'prores_ks', '-pix_fmt', 'yuv422p10le', '-threads', '1',
      '-c:a', 'pcm_s16le', source], { windowsHide: true });
    const original = await fs.promises.readFile(source);
    const file = { id: 17, userId: 7, filename: 'sample.mov', path: 'sample.mov',
      originalName: 'sample.mov', mimeType: 'video/quicktime', extension: 'mov', size: original.length };
    let allowed = true;
    const controller = load('controllers/PreviewController.js', {
      '../config/db': {}, '../models/schema': {},
      '../repositories/FileRepository': { findById: async id => id === 17 ? file : null },
      '../repositories/FolderRepository': {},
      '../repositories/ShareRepository': { findByToken: async token => allowed && token === 'secret'
        ? { fileId: 17, token: 'secret', linkAccess: 'anyone' } : null },
      '../services/StorageService': { storageRoot: directory,
        getThumbnailPath: () => path.join(directory, 'legacy-thumb.jpg') },
      '../services/FileChecksumService': {
        createReadStreamWithHydration: (_file, filename, filesystem, options) => filesystem.createReadStream(filename, options)
      }
    });
    const auth = load('middleware/auth.js', {
      '../repositories/SessionRepository': {}, '../repositories/UserRepository': {}
    });
    const router = load('routes/preview.js', {
      '../controllers/PreviewController': controller, '../middleware/auth': auth
    });
    const app = express();
    app.use((req, res, next) => { req.session = {}; next(); });
    app.use('/preview', router);
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const get = (url, options) => fetch(`http://127.0.0.1:${server.address().port}/preview/${url}`, {
      signal: AbortSignal.timeout(15000), redirect: 'manual', ...options
    });

    const thumbnail = await get('stream/17?shareToken=secret&thumbnail=400');
    assert.equal(thumbnail.status, 200);
    assert.match(thumbnail.headers.get('content-type'), /image\/jpeg/);
    const dimensions = await sharp(Buffer.from(await thumbnail.arrayBuffer())).metadata();
    assert.equal(dimensions.width, 400);
    assert.ok(dimensions.height > 0 && dimensions.height <= 400);
    assert.equal((await get('stream/17?shareToken=secret&thumbnail=999')).status, 400);
    assert.equal((await get('stream/17?shareToken=secret&compatible=1')).status, 404);

    const first = await get('media/17?shareToken=secret');
    assert.equal(first.status, 202);
    const processing = await first.json();
    assert.equal(processing.state, 'processing');
    assert.equal(processing.phase, 'converting');
    assert.equal(typeof processing.elapsedSeconds, 'number');
    // Wait for the actual scheduled job rather than using timing-dependent sleeps.
    await Promise.all([...service.jobs.values()].map(job => job.promise));
    const conversion = [...service.jobs.values()].find(job => job.phase === 'converting');
    assert.ok(Number.isFinite(conversion.progress), 'FFmpeg reports numeric conversion progress');
    assert.ok(conversion.progress >= 0 && conversion.progress <= 99);
    const ready = await get('media/17?shareToken=secret');
    assert.equal(ready.status, 200);
    const result = await ready.json();
    assert.equal(result.state, 'ready');
    assert.equal(result.url, '/preview/stream/17?compatible=1&shareToken=secret');
    const converted = await get('stream/17?compatible=1&shareToken=secret');
    assert.equal(converted.status, 200);
    assert.match(converted.headers.get('content-type'), /video\/mp4/);
    const bytes = Buffer.from(await converted.arrayBuffer());
    assert.ok(bytes.indexOf(Buffer.from('moov')) < bytes.indexOf(Buffer.from('mdat')), 'fast-start MP4');
    const cached = await service.compatible(file, directory, { start: false });
    const decoded = await execFile(ffmpeg, ['-hide_banner', '-i', cached.path,
      '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'], { windowsHide: true });
    assert.match(decoded.stderr, /Video: h264/);
    assert.match(decoded.stderr, /yuv420p/);
    assert.match(decoded.stderr, /Audio: aac/);
    const range = await get('stream/17?compatible=1&shareToken=secret', { headers: { Range: 'bytes=0-31' } });
    assert.equal(range.status, 206);
    assert.match(range.headers.get('content-range'), /^bytes 0-31\//);
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), bytes.subarray(0, 32));
    const suffix = await get('stream/17?compatible=1&shareToken=secret', { headers: { Range: 'bytes=-16' } });
    assert.equal(suffix.status, 206);
    assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), bytes.subarray(-16));
    const raw = await get('stream/17?shareToken=secret');
    assert.deepEqual(Buffer.from(await raw.arrayBuffer()), original);
    assert.deepEqual(await fs.promises.readFile(source), original);

    // Cache removal must regenerate a completed job, rather than report a missing file as ready.
    await fs.promises.rm(cached.path);
    assert.equal((await service.compatible(file, directory)).state, 'processing');
    await Promise.all([...service.jobs.values()].map(job => job.promise));
    assert.equal((await service.compatible(file, directory, { start: false })).state, 'ready');

    allowed = false;
    for (const url of ['media/17', 'stream/17?compatible=1', 'stream/17?thumbnail=400']) {
      assert.equal((await get(`${url}${url.includes('?') ? '&' : '?'}shareToken=secret`)).status, 403);
    }
    const modified = new Date(Date.now() + 10000);
    await fs.promises.utimes(source, modified, modified);
    assert.equal((await service.compatible(file, directory, { start: false })).state, 'missing', 'source changes invalidate cache');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep + 'mms-media-'));
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
});

test('audio-only browser playback requests the compatible video and preserves the share token', async () => {
  const dom = new JSDOM('<div id="preview-metadata" data-file-id="17" data-type="video" data-stream-url="/preview/stream/17?shareToken=secret"></div><video id="video-player"></video><button id="video-compatible-btn"></button><span id="video-preview-status"></span>', {
    url: 'https://drive.test/preview/video/17?shareToken=secret', runScripts: 'outside-only'
  });
  const w = dom.window;
  await new Promise(resolve => w.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  const video = w.document.querySelector('video');
  let paused = 0;
  let loaded = 0;
  video.pause = () => paused++;
  video.load = () => loaded++;
  video.play = () => Promise.resolve();
  Object.defineProperty(video, 'readyState', { value: 2 });
  Object.defineProperty(video, 'videoWidth', { value: 0 });
  let requested;
  w.fetch = async url => {
    requested = String(url);
    return { ok: true, json: async () => ({ state: 'ready', url: '/preview/stream/17?compatible=1&shareToken=secret' }) };
  };
  try {
    w.eval(fs.readFileSync(path.join(root, 'public/js/preview.js'), 'utf8'));
    w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requested, 'https://drive.test/preview/media/17?shareToken=secret');
    assert.equal(paused, 1);
    assert.equal(loaded, 1);
    assert.match(video.src, /compatible=1&shareToken=secret/);
    assert.equal(w.document.getElementById('video-compatible-btn').hidden, true);
  } finally { dom.window.close(); }
});

test('video status distinguishes queued work from percentage conversion progress', async () => {
  const dom = new JSDOM('<div id="preview-metadata" data-file-id="17" data-type="video"></div><video id="video-player"></video><button id="video-compatible-btn"></button><span id="video-preview-status"></span>', {
    url: 'https://drive.test/preview/video/17', runScripts: 'outside-only'
  });
  const w = dom.window;
  await new Promise(resolve => w.document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  const video = w.document.querySelector('video');
  video.pause = () => {};
  video.load = () => {};
  let poll;
  w.setTimeout = callback => { poll = callback; return 1; };
  let reply = { state: 'processing', phase: 'queued', progress: null, elapsedSeconds: 0 };
  w.fetch = async () => ({ ok: true, json: async () => reply });
  try {
    w.eval(fs.readFileSync(path.join(root, 'public/js/preview.js'), 'utf8'));
    w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
    w.document.getElementById('video-compatible-btn').click();
    await new Promise(resolve => setImmediate(resolve));
    const status = w.document.getElementById('video-preview-status');
    assert.match(status.textContent, /Waiting for another video/);
    reply = { state: 'processing', phase: 'converting', progress: 45, elapsedSeconds: 127 };
    await poll();
    assert.match(status.textContent, /45% complete/);
    assert.match(status.textContent, /2m 7s/);
    reply = { state: 'failed' };
    await poll();
    assert.match(status.textContent, /Could not prepare/);
    assert.equal(w.document.getElementById('video-compatible-btn').disabled, false);
  } finally { dom.window.close(); }
});

test('templates contain no event-handler attributes while CSP continues to block them', () => {
  function inspect(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) inspect(filename);
      else if (filename.endsWith('.ejs')) assert.doesNotMatch(fs.readFileSync(filename, 'utf8'), /\son[a-z]+\s*=\s*["']/i, filename);
    }
  }
  inspect(path.join(root, 'views'));
  const { helmetConfig } = require('../middleware/security');
  const headers = {};
  helmetConfig({ secure: false }, { setHeader: (key, value) => { headers[key.toLowerCase()] = value; }, removeHeader() {} }, () => {});
  assert.match(headers['content-security-policy'], /script-src-attr 'none'/);
});
