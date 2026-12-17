import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DefaultAzureCredential } from '@azure/identity';
import { TableClient } from '@azure/data-tables';

function isNotFound(error) {
  return error.statusCode === 404 || error.code === 'ResourceNotFound';
}

function createLocalStore(directory) {
  mkdirSync(directory, { recursive: true });
  const database = new DatabaseSync(path.join(directory, 'studio.sqlite'));
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS comics (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL,
      cover_url TEXT NOT NULL,
      cover_storage_key TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chapters (
      id TEXT PRIMARY KEY,
      comic_id TEXT NOT NULL REFERENCES comics(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      sort_order INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY,
      chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      storage_key TEXT,
      original_name TEXT NOT NULL,
      sort_order INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const comicFromRow = (row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    coverUrl: row.cover_url,
    coverStorageKey: row.cover_storage_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
  const chapterFromRow = (row) => ({
    id: row.id,
    comicId: row.comic_id,
    title: row.title,
    description: row.description,
    order: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
  const pageFromRow = (row) => ({
    id: row.id,
    chapterId: row.chapter_id,
    url: row.url,
    storageKey: row.storage_key,
    originalName: row.original_name,
    order: row.sort_order,
  });

  return {
    async initialize() {},
    async listComics(includeDrafts = false) {
      const rows = database
        .prepare(
          includeDrafts
            ? 'SELECT * FROM comics ORDER BY updated_at DESC'
            : "SELECT * FROM comics WHERE status = 'published' ORDER BY updated_at DESC",
        )
        .all();
      return rows.map(comicFromRow);
    },
    async getComic(id) {
      const row = database.prepare('SELECT * FROM comics WHERE id = ?').get(id);
      return row ? comicFromRow(row) : null;
    },
    async saveComic(comic) {
      database
        .prepare(
          `INSERT INTO comics (id, title, description, status, cover_url, cover_storage_key, created_at, updated_at)
           VALUES (@id, @title, @description, @status, @coverUrl, @coverStorageKey, @createdAt, @updatedAt)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title, description = excluded.description,
             status = excluded.status, cover_url = excluded.cover_url,
             cover_storage_key = excluded.cover_storage_key, updated_at = excluded.updated_at`,
        )
        .run(comic);
      return comic;
    },
    async deleteComic(id) {
      database.prepare('DELETE FROM comics WHERE id = ?').run(id);
    },
    async listChapters(comicId) {
      return database
        .prepare('SELECT * FROM chapters WHERE comic_id = ? ORDER BY sort_order, created_at')
        .all(comicId)
        .map(chapterFromRow);
    },
    async getChapter(comicId, id) {
      const row = database
        .prepare('SELECT * FROM chapters WHERE comic_id = ? AND id = ?')
        .get(comicId, id);
      return row ? chapterFromRow(row) : null;
    },
    async saveChapter(chapter) {
      database
        .prepare(
          `INSERT INTO chapters (id, comic_id, title, description, sort_order, created_at, updated_at)
           VALUES (@id, @comicId, @title, @description, @order, @createdAt, @updatedAt)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title, description = excluded.description,
             sort_order = excluded.sort_order, updated_at = excluded.updated_at`,
        )
        .run(chapter);
      return chapter;
    },
    async deleteChapter(chapter) {
      database.prepare('DELETE FROM chapters WHERE id = ?').run(chapter.id);
    },
    async listPages(chapterId) {
      return database
        .prepare('SELECT * FROM pages WHERE chapter_id = ? ORDER BY sort_order, id')
        .all(chapterId)
        .map(pageFromRow);
    },
    async getPage(chapterId, id) {
      const row = database
        .prepare('SELECT * FROM pages WHERE chapter_id = ? AND id = ?')
        .get(chapterId, id);
      return row ? pageFromRow(row) : null;
    },
    async savePage(page) {
      database
        .prepare(
          `INSERT INTO pages (id, chapter_id, url, storage_key, original_name, sort_order)
           VALUES (@id, @chapterId, @url, @storageKey, @originalName, @order)
           ON CONFLICT(id) DO UPDATE SET
             url = excluded.url, storage_key = excluded.storage_key,
             original_name = excluded.original_name, sort_order = excluded.sort_order`,
        )
        .run(page);
      return page;
    },
    async deletePage(page) {
      database.prepare('DELETE FROM pages WHERE id = ?').run(page.id);
    },
    async getSetting(key) {
      return database.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
    },
    async setSetting(key, value) {
      database
        .prepare(
          'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        )
        .run(key, value);
    },
    close() {
      database.close();
    },
  };
}

function createAzureStore(accountUrl, connectionString, credential) {
  const endpoint = accountUrl ? new URL(accountUrl) : null;
  const accountName = endpoint?.hostname.split('.')[0];
  const tableEndpoint = accountName ? `https://${accountName}.table.core.windows.net` : null;
  const makeTable = (name) =>
    connectionString
      ? TableClient.fromConnectionString(connectionString, name)
      : new TableClient(tableEndpoint, name, credential);
  const comics = makeTable('Comics');
  const chapters = makeTable('Chapters');
  const pages = makeTable('Pages');
  const settings = makeTable('Settings');

  const get = async (table, partitionKey, rowKey) => {
    try {
      const entity = await table.getEntity(partitionKey, rowKey);
      return JSON.parse(entity.dataJson);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  };
  const list = async (table, partitionKey, partitionValue) => {
    const records = [];
    const filter = `PartitionKey eq '${partitionValue.replaceAll("'", "''")}'`;
    for await (const entity of table.listEntities({ queryOptions: { filter } })) {
      records.push(JSON.parse(entity.dataJson));
    }
    return records;
  };
  const save = async (table, partitionKey, rowKey, value) => {
    await table.upsertEntity({
      partitionKey,
      rowKey,
      dataJson: JSON.stringify(value),
    });
    return value;
  };
  const remove = async (table, partitionKey, rowKey) => {
    try {
      await table.deleteEntity(partitionKey, rowKey);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  };
  const ensureTable = async (table) => {
    try {
      await table.createTable();
    } catch (error) {
      if (error.statusCode !== 409 && error.code !== 'TableAlreadyExists') throw error;
    }
  };

  return {
    async initialize() {
      await Promise.all([comics, chapters, pages, settings].map(ensureTable));
    },
    async listComics(includeDrafts = false) {
      const records = await list(comics, 'all', 'all');
      return records
        .filter((comic) => includeDrafts || comic.status === 'published')
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    getComic(id) {
      return get(comics, 'all', id);
    },
    saveComic(comic) {
      return save(comics, 'all', comic.id, comic);
    },
    deleteComic(id) {
      return remove(comics, 'all', id);
    },
    async listChapters(comicId) {
      return (await list(chapters, comicId, comicId)).sort(
        (a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt),
      );
    },
    getChapter(comicId, id) {
      return get(chapters, comicId, id);
    },
    saveChapter(chapter) {
      return save(chapters, chapter.comicId, chapter.id, chapter);
    },
    deleteChapter(chapter) {
      return remove(chapters, chapter.comicId, chapter.id);
    },
    async listPages(chapterId) {
      return (await list(pages, chapterId, chapterId)).sort(
        (a, b) => a.order - b.order || a.id.localeCompare(b.id),
      );
    },
    getPage(chapterId, id) {
      return get(pages, chapterId, id);
    },
    savePage(page) {
      return save(pages, page.chapterId, page.id, page);
    },
    deletePage(page) {
      return remove(pages, page.chapterId, page.id);
    },
    async deleteChapterAndPages(chapterId) {
      const items = await this.listPages(chapterId);
      await Promise.all(items.map((page) => this.deletePage(page)));
    },
    async deleteComicAndChildren(comicId) {
      const items = await this.listChapters(comicId);
      for (const chapter of items) {
        await this.deleteChapterAndPages(chapter.id);
        await this.deleteChapter(chapter);
      }
      await this.deleteComic(comicId);
    },
    async getSetting(key) {
      const entity = await get(settings, 'settings', key);
      return entity?.value ?? null;
    },
    setSetting(key, value) {
      return save(settings, 'settings', key, { value });
    },
    close() {},
  };
}

export function createStore({ dataDirectory, azureAccountUrl, connectionString }) {
  if (!azureAccountUrl && !connectionString) return createLocalStore(dataDirectory);
  return createAzureStore(
    azureAccountUrl,
    connectionString,
    connectionString ? undefined : new DefaultAzureCredential(),
  );
}
