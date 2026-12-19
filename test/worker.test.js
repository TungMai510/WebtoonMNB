import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../worker/index.js";

const ORIGIN = "https://tungmai510.github.io";
const PREVIEW_ORIGIN = "https://webtoonmnb-preview.pages.dev";
const API = "https://webtoonmnb-api.example.workers.dev";
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x04, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50,
]);

function createEnvironment() {
  const database = new DatabaseSync(":memory:");
  database.exec(readFileSync(new URL("../cloudflare/migrations/0001_initial.sql", import.meta.url), "utf8"));
  database.exec(readFileSync(new URL("../cloudflare/migrations/0002_novel_content.sql", import.meta.url), "utf8"));
  database.exec(readFileSync(new URL("../cloudflare/migrations/0003_chapter_comments.sql", import.meta.url), "utf8"));
  database.exec(readFileSync(new URL("../cloudflare/migrations/0004_comment_replies.sql", import.meta.url), "utf8"));
  database.exec(readFileSync(new URL("../cloudflare/migrations/0005_comment_pinning.sql", import.meta.url), "utf8"));
  database.exec(readFileSync(new URL("../cloudflare/migrations/0006_comic_display_order.sql", import.meta.url), "utf8"));

  const DB = {
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) {
          values = args;
          return statement;
        },
        first() {
          return database.prepare(sql).get(...values) ?? null;
        },
        all() {
          return { results: database.prepare(sql).all(...values) };
        },
        run() {
          return database.prepare(sql).run(...values);
        },
      };
      return statement;
    },
    async batch(statements) {
      database.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.run());
        database.exec("COMMIT");
        return results;
      } catch (cause) {
        database.exec("ROLLBACK");
        throw cause;
      }
    },
  };

  const objects = new Map();
  const MEDIA = {
    async put(key, value, options = {}) {
      const bytes = await new Response(value).arrayBuffer();
      objects.set(key, {
        bytes,
        contentType: options.httpMetadata?.contentType || "application/octet-stream",
        customMetadata: options.customMetadata || {},
      });
    },
    async head(key) {
      const item = objects.get(key);
      return item ? { size: item.bytes.byteLength, customMetadata: item.customMetadata } : null;
    },
    async get(key) {
      const item = objects.get(key);
      if (!item) return null;
      return {
        body: new Blob([item.bytes]).stream(),
        httpEtag: '"test-etag"',
        writeHttpMetadata(headers) {
          headers.set("Content-Type", item.contentType);
        },
      };
    },
    async delete(key) {
      objects.delete(key);
    },
  };

  return {
    env: {
      DB,
      MEDIA,
      ALLOWED_ORIGIN: ORIGIN,
      ADMIN_EMAIL: "owner@example.test",
      ADMIN_PASSWORD: "test-password-long-enough-123",
    },
    objects,
    database,
    close() {
      database.close();
    },
  };
}

async function request(env, path, { method = "GET", body, token, origin = ORIGIN } = {}) {
  const headers = {};
  if (origin) headers.Origin = origin;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !(body instanceof FormData)) headers["Content-Type"] = "application/json";
  const response = await worker.fetch(
    new Request(API + path, {
      method,
      headers,
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
  return response;
}

async function login(env) {
  const response = await request(env, "/api/auth/login", {
    method: "POST",
    body: { email: "owner@example.test", password: "test-password-long-enough-123" },
  });
  assert.equal(response.status, 200);
  return (await response.json()).token;
}

async function createComic(env, token, status = "published") {
  const response = await request(env, "/api/comics", {
    method: "POST",
    token,
    body: { title: "Luân Giới", description: "Giới thiệu truyện", status },
  });
  assert.equal(response.status, 201);
  return response.json();
}

test("health endpoint and CORS allow only configured site origins", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());

  const health = await request(fixture.env, "/api/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok", mediaStorage: "r2", database: "d1" });
  assert.equal(health.headers.get("Access-Control-Allow-Origin"), ORIGIN);

  const previewHealth = await request(fixture.env, "/api/health", { origin: PREVIEW_ORIGIN });
  assert.equal(previewHealth.status, 200);
  assert.equal(previewHealth.headers.get("Access-Control-Allow-Origin"), PREVIEW_ORIGIN);

  const rejected = await request(fixture.env, "/api/health", { origin: "https://attacker.example" });
  assert.equal(rejected.status, 403);
});

