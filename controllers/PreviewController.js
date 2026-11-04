const fs = require('fs');
const path = require('path');
const yauzl = require('yauzl');
const { db } = require('../config/db');
const { files, recentActivity, shares } = require('../models/schema');
const { eq, and, inArray } = require('drizzle-orm');
const fileRepository = require('../repositories/FileRepository');
const folderRepository = require('../repositories/FolderRepository');
const shareRepository = require('../repositories/ShareRepository');
const storageService = require('../services/StorageService');
const fileChecksumService = require('../services/FileChecksumService');
const mediaPreviewService = require('../services/MediaPreviewService');
const { buildContentDisposition } = require('../utils/contentDisposition');

function parseByteRange(rangeHeader, fileSize) {
  if (!rangeHeader || !Number.isSafeInteger(fileSize) || fileSize < 0) return null;

  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || (!match[1] && !match[2])) return null;

  let start;
  let end;

  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return null;
    start = Math.max(fileSize - suffixLength, 0);
    end = fileSize - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : fileSize - 1;
  }

  if (
    !Number.isSafeInteger(start)
    || !Number.isSafeInteger(end)
    || start < 0
    || start >= fileSize
    || end < start
  ) {
    return null;
  }

  return { start, end: Math.min(end, fileSize - 1) };
}

async function handleFileStreamError(res, err, stream = null) {
  if (['UNKNOWN', 'ENOENT', 'EBUSY', 'EPERM', 'EACCES'].includes(err?.code) && stream?.retryAfterHydration) {
    const retryStream = await stream.retryAfterHydration();
    if (retryStream) {
      retryStream.file = stream.file;
      retryStream.on('error', retryErr => handleFileStreamError(res, retryErr, retryStream));
      retryStream.pipe(res);
      return;
    }
  }

  if (res.headersSent) {
    res.destroy(err);
    return;
  }

  if (['UNKNOWN', 'ENOENT', 'EBUSY', 'EPERM', 'EACCES'].includes(err?.code)) {
    return res.status(503).send('File is not available locally yet. Please try again after Synology Drive finishes syncing it.');
  }

  console.error(err);
  return res.status(500).send('Error reading file');
}

class PreviewController {
  constructor() {
    this.checkAccess = this.checkAccess.bind(this);
    this.renderPreview = this.renderPreview.bind(this);
    this.previewImage = this.previewImage.bind(this);
    this.previewPdf = this.previewPdf.bind(this);
    this.previewExcel = this.previewExcel.bind(this);
    this.previewWord = this.previewWord.bind(this);
    this.previewPresentation = this.previewPresentation.bind(this);
    this.previewMarkdown = this.previewMarkdown.bind(this);
    this.previewCode = this.previewCode.bind(this);
    this.previewDesign = this.previewDesign.bind(this);
    this.previewUnsupported = this.previewUnsupported.bind(this);
    this.previewVideo = this.previewVideo.bind(this);
    this.previewAudio = this.previewAudio.bind(this);
    this.previewZip = this.previewZip.bind(this);
    this.serveZipEntry = this.serveZipEntry.bind(this);
    this.serveRawStream = this.serveRawStream.bind(this);
  }

