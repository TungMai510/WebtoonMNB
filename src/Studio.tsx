import { useCallback, useEffect, useMemo, useState } from 'react';
import RichTextEditor from './RichTextEditor';
import { apiRequest, usesCloudflareApi } from './api';
import { createWebpDerivative } from './image-optimization';
import type { Comic, ComicChapter, ComicPage } from './types';

function pathForComic(comicId: string) {
  return `/api/comics/${encodeURIComponent(comicId)}`;
}

function pathForChapter(comicId: string, chapterId: string) {
  return `${pathForComic(comicId)}/chapters/${encodeURIComponent(chapterId)}`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Đã xảy ra lỗi không xác định.';
}

function IconArrow({ direction }: { direction: 'left' | 'right' }) {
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

export default function Studio({ onClose }: { onClose: () => void }) {
  const [authenticated, setAuthenticated] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [comics, setComics] = useState<Comic[]>([]);
  const [selectedComicId, setSelectedComicId] = useState('');
  const [selectedChapterId, setSelectedChapterId] = useState('');
  const [comicType, setComicType] = useState<'comic' | 'novel'>('comic');
  const [comicTitle, setComicTitle] = useState('');
  const [comicDescription, setComicDescription] = useState('');
  const [comicStatus, setComicStatus] = useState<'published' | 'draft'>('draft');
  const [chapterTitle, setChapterTitle] = useState('');
  const [chapterDescription, setChapterDescription] = useState('');
  const [chapterContentHtml, setChapterContentHtml] = useState('');
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loginError, setLoginError] = useState('');
  const [draggedComicId, setDraggedComicId] = useState('');

  const selectedComic = useMemo(
    () => comics.find((comic) => comic.id === selectedComicId) ?? null,
    [comics, selectedComicId],
  );
  const selectedChapter =
    selectedComic?.chapters.find((chapter) => chapter.id === selectedChapterId) ?? null;

  const loadComics = useCallback(async (preferredId?: string) => {
    const records = await apiRequest<Comic[]>('/api/comics');
    const detailed = await Promise.all(
      records.map(async (comic) => {
        const chapters = await Promise.all(
          comic.chapters.map((chapter) =>
            apiRequest<ComicChapter>(pathForChapter(comic.id, chapter.id)),
          ),
        );
        return { ...comic, chapters };
      }),
    );
    setComics(detailed);
    const activeId =
      (preferredId && detailed.some((comic) => comic.id === preferredId) && preferredId) ||
      detailed[0]?.id ||
      '';
    setSelectedComicId(activeId);
    const active = detailed.find((comic) => comic.id === activeId);
    setSelectedChapterId(active?.chapters[0]?.id ?? '');
  }, []);

  useEffect(() => {
    apiRequest('/api/health')
      .then(() => {
        setConnected(true);
        return apiRequest<{ authenticated: boolean }>('/api/auth/session');
      })
      .then(async (session) => {
        if (session.authenticated) {
          setAuthenticated(true);
          await loadComics();
        }
      })
      .catch((reason: unknown) => {
        setConnected(false);
        setLoginError(errorMessage(reason));
      })
      .finally(() => setLoading(false));
  }, [loadComics]);

  useEffect(() => {
    setComicType(selectedComic?.type ?? 'comic');
    setComicTitle(selectedComic?.title ?? '');
    setComicDescription(selectedComic?.description ?? '');
    setComicStatus(selectedComic?.status ?? 'draft');
  }, [selectedComic]);

  useEffect(() => {
    setChapterTitle(selectedChapter?.title ?? '');
    setChapterDescription(selectedChapter?.description ?? '');
    setChapterContentHtml(selectedChapter?.contentHtml ?? '');
  }, [selectedChapter]);

  async function handleLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setLoginError('');
    try {
      await apiRequest('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      setAuthenticated(true);
      setPassword('');
      await loadComics();
    } catch (reason) {
      setLoginError(errorMessage(reason));
    } finally {
      setBusy(false);
      setLoading(false);
    }
  }

  async function performAction(action: () => Promise<void>, successMessage: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await action();
      setMessage(successMessage);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveComic(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await performAction(async () => {
      const method = selectedComic ? 'PATCH' : 'POST';
      const record = await apiRequest<Comic>(
        selectedComic ? pathForComic(selectedComic.id) : '/api/comics',
        {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: comicTitle,
            description: comicDescription,
            status: comicStatus,
            type: comicType,
          }),
        },
      );
      await loadComics(record.id);
    }, 'Đã lưu thông tin truyện.');
  }

  async function createChapter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedComic) return;
    await performAction(async () => {
      const chapter = await apiRequest<ComicChapter>(
        `${pathForComic(selectedComic.id)}/chapters`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: chapterTitle, description: chapterDescription, contentHtml: chapterContentHtml }),
        },
      );
      await loadComics(selectedComic.id);
      setSelectedChapterId(chapter.id);
      setChapterTitle(chapter.title);
    }, 'Đã thêm chương mới.');
  }

  async function saveChapter(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedComic || !selectedChapter) return;
    await performAction(async () => {
      await apiRequest(pathForChapter(selectedComic.id, selectedChapter.id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: chapterTitle, description: chapterDescription, contentHtml: chapterContentHtml }),
      });
      await loadComics(selectedComic.id);
      setSelectedChapterId(selectedChapter.id);
    }, 'Đã lưu thông tin chương.');
  }

  async function uploadCover(file: File) {
    if (!selectedComic) return;
    await performAction(async () => {
      const form = new FormData();
      form.append('cover', file);
      if (usesCloudflareApi) {
        form.append('coverWebp', await createWebpDerivative(file, 1600, 0.88));
      }
      await apiRequest(`${pathForComic(selectedComic.id)}/cover`, {
        method: 'POST',
        body: form,
      });
      await loadComics(selectedComic.id);
    }, 'Đã cập nhật ảnh bìa.');
  }

  async function uploadPages(files: FileList | null) {
    if (!selectedComic || !selectedChapter || !files?.length) return;
    await performAction(async () => {
      const orderedFiles = Array.from(files).sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
      );
      const maxBatchBytes = usesCloudflareApi ? 70 * 1024 * 1024 : 350 * 1024 * 1024;
      const maxBatchFiles = usesCloudflareApi ? 20 : 80;
      let form = new FormData();
      let batchBytes = 0;
      let batchFiles = 0;

      const uploadBatch = async () => {
        if (!batchFiles) return;
        await apiRequest(
          `${pathForChapter(selectedComic.id, selectedChapter.id)}/pages`,
          { method: 'POST', body: form },
        );
        form = new FormData();
        batchBytes = 0;
        batchFiles = 0;
      };

      for (const file of orderedFiles) {
        const webp = usesCloudflareApi
          ? await createWebpDerivative(file, 2400, 0.88)
          : null;
        const fileBytes = file.size + (webp?.size ?? 0);
        if (batchFiles && (batchFiles >= maxBatchFiles || batchBytes + fileBytes > maxBatchBytes)) {
          await uploadBatch();
        }
        if (fileBytes > maxBatchBytes) {
          throw new Error(`Ảnh "${file.name}" vượt quá giới hạn tải lên của máy chủ.`);
        }
        form.append('images', file);
        if (webp) form.append('imagesWebp', webp);
        batchBytes += fileBytes;
        batchFiles += 1;
      }
      await uploadBatch();
      await loadComics(selectedComic.id);
      setSelectedChapterId(selectedChapter.id);
    }, 'Đã tải và sắp xếp ảnh chương.');
  }

  async function deleteComic() {
    if (
      !selectedComic ||
      !window.confirm(`Xóa "${selectedComic.title}" cùng toàn bộ chương và ảnh? Không thể hoàn tác.`)
    ) {
      return;
    }
    await performAction(async () => {
      await apiRequest(pathForComic(selectedComic.id), { method: 'DELETE' });
      await loadComics();
    }, 'Đã xóa bộ truyện.');
  }

  async function deleteChapter(chapter: ComicChapter) {
    if (
      !selectedComic ||
      !window.confirm(`Xóa "${chapter.title}" và toàn bộ ảnh trong chương? Không thể hoàn tác.`)
    ) {
      return;
    }
    await performAction(async () => {
      await apiRequest(pathForChapter(selectedComic.id, chapter.id), { method: 'DELETE' });
      await loadComics(selectedComic.id);
    }, 'Đã xóa chương.');
  }

  async function deletePage(page: ComicPage) {
    if (
      !selectedComic ||
      !selectedChapter ||
      !window.confirm(`Xóa ảnh "${page.originalName}"? Không thể hoàn tác.`)
    ) {
      return;
    }
    await performAction(async () => {
      await apiRequest(
        `${pathForChapter(selectedComic.id, selectedChapter.id)}/pages/${encodeURIComponent(page.id)}`,
        { method: 'DELETE' },
      );
      await loadComics(selectedComic.id);
      setSelectedChapterId(selectedChapter.id);
    }, 'Đã xóa ảnh trang.');
  }

  async function movePage(page: ComicPage, order: number) {
    if (!selectedComic || !selectedChapter) return;
    await performAction(async () => {
      await apiRequest(
        `${pathForChapter(selectedComic.id, selectedChapter.id)}/pages/${encodeURIComponent(page.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ order }),
        },
      );
      await loadComics(selectedComic.id);
      setSelectedChapterId(selectedChapter.id);
    }, 'Đã đổi thứ tự trang.');
  }

  async function persistComicOrder(nextComics: Comic[]) {
    if (busy) return;
    const previous = comics;
    setComics(nextComics);
    await performAction(async () => {
      try {
        await apiRequest('/api/admin/comics/order', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ comicIds: nextComics.map((comic) => comic.id) }),
        });
        await loadComics(selectedComicId || undefined);
      } catch (reason) {
        setComics(previous);
        throw reason;
      }
    }, 'Đã lưu thứ tự truyện trên trang chủ.');
  }

  function moveComic(comicId: string, direction: -1 | 1) {
    const index = comics.findIndex((comic) => comic.id === comicId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= comics.length || busy) return;
    const next = [...comics];
    [next[index], next[target]] = [next[target], next[index]];
    void persistComicOrder(next);
  }

  function dropComic(targetId: string) {
    if (!draggedComicId || draggedComicId === targetId || busy) return;
    const next = [...comics];
    const from = next.findIndex((comic) => comic.id === draggedComicId);
    const to = next.findIndex((comic) => comic.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setDraggedComicId('');
    void persistComicOrder(next);
  }

  async function logout() {
    await performAction(async () => {
      await apiRequest('/api/auth/logout', { method: 'POST' });
      setAuthenticated(false);
      setComics([]);
      setSelectedComicId('');
      setSelectedChapterId('');
    }, 'Đã đăng xuất.');
  }

  return (
    <main className="studio">
      <header className="studio-topbar">
        <button className="reader-back" onClick={onClose} type="button">
          <IconArrow direction="left" />
          <span>Về trang đọc</span>
        </button>
        <a className="wordmark" href="#studio">
          <span className="wordmark-mark">輪</span>
          <span>WEBTOON STUDIO</span>
        </a>
        {authenticated ? (
          <button className="studio-logout" disabled={busy} onClick={logout} type="button">
            Đăng xuất
          </button>
        ) : <span />}
      </header>

      <section className="studio-main" id="studio">
        <div className="studio-heading">
          <p className="eyebrow"><span /> KHÔNG GIAN SÁNG TÁC</p>
          <h1>Studio</h1>
          <p>Quản lý truyện, chương và ảnh minh họa của bạn.</p>
        </div>

        {loading ? (
          <p className="studio-loading">Đang kết nối với Studio…</p>
        ) : !connected ? (
          <div className="studio-login studio-panel">
            <h2>Chưa kết nối máy chủ Studio</h2>
            <p>
              Trang quản trị cần API và kho lưu trữ để đăng nhập và lưu truyện.
              Khi backend Azure được triển khai, hãy mở Studio từ địa chỉ ứng dụng đó.
            </p>
            {loginError && <p className="studio-error" role="alert">{loginError}</p>}
          </div>
        ) : !authenticated ? (
          <form className="studio-login studio-panel" onSubmit={handleLogin}>
            <h2>Đăng nhập quản trị</h2>
            <p>Chỉ chủ sở hữu tài khoản mới có thể đăng và chỉnh sửa truyện.</p>
            <label>
              Email
              <input
                autoComplete="username"
                onChange={(event) => setEmail(event.target.value)}
                required
                type="email"
                value={email}
              />
            </label>
            <label>
              Mật khẩu
              <input
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </label>
            {loginError && <p className="studio-error" role="alert">{loginError}</p>}
            <button className="button button-primary" disabled={busy} type="submit">
              {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
              <IconArrow direction="right" />
            </button>
          </form>
        ) : (
          <div className="studio-workspace">
            <aside className="studio-sidebar studio-panel">
              <div className="studio-sidebar-heading">
                <h2>Bộ truyện</h2>
                <span>{comics.length}</span>
              </div>
              <div className="studio-comic-list">
                {comics.map((comic, index) => (
                  <div
                    className={`studio-order-item${draggedComicId === comic.id ? ' is-dragging' : ''}`}
                    draggable={!busy}
                    key={comic.id}
                    onDragEnd={() => setDraggedComicId('')}
                    onDragOver={(event) => event.preventDefault()}
                    onDragStart={(event) => {
                      setDraggedComicId(comic.id);
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', comic.id);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      dropComic(comic.id);
                    }}
                  >
                    <span className="studio-drag-handle" aria-hidden="true">⠿</span>
                    <button
                      className={`studio-comic-option${comic.id === selectedComicId ? ' is-selected' : ''}`}
                      disabled={busy}
                      onClick={() => {
                        setSelectedComicId(comic.id);
                        setSelectedChapterId(comic.chapters[0]?.id ?? '');
                        setMessage('');
                        setError('');
                      }}
                      type="button"
                    >
                      <span>{comic.title}</span>
                      <small>{comic.status === 'published' ? 'Đã xuất bản' : 'Bản nháp'}</small>
                    </button>
                    <span className="studio-order-controls">
                      <button aria-label={`Đưa ${comic.title} lên trên`} disabled={busy || index === 0} onClick={() => moveComic(comic.id, -1)} type="button">↑</button>
                      <button aria-label={`Đưa ${comic.title} xuống dưới`} disabled={busy || index === comics.length - 1} onClick={() => moveComic(comic.id, 1)} type="button">↓</button>
                    </span>
                  </div>
                ))}
                <button
                  className={`studio-new-comic${!selectedComic ? ' is-selected' : ''}`}
                  onClick={() => {
                    setSelectedComicId('');
                    setSelectedChapterId('');
                    setComicType('comic');
                    setComicTitle('');
                    setComicDescription('');
                    setComicStatus('draft');
                  }}
                  type="button"
                >
                  + Tạo bộ truyện mới
                </button>
              </div>
            </aside>

            <div className="studio-editor">
              <section className="studio-panel studio-form-panel">
                <div className="studio-panel-heading">
                  <div>
                    <p className="eyebrow">THÔNG TIN TÁC PHẨM</p>
                    <h2>{selectedComic ? 'Chỉnh sửa bộ truyện' : 'Tạo bộ truyện mới'}</h2>
                  </div>
                  {selectedComic && (
                    <button className="studio-danger" disabled={busy} onClick={deleteComic} type="button">
                      Xóa truyện
                    </button>
                  )}
                </div>
                <form className="studio-fields" onSubmit={saveComic}>
                  <label>
                    Loại tác phẩm
                    <select onChange={(event) => setComicType(event.target.value as 'comic' | 'novel')} value={comicType}>
                      <option value="comic">Truyện tranh</option>
                      <option value="novel">Truyện chữ</option>
                    </select>
                  </label>
                  <label>
                    Tên truyện
                    <input
                      maxLength={160}
                      onChange={(event) => setComicTitle(event.target.value)}
                      required
                      value={comicTitle}
                    />
                  </label>
                  <label>
                    Giới thiệu
                    <textarea
                      onChange={(event) => setComicDescription(event.target.value)}
                      rows={5}
                      value={comicDescription}
                    />
                  </label>
                  <div className="studio-form-row">
                    <label>
                      Trạng thái
                      <select
                        onChange={(event) =>
                          setComicStatus(event.target.value as 'published' | 'draft')
                        }
                        value={comicStatus}
                      >
                        <option value="draft">Bản nháp</option>
                        <option value="published">Xuất bản công khai</option>
                      </select>
                    </label>
                    <button className="button button-primary" disabled={busy} type="submit">
                      Lưu truyện
                    </button>
                  </div>
                </form>
                {selectedComic && (
                  <label className="studio-upload">
                    <span>Ảnh bìa</span>
                    <span className="studio-file-button">Chọn ảnh bìa</span>
                    <input
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      disabled={busy}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void uploadCover(file);
                        event.currentTarget.value = '';
                      }}
                      type="file"
                    />
                    {selectedComic.coverUrl && (
                      <img alt={`Bìa ${selectedComic.title}`} src={selectedComic.coverUrl} />
                    )}
                  </label>
                )}
              </section>

              {selectedComic && (
                <section className="studio-panel studio-form-panel">
                  <div className="studio-panel-heading">
                    <div>
                      <p className="eyebrow">NỘI DUNG ĐỌC</p>
                      <h2>Chương truyện</h2>
                    </div>
                    <span className="studio-count">{selectedComic.chapters.length} chương</span>
                  </div>
                  <div className="studio-chapter-tabs">
                    {selectedComic.chapters.map((chapter) => (
                      <button
                        className={chapter.id === selectedChapterId ? 'is-selected' : ''}
                        key={chapter.id}
                        onClick={() => setSelectedChapterId(chapter.id)}
                        type="button"
                      >
                        {chapter.title}
                      </button>
                    ))}
                    <button
                      className="studio-add-chapter"
                      onClick={() => {
                        setSelectedChapterId('');
                        setChapterTitle('');
                        setChapterDescription('');
                        setChapterContentHtml('');
                      }}
                      type="button"
                    >
                      + Thêm chương
                    </button>
                  </div>

                  <form
                    className="studio-fields studio-chapter-form"
                    onSubmit={selectedChapter ? saveChapter : createChapter}
                  >
                    <label>
                      Tên chương
                      <input
                        maxLength={160}
                        onChange={(event) => setChapterTitle(event.target.value)}
                        required
                        value={chapterTitle}
                      />
                    </label>
                    <label>
                      Ghi chú chương (không bắt buộc)
                      <input
                        onChange={(event) => setChapterDescription(event.target.value)}
                        value={chapterDescription}
                      />
                    </label>
                    {selectedComic.type === 'novel' && (
                    <label className="studio-rich-field">
                      Nội dung chương
                      <RichTextEditor value={chapterContentHtml} onChange={setChapterContentHtml} disabled={busy} />
                    </label>
                  )}
                  <div className="studio-form-row">
                      {selectedChapter && (
                        <button
                          className="studio-danger"
                          disabled={busy}
                          onClick={(event) => {
                            event.preventDefault();
                            void deleteChapter(selectedChapter);
                          }}
                          type="button"
                        >
                          Xóa chương
                        </button>
                      )}
                      <button className="button button-primary" disabled={busy} type="submit">
                        {selectedChapter ? 'Lưu chương' : 'Tạo chương'}
                      </button>
                    </div>
                  </form>

                  {selectedChapter && (
                    <div className="studio-pages">
                      <div className="studio-pages-heading">
                        <div>
                          <strong>Trang truyện</strong>
                          <span>{selectedChapter.pages.length} ảnh · PNG, JPEG, WebP hoặc GIF</span>
                        </div>
                        <label className="studio-file-button">
                          Tải ảnh lên
                          <input
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            disabled={busy}
                            multiple
                            onChange={(event) => {
                              void uploadPages(event.target.files);
                              event.currentTarget.value = '';
                            }}
                            type="file"
                          />
                        </label>
                      </div>
                      <p className="studio-upload-note">
                        Có thể chọn nhiều ảnh cùng lúc. Thứ tự được sắp xếp theo tên tệp (ví dụ: trang1, trang2…).
                      </p>
                      <div className="studio-page-list">
                        {selectedChapter.pages.map((page, index) => (
                          <div className="studio-page-row" key={page.id}>
                            <span className="studio-page-order">{String(index + 1).padStart(2, '0')}</span>
                            <img alt="" loading="lazy" src={page.url} />
                            <span className="studio-page-name">{page.originalName}</span>
                            <button
                              aria-label={`Chuyển ${page.originalName} lên`}
                              disabled={busy || index === 0}
                              onClick={() => void movePage(page, index - 1)}
                              type="button"
                            >
                              ↑
                            </button>
                            <button
                              aria-label={`Chuyển ${page.originalName} xuống`}
                              disabled={busy || index === selectedChapter.pages.length - 1}
                              onClick={() => void movePage(page, index + 1)}
                              type="button"
                            >
                              ↓
                            </button>
                            <button
                              aria-label={`Xóa ${page.originalName}`}
                              className="studio-page-delete"
                              disabled={busy}
                              onClick={() => void deletePage(page)}
                              type="button"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        {selectedChapter.pages.length === 0 && (
                          <p className="studio-empty-pages">Chương chưa có ảnh. Tải ảnh lên để bắt đầu.</p>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>
        )}

        {message && <p className="studio-success" role="status">{message}</p>}
        {error && <p className="studio-error studio-global-error" role="alert">{error}</p>}
      </section>
    </main>
  );
}