test("public catalog hides drafts and all mutations require an admin session", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());

  const unauthorized = await request(fixture.env, "/api/comics", {
    method: "POST",
    body: { title: "Không được phép" },
  });
  assert.equal(unauthorized.status, 401);

  const token = await login(fixture.env);
  const draft = await createComic(fixture.env, token, "draft");
  assert.deepEqual(await (await request(fixture.env, "/api/comics")).json(), []);
  const adminCatalog = await request(fixture.env, "/api/comics", { token });
  assert.equal((await adminCatalog.json()).length, 1);

  const published = await request(fixture.env, `/api/comics/${draft.id}`, {
    method: "PATCH",
    token,
    body: { title: draft.title, description: draft.description, status: "published" },
  });
  assert.equal(published.status, 200);
  assert.equal((await (await request(fixture.env, "/api/comics")).json()).length, 1);

  const logout = await request(fixture.env, "/api/auth/logout", { method: "POST", token });
  assert.equal(logout.status, 204);
  const afterLogout = await request(fixture.env, "/api/comics", {
    method: "POST",
    token,
    body: { title: "No longer authorized" },
  });
  assert.equal(afterLogout.status, 401);
});

test("migration verification skips an absent cover and rejects an incomplete cover pair", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());
  const { env, database } = fixture;
  const token = await login(env);
  const comic = await createComic(env, token);

  const withoutCover = await request(env, `/api/admin/comics/${comic.id}/verify`, {
    method: "POST",
    token,
    body: { pages: [] },
  });
  assert.equal(withoutCover.status, 200);
  assert.deepEqual(await withoutCover.json(), {
    ok: true,
    comicId: comic.id,
    verifiedPages: 0,
    expectedPages: 0,
    issues: [],
  });

  database.prepare(
    "UPDATE comics SET cover_original_key = ?, cover_webp_key = NULL WHERE id = ?"
  ).run("originals/covers/incomplete.png", comic.id);

  const incompleteCover = await request(env, `/api/admin/comics/${comic.id}/verify`, {
    method: "POST",
    token,
    body: { pages: [] },
  });
  assert.equal(incompleteCover.status, 200);
  const result = await incompleteCover.json();
  assert.equal(result.ok, false);
  assert.deepEqual(result.issues, [
    "Ảnh bìa: dữ liệu lưu trữ không đầy đủ trong D1",
  ]);
});

