import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { createMediaStorage } from './media.js';
import { createStore } from './store.js';

const rootDirectory = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataDirectory = path.resolve(process.env.DATA_DIRECTORY || path.join(rootDirectory, '.data'));
const azureAccountUrl = process.env.AZURE_STORAGE_ACCOUNT_URL;
const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;

if (process.env.NODE_ENV === 'production' && !azureAccountUrl && !connectionString) {
  throw new Error('Production requires AZURE_STORAGE_ACCOUNT_URL or AZURE_STORAGE_CONNECTION_STRING.');
}

const store = createStore({ dataDirectory, azureAccountUrl, connectionString });
const media = createMediaStorage({ dataDirectory, accountUrl: azureAccountUrl, connectionString });
const app = createApp({
  store,
  media,
  config: {
    adminEmail: process.env.ADMIN_EMAIL,
    adminPassword: process.env.ADMIN_PASSWORD,
    sessionSecret: process.env.SESSION_SECRET,
    dataDirectory,
    distributionDirectory: path.join(rootDirectory, 'dist'),
    production: process.env.NODE_ENV === 'production',
  },
});

async function seedInitialComic() {
  if (await store.getSetting('initial-comic-seeded')) return;
  if ((await store.listComics(true)).length === 0) {
    const now = new Date().toISOString();
    const pages = Array.from({ length: 32 }, (_, index) => {
      const number = index + 1;
      return {
        id: `mnb-c1-page-${number}`,
        chapterId: 'mnb-chapter-1',
        url: `/legacy/MNB_c1_t${number}.png`,
        storageKey: null,
        originalName: `MNB_c1_t${number}.png`,
        order: index,
      };
    });
    const comic = {
      id: 'luan-gioi-mat-na-bac',
      title: 'Luân Giới: Mặt Nạ Bạc',
      description: [
        'Hắn giết người với tốc độ nhanh như cắt, mạnh mẽ và quyết đoán như đại bàng, lẩn trốn và ẩn thân còn hơn cả sói.',
        'Hắn lạnh lùng và tàn độc với lũ quan ăn trên ngồi trốc, khinh miệt những kẻ dùng tiền bạc để chà đạp mạng sống, nhưng lại chưa bao giờ lạm sát người vô tội.',
        'Mỗi lần xuất hiện, hắn đều mang chiếc mặt nạ cười trắng toát che kín gương mặt, chỉ để lộ mái tóc bạc nổi bật giữa màn đêm.',
        'Người đầu tiên gọi hắn là "Mặt Nạ Bạc" chính là thám tử lừng danh Nguyễn Minh Khang. Từ đó, cái tên ấy trở thành nỗi ám ảnh của cả Đông Thành.',
        'Ít ai ngờ rằng, dưới chiếc mặt nạ ấy... lại chỉ là một học sinh bình thường.',
        '— Trích Nhật Báo Đại Nam, số 25, phát hành ngày 29 tháng 5 năm Luân Lịch 880.',
      ].join('\n\n'),
      status: 'published',
      coverUrl: '/legacy/cover.png',
      coverStorageKey: null,
      createdAt: now,
      updatedAt: now,
    };
    const chapter = {
      id: 'mnb-chapter-1',
      comicId: comic.id,
      title: 'Chương 1',
      description: 'Khởi đầu của Luân Giới',
      order: 0,
      createdAt: now,
      updatedAt: now,
    };
    await store.saveComic(comic);
    await store.saveChapter(chapter);
    for (const page of pages) await store.savePage(page);
  }
  await store.setSetting('initial-comic-seeded', 'true');
}

await store.initialize();
await media.initialize();
await seedInitialComic();

const server = app.listen(Number(process.env.PORT || 3000), () => {
  console.log(`Webtoon Studio API listening on port ${process.env.PORT || 3000}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      store.close();
      process.exit(0);
    });
  });
}
