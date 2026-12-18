import { useEffect, useState } from 'react';
import { apiRequest } from './api';

interface RecentComment {
  id: string; displayName: string; content: string; createdAt: string;
  comicId: string; comicTitle: string; chapterId: string; chapterTitle: string;
}

export default function RecentComments({ onOpen }: { onOpen: (comicId: string, chapterId: string) => void }) {
  const [comments, setComments] = useState<RecentComment[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    apiRequest<{ comments: RecentComment[] }>('/api/comments/recent')
      .then((result) => { if (active) setComments(result.comments); })
      .catch(() => { if (active) setComments([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return (
    <section className="recent-comments-section" aria-label="Bình luận mới nhất">
      <div className="recent-comments-heading">
        <p className="eyebrow">CỘNG ĐỒNG ĐỌC TRUYỆN</p>
        <h2>Bình luận mới nhất</h2>
      </div>
      {loading ? <p className="recent-comments-empty">Đang tải bình luận…</p> :
        comments.length === 0 ? <p className="recent-comments-empty">Chưa có bình luận mới. Hãy ghé đọc và chia sẻ cảm nghĩ của bạn!</p> :
        <div className="recent-comments-list">
          {comments.map((comment) => (
            <button className="recent-comment-card" key={comment.id}
              onClick={() => onOpen(comment.comicId, comment.chapterId)} type="button">
              <span className="recent-comment-location">
                <strong>{comment.comicTitle}</strong><span>›</span><strong>{comment.chapterTitle}</strong>
              </span>
              <span className="recent-comment-meta">
                <strong>{comment.displayName}</strong>
                <time dateTime={comment.createdAt}>
                  {new Date(comment.createdAt).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' })}
                </time>
              </span>
              <span className="recent-comment-content">{comment.content}</span>
            </button>
          ))}
        </div>}
    </section>
  );
}