test("admin can upload a cover and chapter pages, read WebP, reorder and delete", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());
  const { env, objects } = fixture;
  const token = await login(env);
  const comic = await createComic(env, token);

  const cover = new FormData();
  cover.append("cover", new File([PNG], "cover.png", { type: "image/png" }));
  cover.append("coverWebp", new File([WEBP], "cover.webp", { type: "image/webp" }));
  const coverResponse = await request(env, `/api/comics/${comic.id}/cover`, {
    method: "POST", token, body: cover,
  });
  assert.equal(coverResponse.status, 200);
  const savedComic = await coverResponse.json();
  assert.equal(savedComic.coverStorageKey, null);
  assert.match(savedComic.coverUrl, /\/media\/webp\/covers\//);

  const chapterResponse = await request(env, `/api/comics/${comic.id}/chapters`, {
    method: "POST", token, body: { title: "Chương 1", description: "Mở đầu" },
  });
  assert.equal(chapterResponse.status, 201);
  const chapter = await chapterResponse.json();

  const pagesForm = new FormData();
  for (const name of ["trang1.png", "trang2.png"]) {
    pagesForm.append("images", new File([PNG], name, { type: "image/png" }));
    pagesForm.append("imagesWebp", new File([WEBP], name.replace(".png", ".webp"), { type: "image/webp" }));
  }
  const upload = await request(env, `/api/comics/${comic.id}/chapters/${chapter.id}/pages`, {
    method: "POST", token, body: pagesForm,
  });
  assert.equal(upload.status, 201);
  const pages = await upload.json();
  assert.equal(pages.length, 2);
  assert.deepEqual(pages.map((page) => page.order), [0, 1]);
  assert.ok(pages.every((page) => page.storageKey === null && page.url.includes("/media/webp/pages/")));

  const webpKey = [...objects.keys()].find((key) => key.startsWith("webp/pages/"));
  const originalKey = [...objects.keys()].find((key) => key.startsWith("originals/pages/"));
  assert.ok(webpKey);
  assert.ok(originalKey);

  const checksum = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const unauthorizedVerification = await request(env, `/api/admin/comics/${comic.id}/verify`, {
    method: "POST",
    body: {},
  });
  assert.equal(unauthorizedVerification.status, 401);
  const verification = await request(env, `/api/admin/comics/${comic.id}/verify`, {
    method: "POST",
    token,
    body: {
      cover: { originalSha256: checksum(PNG), webpSha256: checksum(WEBP) },
      pages: ["trang1.png", "trang2.png"].map((originalName) => ({
        chapterId: chapter.id,
        originalName,
        originalSha256: checksum(PNG),
        webpSha256: checksum(WEBP),
      })),
    },
  });
  assert.equal(verification.status, 200);
  const verificationResult = await verification.json();
  assert.equal(verificationResult.ok, true);
  assert.equal(verificationResult.verifiedPages, 2);
  assert.deepEqual(verificationResult.issues, []);

  const served = await worker.fetch(new Request(API + "/media/" + webpKey), env);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("Content-Type"), "image/webp");
  const hiddenOriginal = await worker.fetch(new Request(API + "/media/" + originalKey), env);
  assert.equal(hiddenOriginal.status, 404);

  const reordered = await request(env, `/api/comics/${comic.id}/chapters/${chapter.id}/pages/${pages[0].id}`, {
    method: "PATCH", token, body: { order: 1 },
  });
  assert.equal(reordered.status, 200);
  assert.deepEqual((await reordered.json()).map((page) => page.id), [pages[1].id, pages[0].id]);

  const publicChapter = await request(env, `/api/comics/${comic.id}/chapters/${chapter.id}`);
  assert.equal(publicChapter.status, 200);
  assert.equal((await publicChapter.json()).pages.length, 2);

  const deletion = await request(env, `/api/comics/${comic.id}/chapters/${chapter.id}/pages/${pages[0].id}`, {
    method: "DELETE", token,
  });
  assert.equal(deletion.status, 204);
  const remaining = await request(env, `/api/comics/${comic.id}/chapters/${chapter.id}`);
  assert.equal((await remaining.json()).pages.length, 1);
});

test("uploads reject missing or invalid WebP derivatives without leaving original objects", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());
  const { env, objects } = fixture;
  const token = await login(env);
  const comic = await createComic(env, token);
  const chapterResponse = await request(env, `/api/comics/${comic.id}/chapters`, {
    method: "POST", token, body: { title: "Chương 1" },
  });
  const chapter = await chapterResponse.json();

  const missing = new FormData();
  missing.append("images", new File([PNG], "page.png", { type: "image/png" }));
  const missingResponse = await request(env, `/api/comics/${comic.id}/chapters/${chapter.id}/pages`, {
    method: "POST", token, body: missing,
  });
  assert.equal(missingResponse.status, 400);
  assert.equal(objects.size, 0);

  const invalid = new FormData();
  invalid.append("images", new File([PNG], "page.png", { type: "image/png" }));
  invalid.append("imagesWebp", new File(["not-webp"], "page.webp", { type: "image/webp" }));
  const invalidResponse = await request(env, `/api/comics/${comic.id}/chapters/${chapter.id}/pages`, {
    method: "POST", token, body: invalid,
  });
  assert.equal(invalidResponse.status, 415);
  assert.equal(objects.size, 0);
});


