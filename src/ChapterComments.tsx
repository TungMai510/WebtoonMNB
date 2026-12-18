import { useEffect, useState } from 'react';
import { apiRequest } from './api';

interface ChapterComment {
  id: string;
  displayName: string;
  content: string;
  createdAt: string;
}

interface CommentsResponse {
  comments: ChapterComment[];
  canModerate: boolean;
}

export default function ChapterComments({
  comicId,
  chapterId,
  enabled,
}: {
  comicId: string;
  chapterId: string;
  enabled: boolean;
}) {
  const [comments, setComments] = useState<ChapterComment[]>([]);
  const [canModerate, setCanModerate] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const commentsPath = `/api/comics/${encodeURIComponent(comicId)}/chapters/${encodeURIComponent(chapterId)}/comments`;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    if (!enabled) {
      setComments([]);
      setCanModerate(false);
      setLoading(false);
      return () => { active = false; };
    }
    apiRequest<CommentsResponse>(commentsPath)
      .then((result) => {
        if (!active) return;
        setComments(result.comments);
        setCanModerate(result.canModerate);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Không thể tải bình luận.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [commentsPath, enabled]);

  async function submitComment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const comment = await apiRequest<ChapterComment>(commentsPath, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName, content }),
      });
      setComments((current) => [...current, comment]);
      setContent('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không thể gửi bình luận.');
    } finally {
      setSubmitting(false);
    }
  }

  async function deleteComment(commentId: string) {
    if (!window.confirm('Xóa bình luận này?')) return;
    try {
      await apiRequest(`/api/admin/comments/${encodeURIComponent(commentId)}`, { method: 'DELETE' });
      setComments((current) => current.filter((comment) => comment.id !== commentId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không thể xóa bình luận.');
    }
  }

  return (
    <section className="chapter-comments" aria-label="Bình luận chương truyện">
      <div className="chapter-comments-heading">
        <div>
          <p className="eyebrow">GÓC THẢO LUẬN</p>
          <h2>Bình luận <span>{comments.length}</span></h2>
        </div>
      </div>
      <form className="chapter-comment-form" onSubmit={submitComment}>
        <label>
          Biệt danh
          <input
            maxLength={40}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Tên hiển thị của bạn"
            required
            value={displayName}
          />
        </label>
        <label>
          Nội dung bình luận
          <textarea
            maxLength={1000}
            onChange={(event) => setContent(event.target.value)}
            placeholder="Chia sẻ cảm nghĩ của bạn về chương này…"
            required
            rows={4}
            value={content}
          />
        </label>
        <div className="chapter-comment-form-footer">
          <span>Tối đa 1.000 ký tự · Không cần tạo tài khoản</span>
          <button className="button button-primary" disabled={!enabled || submitting} type="submit">
            {submitting ? 'Đang gửi…' : 'Gửi bình luận'}
          </button>
        </div>
      </form>
      {error && <p className="chapter-comment-error" role="alert">{error}</p>}
      {loading ? (
        <p className="chapter-comments-empty">Đang tải bình luận…</p>
      ) : comments.length === 0 ? (
        <p className="chapter-comments-empty">Chưa có bình luận. Hãy là người đầu tiên chia sẻ cảm nghĩ!</p>
      ) : (
        <div className="chapter-comment-list">
          {comments.map((comment) => (
            <article className="chapter-comment" key={comment.id}>
              <div className="chapter-comment-meta">
                <strong>{comment.displayName}</strong>
                <time dateTime={comment.createdAt}>
                  {new Date(comment.createdAt).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' })}
                </time>
                {canModerate && (
                  <button className="chapter-comment-delete" onClick={() => void deleteComment(comment.id)} type="button">
                    Xóa
                  </button>
                )}
              </div>
              <p>{comment.content}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
