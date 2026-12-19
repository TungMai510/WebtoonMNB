const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_BATCH_BYTES = 80 * 1024 * 1024;
const SESSION_TTL = 8 * 60 * 60;
const ACCEPTED = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

const json = (data, status = 200, headers = {}) =>
  new Response(data === null ? null : JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });

const error = (message, status = 400) => json({ error: message }, status);
const nowIso = () => new Date().toISOString();
const id = () => crypto.randomUUID().replaceAll("-", "");
const bytesToHex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function sha256(value) {
  return bytesToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

async function sha256Bytes(value) {
  return bytesToHex(await crypto.subtle.digest("SHA-256", value));
}

function corsHeaders(origin, env) {
  const allowed = new Set([env.ALLOWED_ORIGIN, "https://webtoonmnb-preview.pages.dev", "http://localhost:5173", "http://127.0.0.1:5173"].filter(Boolean));
  if (!origin || !allowed.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function sanitizeRichHtml(value) {
  if (typeof value !== "string") throw new HttpError(400, "Nội dung chương phải là văn bản.");
  if (value.length > 200000) throw new HttpError(400, "Nội dung chương vượt quá 200.000 ký tự.");
  const allowed = new Set(["p", "h2", "h3", "strong", "b", "em", "i", "u", "blockquote", "ul", "ol", "li", "br", "hr", "span", "font"]);
  const safeColor = (raw) => {
    const color = raw.trim();
    return /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.% ,]+\)|[a-z]{1,20})$/i.test(color) ? color : "";
  };
  return value
    .replace(/<(script|style|iframe|object|svg|math)[^>]*>[^]*?<\/\1\s*>/gi, "")
    .replace(/<!--[^]*?-->/g, "")
    .replace(/<\/?([a-z0-9-]+)([^>]*)>/gi, (tag, name, attributes) => {
      const lower = name.toLowerCase();
      if (!allowed.has(lower)) return "";
      if (tag.startsWith("</")) return `</${lower}>`;
      if (lower === "font") {
        const colorMatch = attributes.match(/\bcolor\s*=\s*["']?([^\s"'<>]+)/i);
        const color = colorMatch ? safeColor(colorMatch[1]) : "";
        return color ? `<font color="${color}">` : "<font>";
      }
      if (lower === "span") {
        const styleMatch = attributes.match(/\bstyle\s*=\s*["']([^"']*)["']/i);
        if (!styleMatch) return "<span>";
        const declarations = styleMatch[1].split(";").map((part) => {
          const separator = part.indexOf(":");
          if (separator < 0) return "";
          const property = part.slice(0, separator).trim().toLowerCase();
          const color = safeColor(part.slice(separator + 1));
          return color && (property === "color" || property === "background-color")
            ? property + ":" + color
            : "";
        }).filter(Boolean);
        return declarations.length ? `<span style="${declarations.join(";")}">` : "<span>";
      }
      return `<${lower}>`;
    });
}
function validText(value, label, { required = false, max = 10000 } = {}) {
  if (typeof value !== "string") throw new HttpError(400, label + " phải là văn bản.");
  const result = value.trim();
  if (required && !result) throw new HttpError(400, label + " không được để trống.");
  if (result.length > max) throw new HttpError(400, label + " vượt quá giới hạn ký tự.");
  return result;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function publicComic(row, chapters = []) {
  return {
    id: row.id,
    type: row.type || "comic",
    title: row.title,
    description: row.description,
    status: row.status,
    coverUrl: row.cover_url || "",
    coverStorageKey: null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    chapters,
  };
}

function publicChapter(row, pages = []) {
  return {
    id: row.id,
    comicId: row.comic_id,
    title: row.title,
    description: row.description,
    contentHtml: row.content_html || "",
    order: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    pages,
  };
}

function publicPage(row, origin) {
  return {
    id: row.id,
    chapterId: row.chapter_id,
    url: origin + "/media/" + encodeURIComponent(row.webp_key).replaceAll("%2F", "/"),
    storageKey: null,
    originalName: row.original_name,
    order: row.sort_order,
  };
}

async function getPages(env, chapterId, origin) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM pages WHERE chapter_id = ? ORDER BY sort_order ASC"
  ).bind(chapterId).all();
  return results.map((row) => publicPage(row, origin));
}

async function getChapters(env, comicId, origin) {
  const { results } = await env.DB.prepare(
    "SELECT * FROM chapters WHERE comic_id = ? ORDER BY sort_order ASC"
  ).bind(comicId).all();
  return Promise.all(results.map(async (row) => publicChapter(row, await getPages(env, row.id, origin))));
}

async function getComic(env, comicId) {
  return env.DB.prepare("SELECT * FROM comics WHERE id = ?").bind(comicId).first();
}

async function getChapter(env, comicId, chapterId) {
  return env.DB.prepare(
    "SELECT * FROM chapters WHERE id = ? AND comic_id = ?"
  ).bind(chapterId, comicId).first();
}

async function sessionFor(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer ([a-f0-9]{64})$/i);
  if (!match) return null;
  const tokenHash = await sha256(match[1]);
  const row = await env.DB.prepare(
    "SELECT email, expires_at FROM admin_sessions WHERE token_hash = ?"
  ).bind(tokenHash).first();
  if (!row || row.expires_at <= Math.floor(Date.now() / 1000)) {
    if (row) await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(tokenHash).run();
    return null;
  }
  return { email: row.email, tokenHash };
}

