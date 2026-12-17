import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { isSupportedImage, legacyStream } from './media.js';

const SESSION_COOKIE = 'webtoon_studio_session';
const SESSION_LIFETIME_SECONDS = 8 * 60 * 60;
const MAX_UPLOAD_FILES = 80;
const MAX_UPLOAD_BYTES = 400 * 1024 * 1024;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

function readCookie(request, name) {
  const cookies = request.headers.cookie?.split(';') ?? [];
  const cookie = cookies.map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return cookie?.slice(name.length + 1);
}

function safeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function signSession(value, secret) {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

function issueSession(email, secret) {
  const payload = Buffer.from(
    JSON.stringify({
      email,
      expiresAt: Math.floor(Date.now() / 1000) + SESSION_LIFETIME_SECONDS,
      nonce: randomBytes(16).toString('base64url'),
    }),
  ).toString('base64url');
  return `${payload}.${signSession(payload, secret)}`;
}

function resolveSession(token, secret, adminEmail) {
  if (!token) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return null;
  if (!safeEqual(signature, signSession(payload, secret))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.email !== adminEmail || data.expiresAt <= Math.floor(Date.now() / 1000)) return null;
    return { email: data.email };
  } catch {
    return null;
  }
}

function validateOrigin(request) {
  const origin = request.get('origin');
  if (!origin) return true;
  return origin === `${request.protocol}://${request.get('host')}`;
}

function validText(value, label, { required = false, maximum = 10000 } = {}) {
  if (typeof value !== 'string') {
    if (!required && value === undefined) return undefined;
    throw Object.assign(new Error(`${label} phải là văn bản.`), { status: 400 });
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    throw Object.assign(new Error(`${label} không được để trống.`), { status: 400 });
  }
  if (trimmed.length > maximum) {
    throw Object.assign(new Error(`${label} không được vượt quá ${maximum} ký tự.`), {
      status: 400,
    });
  }
  return trimmed;
}

function validStatus(value) {
  if (value !== 'published' && value !== 'draft') {
    throw Object.assign(new Error('Trạng thái truyện không hợp lệ.'), { status: 400 });
  }
  return value;
}

function comicResponse(comic, chapters) {
  return { ...comic, chapters };
}