  async fileExists(fullPath) {
    try {
      await fs.promises.access(fullPath, fs.constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  async checkAccess(req, fileId, { recordRecent = true } = {}) {
    const userId = req.session.userId;
    const file = await fileRepository.findById(fileId);
    if (!file) return null;

    if (file.userId === userId || req.session.userRole === 'super_admin') {
      if (recordRecent) {
        await db.insert(recentActivity)
          .values({
            userId,
            fileId: file.id,
            lastOpenedAt: new Date()
          })
          .onDuplicateKeyUpdate({
            set: { lastOpenedAt: new Date() }
          });
      }
      return file;
    }

    if (file.visibility === 'public') {
      return file;
    }

    if (req.query.shareToken) {
      const share = await shareRepository.findByToken(req.query.shareToken);
      if (share && (!share.expiresAt || new Date(share.expiresAt) > new Date())) {
        const passwordOk = !share.passwordHash || Boolean(req.session.sharedAccess?.[share.token]);
        let linkAccessOk = (share.linkAccess || 'anyone') === 'anyone';

        if (!linkAccessOk && userId) {
          linkAccessOk = req.session.userRole === 'super_admin'
            || Number(share.createdById) === Number(userId)
            || await shareRepository.userCanAccessShare(userId, share.id);
        }

        if (passwordOk && linkAccessOk) {
          if (share.fileId && Number(share.fileId) === Number(file.id)) {
            return file;
          }

          if (share.folderId && file.folderId) {
            const [sharedRoot, fileFolder] = await Promise.all([
              folderRepository.findById(share.folderId),
              folderRepository.findById(file.folderId)
            ]);

            if (sharedRoot && fileFolder && fileFolder.path.startsWith(sharedRoot.path)) {
              return file;
            }
          }
        }
      }
    }

    // Anonymous access must have passed the explicit share checks above.
    if (!userId) return null;
    if (await require('../services/EveryoneFilesService').canRead(file, 'file')) return file;

    if (await shareRepository.userCanAccessFile(userId, file)) {
      if (recordRecent) {
        await db.insert(recentActivity)
          .values({
            userId,
            fileId: file.id,
            lastOpenedAt: new Date()
          })
          .onDuplicateKeyUpdate({
            set: { lastOpenedAt: new Date() }
          });
      }
      return file;
    }

    const accessTokens = Object.keys(req.session.sharedAccess || {});
    if (accessTokens.length > 0) {
      const [share] = await db.select()
        .from(shares)
        .where(and(eq(shares.fileId, file.id), inArray(shares.token, accessTokens)))
        .limit(1);

      if (share && (!share.expiresAt || new Date(share.expiresAt) > new Date())) {
        return file;
      }
    }

    return null;
  }

  async resolveShareContext(req, file) {
    const token = req.query.shareToken;
    const defaults = {
      backUrl: '/',
      downloadUrl: `/api/files/download/${file.id}`,
      allowDownload: true,
      shareToken: ''
    };
    if (!token) return defaults;

    const share = await shareRepository.findByToken(token);
    if (!share || (share.expiresAt && new Date(share.expiresAt) <= new Date())) {
      return defaults;
    }

    const encodedToken = encodeURIComponent(token);
    let backUrl = null;

    if (share.fileId && Number(share.fileId) === Number(file.id)) {
      backUrl = `/share/${encodedToken}`;
    } else if (share.folderId && file.folderId) {
      const [sharedRoot, fileFolder] = await Promise.all([
        folderRepository.findById(share.folderId),
        folderRepository.findById(file.folderId)
      ]);

      if (sharedRoot && fileFolder && fileFolder.path.startsWith(sharedRoot.path)) {
        backUrl = fileFolder.id === sharedRoot.id
          ? `/share/${encodedToken}`
          : `/share/${encodedToken}/folders/${fileFolder.id}`;
      }
    }

    if (!backUrl) return defaults;

    const downloadUrl = share.folderId
      ? `/share/${encodedToken}/download?fileId=${file.id}`
      : `/share/${encodedToken}/download`;

    return {
      backUrl,
      downloadUrl,
      allowDownload: share.allowDownload !== false,
      shareToken: token
    };
  }

  async renderPreview(req, res, type, file, content = null) {
    const shareContext = await this.resolveShareContext(req, file);
    const shareToken = shareContext.shareToken || req.query.shareToken || '';
    const previewAccessQuery = shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : '';
    const previewAccessParam = shareToken ? `shareToken=${encodeURIComponent(shareToken)}` : '';

    return res.render('preview/index', {
      type,
      file,
      content,
      backUrl: shareContext.backUrl,
      downloadUrl: shareContext.downloadUrl,
      allowDownload: shareContext.allowDownload,
      previewAccessQuery,
      previewAccessParam
    });
  }

  async previewImage(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');
    return this.renderPreview(req, res, 'image', file);
  }

  async previewPdf(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');
    return this.renderPreview(req, res, 'pdf', file);
  }

  async previewExcel(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');
    return this.renderPreview(req, res, 'excel', file);
  }

  async previewWord(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');
    return this.renderPreview(req, res, 'word', file);
  }

  async previewPresentation(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');
    return this.renderPreview(req, res, 'presentation', file);
  }

  async previewMarkdown(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');

    try {
      const fullPath = path.join(storageService.storageRoot, file.path);
      const buffer = await fs.promises.readFile(fullPath);
      await fileChecksumService.updateChecksumFromBuffer(file, buffer);
      const content = buffer.toString('utf-8');
      return this.renderPreview(req, res, 'markdown', file, content);
    } catch (err) {
      handleFileStreamError(res, err);
    }
  }

  async previewCode(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');

    try {
      const fullPath = path.join(storageService.storageRoot, file.path);
      const buffer = await fs.promises.readFile(fullPath);
      await fileChecksumService.updateChecksumFromBuffer(file, buffer);
      const content = buffer.toString('utf-8');
      return this.renderPreview(req, res, 'code', file, content);
    } catch (err) {
      handleFileStreamError(res, err);
    }
  }

  async previewDesign(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');
    return this.renderPreview(req, res, 'design', file);
  }

  async previewUnsupported(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');
    return this.renderPreview(req, res, 'unsupported', file);
  }

  async previewVideo(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');
    return this.renderPreview(req, res, 'video', file);
  }

  async previewAudio(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');
    return this.renderPreview(req, res, 'audio', file);
  }

  async prepareVideo(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id), { recordRecent: false });
    if (!file) return res.status(403).send('Access Denied');
    if (!file.mimeType?.startsWith('video/')) return res.status(415).json({ state: 'failed' });
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const result = await mediaPreviewService.compatible(file, storageService.storageRoot);
      const token = typeof req.query.shareToken === 'string'
        ? `&shareToken=${encodeURIComponent(req.query.shareToken)}` : '';
      return res.status(result.state === 'processing' ? 202 : result.state === 'failed' ? 422 : 200).json({
        state: result.state,
        ...(result.state === 'processing' ? {
          phase: result.phase, progress: result.progress, elapsedSeconds: result.elapsedSeconds
        } : {}),
        ...(result.state === 'ready' ? { url: `/preview/stream/${file.id}?compatible=1${token}` } : {})
      });
    } catch {
      return res.status(503).json({ state: 'failed', message: 'Video preview is unavailable. Please try again later.' });
    }
  }