test("novel chapters save sanitized rich text and remain readable publicly", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());
  const { env, database } = fixture;
  const token = await login(env);
  const create = await request(env, "/api/comics", {
    method: "POST",
    token,
    body: { title: "Tiểu thuyết thử nghiệm", description: "Giới thiệu", status: "published", type: "novel" },
  });
  assert.equal(create.status, 201);
  const comic = await create.json();
  assert.equal(comic.type, "novel");

  const chapterResponse = await request(env, `/api/comics/${comic.id}/chapters`, {
    method: "POST",
    token,
    body: {
      title: "Chương 1",
      description: "Mở đầu",
      contentHtml: '<h2>Khởi đầu</h2><p><strong>Xin chào</strong> <em>thế giới</em> <font color="#ff0000">màu đỏ</font> <span style="background-color: rgb(20, 30, 40); color: #ffffff">được tô nền</span>.</p><blockquote onclick="alert(1)">Một trích dẫn</blockquote><script>alert(2)</script><img src=x onerror=alert(3)>',
    },
  });
  assert.equal(chapterResponse.status, 201);
  const chapter = await chapterResponse.json();
  assert.match(chapter.contentHtml, /<h2>Khởi đầu<\/h2>/);
  assert.match(chapter.contentHtml, /<strong>Xin chào<\/strong>/);
  assert.match(chapter.contentHtml, /<em>thế giới<\/em>/);
  assert.match(chapter.contentHtml, /<font color="#ff0000">màu đỏ<\/font>/);
  assert.match(chapter.contentHtml, /background-color:rgb\(20, 30, 40\)/);
  assert.match(chapter.contentHtml, /color:#ffffff/);
  assert.match(chapter.contentHtml, /<blockquote> Một trích dẫn|<blockquote>Một trích dẫn/);
  assert.doesNotMatch(chapter.contentHtml, /script|onclick|onerror|<img/i);

  const publicComic = await request(env, "/api/comics");
  const publicRecord = (await publicComic.json())[0];
  assert.equal(publicRecord.type, "novel");
  const publicChapter = await request(env, `/api/comics/${comic.id}/chapters/${chapter.id}`);
  assert.equal((await publicChapter.json()).contentHtml, chapter.contentHtml);

  const update = await request(env, `/api/comics/${comic.id}`, {
    method: "PATCH",
    token,
    body: { title: comic.title, description: comic.description, status: "published", type: "comic" },
  });
  assert.equal(update.status, 200);
  assert.equal((await update.json()).type, "comic");
  assert.equal(database.prepare("SELECT type FROM comics WHERE id = ?").get(comic.id).type, "comic");
});


test("readers can comment on published chapters and admins can moderate comments", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());
  const { env, database } = fixture;
  const token = await login(env);
  const comic = await createComic(env, token, "published");
  const chapterResponse = await request(env, `/api/comics/${comic.id}/chapters`, {
    method: "POST", token, body: { title: "Chương thảo luận" },
  });
  const chapter = await chapterResponse.json();
  const path = `/api/comics/${comic.id}/chapters/${chapter.id}/comments`;

  const unauthorizedDelete = await request(env, "/api/admin/comments/not-real", { method: "DELETE" });
  assert.equal(unauthorizedDelete.status, 401);
  const invalid = await request(env, path, { method: "POST", body: { displayName: "   ", content: "Nội dung" } });
  assert.equal(invalid.status, 400);
  const tooLong = await request(env, path, { method: "POST", body: { displayName: "Độc giả", content: "x".repeat(1001) } });
  assert.equal(tooLong.status, 400);

  const created = await request(env, path, { method: "POST", body: { displayName: "Độc giả", content: "Chương này rất cuốn!" } });
  assert.equal(created.status, 201);
  const comment = await created.json();
  assert.equal(comment.displayName, "Độc giả");
  assert.equal(comment.content, "Chương này rất cuốn!");

  const replyResponse = await request(env, path, {
    method: "POST", body: { displayName: "Người phản biện", content: "Mình có góc nhìn khác.", parentId: comment.id },
  });
  assert.equal(replyResponse.status, 201);
  const reply = await replyResponse.json();
  assert.equal(reply.parentId, comment.id);

  const listed = await request(env, path);
  assert.equal(listed.status, 200);
  const payload = await listed.json();
  assert.equal(payload.comments.length, 2);
  assert.equal(payload.comments[0].id, comment.id);
  assert.equal(payload.comments[1].parentId, comment.id);
  assert.equal(payload.canModerate, false);
  const adminListed = await request(env, path, { token });
  assert.equal((await adminListed.json()).canModerate, true);

  const spoofedAuthor = await request(env, path, {
    method: "POST", body: { displayName: "Tác giả Bánh", content: "Giả danh quản trị viên." },
  });
  assert.equal(spoofedAuthor.status, 400);

  const authorPostResponse = await request(env, path, {
    method: "POST", token, body: { content: "Tác giả tham gia thảo luận." },
  });
  assert.equal(authorPostResponse.status, 201);
  const authorPost = await authorPostResponse.json();
  assert.equal(authorPost.displayName, "Tác giả Bánh");

  const authorReplyResponse = await request(env, path, {
    method: "POST", token, body: { content: "Tác giả phản hồi độc giả.", parentId: comment.id },
  });
  assert.equal(authorReplyResponse.status, 201);
  const authorReply = await authorReplyResponse.json();
  assert.equal(authorReply.displayName, "Tác giả Bánh");
  assert.equal(authorReply.parentId, comment.id);

  const recentAdmin = await request(env, "/api/comments/recent", { token });
  const recentAdminPayload = await recentAdmin.json();
  assert.equal(recentAdminPayload.canModerate, true);
  assert.ok(recentAdminPayload.comments.some((item) => item.id === authorPost.id));
  const recentPublic = await request(env, "/api/comments/recent");
  assert.equal((await recentPublic.json()).canModerate, false);

  const deleted = await request(env, `/api/admin/comments/${comment.id}`, { method: "DELETE", token });
  assert.equal(deleted.status, 204);
  const remaining = await (await request(env, path)).json();
  assert.equal(remaining.comments.length, 1);
  assert.equal(remaining.comments[0].id, authorPost.id);
  assert.ok(remaining.comments.every((item) => item.id !== comment.id && item.parentId !== comment.id));
  assert.equal(database.prepare("SELECT COUNT(*) AS count FROM chapter_comments").get().count, 1);
});

