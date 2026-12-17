import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { createMediaStorage } from '../server/media.js';
import { createStore } from '../server/store.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/Vn8AAAAASUVORK5CYII=',
  'base64',
);
const config = {
  adminEmail: 'owner@example.test',
  adminPassword: 'a-long-test-password-123',
  sessionSecret: 'test-secret-with-more-than-thirty-two-characters',
  production: false,
};

async function startApplication(t) {
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'webtoon-studio-'));
  const store = createStore({ dataDirectory });
  const media = createMediaStorage({ dataDirectory });
  await store.initialize();
  await media.initialize();

  const app = createApp({
    store,
    media,
    config: {
      ...config,
      dataDirectory,
      distributionDirectory: path.resolve('dist'),
    },
  });
  const server = app.listen(0);
  await once(server, 'listening');
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;

  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    store.close();
    await rm(dataDirectory, { recursive: true, force: true });
  });

  return { origin };
}

async function login(origin) {
  const response = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({
      email: config.adminEmail,
      password: config.adminPassword,
    }),
  });
  assert.equal(response.status, 200);
  return response.headers.get('set-cookie').split(';')[0];
}

test('public catalog hides drafts and admin actions require a session', async (t) => {
  const { origin } = await startApplication(t);
  const publicResponse = await fetch(`${origin}/api/comics`);
  assert.equal(publicResponse.status, 200);
  assert.deepEqual(await publicResponse.json(), []);

  const unauthorized = await fetch(`${origin}/api/comics`, { method: 'POST' });
  assert.equal(unauthorized.status, 401);

  const badOrigin = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://attacker.example' },
    body: JSON.stringify({
      email: config.adminEmail,
      password: config.adminPassword,
    }),
  });
  assert.equal(badOrigin.status, 403);

  const cookie = await login(origin);
  const created = await fetch(`${origin}/api/comics`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin,
      cookie,
    },
    body: JSON.stringify({ title: 'Bản nháp', description: 'Chưa xuất bản', status: 'draft' }),
  });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).status, 'draft');

  const stillPublic = await fetch(`${origin}/api/comics`);
  assert.deepEqual(await stillPublic.json(), []);
  const adminCatalog = await fetch(`${origin}/api/comics`, { headers: { cookie } });
  assert.equal((await adminCatalog.json()).length, 1);
});

test('admin can create chapters, upload images, reorder and delete pages', async (t) => {
  const { origin } = await startApplication(t);
  const cookie = await login(origin);
  const headers = { 'content-type': 'application/json', origin, cookie };
  const comicResponse = await fetch(`${origin}/api/comics`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ title: 'Luân Giới', description: 'Giới thiệu', status: 'published' }),
  });
  const comic = await comicResponse.json();
  const chapterResponse = await fetch(`${origin}/api/comics/${comic.id}/chapters`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ title: 'Chương mới', description: 'Mở đầu' }),
  });
  const chapter = await chapterResponse.json();

  const coverForm = new FormData();
  coverForm.append('cover', new Blob([PNG], { type: 'image/png' }), 'cover.png');
  const coverResponse = await fetch(`${origin}/api/comics/${comic.id}/cover`, {
    method: 'POST',
    headers: { origin, cookie },
    body: coverForm,
  });
  assert.equal(coverResponse.status, 200);
  assert.match((await coverResponse.json()).coverUrl, /^\/uploads\//);

  const form = new FormData();
  form.append('images', new Blob([PNG], { type: 'image/png' }), 'trang1.png');
  form.append('images', new Blob([PNG], { type: 'image/png' }), 'trang2.png');
  const uploadResponse = await fetch(
    `${origin}/api/comics/${comic.id}/chapters/${chapter.id}/pages`,
    { method: 'POST', headers: { origin, cookie }, body: form },
  );
  assert.equal(uploadResponse.status, 201);
  const pages = await uploadResponse.json();
  assert.equal(pages.length, 2);
  assert.deepEqual(pages.map((page) => page.order), [0, 1]);

  const reorderResponse = await fetch(
    `${origin}/api/comics/${comic.id}/chapters/${chapter.id}/pages/${pages[0].id}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ order: 1 }),
    },
  );
  assert.equal(reorderResponse.status, 200);
  assert.deepEqual((await reorderResponse.json()).map((page) => page.id), [
    pages[1].id,
    pages[0].id,
  ]);

  const deleteResponse = await fetch(
    `${origin}/api/comics/${comic.id}/chapters/${chapter.id}/pages/${pages[0].id}`,
    { method: 'DELETE', headers: { origin, cookie } },
  );
  assert.equal(deleteResponse.status, 204);
  const publicComic = await fetch(`${origin}/api/comics/${comic.id}`);
  const catalogComic = await publicComic.json();
  const detail = await fetch(
    `${origin}/api/comics/${comic.id}/chapters/${chapter.id}`,
  );
  assert.equal((await detail.json()).pages.length, 1);
  assert.equal(catalogComic.chapters[0].pages.length, 1);

  const editChapter = await fetch(
    `${origin}/api/comics/${comic.id}/chapters/${chapter.id}`,
    {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ title: 'Chương đã sửa', description: 'Cập nhật' }),
    },
  );
  assert.equal((await editChapter.json()).title, 'Chương đã sửa');

  const deleteChapter = await fetch(
    `${origin}/api/comics/${comic.id}/chapters/${chapter.id}`,
    { method: 'DELETE', headers: { origin, cookie } },
  );
  assert.equal(deleteChapter.status, 204);
  const deleteComic = await fetch(`${origin}/api/comics/${comic.id}`, {
    method: 'DELETE',
    headers: { origin, cookie },
  });
  assert.equal(deleteComic.status, 204);
  assert.deepEqual(await (await fetch(`${origin}/api/comics`)).json(), []);
});
