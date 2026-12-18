import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from './api';
import Studio from './Studio';
import ChapterComments from './ChapterComments';
import RecentComments from './RecentComments';
import type { Comic, ComicPage } from './types';

const pageFiles = import.meta.glob('/Chương 1/MNB_c1_t*.png', {
  eager: true,
  import: 'default',
  query: '?url',
}) as Record<string, string>;

const localPages: ComicPage[] = Object.entries(pageFiles)
  .map(([path, url]) => {
    const number = Number(path.match(/_t(\d+)\.png$/)?.[1]);
    return {
      id: `local-page-${number}`,
      chapterId: 'local-chapter-1',
      url,
      storageKey: null,
      originalName: `MNB_c1_t${number}.png`,
      order: number - 1,
    };
  })
  .filter((page) => page.order >= 0)
  .sort((a, b) => a.order - b.order);

const cover = new URL('../Bìa Chính thức.png', import.meta.url).href;
const excerpt = [
  'Hắn giết người với tốc độ nhanh như cắt, mạnh mẽ và quyết đoán như đại bàng, lẩn trốn và ẩn thân còn hơn cả sói.',
  'Hắn lạnh lùng và tàn độc với lũ quan ăn trên ngồi trốc, khinh miệt những kẻ dùng tiền bạc để chà đạp mạng sống, nhưng lại chưa bao giờ lạm sát người vô tội.',
  'Mỗi lần xuất hiện, hắn đều mang chiếc mặt nạ cười trắng toát che kín gương mặt, chỉ để lộ mái tóc bạc nổi bật giữa màn đêm.',
  'Người đầu tiên gọi hắn là "Mặt Nạ Bạc" chính là thám tử lừng danh Nguyễn Minh Khang. Từ đó, cái tên ấy trở thành nỗi ám ảnh của cả Đông Thành.',
  'Ít ai ngờ rằng, dưới chiếc mặt nạ ấy... lại chỉ là một học sinh bình thường.',
  '— Trích Nhật Báo Đại Nam, số 25, phát hành ngày 29 tháng 5 năm Luân Lịch 880.',
].join('\n\n');

const fallbackComic: Comic = {
  id: 'local-luan-gioi',
  type: 'comic',
  title: 'Luân Giới: Mặt Nạ Bạc',
  description: excerpt,
  status: 'published',
  coverUrl: cover,
  coverStorageKey: null,
  createdAt: '',
  updatedAt: '',
  chapters: [
    {
      id: 'local-chapter-1',
      comicId: 'local-luan-gioi',
      title: 'Chương 1',
      description: 'Khởi đầu của Luân Giới',
      order: 0,
      createdAt: '',
      updatedAt: '',
      contentHtml: '',
      pages: localPages,
    },
  ],
};

function ArrowIcon({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg
      aria-hidden="true"
      className={`arrow-icon arrow-icon--${direction}`}
      viewBox="0 0 20 20"
      fill="none"
    >
      <path d="M3.5 10h13M10 3.5 16.5 10 10 16.5" />
    </svg>
  );
}

