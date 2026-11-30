const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { TextDecoder } = require('node:util');
const express = require('express');
const multer = require('multer');
const { requireAuth, requireRole, requireActivityOwner } = require('./auth');
const { findPublicActivity } = require('./activities');
const { asyncRoute, ok } = require('./http');

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const TYPES = {
  '.pdf': { mime: 'application/pdf', signature: Buffer.from('%PDF-') },
  '.png': { mime: 'image/png', signature: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) },
  '.jpg': { mime: 'image/jpeg', signature: Buffer.from([255, 216, 255]) },
  '.jpeg': { mime: 'image/jpeg', signature: Buffer.from([255, 216, 255]) },
};
const publicRoot = path.resolve(__dirname, '..', 'public');

function problem(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}
function notFound() {
  return problem(404, 'ATTACHMENT_NOT_FOUND', '附件不存在或文件已丢失');
}
function validId(value) {
  return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
}
function within(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function originalFilename(value, decodeHeader = true) {
  // Busboy defaults multipart header parameters to Latin-1, while browsers send UTF-8.
  // Decode only a valid UTF-8 byte sequence; already-decoded Unicode stays unchanged.
  let filename = value;
  if (decodeHeader && /^[\u0000-ÿ]*$/.test(filename)) {
    try { filename = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(filename, 'latin1')); } catch { /* Actual Latin-1 name. */ }
  }
  if (!filename || [...filename].length > 255 || /[\u0000-\u001f\u007f/\\:]/.test(filename) || /[. ]$/.test(filename)) {
    throw problem(400, 'INVALID_FILENAME', '附件文件名无效');
  }
  return filename;
}

function attachmentView(row, activityId, scope = 'admin') {
  return {
    id: row.id, filename: row.filename, size_bytes: Number(row.size_bytes),
    mime_type: row.mime_type, created_at: row.created_at,
    download_url: `/api/${scope}/activities/${activityId}/attachments/${row.id}/download`,
  };
}

