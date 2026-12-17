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
  order: number;
  createdAt: string;
  updatedAt: string;
  pages: ComicPage[];
}

export interface Comic {
  id: string;
  title: string;
  description: string;
  status: 'published' | 'draft';
  coverUrl: string;
  coverStorageKey: string | null;
  createdAt: string;
  updatedAt: string;
  chapters: ComicChapter[];
}