test("chapter comments are rate limited and unavailable on draft comics", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());
  const { env } = fixture;
  const token = await login(env);
  const published = await createComic(env, token, "published");
  const chapterResponse = await request(env, `/api/comics/${published.id}/chapters`, {
    method: "POST", token, body: { title: "Chương 1" },
  });
  const chapter = await chapterResponse.json();
  const path = `/api/comics/${published.id}/chapters/${chapter.id}/comments`;
  for (let index = 0; index < 5; index += 1) {
    const response = await request(env, path, { method: "POST", body: { displayName: "Bạn đọc", content: `Bình luận ${index}` } });
    assert.equal(response.status, 201);
  }
  const limited = await request(env, path, { method: "POST", body: { displayName: "Bạn đọc", content: "Bình luận thứ sáu" } });
  assert.equal(limited.status, 429);

  const draft = await createComic(env, token, "draft");
  const draftChapterResponse = await request(env, `/api/comics/${draft.id}/chapters`, {
    method: "POST", token, body: { title: "Chương nháp" },
  });
  const draftChapter = await draftChapterResponse.json();
  const hidden = await request(env, `/api/comics/${draft.id}/chapters/${draftChapter.id}/comments`);
  assert.equal(hidden.status, 404);
});


test("homepage recent comments include published comic and chapter names and hide drafts", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());
  const { env } = fixture;
  const token = await login(env);
  const published = await createComic(env, token, "published");
  const chapterResponse = await request(env, `/api/comics/${published.id}/chapters`, {
    method: "POST", token, body: { title: "Chương mở đầu" },
  });
  const chapter = await chapterResponse.json();
  await request(env, `/api/comics/${published.id}/chapters/${chapter.id}/comments`, {
    method: "POST", body: { displayName: "Bạn đọc", content: "Một bình luận công khai" },
  });
  const draft = await createComic(env, token, "draft");
  const draftChapterResponse = await request(env, `/api/comics/${draft.id}/chapters`, {
    method: "POST", token, body: { title: "Chương bản nháp" },
  });
  const draftChapter = await draftChapterResponse.json();
  const recent = await request(env, "/api/comments/recent");
  assert.equal(recent.status, 200);
  const payload = await recent.json();
  assert.equal(payload.comments.length, 1);
  assert.equal(payload.comments[0].comicId, published.id);
  assert.equal(payload.comments[0].comicTitle, published.title);
  assert.equal(payload.comments[0].chapterId, chapter.id);
  assert.equal(payload.comments[0].chapterTitle, "Chương mở đầu");
  assert.equal(payload.comments[0].content, "Một bình luận công khai");
  assert.notEqual(payload.comments[0].chapterId, draftChapter.id);
});