function removeTemporaryFiles(files) {
  for (const file of files) {
    try {
      rmSync(file.path, { force: true });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

export function createApp({ store, media, config }) {
  if (
    !config.adminEmail ||
    config.adminPassword?.length < 12 ||
    config.sessionSecret?.length < 32
  ) {
    throw new Error(
      'Set ADMIN_EMAIL, an ADMIN_PASSWORD with at least 12 characters, and a 32-character SESSION_SECRET.',
    );
  }

  const app = express();
  const tempDirectory = path.resolve(config.dataDirectory, 'tmp');
  mkdirSync(tempDirectory, { recursive: true });
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const upload = multer({
    dest: tempDirectory,
    limits: { fileSize: MAX_FILE_BYTES, files: MAX_UPLOAD_FILES },
    fileFilter(_request, file, callback) {
      if (!ACCEPTED_TYPES.has(file.mimetype)) {
        callback(Object.assign(new Error('Chỉ nhận ảnh PNG, JPEG, WebP hoặc GIF.'), { status: 415 }));
        return;
      }
      callback(null, true);
    },
  });

  const loginAttempts = new Map();
  const adminEmail = config.adminEmail.trim().toLowerCase();
  const passwordSalt = createHash('sha256')
    .update(`${adminEmail}:${config.sessionSecret}`)
    .digest();
  const adminPasswordHash = scryptSync(config.adminPassword, passwordSalt, 64);

  app.get('/api/health', (_request, response) => {
    response.json({ status: 'ok', mediaStorage: media.kind });
  });

  app.get('/api/auth/session', (request, response) => {
    const session = resolveSession(
      readCookie(request, SESSION_COOKIE),
      config.sessionSecret,
      adminEmail,
    );
    response.json({ authenticated: Boolean(session), email: session?.email ?? null });
  });

  app.post(
    '/api/auth/login',
    asyncRoute(async (request, response) => {
      if (!validateOrigin(request)) {
        response.status(403).json({ error: 'Nguồn gửi yêu cầu không hợp lệ.' });
        return;
      }
      const email =
        typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
      const password = typeof request.body?.password === 'string' ? request.body.password : '';
      const address = request.ip ?? 'unknown';
      const now = Date.now();
      const attempts = (loginAttempts.get(address) ?? []).filter((time) => now - time < 15 * 60_000);
      if (attempts.length >= 5) {
        response.status(429).json({ error: 'Bạn thử đăng nhập quá nhiều lần. Hãy đợi 15 phút.' });
        return;
      }
      const passwordHash = scryptSync(password.slice(0, 1024), passwordSalt, 64);
      if (email !== adminEmail || !safeEqual(passwordHash, adminPasswordHash)) {
        loginAttempts.set(address, [...attempts, now]);
        response.status(401).json({ error: 'Email hoặc mật khẩu chưa chính xác.' });
        return;
      }
      loginAttempts.delete(address);
      const secure = config.production ? '; Secure' : '';
      response.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE}=${issueSession(adminEmail, config.sessionSecret)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${SESSION_LIFETIME_SECONDS}${secure}`,
      );
      response.json({ authenticated: true, email: adminEmail });
    }),
  );

  app.post('/api/auth/logout', (request, response) => {
    if (!validateOrigin(request)) {
      response.status(403).json({ error: 'Nguồn gửi yêu cầu không hợp lệ.' });
      return;
    }
    const secure = config.production ? '; Secure' : '';
    response.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${secure}`,
    );
    response.status(204).end();
  });

  const requireAdmin = asyncRoute(async (request, response, next) => {
    if (!validateOrigin(request)) {
      response.status(403).json({ error: 'Nguồn gửi yêu cầu không hợp lệ.' });
      return;
    }
    const session = resolveSession(
      readCookie(request, SESSION_COOKIE),
      config.sessionSecret,
      adminEmail,
    );
    if (!session) {
      response.status(401).json({ error: 'Vui lòng đăng nhập để sử dụng Studio.' });
      return;
    }
    request.admin = session;
    next();
  });

  app.get(
    '/api/comics',
    asyncRoute(async (request, response) => {
      const session = resolveSession(
        readCookie(request, SESSION_COOKIE),
        config.sessionSecret,
        adminEmail,
      );
      const comics = await store.listComics(Boolean(session));
      const results = await Promise.all(
        comics.map(async (comic) => ({
          ...comic,
          chapters: await Promise.all(
            (await store.listChapters(comic.id)).map(async (chapter) => ({
              ...chapter,
              pages: await store.listPages(chapter.id),
            })),
          ),
        })),
      );
      response.json(results);
    }),
  );

  app.get(
    '/api/comics/:comicId',
    asyncRoute(async (request, response) => {
      const comic = await store.getComic(request.params.comicId);
      if (!comic) {
        response.status(404).json({ error: 'Không tìm thấy bộ truyện.' });
        return;
      }
      const session = resolveSession(
        readCookie(request, SESSION_COOKIE),
        config.sessionSecret,
        adminEmail,
      );
      if (comic.status !== 'published' && !session) {
        response.status(404).json({ error: 'Không tìm thấy bộ truyện.' });
        return;
      }
      const chapters = await Promise.all(
        (await store.listChapters(comic.id)).map(async (chapter) => ({
          ...chapter,
          pages: await store.listPages(chapter.id),
        })),
      );
      response.json(comicResponse(comic, chapters));
    }),
  );

  app.get(
    '/api/comics/:comicId/chapters/:chapterId',
    asyncRoute(async (request, response) => {
      const comic = await store.getComic(request.params.comicId);
      const chapter = await store.getChapter(request.params.comicId, request.params.chapterId);
      if (!comic || !chapter) {
        response.status(404).json({ error: 'Không tìm thấy chương.' });
        return;
      }
      const session = resolveSession(
        readCookie(request, SESSION_COOKIE),
        config.sessionSecret,
        adminEmail,
      );
      if (comic.status !== 'published' && !session) {
        response.status(404).json({ error: 'Không tìm thấy chương.' });
        return;
      }
      response.json({ ...chapter, pages: await store.listPages(chapter.id) });
    }),
  );

  app.post(
    '/api/comics',
    requireAdmin,
    asyncRoute(async (request, response) => {
      const title = validText(request.body?.title, 'Tên truyện', { required: true, maximum: 160 });
      const status = validStatus(request.body?.status ?? 'draft');
      const now = new Date().toISOString();
      const comic = {
        id: randomBytes(16).toString('hex'),
        title,
        description: validText(request.body?.description ?? '', 'Giới thiệu'),
        status,
        coverUrl: '',
        coverStorageKey: null,
        createdAt: now,
        updatedAt: now,
      };
      await store.saveComic(comic);
      response.status(201).json(comicResponse(comic, []));
    }),
  );

  app.patch(
    '/api/comics/:comicId',
    requireAdmin,
    asyncRoute(async (request, response) => {
      const comic = await store.getComic(request.params.comicId);
      if (!comic) {
        response.status(404).json({ error: 'Không tìm thấy bộ truyện.' });
        return;
      }
      comic.title = validText(request.body?.title, 'Tên truyện', {
        required: true,
        maximum: 160,
      });
      comic.description = validText(request.body?.description ?? '', 'Giới thiệu');
      comic.status = validStatus(request.body?.status);
      comic.updatedAt = new Date().toISOString();
      await store.saveComic(comic);
      response.json(comicResponse(comic, await store.listChapters(comic.id)));
    }),
  );

  app.delete(
    '/api/comics/:comicId',
    requireAdmin,
    asyncRoute(async (request, response) => {
      const comic = await store.getComic(request.params.comicId);
      if (!comic) {
        response.status(404).json({ error: 'Không tìm thấy bộ truyện.' });
        return;
      }
      const chapters = await store.listChapters(comic.id);
      for (const chapter of chapters) {
        const pages = await store.listPages(chapter.id);
        for (const page of pages) {
          if (page.storageKey) await media.delete(page.storageKey);
          await store.deletePage(page);
        }
        await store.deleteChapter(chapter);
      }
      if (comic.coverStorageKey) await media.delete(comic.coverStorageKey);
      await store.deleteComic(comic.id);
      response.status(204).end();
    }),
  );

  app.post(
    '/api/comics/:comicId/cover',
    requireAdmin,
    upload.single('cover'),
    asyncRoute(async (request, response) => {
      const temporaryFiles = request.file ? [request.file] : [];
      try {
        const comic = await store.getComic(request.params.comicId);
        if (!comic) {
          response.status(404).json({ error: 'Không tìm thấy bộ truyện.' });
          return;
        }
        if (!request.file) {
          response.status(400).json({ error: 'Hãy chọn ảnh bìa.' });
          return;
        }
        const { readFile } = await import('node:fs/promises');
        const signature = await readFile(request.file.path);
        if (!isSupportedImage(signature)) {
          response.status(415).json({ error: 'Tệp tải lên không phải ảnh hợp lệ.' });
          return;
        }
        const previousKey = comic.coverStorageKey;
        const uploaded = await media.uploadFile(request.file);
        comic.coverUrl = uploaded.url;
        comic.coverStorageKey = uploaded.key;
        comic.updatedAt = new Date().toISOString();
        await store.saveComic(comic);
        if (previousKey) await media.delete(previousKey);
        response.json(comic);
      } finally {
        removeTemporaryFiles(temporaryFiles);
      }
    }),
  );

  app.post(
    '/api/comics/:comicId/chapters',
    requireAdmin,
    asyncRoute(async (request, response) => {
      const comic = await store.getComic(request.params.comicId);
      if (!comic) {
        response.status(404).json({ error: 'Không tìm thấy bộ truyện.' });
        return;
      }
      const title = validText(request.body?.title, 'Tên chương', {
        required: true,
        maximum: 160,
      });
      const now = new Date().toISOString();
      const chapters = await store.listChapters(comic.id);
      const chapter = {
        id: randomBytes(16).toString('hex'),
        comicId: comic.id,
        title,
        description: validText(request.body?.description ?? '', 'Mô tả chương'),
        order: Math.max(-1, ...chapters.map((item) => item.order)) + 1,
        createdAt: now,
        updatedAt: now,
      };
      await store.saveChapter(chapter);
      comic.updatedAt = now;
      await store.saveComic(comic);
      response.status(201).json({ ...chapter, pages: [] });
    }),
  );

  app.patch(
    '/api/comics/:comicId/chapters/:chapterId',
    requireAdmin,
    asyncRoute(async (request, response) => {
      const chapter = await store.getChapter(request.params.comicId, request.params.chapterId);
      if (!chapter) {
        response.status(404).json({ error: 'Không tìm thấy chương.' });
        return;
      }
      chapter.title = validText(request.body?.title, 'Tên chương', {
        required: true,
        maximum: 160,
      });
      chapter.description = validText(request.body?.description ?? '', 'Mô tả chương');
      chapter.updatedAt = new Date().toISOString();
      await store.saveChapter(chapter);
      response.json({ ...chapter, pages: await store.listPages(chapter.id) });
    }),
  );

  app.delete(
    '/api/comics/:comicId/chapters/:chapterId',
    requireAdmin,
    asyncRoute(async (request, response) => {
      const chapter = await store.getChapter(request.params.comicId, request.params.chapterId);
      if (!chapter) {
        response.status(404).json({ error: 'Không tìm thấy chương.' });
        return;
      }
      const pages = await store.listPages(chapter.id);
      for (const page of pages) {
        if (page.storageKey) await media.delete(page.storageKey);
        await store.deletePage(page);
      }
      await store.deleteChapter(chapter);
      const comic = await store.getComic(chapter.comicId);
      if (comic) {
        comic.updatedAt = new Date().toISOString();
        await store.saveComic(comic);
      }
      response.status(204).end();
    }),
  );

  app.post(
    '/api/comics/:comicId/chapters/:chapterId/pages',
    requireAdmin,
    upload.array('images', MAX_UPLOAD_FILES),
    asyncRoute(async (request, response) => {
      const files = request.files ?? [];
      const storedItems = [];
      try {
        const chapter = await store.getChapter(request.params.comicId, request.params.chapterId);
        if (!chapter) {
          response.status(404).json({ error: 'Không tìm thấy chương.' });
          return;
        }
        if (!files.length) {
          response.status(400).json({ error: 'Hãy chọn ít nhất một trang truyện.' });
          return;
        }
        if (files.reduce((total, file) => total + file.size, 0) > MAX_UPLOAD_BYTES) {
          response.status(413).json({ error: 'Tổng ảnh trong một lần tải không được vượt quá 400 MB.' });
          return;
        }
        const { readFile } = await import('node:fs/promises');
        for (const file of files) {
          if (!isSupportedImage(await readFile(file.path))) {
            response.status(415).json({
              error: `Tệp "${file.originalname}" không phải ảnh hợp lệ.`,
            });
            return;
          }
        }
        const existingPages = await store.listPages(chapter.id);
        for (const [index, file] of files.entries()) {
          const uploaded = await media.uploadFile(file);
          const page = {
            id: randomBytes(16).toString('hex'),
            chapterId: chapter.id,
            url: uploaded.url,
            storageKey: uploaded.key,
            originalName: path.basename(file.originalname).slice(0, 180),
            order: existingPages.length + index,
          };
          storedItems.push(page);
          await store.savePage(page);
        }
        chapter.updatedAt = new Date().toISOString();
        await store.saveChapter(chapter);
        response.status(201).json(await store.listPages(chapter.id));
      } catch (error) {
        for (const page of storedItems) {
          await store.deletePage(page);
          await media.delete(page.storageKey);
        }
        throw error;
      } finally {
        removeTemporaryFiles(files);
      }
    }),
  );

  app.patch(
    '/api/comics/:comicId/chapters/:chapterId/pages/:pageId',
    requireAdmin,
    asyncRoute(async (request, response) => {
      const chapter = await store.getChapter(request.params.comicId, request.params.chapterId);
      const page = await store.getPage(request.params.chapterId, request.params.pageId);
      if (!chapter || !page) {
        response.status(404).json({ error: 'Không tìm thấy trang truyện.' });
        return;
      }
      const pages = await store.listPages(chapter.id);
      const target = request.body?.order;
      if (!Number.isInteger(target) || target < 0 || target >= pages.length) {
        response.status(400).json({ error: 'Vị trí trang không hợp lệ.' });
        return;
      }
      const source = pages.findIndex((item) => item.id === page.id);
      const [moved] = pages.splice(source, 1);
      pages.splice(target, 0, moved);
      await Promise.all(
        pages.map((item, index) => store.savePage({ ...item, order: index })),
      );
      response.json(pages.map((item, order) => ({ ...item, order })));
    }),
  );

  app.delete(
    '/api/comics/:comicId/chapters/:chapterId/pages/:pageId',
    requireAdmin,
    asyncRoute(async (request, response) => {
      const page = await store.getPage(request.params.chapterId, request.params.pageId);
      if (!page) {
        response.status(404).json({ error: 'Không tìm thấy trang truyện.' });
        return;
      }
      if (page.storageKey) await media.delete(page.storageKey);
      await store.deletePage(page);
      const remaining = await store.listPages(request.params.chapterId);
      await Promise.all(
        remaining.map((item, order) =>
          item.order === order ? Promise.resolve() : store.savePage({ ...item, order }),
        ),
      );
      response.status(204).end();
    }),
  );

  app.get('/legacy/:filename', (request, response, next) => {
    const filename =
      request.params.filename === 'cover.png'
        ? 'cover.png'
        : request.params.filename;
    const stream = legacyStream(filename);
    if (!stream) {
      response.status(404).json({ error: 'Không tìm thấy ảnh.' });
      return;
    }
    response.setHeader('Cache-Control', 'public, max-age=86400');
    response.setHeader('Content-Type', filename === 'cover.png' ? 'image/png' : 'image/png');
    stream.on('error', next);
    stream.pipe(response);
  });

  app.use('/uploads', express.static(path.resolve(config.dataDirectory, 'uploads')));

  const distribution = path.resolve(config.distributionDirectory);
  app.use(express.static(distribution));
  app.get(/.*/, (_request, response, next) => {
    response.sendFile(path.join(distribution, 'index.html'), (error) => {
      if (error) next(error);
    });
  });

  app.use((error, _request, response, _next) => {
    const status = error.status ?? (error.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
    if (status >= 500) console.error(error);
    response.status(status).json({
      error:
        status >= 500
          ? 'Không thể hoàn tất yêu cầu. Hãy thử lại sau.'
          : error.message,
    });
  });

  return app;
}