async function requireAdmin(request, env) {
  const session = await sessionFor(request, env);
  if (!session) throw new HttpError(401, "Vui lòng đăng nhập để sử dụng Studio.");
  return session;
}

function constantTimeEqual(left, right) {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a[index] || 0) ^ (b[index] || 0);
  }
  return difference === 0;
}

function safeFileName(name) {
  return (name || "image").split(/[\/]/).pop().replace(/[^\p{L}\p{N}._-]/gu, "_").slice(0, 180) || "image";
}

async function validateImage(file, expectedType = null) {
  if (!(file instanceof File) || file.size === 0) throw new HttpError(400, "Tệp ảnh không hợp lệ.");
  if (file.size > MAX_FILE_BYTES) throw new HttpError(413, "Mỗi ảnh không được vượt quá 15 MB.");
  if (!ACCEPTED.has(file.type)) throw new HttpError(415, "Chỉ nhận ảnh PNG, JPEG, WebP hoặc GIF.");
  if (expectedType && file.type !== expectedType) throw new HttpError(415, "Ảnh tối ưu phải ở định dạng WebP.");
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  const jpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const gif = head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46;
  const webp = head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50;
  if (!(png || jpg || gif || webp)) throw new HttpError(415, "Nội dung tệp không phải ảnh hợp lệ.");
}

async function storeImage(env, file, originalKey, webpFile, webpKey) {
  await validateImage(file);
  if (!(webpFile instanceof File)) {
    throw new HttpError(400, "Thiếu ảnh WebP tối ưu. Hãy tải ảnh bằng Studio mới nhất.");
  }
  await validateImage(webpFile, "image/webp");

  const originalChecksum = await sha256Bytes(await file.arrayBuffer());
  const webpChecksum = await sha256Bytes(await webpFile.arrayBuffer());
  await env.MEDIA.put(originalKey, file.stream(), {
    httpMetadata: { contentType: file.type },
    customMetadata: { originalName: safeFileName(file.name), sha256: originalChecksum },
  });
  try {
    await env.MEDIA.put(webpKey, webpFile.stream(), {
      httpMetadata: { contentType: "image/webp", cacheControl: "public, max-age=31536000, immutable" },
      customMetadata: { sha256: webpChecksum },
    });
  } catch (cause) {
    await deleteObject(env, originalKey);
    throw cause;
  }
  return { originalKey, servedKey: webpKey };
}

async function deleteObject(env, key) {
  if (key) await env.MEDIA.delete(key);
}