  async serveRawStream(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id), { recordRecent: false });
    if (!file) return res.status(403).send('Access Denied');

    let filePath = file.path;
    let derived = false;
    let contentType = file.mimeType;
    if (req.query.thumbnail) {
      const size = Number(req.query.thumbnail);
      if (![200, 400].includes(size)) return res.status(400).send('Invalid thumbnail size');
      if (!/^(image|video)\//.test(file.mimeType || '')) return res.status(415).send('No thumbnail for this file type');
      const thumbPath = storageService.getThumbnailPath(file.filename, size);
      if (await this.fileExists(thumbPath)) {
        filePath = path.relative(storageService.storageRoot, thumbPath).replace(/\\/g, '/');
      } else {
        try {
          const generated = await mediaPreviewService.thumbnail(file, storageService.storageRoot, size);
          filePath = path.relative(storageService.storageRoot, generated);
        } catch (error) {
          console.warn(`Thumbnail unavailable for file ${file.id}:`, error.code || '', error.message);
          res.setHeader('Cache-Control', 'private, no-store');
          res.setHeader('Retry-After', '60');
          return res.status(503).send('Thumbnail generation is unavailable. Please try again later.');
        }
      }
      derived = true;
      contentType = 'image/jpeg';
    } else if (req.query.compatible === '1') {
      if (!file.mimeType?.startsWith('video/')) return res.status(415).send('Not a video');
      const result = await mediaPreviewService.compatible(file, storageService.storageRoot, { start: false });
      if (result.state !== 'ready') return res.status(404).send('Video preview is not ready');
      filePath = path.relative(storageService.storageRoot, result.path);
      derived = true;
      contentType = 'video/mp4';
    }

    const fullPath = path.join(storageService.storageRoot, filePath);
    let stats;
    try {
      stats = await fs.promises.stat(fullPath);
      if (!stats.isFile()) return res.status(404).send('File not found');
    } catch (err) {
      if (err.code === 'ENOENT') return res.status(404).send('File not found');
      return handleFileStreamError(res, err);
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    
    let contentDisposition = '';
    if (!req.query.thumbnail) {
      contentDisposition = buildContentDisposition('inline', file.originalName, file.extension);
      res.setHeader('Content-Disposition', contentDisposition);
    }
    
    const fileSize = stats.size;
    const range = req.headers.range;
    if (range && !req.query.thumbnail) {
      const parsedRange = parseByteRange(range, fileSize);
      if (!parsedRange) {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        return res.status(416).end();
      }

      const { start, end } = parsedRange;
      const chunksize = (end - start) + 1;
      
      const streamOptions = {
        start,
        end,
        highWaterMark: 1024 * 1024
      };
      const fileStream = derived ? fs.createReadStream(fullPath, streamOptions)
        : fileChecksumService.createReadStreamWithHydration(file, fullPath, fs, streamOptions);
      fileStream.file = file;
      fileStream.on('error', err => handleFileStreamError(res, err, fileStream));
      const headers = {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunksize,
        'Content-Type': contentType,
      };
      if (contentDisposition) {
        headers['Content-Disposition'] = contentDisposition;
      }
      res.writeHead(206, headers);
      res.flushHeaders();
      req.on('aborted', () => fileStream.destroy());
      res.on('close', () => {
        if (!res.writableEnded) fileStream.destroy();
      });
      fileStream.pipe(res);
    } else {
      const fileStream = derived
        ? fs.createReadStream(fullPath)
        : fileChecksumService.createReadStreamWithHydration(file, fullPath, fs, {
          highWaterMark: 1024 * 1024
        });
      fileStream.file = file;
      fileStream.on('error', err => handleFileStreamError(res, err, fileStream));
      res.setHeader('Content-Length', fileSize);
      if (!req.query.thumbnail) res.setHeader('Accept-Ranges', 'bytes');
      res.flushHeaders();
      req.on('aborted', () => fileStream.destroy());
      res.on('close', () => {
        if (!res.writableEnded) fileStream.destroy();
      });
      fileStream.pipe(res);
    }
  }

  async previewZip(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id));
    if (!file) return res.status(403).send('Access Denied');

    try {
      const fullPath = path.join(storageService.storageRoot, file.path);
      const entries = await new Promise((resolve, reject) => {
        const list = [];
        yauzl.open(fullPath, { lazyEntries: true }, (err, zipfile) => {
          if (err) return reject(err);
          zipfile.readEntry();
          zipfile.on('entry', (entry) => {
            list.push({
              path: entry.fileName,
              size: entry.uncompressedSize,
              compressedSize: entry.compressedSize,
              isDir: entry.fileName.endsWith('/'),
              lastModified: entry.getLastModDate()
            });
            zipfile.readEntry();
          });
          zipfile.on('end', () => resolve(list));
          zipfile.on('error', (err) => reject(err));
        });
      });

      return this.renderPreview(req, res, 'zip', file, JSON.stringify(entries));
    } catch (err) {
      console.error(err);
      res.status(500).send('Error reading zip archive');
    }
  }

  async serveZipEntry(req, res) {
    const file = await this.checkAccess(req, parseInt(req.params.id), { recordRecent: false });
    if (!file) return res.status(403).send('Access Denied');

    const entryPath = req.query.path;
    if (!entryPath) return res.status(400).send('Missing path parameter');

    try {
      const fullPath = path.join(storageService.storageRoot, file.path);
      const mime = require('mime-types');

      yauzl.open(fullPath, { lazyEntries: true }, (err, zipfile) => {
        if (err) {
          console.error(err);
          return res.status(500).send('Error opening zip file');
        }

        let found = false;
        zipfile.readEntry();
        zipfile.on('entry', (entry) => {
          if (entry.fileName === entryPath) {
            found = true;
            zipfile.openReadStream(entry, (err, readStream) => {
              if (err) {
                console.error(err);
                zipfile.close();
                return res.status(500).send('Error extracting file');
              }

              const filename = path.basename(entryPath);
              const contentType = mime.lookup(filename) || 'application/octet-stream';
              res.setHeader('Content-Type', contentType);

              const zipEntryExt = path.extname(filename).slice(1);
              res.setHeader(
                'Content-Disposition',
                buildContentDisposition(
                  req.query.download === 'true' ? 'attachment' : 'inline',
                  filename,
                  zipEntryExt
                )
              );

              readStream.on('end', () => zipfile.close());
              readStream.on('error', (err) => {
                console.error(err);
                zipfile.close();
              });
              
              res.on('close', () => {
                readStream.destroy();
                zipfile.close();
              });

              readStream.pipe(res);
            });
          } else {
            zipfile.readEntry();
          }
        });

        zipfile.on('end', () => {
          if (!found) {
            zipfile.close();
            res.status(404).send('File not found in zip archive');
          }
        });

        zipfile.on('error', (err) => {
          console.error(err);
          zipfile.close();
          if (!res.headersSent) {
            res.status(500).send('Error reading zip archive');
          }
        });
      });
    } catch (err) {
      console.error(err);
      res.status(500).send('Internal Server Error');
    }
  }
}

module.exports = new PreviewController();
