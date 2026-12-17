import { createReadStream, mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { BlobServiceClient } from '@azure/storage-blob';
import { DefaultAzureCredential } from '@azure/identity';

function safeExtension(contentType) {
  return {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
  }[contentType];
}

export function createMediaStorage({ dataDirectory, accountUrl, connectionString }) {
  if (accountUrl || connectionString) {
    const service = connectionString
      ? BlobServiceClient.fromConnectionString(connectionString)
      : new BlobServiceClient(accountUrl, new DefaultAzureCredential());
    const container = service.getContainerClient('comic-media');

    return {
      kind: 'Azure Blob Storage',
      async initialize() {
        await container.createIfNotExists({ access: 'blob' });
      },
      async uploadFile(file) {
        const key = `${randomUUID()}${safeExtension(file.mimetype)}`;
        const blob = container.getBlockBlobClient(key);
        await blob.uploadFile(file.path, {
          blobHTTPHeaders: { blobContentType: file.mimetype },
        });
        return { key, url: blob.url };
      },
      async uploadPath(sourcePath, contentType) {
        const key = `${randomUUID()}${safeExtension(contentType)}`;
        const blob = container.getBlockBlobClient(key);
        await blob.uploadFile(sourcePath, {
          blobHTTPHeaders: { blobContentType: contentType },
        });
        return { key, url: blob.url };
      },
      async delete(key) {
        await container.deleteBlob(key, { deleteSnapshots: 'include' });
      },
    };
  }

  const uploadDirectory = path.join(dataDirectory, 'uploads');
  mkdirSync(uploadDirectory, { recursive: true });

  return {
    kind: 'Local file storage',
    async initialize() {},
    async uploadFile(file) {
      const key = `${randomUUID()}${safeExtension(file.mimetype)}`;
      const destination = path.join(uploadDirectory, key);
      const { copyFile } = await import('node:fs/promises');
      await copyFile(file.path, destination);
      return { key, url: `/uploads/${key}` };
    },
    async uploadPath(sourcePath, contentType) {
      const key = `${randomUUID()}${safeExtension(contentType)}`;
      const destination = path.join(uploadDirectory, key);
      const { copyFile } = await import('node:fs/promises');
      await copyFile(sourcePath, destination);
      return { key, url: `/uploads/${key}` };
    },
    async delete(key) {
      const { unlink } = await import('node:fs/promises');
      try {
        await unlink(path.join(uploadDirectory, path.basename(key)));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    },
  };
}

export function contentTypeForFile(filename) {
  const extension = path.extname(filename).toLowerCase();
  return {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
  }[extension];
}

export function isSupportedImage(buffer) {
  if (buffer.length < 12) return false;
  const png = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  const gif = buffer.toString('ascii', 0, 3) === 'GIF';
  const webp =
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP';
  return png || jpeg || gif || webp;
}

export function localLegacyDirectory() {
  return path.resolve('Chương 1');
}

export function legacyCoverPath() {
  return path.resolve('Bìa Chính thức.png');
}

export function legacyStream(filename) {
  if (filename === 'cover.png') return createReadStream(legacyCoverPath());
  if (!/^MNB_c1_t([1-9]|[12]\d|3[0-2])\.png$/.test(filename)) return null;
  return createReadStream(path.join(localLegacyDirectory(), filename));
}