async function handleApi(request, env, url) {
  const path = url.pathname.replace(/\/$/, "") || "/";
  const origin = url.origin;

  if (path === "/api/health" && request.method === "GET") return json({ status: "ok", mediaStorage: "r2", database: "d1" });

  if (path === "/api/auth/session" && request.method === "GET") {
    const session = await sessionFor(request, env);
    return json({ authenticated: Boolean(session), email: session?.email || null });
  }

  if (path === "/api/auth/login" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const ipHash = await sha256(request.headers.get("CF-Connecting-IP") || "unknown");
    const now = Math.floor(Date.now() / 1000);
    const attempt = await env.DB.prepare("SELECT window_started_at, attempts FROM login_attempts WHERE ip_hash = ?").bind(ipHash).first();
    const windowStart = attempt?.window_started_at || now;
    const count = now - windowStart > 900 ? 0 : (attempt?.attempts || 0);
    if (count >= 5) return error("Bạn thử đăng nhập quá nhiều lần. Hãy đợi 15 phút.", 429);
    const validEmail = email === (env.ADMIN_EMAIL || "").trim().toLowerCase();
    const validPassword = password.length > 0 && constantTimeEqual(password, env.ADMIN_PASSWORD || "");
    if (!validEmail || !validPassword) {
      await env.DB.prepare(
        "INSERT INTO login_attempts (ip_hash, window_started_at, attempts) VALUES (?, ?, 1) ON CONFLICT(ip_hash) DO UPDATE SET window_started_at = excluded.window_started_at, attempts = CASE WHEN excluded.window_started_at - login_attempts.window_started_at > 900 THEN 1 ELSE login_attempts.attempts + 1 END"
      ).bind(ipHash, now).run();
      return error("Email hoặc mật khẩu chưa chính xác.", 401);
    }
    await env.DB.prepare("DELETE FROM login_attempts WHERE ip_hash = ?").bind(ipHash).run();
    const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
    const token = bytesToHex(tokenBytes);
    const tokenHash = await sha256(token);
    const expiresAt = now + Number(env.SESSION_TTL_SECONDS || SESSION_TTL);
    await env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now).run();
    await env.DB.prepare(
      "INSERT INTO admin_sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)"
    ).bind(tokenHash, email, nowIso(), expiresAt).run();
    return json({ authenticated: true, email, token, expiresAt });
  }

  if (path === "/api/auth/logout" && request.method === "POST") {
    const session = await sessionFor(request, env);
    if (session) await env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(session.tokenHash).run();
    return new Response(null, { status: 204 });
  }

  if (path === "/api/comics" && request.method === "GET") {
    const session = await sessionFor(request, env);
    const query = session
      ? "SELECT * FROM comics ORDER BY display_order ASC, created_at DESC, id ASC"
      : "SELECT * FROM comics WHERE status = 'published' ORDER BY display_order ASC, created_at DESC, id ASC";
    const { results } = await env.DB.prepare(query).all();
    const comics = await Promise.all(results.map(async (row) => publicComic(row, await getChapters(env, row.id, origin))));
    return json(comics);
  }

  if (path === "/api/comics" && request.method === "POST") {
    await requireAdmin(request, env);
    const body = await request.json();
    const comicId = id();
    const now = nowIso();
    const title = validText(body.title, "Tên truyện", { required: true, max: 160 });
    const description = validText(body.description ?? "", "Giới thiệu");
    const status = body.status ?? "draft";
    const type = body.type ?? "comic";
    if (!["comic", "novel"].includes(type)) throw new HttpError(400, "Loại truyện không hợp lệ.");
    if (!["draft", "published"].includes(status)) throw new HttpError(400, "Trạng thái truyện không hợp lệ.");
    await env.DB.prepare(
      "INSERT INTO comics (id,title,description,status,type,created_at,updated_at,display_order) VALUES (?,?,?,?,?,?,?,COALESCE((SELECT MAX(display_order) + 1 FROM comics), 0))"
    ).bind(comicId, title, description, status, type, now, now).run();
    return json(publicComic(await getComic(env, comicId)), 201);
  }

  if (path === "/api/admin/comics/order" && request.method === "PATCH") {
    await requireAdmin(request, env);
    const body = await request.json().catch(() => ({}));
    const comicIds = body.comicIds;
    if (!Array.isArray(comicIds) || comicIds.length > 200 || comicIds.some((value) => typeof value !== "string" || !value.trim())) {
      throw new HttpError(400, "Danh sách thứ tự truyện không hợp lệ.");
    }
    if (new Set(comicIds).size !== comicIds.length) {
      throw new HttpError(400, "Danh sách thứ tự có truyện bị lặp.");
    }
    const { results: existing } = await env.DB.prepare("SELECT id FROM comics").all();
    const existingIds = existing.map((row) => row.id);
    if (existingIds.length !== comicIds.length || existingIds.some((comicId) => !comicIds.includes(comicId))) {
      throw new HttpError(400, "Danh sách phải bao gồm đầy đủ các bộ truyện hiện có.");
    }
    if (comicIds.length) {
      await env.DB.batch(comicIds.map((comicId, index) =>
        env.DB.prepare("UPDATE comics SET display_order = ? WHERE id = ?").bind(index, comicId)
      ));
    }
    return json({ comicIds });
  }

  if (path === "/api/comments/recent" && request.method === "GET") {
    const { results } = await env.DB.prepare(
      "SELECT comments.id, comments.parent_id, comments.display_name, comments.content, comments.created_at, comments.is_pinned, comics.id AS comic_id, comics.title AS comic_title, chapters.id AS chapter_id, chapters.title AS chapter_title FROM chapter_comments AS comments JOIN chapters ON chapters.id = comments.chapter_id JOIN comics ON comics.id = chapters.comic_id WHERE comics.status = 'published' ORDER BY comments.is_pinned DESC, comments.created_at DESC LIMIT 20"
    ).all();
    const session = await sessionFor(request, env);
    return json({
      comments: results.map((row) => ({
        id: row.id, parentId: row.parent_id || null, displayName: row.display_name, content: row.content,
        createdAt: row.created_at, isPinned: Boolean(row.is_pinned), comicId: row.comic_id, comicTitle: row.comic_title,
        chapterId: row.chapter_id, chapterTitle: row.chapter_title,
      })),
      canModerate: Boolean(session),
    });
  }

  const commentsMatch = path.match(/^\/api\/comics\/([^/]+)\/chapters\/([^/]+)\/comments$/);
  if (commentsMatch && ["GET", "POST"].includes(request.method)) {
    const comicId = decodeURIComponent(commentsMatch[1]);
    const chapterId = decodeURIComponent(commentsMatch[2]);
    const comic = await getComic(env, comicId);
    const chapter = await getChapter(env, comicId, chapterId);
    if (!comic || comic.status !== "published" || !chapter) throw new HttpError(404, "Không tìm thấy chương.");

    if (request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, parent_id, display_name, content, created_at, is_pinned FROM chapter_comments WHERE chapter_id = ? ORDER BY is_pinned DESC, created_at ASC, rowid ASC LIMIT 200"
      ).bind(chapterId).all();
      const session = await sessionFor(request, env);
      return json({
        comments: results.map((row) => ({ id: row.id, parentId: row.parent_id || null, displayName: row.display_name, content: row.content, createdAt: row.created_at, isPinned: Boolean(row.is_pinned) })),
        canModerate: Boolean(session),
      });
    }

    const body = await request.json().catch(() => ({}));
    const session = await sessionFor(request, env);
    const displayName = session
      ? "Tác giả Bánh"
      : validText(body.displayName, "Biệt danh", { required: true, max: 40 });
    if (!session && displayName.toLocaleLowerCase("vi") === "tác giả bánh") {
      throw new HttpError(400, "Tên hiển thị này dành riêng cho quản trị viên.");
    }
    const content = validText(body.content, "Nội dung bình luận", { required: true, max: 1000 });
    const ipHash = await sha256(request.headers.get("CF-Connecting-IP") || "unknown");
    const now = Math.floor(Date.now() / 1000);
    const rate = await env.DB.prepare(
      "INSERT INTO comment_rate_limits (ip_hash, window_started_at, attempts) VALUES (?, ?, 1) ON CONFLICT(ip_hash) DO UPDATE SET window_started_at = CASE WHEN ? - window_started_at > 600 THEN ? ELSE window_started_at END, attempts = CASE WHEN ? - window_started_at > 600 THEN 1 ELSE attempts + 1 END RETURNING attempts"
    ).bind(ipHash, now, now, now, now).first();
    if (rate.attempts > 5) throw new HttpError(429, "Bạn đã gửi quá nhiều bình luận. Hãy thử lại sau 10 phút.");

    const parentId = body.parentId == null ? null : validText(body.parentId, "Bình luận gốc", { required: true, max: 64 });
    if (parentId) {
      const parent = await env.DB.prepare(
        "SELECT id FROM chapter_comments WHERE id = ? AND chapter_id = ? AND parent_id IS NULL"
      ).bind(parentId, chapterId).first();
      if (!parent) throw new HttpError(400, "Không tìm thấy bình luận gốc để trả lời.");
    }
    const commentId = id();
    const createdAt = nowIso();
    await env.DB.prepare(
      "INSERT INTO chapter_comments (id, chapter_id, parent_id, display_name, content, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(commentId, chapterId, parentId, displayName, content, createdAt).run();
    return json({ id: commentId, parentId, displayName, content, createdAt, isPinned: false }, 201);
  }

  const adminPinMatch = path.match(/^\/api\/admin\/comments\/([^/]+)\/pin$/);
  if (adminPinMatch && request.method === "PATCH") {
    await requireAdmin(request, env);
    const commentId = decodeURIComponent(adminPinMatch[1]);
    const body = await request.json().catch(() => ({}));
    if (typeof body.isPinned !== "boolean") throw new HttpError(400, "Trạng thái ghim không hợp lệ.");
    const existing = await env.DB.prepare(
      "SELECT comments.id, comments.chapter_id, comments.parent_id FROM chapter_comments AS comments JOIN chapters ON chapters.id = comments.chapter_id JOIN comics ON comics.id = chapters.comic_id WHERE comments.id = ? AND comics.status = 'published'"
    ).bind(commentId).first();
    if (!existing) throw new HttpError(404, "Không tìm thấy bình luận.");
    if (existing.parent_id) throw new HttpError(400, "Chỉ có thể ghim bình luận gốc.");
    await env.DB.batch([
      env.DB.prepare("UPDATE chapter_comments SET is_pinned = 0 WHERE chapter_id = ?").bind(existing.chapter_id),
      env.DB.prepare("UPDATE chapter_comments SET is_pinned = ? WHERE id = ?").bind(body.isPinned ? 1 : 0, commentId),
    ]);
    return json({ id: commentId, isPinned: body.isPinned });
  }

  const adminCommentMatch = path.match(/^\/api\/admin\/comments\/([^/]+)$/);
  if (adminCommentMatch && request.method === "DELETE") {
    await requireAdmin(request, env);
    const commentId = decodeURIComponent(adminCommentMatch[1]);
    const existing = await env.DB.prepare("SELECT id FROM chapter_comments WHERE id = ?").bind(commentId).first();
    if (!existing) throw new HttpError(404, "Không tìm thấy bình luận.");
    await env.DB.prepare(
      "DELETE FROM chapter_comments WHERE id = ? OR parent_id = ?"
    ).bind(commentId, commentId).run();
    return new Response(null, { status: 204 });
  }

  const verifyMatch = path.match(/^\/api\/admin\/comics\/([^/]+)\/verify$/);
  if (verifyMatch && request.method === "POST") {
    return handleMigrationVerification(request, env, decodeURIComponent(verifyMatch[1]));
  }

  const comicMatch = path.match(/^\/api\/comics\/([^/]+)$/);
  if (comicMatch) {
    const comicId = decodeURIComponent(comicMatch[1]);
    const comic = await getComic(env, comicId);
    if (!comic) throw new HttpError(404, "Không tìm thấy bộ truyện.");
    if (request.method === "GET") {
      const session = await sessionFor(request, env);
      if (comic.status !== "published" && !session) throw new HttpError(404, "Không tìm thấy bộ truyện.");
      return json(publicComic(comic, await getChapters(env, comicId, origin)));
    }
    await requireAdmin(request, env);
    if (request.method === "PATCH") {
      const body = await request.json();
      const title = validText(body.title, "Tên truyện", { required: true, max: 160 });
      const description = validText(body.description ?? "", "Giới thiệu");
      const status = body.status;
      const type = body.type ?? comic.type ?? "comic";
      if (!["comic", "novel"].includes(type)) throw new HttpError(400, "Loại truyện không hợp lệ.");
      if (!["draft", "published"].includes(status)) throw new HttpError(400, "Trạng thái truyện không hợp lệ.");
      await env.DB.prepare("UPDATE comics SET title=?, description=?, status=?, type=?, updated_at=? WHERE id=?")
        .bind(title, description, status, type, nowIso(), comicId).run();
      return json(publicComic(await getComic(env, comicId), await getChapters(env, comicId, origin)));
    }
    if (request.method === "DELETE") {
      const pages = await env.DB.prepare(
        "SELECT pages.original_key, pages.webp_key FROM pages JOIN chapters ON pages.chapter_id = chapters.id WHERE chapters.comic_id = ?"
      ).bind(comicId).all();
      for (const page of pages.results) {
        await deleteObject(env, page.original_key);
        if (page.webp_key !== page.original_key) await deleteObject(env, page.webp_key);
      }
      if (comic.cover_original_key) await deleteObject(env, comic.cover_original_key);
      if (comic.cover_webp_key && comic.cover_webp_key !== comic.cover_original_key) await deleteObject(env, comic.cover_webp_key);
      await env.DB.prepare("DELETE FROM comics WHERE id=?").bind(comicId).run();
      return new Response(null, { status: 204 });
    }
  }

  const coverMatch = path.match(/^\/api\/comics\/([^/]+)\/cover$/);
  if (coverMatch && request.method === "POST") {
    await requireAdmin(request, env);
    const comicId = decodeURIComponent(coverMatch[1]);
    const comic = await getComic(env, comicId);
    if (!comic) throw new HttpError(404, "Không tìm thấy bộ truyện.");
    const form = await request.formData();
    const original = form.get("cover");
    const optimized = form.get("coverWebp");
    if (!(original instanceof File)) throw new HttpError(400, "Hãy chọn ảnh bìa.");
    const assetId = id();
    const ext = original.type === "image/jpeg" ? "jpg" : original.type.split("/")[1] || "bin";
    const originalKey = "originals/covers/" + comicId + "/" + assetId + "." + ext;
    const webpKey = "webp/covers/" + comicId + "/" + assetId + ".webp";
    const stored = await storeImage(env, original, originalKey, optimized instanceof File ? optimized : null, webpKey);
    const servedKey = stored.servedKey;
    const coverUrl = origin + "/media/" + encodeURIComponent(servedKey).replaceAll("%2F", "/");
    await env.DB.prepare("UPDATE comics SET cover_url=?, cover_original_key=?, cover_webp_key=?, updated_at=? WHERE id=?")
      .bind(coverUrl, originalKey, servedKey, nowIso(), comicId).run();
    await deleteObject(env, comic.cover_original_key);
    if (comic.cover_webp_key && comic.cover_webp_key !== comic.cover_original_key) await deleteObject(env, comic.cover_webp_key);
    return json(publicComic(await getComic(env, comicId)));
  }

  const chapterMatch = path.match(/^\/api\/comics\/([^/]+)\/chapters(?:\/([^/]+))?(?:\/pages(?:\/([^/]+))?)?$/);
  if (chapterMatch) {
    const comicId = decodeURIComponent(chapterMatch[1]);
    const chapterId = chapterMatch[2] ? decodeURIComponent(chapterMatch[2]) : null;
    const pageId = chapterMatch[3] ? decodeURIComponent(chapterMatch[3]) : null;

    if (!chapterId && request.method === "POST") {
      await requireAdmin(request, env);
      const comic = await getComic(env, comicId);
      if (!comic) throw new HttpError(404, "Không tìm thấy bộ truyện.");
      const body = await request.json();
      const title = validText(body.title, "Tên chương", { required: true, max: 160 });
      const description = validText(body.description ?? "", "Mô tả chương");
      const contentHtml = sanitizeRichHtml(body.contentHtml ?? "");
      const row = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM chapters WHERE comic_id=?").bind(comicId).first();
      const chapterIdNew = id();
      const now = nowIso();
      await env.DB.prepare("INSERT INTO chapters (id,comic_id,title,description,content_html,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(chapterIdNew, comicId, title, description, contentHtml, row.max_order + 1, now, now).run();
      return json(publicChapter(await getChapter(env, comicId, chapterIdNew), []), 201);
    }

    const chapter = chapterId ? await getChapter(env, comicId, chapterId) : null;
    if (chapterId && !chapter) throw new HttpError(404, "Không tìm thấy chương.");

    if (chapterId && !path.includes("/pages") && request.method === "GET") {
      const comic = await getComic(env, comicId);
      const session = await sessionFor(request, env);
      if (comic?.status !== "published" && !session) throw new HttpError(404, "Không tìm thấy chương.");
      return json(publicChapter(chapter, await getPages(env, chapterId, origin)));
    }

    if (chapterId && !path.includes("/pages") && request.method === "PATCH") {
      await requireAdmin(request, env);
      const body = await request.json();
      const title = validText(body.title, "Tên chương", { required: true, max: 160 });
      const description = validText(body.description ?? "", "Mô tả chương");
      const contentHtml = sanitizeRichHtml(body.contentHtml ?? chapter.content_html ?? "");
      await env.DB.prepare("UPDATE chapters SET title=?,description=?,content_html=?,updated_at=? WHERE id=?")
        .bind(title, description, contentHtml, nowIso(), chapterId).run();
      return json(publicChapter(await getChapter(env, comicId, chapterId), await getPages(env, chapterId, origin)));
    }

    if (chapterId && !path.includes("/pages") && request.method === "DELETE") {
      await requireAdmin(request, env);
      const pages = await env.DB.prepare("SELECT original_key,webp_key FROM pages WHERE chapter_id=?").bind(chapterId).all();
      for (const page of pages.results) {
        await deleteObject(env, page.original_key);
        if (page.webp_key !== page.original_key) await deleteObject(env, page.webp_key);
      }
      await env.DB.prepare("DELETE FROM chapters WHERE id=?").bind(chapterId).run();
      return new Response(null, { status: 204 });
    }

    if (chapterId && path.endsWith("/pages") && request.method === "POST") {
      await requireAdmin(request, env);
      const form = await request.formData();
      const originals = form.getAll("images").filter((item) => item instanceof File);
      const optimized = form.getAll("imagesWebp").filter((item) => item instanceof File);
      if (!originals.length) throw new HttpError(400, "Hãy chọn ít nhất một trang truyện.");
      if (originals.length > 20) throw new HttpError(413, "Mỗi lần chỉ tải tối đa 20 ảnh.");
      if (optimized.length !== originals.length) throw new HttpError(400, "Số ảnh WebP không khớp với ảnh gốc.");
      const totalBytes = [...originals, ...optimized].reduce((sum, file) => sum + file.size, 0);
      if (totalBytes > MAX_BATCH_BYTES) throw new HttpError(413, "Tổng ảnh gốc và WebP mỗi lần tải không được vượt quá 80 MB.");
      const row = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM pages WHERE chapter_id=?").bind(chapterId).first();
      const saved = [];
      const uploadedKeys = [];
      try {
        for (const [index, file] of originals.entries()) {
          const assetId = id();
          const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1] || "bin";
          const originalKey = "originals/pages/" + chapterId + "/" + assetId + "." + ext;
          const webpKey = "webp/pages/" + chapterId + "/" + assetId + ".webp";
          uploadedKeys.push(originalKey);
          if (optimized[index]) uploadedKeys.push(webpKey);
          const stored = await storeImage(env, file, originalKey, optimized[index] || null, webpKey);
          const servedKey = stored.servedKey;
          const pageId = id();
          await env.DB.prepare("INSERT INTO pages (id,chapter_id,original_name,original_key,webp_key,sort_order,created_at) VALUES (?,?,?,?,?,?,?)")
            .bind(pageId, chapterId, safeFileName(file.name), originalKey, servedKey, row.max_order + index + 1, nowIso()).run();
          saved.push(pageId);
        }
        await env.DB.prepare("UPDATE chapters SET updated_at=? WHERE id=?").bind(nowIso(), chapterId).run();
      } catch (cause) {
        if (saved.length) {
          await env.DB.batch(saved.map((pageId) => env.DB.prepare("DELETE FROM pages WHERE id=?").bind(pageId)));
        }
        await Promise.all(uploadedKeys.map((key) => deleteObject(env, key)));
        throw cause;
      }
      return json(await getPages(env, chapterId, origin), 201);
    }

    if (chapterId && pageId && request.method === "PATCH") {
      await requireAdmin(request, env);
      const body = await request.json();
      const pages = await env.DB.prepare("SELECT id FROM pages WHERE chapter_id=? ORDER BY sort_order").bind(chapterId).all();
      const list = pages.results.map((item) => item.id);
      const target = body.order;
      const source = list.indexOf(pageId);
      if (!Number.isInteger(target) || target < 0 || target >= list.length || source < 0) throw new HttpError(400, "Vị trí trang không hợp lệ.");
      const [moved] = list.splice(source, 1);
      list.splice(target, 0, moved);
      await env.DB.prepare("UPDATE pages SET sort_order = -sort_order - 1 WHERE chapter_id = ?").bind(chapterId).run();
      const updates = list.map((item, order) => env.DB.prepare("UPDATE pages SET sort_order=? WHERE id=?").bind(order, item));
      await env.DB.batch(updates);
      return json(await getPages(env, chapterId, origin));
    }

    if (chapterId && pageId && request.method === "DELETE") {
      await requireAdmin(request, env);
      const page = await env.DB.prepare("SELECT * FROM pages WHERE id=? AND chapter_id=?").bind(pageId, chapterId).first();
      if (!page) throw new HttpError(404, "Không tìm thấy trang truyện.");
      await deleteObject(env, page.original_key);
      if (page.webp_key !== page.original_key) await deleteObject(env, page.webp_key);
      await env.DB.prepare("DELETE FROM pages WHERE id=?").bind(pageId).run();
      const remaining = await env.DB.prepare("SELECT id FROM pages WHERE chapter_id=? ORDER BY sort_order").bind(chapterId).all();
      await env.DB.batch(remaining.results.map((item, order) => env.DB.prepare("UPDATE pages SET sort_order=? WHERE id=?").bind(order, item.id)));
      return new Response(null, { status: 204 });
    }
  }

  throw new HttpError(404, "Không tìm thấy API.");
}