test("admins can reorder homepage comics persistently while public catalog hides drafts", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());
  const { env, database } = fixture;
  const token = await login(env);
  const first = await createComic(env, token, "published");
  const draft = await createComic(env, token, "draft");
  const third = await createComic(env, token, "published");

  const unauthorized = await request(env, "/api/admin/comics/order", {
    method: "PATCH", body: { comicIds: [third.id, draft.id, first.id] },
  });
  assert.equal(unauthorized.status, 401);

  const duplicate = await request(env, "/api/admin/comics/order", {
    method: "PATCH", token, body: { comicIds: [third.id, draft.id, first.id, first.id] },
  });
  assert.equal(duplicate.status, 400);

  const incomplete = await request(env, "/api/admin/comics/order", {
    method: "PATCH", token, body: { comicIds: [third.id, first.id] },
  });
  assert.equal(incomplete.status, 400);

  const reordered = await request(env, "/api/admin/comics/order", {
    method: "PATCH", token, body: { comicIds: [third.id, draft.id, first.id] },
  });
  assert.equal(reordered.status, 200);
  assert.deepEqual((await reordered.json()).comicIds, [third.id, draft.id, first.id]);

  const publicCatalog = await (await request(env, "/api/comics")).json();
  assert.deepEqual(publicCatalog.map((comic) => comic.id), [third.id, first.id]);

  const adminCatalog = await (await request(env, "/api/comics", { token })).json();
  assert.deepEqual(adminCatalog.map((comic) => comic.id), [third.id, draft.id, first.id]);
  assert.deepEqual(
    database.prepare("SELECT id FROM comics ORDER BY display_order ASC").all().map((row) => row.id),
    [third.id, draft.id, first.id],
  );

  const appended = await createComic(env, token, "published");
  const afterCreate = await (await request(env, "/api/comics", { token })).json();
  assert.deepEqual(afterCreate.map((comic) => comic.id), [third.id, draft.id, first.id, appended.id]);
});

test("admins can pin one root comment per chapter and pinned comments appear first", async (t) => {
  const fixture = createEnvironment();
  t.after(() => fixture.close());
  const { env, database } = fixture;
  const token = await login(env);
  const comic = await createComic(env, token, "published");
  const chapterResponse = await request(env, `/api/comics/${comic.id}/chapters`, {
    method: "POST", token, body: { title: "Chương ghim bình luận" },
  });
  const chapter = await chapterResponse.json();
  const path = `/api/comics/${comic.id}/chapters/${chapter.id}/comments`;

  const firstResponse = await request(env, path, {
    method: "POST", body: { displayName: "Độc giả A", content: "Bình luận đầu tiên" },
  });
  const first = await firstResponse.json();
  const replyResponse = await request(env, path, {
    method: "POST", body: { displayName: "Độc giả B", content: "Trả lời", parentId: first.id },
  });
  const reply = await replyResponse.json();
  const secondResponse = await request(env, path, {
    method: "POST", body: { displayName: "Độc giả C", content: "Bình luận thứ hai" },
  });
  const second = await secondResponse.json();

  const unauthorized = await request(env, `/api/admin/comments/${first.id}/pin`, {
    method: "PATCH", body: { isPinned: true },
  });
  assert.equal(unauthorized.status, 401);

  const pinnedFirst = await request(env, `/api/admin/comments/${first.id}/pin`, {
    method: "PATCH", token, body: { isPinned: true },
  });
  assert.equal(pinnedFirst.status, 200);
  assert.equal((await pinnedFirst.json()).isPinned, true);

  const pinReply = await request(env, `/api/admin/comments/${reply.id}/pin`, {
    method: "PATCH", token, body: { isPinned: true },
  });
  assert.equal(pinReply.status, 400);

  const pinnedSecond = await request(env, `/api/admin/comments/${second.id}/pin`, {
    method: "PATCH", token, body: { isPinned: true },
  });
  assert.equal(pinnedSecond.status, 200);
  assert.throws(
    () => database.prepare("UPDATE chapter_comments SET is_pinned = 1 WHERE id = ?").run(first.id),
    /UNIQUE constraint failed/,
  );

  const chapterList = await (await request(env, path)).json();
  assert.equal(chapterList.comments[0].id, second.id);
  assert.equal(chapterList.comments[0].isPinned, true);
  assert.equal(chapterList.comments.find((item) => item.id === first.id).isPinned, false);
  assert.equal(chapterList.comments.find((item) => item.id === reply.id).isPinned, false);

  const recent = await (await request(env, "/api/comments/recent")).json();
  assert.equal(recent.comments[0].id, second.id);
  assert.equal(recent.comments[0].isPinned, true);

  const unpinned = await request(env, `/api/admin/comments/${second.id}/pin`, {
    method: "PATCH", token, body: { isPinned: false },
  });
  assert.equal(unpinned.status, 200);
  assert.equal((await unpinned.json()).isPinned, false);
  const afterUnpin = await (await request(env, path)).json();
  assert.ok(afterUnpin.comments.every((item) => item.isPinned === false));
});