function App() {
  const [isReading, setIsReading] = useState(false);
  const [isStudioOpen, setIsStudioOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);
  const [comics, setComics] = useState<Comic[]>([]);
  const [apiAvailable, setApiAvailable] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [selectedComicId, setSelectedComicId] = useState('');
  const [selectedChapterId, setSelectedChapterId] = useState('');
  const pageRefs = useRef<(HTMLImageElement | null)[]>([]);

  const availableComics = apiAvailable ? comics : [fallbackComic];
  const activeComic =
    availableComics.find((comic) => comic.id === selectedComicId) ??
    availableComics[0] ??
    null;
  const activeChapter =
    activeComic?.chapters.find((chapter) => chapter.id === selectedChapterId) ??
    activeComic?.chapters[0];
  const readerPages = activeChapter?.pages ?? [];

  useEffect(() => {
    let active = true;
    let backendConnected = false;
    apiRequest<{ status: string }>('/api/health')
      .then(() => {
        backendConnected = true;
        if (active) setApiAvailable(true);
        return apiRequest<Comic[]>('/api/comics');
      })
      .then((records) => {
        if (!active) return;
        setComics(records);
        setSelectedComicId(records[0]?.id ?? '');
        setSelectedChapterId(records[0]?.chapters[0]?.id ?? '');
      })
      .catch((reason: unknown) => {
        if (active && backendConnected) {
          setCatalogError(
            reason instanceof Error ? reason.message : 'Không thể tải thư viện truyện.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const openReader = useCallback(
    (chapterId?: string) => {
      if (chapterId) setSelectedChapterId(chapterId);
      setIsReading(true);
      setCurrentPage(0);
      window.scrollTo({ top: 0 });
    },
    [],
  );

  const returnToHome = useCallback(() => {
    setIsReading(false);
    setIsStudioOpen(false);
    window.scrollTo({ top: 0 });
  }, []);

  const goToPage = useCallback(
    (pageIndex: number) => {
      const boundedIndex = Math.max(0, Math.min(pageIndex, readerPages.length - 1));
      pageRefs.current[boundedIndex]?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
      setCurrentPage(boundedIndex);
    },
    [readerPages.length],
  );

  useEffect(() => {
    if (!isReading || readerPages.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visibleEntry = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        const index = Number(visibleEntry?.target.getAttribute('data-page-index'));
        if (Number.isInteger(index)) setCurrentPage(index);
      },
      { threshold: [0.2, 0.45, 0.7] },
    );

    pageRefs.current.forEach((page) => {
      if (page) observer.observe(page);
    });

    return () => observer.disconnect();
  }, [isReading, readerPages]);

  useEffect(() => {
    if (!isReading) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        goToPage(currentPage + 1);
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        goToPage(currentPage - 1);
      }
      if (event.key === 'Escape') returnToHome();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentPage, goToPage, isReading, returnToHome]);

  if (isStudioOpen) {
    return <Studio onClose={returnToHome} />;
  }

  if (isReading && activeComic) {
    return (
      <main className="reader">
        <header className="reader-bar">
          <button className="reader-back" onClick={returnToHome} type="button">
            <ArrowIcon direction="left" />
            <span>Trang truyện</span>
          </button>
          <div className="reader-title">
            <span>{activeComic.title.toLocaleUpperCase('vi')}</span>
            <strong>{activeChapter?.title ?? 'Chưa có chương'}</strong>
          </div>
          <div className="reader-counter">
            {activeComic.type === 'novel' ? 'Văn bản' : readerPages.length > 0 ? currentPage + 1 : 0}
            <span>{activeComic.type === 'novel' ? ' · Truyện chữ' : ` / ${readerPages.length} trang`}</span>
          </div>
        </header>

        <div className="reader-progress" aria-hidden="true">
          <span
            style={{
              width: `${readerPages.length ? ((currentPage + 1) / readerPages.length) * 100 : 0}%`,
            }}
          />
        </div>

        {activeComic.type === 'novel' ? (
          <article className="novel-reader" aria-label={activeChapter?.title ?? 'Nội dung chương'}>
            {activeChapter?.description && <p className="novel-chapter-description">{activeChapter.description}</p>}
            {activeChapter?.contentHtml ? (
              <div className="novel-content" dangerouslySetInnerHTML={{ __html: activeChapter.contentHtml }} />
            ) : (
              <p className="reader-empty">Chương này chưa có nội dung. Hãy mở Studio để biên tập.</p>
            )}
          </article>
        ) : (
          <section className="reader-pages" aria-label={`Các trang ${activeChapter?.title ?? ''}`}>
            {readerPages.map((page, index) => (
              <img
                alt={`${activeComic.title} — ${activeChapter?.title}, trang ${index + 1}`}
                className="reader-page"
                data-page-index={index}
                key={page.id}
                loading={index < 2 ? 'eager' : 'lazy'}
                ref={(element) => { pageRefs.current[index] = element; }}
                src={page.url}
              />
            ))}
            {readerPages.length === 0 && <p className="reader-empty">Chương này chưa có trang truyện.</p>}
          </section>
        )}

        {apiAvailable && activeChapter && activeComic.status === 'published' && (
          <ChapterComments comicId={activeComic.id} chapterId={activeChapter.id} enabled />
        )}

        {activeComic.type === 'novel' ? (
          <footer className="reader-footer novel-reader-footer">
            <button className="reader-page-button" disabled={!activeComic.chapters[activeComic.chapters.findIndex((chapter) => chapter.id === activeChapter?.id) - 1]} onClick={() => openReader(activeComic.chapters[activeComic.chapters.findIndex((chapter) => chapter.id === activeChapter?.id) - 1]?.id)} type="button">
              <ArrowIcon direction="left" /> Chương trước
            </button>
            <span>{activeComic.chapters.findIndex((chapter) => chapter.id === activeChapter?.id) + 1} / {activeComic.chapters.length}</span>
            <button className="reader-page-button" disabled={!activeComic.chapters[activeComic.chapters.findIndex((chapter) => chapter.id === activeChapter?.id) + 1]} onClick={() => openReader(activeComic.chapters[activeComic.chapters.findIndex((chapter) => chapter.id === activeChapter?.id) + 1]?.id)} type="button">
              Chương sau <ArrowIcon direction="right" />
            </button>
          </footer>
        ) : (
          <footer className="reader-footer">
            <button className="reader-page-button" disabled={currentPage === 0} onClick={() => goToPage(currentPage - 1)} type="button"><ArrowIcon direction="left" /> Trang trước</button>
            <span>Trang {readerPages.length ? currentPage + 1 : 0} / {readerPages.length}</span>
            <button className="reader-page-button" disabled={currentPage >= readerPages.length - 1} onClick={() => goToPage(currentPage + 1)} type="button">Trang sau <ArrowIcon direction="right" /></button>
          </footer>
        )}
        <p className="reader-hint">{activeComic.type === 'novel' ? 'Cuộn để đọc · Esc để quay lại' : 'Dùng phím ← → để chuyển trang · Esc để quay lại'}</p>
      </main>
    );
  }

  if (!activeComic) {
    return (
      <main>
        <nav className="topbar">
          <a className="wordmark" href="#trang-chu">
            <span className="wordmark-mark">輪</span>
            <span>WEBTOON STUDIO</span>
          </a>
          <button className="topbar-studio" onClick={() => setIsStudioOpen(true)} type="button">
            Studio <span>↗</span>
          </button>
        </nav>
        <section className="empty-catalog" id="trang-chu">
          <p className="eyebrow">THƯ VIỆN CỦA BẠN</p>
          <h1>Chưa có bộ truyện nào</h1>
          <p>Tạo bộ truyện đầu tiên trong Studio để bắt đầu xuất bản.</p>
          <button className="button button-primary" onClick={() => setIsStudioOpen(true)} type="button">
            Mở Studio <ArrowIcon direction="right" />
          </button>
        </section>
      </main>
    );
  }

  const descriptionParagraphs = activeComic.description.split('\n\n');
  const lastParagraph = descriptionParagraphs[descriptionParagraphs.length - 1];
  const citation = lastParagraph?.startsWith('— Trích')
    ? descriptionParagraphs.pop()
    : '';

  return (
    <main>
      <nav className="topbar">
        <a
          aria-label="Webtoon Studio — trang chủ"
          className="wordmark"
          href="#trang-chu"
          onClick={() => setSelectedComicId(activeComic.id)}
        >
          <span className="wordmark-mark">輪</span>
          <span>WEBTOON STUDIO</span>
        </a>
        <div className="topbar-actions">
          <a className="topbar-link" href="#chuong-truyen">
            Chương truyện
          </a>
          <button
            className="topbar-studio"
            onClick={() => setIsStudioOpen(true)}
            type="button"
          >
            Studio <span>↗</span>
          </button>
        </div>
      </nav>
      {catalogError && (
        <p className="catalog-error" role="alert">
          Không tải được dữ liệu mới nhất: {catalogError}
        </p>
      )}

      <section className="hero" id="trang-chu">
        <div className="hero-aura" aria-hidden="true" />
        <div className="hero-content">
          <div className="cover-frame">
            <img
              alt={`Bìa truyện ${activeComic.title}`}
              className="cover-image"
              fetchPriority="high"
              src={activeComic.coverUrl || cover}
            />
            <span className="cover-stamp">TRUYỆN GỐC</span>
          </div>

          <div className="hero-copy">
            <p className="eyebrow"><span /> THẾ GIỚI CỦA NHỮNG CÂU CHUYỆN</p>
            <h1>{activeComic.title}</h1>
            <blockquote className="hero-description">
              {descriptionParagraphs.filter(Boolean).map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
              {citation && <cite>{citation}</cite>}
            </blockquote>
            <div className="story-meta">
              <span className="status-dot" />
              <span>{activeComic.status === 'published' ? 'Đã xuất bản' : 'Bản nháp'}</span>
              <i />
              <span>{activeComic.chapters.length} chương</span>
              <i />
              <span>Tiếng Việt</span>
            </div>
            <div className="hero-actions">
              <button
                className="button button-primary"
                disabled={!activeChapter}
                onClick={() => activeChapter && openReader(activeChapter.id)}
                type="button"
              >
                Đọc truyện
                <ArrowIcon direction="right" />
              </button>
              <a className="button button-quiet" href="#chuong-truyen">
                Danh sách chương
              </a>
            </div>
            <div className="hero-footnote">
              <span className="footnote-line" />
              <span>MỖI CÂU CHUYỆN MỞ RA MỘT THẾ GIỚI</span>
            </div>
          </div>
        </div>
        <span className="hero-index" aria-hidden="true">
          {String(activeComic.chapters.length).padStart(2, '0')}
          <i />
          {String(activeComic.type === 'novel' ? activeComic.chapters.length : activeComic.chapters.reduce((sum, chapter) => sum + chapter.pages.length, 0)).padStart(2, '0')}
        </span>
      </section>

      <section className="chapters-section" id="chuong-truyen">
        <div className="catalog-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">THƯ VIỆN CỦA BẠN</p>
              <h2>Bộ truyện</h2>
            </div>
            <span className="chapter-total">{availableComics.length} bộ truyện</span>
          </div>
          <div className="catalog-grid">
            {availableComics.map((comic) => (
              <button
                aria-pressed={comic.id === activeComic.id}
                className={`catalog-card${comic.id === activeComic.id ? ' is-selected' : ''}`}
                key={comic.id}
                onClick={() => {
                  setSelectedComicId(comic.id);
                  setSelectedChapterId(comic.chapters[0]?.id ?? '');
                }}
                type="button"
              >
                <img alt="" loading="lazy" src={comic.coverUrl || cover} />
                <span>
                  <strong>{comic.title}</strong>
                  <small>{comic.chapters.length} chương</small>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="section-heading">
          <div>
            <p className="eyebrow">MỞ CÁNH CỬA ĐẦU TIÊN</p>
            <h2>Chương truyện</h2>
          </div>
          <span className="chapter-total">
            {String(activeComic.chapters.length).padStart(2, '0')} chương
          </span>
        </div>

        <div className="chapter-list">
          {activeComic.chapters.map((chapter, index) => (
            <button
              className="chapter-card"
              key={chapter.id}
              onClick={() => openReader(chapter.id)}
              type="button"
            >
              <span className="chapter-number">{String(index + 1).padStart(2, '0')}</span>
              <span className="chapter-info">
                <strong>{chapter.title}</strong>
                <span>{chapter.description || 'Bắt đầu đọc chương này'}</span>
              </span>
              <span className="chapter-pages">{activeComic.type === 'novel' ? 'Truyện chữ' : `${chapter.pages.length} trang`}</span>
              <span className="chapter-open" aria-label={`Đọc ${chapter.title}`}>
                <ArrowIcon direction="right" />
              </span>
            </button>
          ))}
          {activeComic.chapters.length === 0 && (
            <p className="reader-empty">Chưa có chương. Hãy thêm chương trong Studio.</p>
          )}
        </div>

        {apiAvailable && (
          <RecentComments
            comics={availableComics.filter((comic) => comic.status === 'published')}
            onOpen={(comicId, chapterId) => {
              setSelectedComicId(comicId);
              setSelectedChapterId(chapterId);
              setIsReading(true);
              setCurrentPage(0);
              window.scrollTo({ top: 0 });
            }}
          />
        )}

        <div className="about-strip">
          <span className="about-symbol" aria-hidden="true">輪</span>
          <p>
            <strong>Những câu chuyện của bạn, trong một không gian riêng.</strong>
            <span>Tạo bộ truyện mới và quản lý nội dung trong Studio.</span>
          </p>
          <button className="text-link" onClick={() => setIsStudioOpen(true)} type="button">
            Mở Studio <ArrowIcon direction="right" />
          </button>
        </div>
      </section>

      <footer className="site-footer">
        <span>WEBTOON STUDIO</span>
        <span>KHÔNG GIAN SÁNG TÁC VÀ ĐỌC TRUYỆN CỦA BẠN</span>
      </footer>
    </main>
  );
}

export default App;