async function handleMigrationVerification(request, env, comicId) {
  await requireAdmin(request, env);
  const comic = await getComic(env, comicId);
  if (!comic) throw new HttpError(404, "Không tìm thấy bộ truyện.");
  const body = await request.json().catch(() => ({}));
  const issues = [];

  const checkObject = async (key, expectedChecksum, label) => {
    if (!key) {
      issues.push(label + ": thiếu khóa lưu trữ trong D1");
      return;
    }
    const object = await env.MEDIA.head(key);
    if (!object) {
      issues.push(label + ": không tìm thấy đối tượng trong R2");
      return;
    }
    if (!object.customMetadata?.sha256) {
      issues.push(label + ": thiếu SHA-256 metadata");
      return;
    }
    if (expectedChecksum && object.customMetadata.sha256 !== expectedChecksum) {
      issues.push(label + ": SHA-256 không khớp");
    }
  };

  const hasOriginalCover = Boolean(comic.cover_original_key);
  const hasWebpCover = Boolean(comic.cover_webp_key);
  if (hasOriginalCover !== hasWebpCover) {
    issues.push("Ảnh bìa: dữ liệu lưu trữ không đầy đủ trong D1");
  } else if (hasOriginalCover && hasWebpCover) {
    await checkObject(comic.cover_original_key, body.cover?.originalSha256, "Ảnh bìa gốc");
    await checkObject(comic.cover_webp_key, body.cover?.webpSha256, "Ảnh bìa WebP");
  }

  const { results: pages } = await env.DB.prepare(
    "SELECT pages.id, pages.chapter_id, pages.original_name, pages.original_key, pages.webp_key FROM pages JOIN chapters ON pages.chapter_id = chapters.id WHERE chapters.comic_id = ? ORDER BY chapters.sort_order, pages.sort_order"
  ).bind(comicId).all();
  const expectedPages = Array.isArray(body.pages) ? body.pages : [];
  if (expectedPages.length !== pages.length) {
    issues.push("Số trang trong manifest không khớp với số trang trong D1");
  }
  const expectedByName = new Map(expectedPages.map((page) => [page.chapterId + ":" + page.originalName, page]));
  for (const page of pages) {
    const label = page.original_name;
    const expected = expectedByName.get(page.chapter_id + ":" + page.original_name);
    if (!expected) {
      issues.push(label + ": không có trong manifest kiểm tra");
      continue;
    }
    await checkObject(page.original_key, expected.originalSha256, label + " (gốc)");
    await checkObject(page.webp_key, expected.webpSha256, label + " (WebP)");
  }

  return json({
    ok: issues.length === 0 && expectedPages.length === pages.length,
    comicId,
    verifiedPages: pages.length,
    expectedPages: expectedPages.length,
    issues,
  });
}