function attachmentRoutes(pool, { attachmentRoot = path.join(__dirname, '..', 'storage', 'attachments') } = {}) {
  const root = path.resolve(attachmentRoot);
  if (within(publicRoot, root)) throw new Error('附件目录不能位于 public 目录内');
  const admin = express.Router();
  const publicRoutes = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    preservePath: true,
    limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0, parts: 2 },
    fileFilter(_req, file, callback) {
      try {
        file.originalname = originalFilename(file.originalname);
        const type = TYPES[path.extname(file.originalname).toLowerCase()];
        if (!type || type.mime !== file.mimetype) {
          throw problem(400, 'INVALID_ATTACHMENT_TYPE', '只支持扩展名与类型一致的 PDF、PNG、JPEG 文件');
        }
        callback(null, true);
      } catch (error) { callback(error); }
    },
  }).single('file');

  function parseUpload(req, res, next) {
    upload(req, res, (error) => {
      if (!error) return next();
      if (error.status && error.code) return next(error);
      if (error.code === 'LIMIT_FILE_SIZE') return next(problem(413, 'ATTACHMENT_TOO_LARGE', '单个附件不能超过 10 MiB'));
      return next(problem(400, 'INVALID_MULTIPART', '请使用 file 字段上传单个附件，且不要附带其他字段'));
    });
  }

  async function storageRoot(create = false) {
    if (create) await fs.mkdir(root, { recursive: true });
    const realRoot = await fs.realpath(root);
    const realPublic = await fs.realpath(publicRoot).catch(() => publicRoot);
    if (within(realPublic, realRoot)) throw new Error('附件目录不能位于 public 目录内');
    return realRoot;
  }

  const noStore = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  };
  const activityId = (req, _res, next) => {
    if (!validId(req.params.activityId)) return next(problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在'));
    next();
  };
  const existingActivity = asyncRoute(async (req, _res, next) => {
    const [rows] = await pool.execute('SELECT id FROM activities WHERE id = ? AND deleted_at IS NULL', [req.params.activityId]);
    if (!rows[0]) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
    next();
  });
  // Keep all authorization and the soft-delete check ahead of multipart parsing.
  admin.use('/activities/:activityId/attachments', noStore, requireAuth(pool), requireRole('admin', 'maintainer'),
    activityId, requireActivityOwner(pool), existingActivity);

  admin.get('/activities/:activityId/attachments', asyncRoute(async (req, res) => {
    const [rows] = await pool.execute(
      'SELECT id, filename, size_bytes, mime_type, created_at FROM attachments WHERE activity_id = ? ORDER BY id',
      [req.params.activityId],
    );
    ok(res, { items: rows.map((row) => attachmentView(row, req.params.activityId)), total: rows.length });
  }));

  admin.post('/activities/:activityId/attachments', parseUpload, asyncRoute(async (req, res) => {
    const file = req.file;
    if (!file) throw problem(400, 'ATTACHMENT_REQUIRED', '请选择要上传的附件');
    const extension = path.extname(file.originalname).toLowerCase();
    const type = TYPES[extension];
    if (!file.buffer.subarray(0, type.signature.length).equals(type.signature)) {
      throw problem(400, 'INVALID_ATTACHMENT_SIGNATURE', '文件内容与声明的附件类型不一致');
    }
    let connection;
    let savedPath;
    let committed = false;
    try {
      const directory = await storageRoot(true);
      const key = `${crypto.randomBytes(16).toString('hex')}${extension}`;
      const destination = path.join(directory, key);
      // Exclusive creation prevents accidentally replacing a previously stored attachment.
      const handle = await fs.open(destination, 'wx', 0o600);
      savedPath = destination;
      try { await handle.writeFile(file.buffer); } finally { await handle.close(); }
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [activities] = await connection.execute(
        'SELECT id FROM activities WHERE id = ? AND deleted_at IS NULL FOR UPDATE', [req.params.activityId],
      );
      if (!activities[0]) throw problem(404, 'ACTIVITY_NOT_FOUND', '活动不存在');
      const [result] = await connection.execute(
        'INSERT INTO attachments (activity_id, filename, storage_path, size_bytes, mime_type) VALUES (?, ?, ?, ?, ?)',
        [req.params.activityId, file.originalname, key, file.size, type.mime],
      );
      await connection.execute(
        "INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, outcome) VALUES (?, 'attachment.upload', 'attachment', ?, 'success')",
        [req.user.id, result.insertId],
      );
      const [[row]] = await connection.execute(
        'SELECT id, filename, size_bytes, mime_type, created_at FROM attachments WHERE id = ?', [result.insertId],
      );
      await connection.commit();
      committed = true;
      ok(res, attachmentView(row, req.params.activityId), 201);
    } catch (error) {
      try { if (connection && !committed) await connection.rollback(); }
      finally { if (savedPath && !committed) await fs.unlink(savedPath); }
      throw error;
    } finally { if (connection) connection.release(); }
  }));

  const download = asyncRoute(async (req, res) => {
    if (!validId(req.params.attachmentId)) throw notFound();
    const [[row]] = await pool.execute(
      'SELECT id, filename, storage_path, size_bytes, mime_type FROM attachments WHERE id = ? AND activity_id = ?',
      [req.params.attachmentId, req.params.activityId],
    );
    // Storage keys are not arbitrary paths: reject POSIX, Windows, drive, UNC and ADS tricks.
    if (!row || !/^[a-f0-9]{32}\.(?:pdf|png|jpe?g)$/.test(row.storage_path)) throw notFound();
    let handle;
    try {
      const directory = await storageRoot();
      const destination = await fs.realpath(path.join(directory, row.storage_path));
      if (!within(directory, destination) || destination === directory) throw notFound();
      // Open the verified real path and stream this handle, rather than reopening the DB path.
      handle = await fs.open(destination, 'r');
      const stat = await handle.stat();
      if (!stat.isFile()) throw notFound();
      res.attachment(originalFilename(row.filename, false));
      res.setHeader('Content-Type', TYPES[path.extname(row.storage_path)].mime);
      res.setHeader('Content-Length', stat.size);
      await pipeline(handle.createReadStream(), res);
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'].includes(error.code)) throw notFound();
      throw error;
    } finally { if (handle) await handle.close(); }
  });
  admin.get('/activities/:activityId/attachments/:attachmentId/download', download);
  publicRoutes.get('/activities/:activityId/attachments/:attachmentId/download', noStore, asyncRoute(async (req, _res, next) => {
    await findPublicActivity(pool, req.params.activityId);
    next();
  }), download);
  return { admin, publicRoutes };
}

module.exports = { attachmentRoutes };
