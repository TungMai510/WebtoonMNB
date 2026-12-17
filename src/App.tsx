import { useCallback, useEffect, useRef, useState } from 'react';

const pageFiles = import.meta.glob('/Chương 1/MNB_c1_t*.png', {
  eager: true,
  import: 'default',
  query: '?url',
}) as Record<string, string>;

const pages = Object.entries(pageFiles)
  .map(([path, url]) => ({
    number: Number(path.match(/_t(\d+)\.png$/)?.[1]),
    url,
  }))
  .filter((page) => Number.isInteger(page.number))
  .sort((a, b) => a.number - b.number);

const cover = new URL('../Bìa Chính thức.png', import.meta.url).href;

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
  const [currentPage, setCurrentPage] = useState(0);
  const pageRefs = useRef<(HTMLImageElement | null)[]>([]);

  const openReader = useCallback(() => {
    setIsReading(true);
    setCurrentPage(0);
    window.scrollTo({ top: 0 });
  }, []);

  const returnToHome = useCallback(() => {
    setIsReading(false);
    window.scrollTo({ top: 0 });
  }, []);

  const goToPage = useCallback(
    (pageIndex: number) => {
      const boundedIndex = Math.max(0, Math.min(pageIndex, pages.length - 1));
      pageRefs.current[boundedIndex]?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
      setCurrentPage(boundedIndex);
    },
    [],
  );

  useEffect(() => {
    if (!isReading || pages.length === 0) return;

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
  }, [isReading]);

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

  if (isReading) {
    return (
      <main className="reader">
        <header className="reader-bar">
          <button className="reader-back" onClick={returnToHome} type="button">
            <ArrowIcon direction="left" />
            <span>Trang truyện</span>
          </button>
          <div className="reader-title">
            <span>LUÂN GIỚI: MẶT NẠ BẠC</span>
            <strong>Chương 1</strong>
          </div>
          <div className="reader-counter">
            {pages.length > 0 ? currentPage + 1 : 0}
            <span> / {pages.length} trang</span>
          </div>
        </header>

        <div className="reader-progress" aria-hidden="true">
          <span
            style={{
              width: `${pages.length ? ((currentPage + 1) / pages.length) * 100 : 0}%`,
            }}
          />
        </div>

        <section className="reader-pages" aria-label="Các trang Chương 1">
          {pages.map((page, index) => (
            <img
              alt={`Luân Giới: Mặt Nạ Bạc — Chương 1, trang ${page.number}`}
              className="reader-page"
              data-page-index={index}
              key={page.number}
              loading={index < 2 ? 'eager' : 'lazy'}
              ref={(element) => {
                pageRefs.current[index] = element;
              }}
              src={page.url}
            />
          ))}
          {pages.length === 0 && (
            <p className="reader-empty">Chưa tìm thấy trang truyện.</p>
          )}
        </section>

        <footer className="reader-footer">
          <button
            className="reader-page-button"
            disabled={currentPage === 0}
            onClick={() => goToPage(currentPage - 1)}
            type="button"
          >
            <ArrowIcon direction="left" />
            Trang trước
          </button>
          <span>
            Trang {pages.length ? currentPage + 1 : 0} / {pages.length}
          </span>
          <button
            className="reader-page-button"
            disabled={currentPage >= pages.length - 1}
            onClick={() => goToPage(currentPage + 1)}
            type="button"
          >
            Trang sau
            <ArrowIcon direction="right" />
          </button>
        </footer>
        <p className="reader-hint">Dùng phím ← → để chuyển trang · Esc để quay lại</p>
      </main>
    );
  }

  return (
    <main>
      <nav className="topbar">
        <a
          aria-label="Luân Giới: Mặt Nạ Bạc — trang chủ"
          className="wordmark"
          href="#trang-chu"
        >
          <span className="wordmark-mark">輪</span>
          <span>MẶT NẠ BẠC</span>
        </a>
        <a className="topbar-link" href="#chuong-truyen">
          Chương truyện
        </a>
      </nav>

      <section className="hero" id="trang-chu">
        <div className="hero-aura" aria-hidden="true" />
        <div className="hero-content">
          <div className="cover-frame">
            <img
              alt="Bìa truyện Luân Giới: Mặt Nạ Bạc"
              className="cover-image"
              fetchPriority="high"
              src={cover}
            />
            <span className="cover-stamp">TRUYỆN GỐC</span>
          </div>

          <div className="hero-copy">
            <p className="eyebrow"><span /> THẾ GIỚI CỦA NHỮNG CHIẾC MẶT NẠ</p>
            <h1>
              Luân Giới:
              <br />
              <span>Mặt Nạ Bạc</span>
            </h1>
            <blockquote className="hero-description">
              <p>
                Hắn giết người với tốc độ nhanh như cắt, mạnh mẽ và quyết đoán
                như đại bàng, lẩn trốn và ẩn thân còn hơn cả sói.
              </p>
              <p>
                Hắn lạnh lùng và tàn độc với lũ quan ăn trên ngồi trốc, khinh
                miệt những kẻ dùng tiền bạc để chà đạp mạng sống, nhưng lại chưa
                bao giờ lạm sát người vô tội.
              </p>
              <p>
                Mỗi lần xuất hiện, hắn đều mang chiếc mặt nạ cười trắng toát che
                kín gương mặt, chỉ để lộ mái tóc bạc nổi bật giữa màn đêm.
              </p>
              <p>
                Người đầu tiên gọi hắn là &quot;Mặt Nạ Bạc&quot; chính là thám tử
                lừng danh Nguyễn Minh Khang. Từ đó, cái tên ấy trở thành nỗi ám
                ảnh của cả Đông Thành.
              </p>
              <p>
                Ít ai ngờ rằng, dưới chiếc mặt nạ ấy... lại chỉ là một học sinh
                bình thường.
              </p>
              <cite>
                — Trích Nhật Báo Đại Nam, số 25, phát hành ngày 29 tháng 5 năm
                Luân Lịch 880.
              </cite>
            </blockquote>
            <div className="story-meta">
              <span className="status-dot" />
              <span>Đang ra</span>
              <i />
              <span>Webtoon</span>
              <i />
              <span>Tiếng Việt</span>
            </div>
            <div className="hero-actions">
              <button className="button button-primary" onClick={openReader} type="button">
                Đọc chương 1
                <ArrowIcon direction="right" />
              </button>
              <a className="button button-quiet" href="#chuong-truyen">
                Khám phá truyện
              </a>
            </div>
            <div className="hero-footnote">
              <span className="footnote-line" />
              <span>CUỘC HÀNH TRÌNH BẮT ĐẦU TỪ ĐÂY</span>
            </div>
          </div>
        </div>
        <span className="hero-index" aria-hidden="true">01 <i /> 32</span>
      </section>

      <section className="chapters-section" id="chuong-truyen">
        <div className="section-heading">
          <div>
            <p className="eyebrow">MỞ CÁNH CỬA ĐẦU TIÊN</p>
            <h2>Chương truyện</h2>
          </div>
          <span className="chapter-total">01 chương</span>
        </div>

        <button className="chapter-card" onClick={openReader} type="button">
          <span className="chapter-number">01</span>
          <span className="chapter-info">
            <strong>Chương 1</strong>
            <span>Khởi đầu của Luân Giới</span>
          </span>
          <span className="chapter-pages">{pages.length} trang</span>
          <span className="chapter-open" aria-label="Đọc chương 1">
            <ArrowIcon direction="right" />
          </span>
        </button>

        <div className="about-strip">
          <span className="about-symbol" aria-hidden="true">輪</span>
          <p>
            <strong>Một thế giới. Muôn vàn chiếc mặt nạ.</strong>
            <span>Hãy bắt đầu hành trình của bạn từ chương đầu tiên.</span>
          </p>
          <button className="text-link" onClick={openReader} type="button">
            Bắt đầu đọc <ArrowIcon direction="right" />
          </button>
        </div>
      </section>

      <footer className="site-footer">
        <span>LUÂN GIỚI: MẶT NẠ BẠC</span>
        <span>ĐƯỢC THỰC HIỆN VỚI TÌNH YÊU DÀNH CHO WEBTOON</span>
      </footer>
    </main>
  );
}

export default App;