async function handleMedia(request, env, url) {
  const key = decodeURIComponent(url.pathname.slice("/media/".length));
  if (!key || key.includes("..") || !key.startsWith("webp/")) return error("Không tìm thấy ảnh.", 404);
  const object = await env.MEDIA.get(key);
  if (!object) return error("Không tìm thấy ảnh.", 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  return new Response(request.method === "HEAD" ? null : object.body, { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request.headers.get("Origin"), env);
    if (request.method === "OPTIONS") {
      if (!Object.keys(cors).length) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.headers.has("Origin") && !Object.keys(cors).length) return error("Nguồn gửi yêu cầu không hợp lệ.", 403);
    try {
      let response;
      if (url.pathname.startsWith("/media/") && ["GET", "HEAD"].includes(request.method)) {
        response = await handleMedia(request, env, url);
      } else if (url.pathname.startsWith("/api/")) {
        response = await handleApi(request, env, url);
      } else {
        response = error("Không tìm thấy tài nguyên.", 404);
      }
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    } catch (cause) {
      const status = cause instanceof HttpError ? cause.status : 500;
      if (status >= 500) console.error("Worker request failed", cause);
      const response = error(status >= 500 ? "Không thể hoàn tất yêu cầu. Hãy thử lại sau." : cause.message, status);
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(cors)) headers.set(key, value);
      return new Response(response.body, { status: response.status, headers });
    }
  },
};
