export type ComicType = 'comic' | 'novel';

export interface ComicPage {
  id: string;
  chapterId: string;
  url: string;
  storageKey: string | null;
  originalName: string;
  order: number;
}

export interface ComicChapter {
  id: string;
  comicId: string;
  title: string;
  description: string;
  contentHtml: string;
  order: number;
  createdAt: string;
  updatedAt: string;
  pages: ComicPage[];
}

export interface Comic {
  id: string;
  type: ComicType;
  title: string;
  description: string;
  status: 'published' | 'draft';
  coverUrl: string;
  coverStorageKey: string | null;
  createdAt: string;
  updatedAt: string;
  chapters: ComicChapter[];
}

export interface ChapterComment {
  id: string;
  displayName: string;
  content: string;
  createdAt: string;
}
