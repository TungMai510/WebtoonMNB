import { useEffect, useMemo, useState } from 'react';
import { apiRequest } from './api';
import type { Comic } from './types';
interface RecentComment { id:string; parentId:string|null; displayName:string; content:string; createdAt:string; isPinned:boolean; comicId:string; comicTitle:string; chapterId:string; chapterTitle:string; }
export default function RecentComments({ comics, onOpen }: { comics:Comic[]; onOpen:(comicId:string,chapterId:string)=>void }) {
 const [comments,setComments]=useState<RecentComment[]>([]),[displayName,setDisplayName]=useState(''),[content,setContent]=useState(''),[canModerate,setCanModerate]=useState(false);
 const [selectedComicId,setSelectedComicId]=useState(comics[0]?.id??''),[selectedChapterId,setSelectedChapterId]=useState(comics[0]?.chapters[0]?.id??'');
 const [replyTo,setReplyTo]=useState<RecentComment|null>(null),[replyContent,setReplyContent]=useState(''),[replyName,setReplyName]=useState('');
 const [loading,setLoading]=useState(true),[submitting,setSubmitting]=useState(false),[error,setError]=useState('');
 const selectedComic=useMemo(()=>comics.find(c=>c.id===selectedComicId),[comics,selectedComicId]);
 const selectedChapter=selectedComic?.chapters.find(c=>c.id===selectedChapterId);
 useEffect(()=>{let active=true;apiRequest<{comments:RecentComment[];canModerate:boolean}>('/api/comments/recent').then(r=>{if(active){setComments(r.comments);setCanModerate(r.canModerate)}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'Không thể tải bình luận.')}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[]);
 useEffect(()=>{if(!selectedComicId&&comics.length){setSelectedComicId(comics[0].id);setSelectedChapterId(comics[0].chapters[0]?.id??'');return}const c=comics.find(x=>x.id===selectedComicId);if(!c?.chapters.some(x=>x.id===selectedChapterId))setSelectedChapterId(c?.chapters[0]?.id??'')},[comics,selectedComicId,selectedChapterId]);
 async function submitNew(e:React.FormEvent<HTMLFormElement>){e.preventDefault();if(!selectedComic||!selectedChapter)return;setSubmitting(true);setError('');try{
 const path=`/api/comics/${encodeURIComponent(selectedComic.id)}/chapters/${encodeURIComponent(selectedChapter.id)}/comments`;
 const created=await apiRequest<{id:string;parentId:null;displayName:string;content:string;createdAt:string}>(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...(!canModerate?{displayName}:{}),content})});
 setComments(cur=>[{...created,comicId:selectedComic.id,comicTitle:selectedComic.title,chapterId:selectedChapter.id,chapterTitle:selectedChapter.title},...cur].slice(0,20));setContent('');
 }catch(e){setError(e instanceof Error?e.message:'Không thể gửi bình luận.')}finally{setSubmitting(false)}}
 async function submitReply(e:React.FormEvent<HTMLFormElement>){e.preventDefault();if(!replyTo)return;setSubmitting(true);setError('');try{
 const path=`/api/comics/${encodeURIComponent(replyTo.comicId)}/chapters/${encodeURIComponent(replyTo.chapterId)}/comments`;
 const created=await apiRequest<{id:string;parentId:string;displayName:string;content:string;createdAt:string}>(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...(!canModerate?{displayName:replyName||displayName}:{}),content:replyContent,parentId:replyTo.parentId||replyTo.id})});
 setComments(cur=>[{...created,comicId:replyTo.comicId,comicTitle:replyTo.comicTitle,chapterId:replyTo.chapterId,chapterTitle:replyTo.chapterTitle},...cur].slice(0,20));setReplyTo(null);setReplyContent('');
 }catch(e){setError(e instanceof Error?e.message:'Không thể gửi trả lời.')}finally{setSubmitting(false)}}
 async function remove(id:string){if(!window.confirm('Xóa bình luận này?'))return;try{await apiRequest('/api/admin/comments/'+encodeURIComponent(id),{method:'DELETE'});setComments(cur=>cur.filter(c=>c.id!==id&&c.parentId!==id))}catch(e){setError(e instanceof Error?e.message:'Không thể xóa bình luận.')}}
 async function togglePin(comment:RecentComment){try{const result=await apiRequest<{isPinned:boolean}>(`/api/admin/comments/${encodeURIComponent(comment.id)}/pin`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({isPinned:!comment.isPinned})});setComments(cur=>cur.map(item=>item.id===comment.id?{...item,isPinned:result.isPinned}:item).sort((a,b)=>Number(b.isPinned)-Number(a.isPinned)||Date.parse(b.createdAt)-Date.parse(a.createdAt)))}catch(e){setError(e instanceof Error?e.message:'Không thể ghim bình luận.')}}
 return <section className="recent-comments-section" aria-label="Thảo luận cộng đồng">
 <div className="recent-comments-heading"><p className="eyebrow">CỘNG ĐỒNG ĐỌC TRUYỆN</p><h2>Thảo luận cộng đồng</h2><p>Chia sẻ suy nghĩ hoặc phản biện ý kiến của người đọc khác.</p></div>
 <form className="chapter-comment-form recent-comment-compose" onSubmit={submitNew}>
 {loading?null:canModerate?<p className="chapter-comment-admin-note">Đang bình luận với tên <strong>Tác giả Bánh</strong>.</p>:<label>Biệt danh<input maxLength={40} onChange={e=>setDisplayName(e.target.value)} placeholder="Tên hiển thị của bạn" required value={displayName}/></label>}
 <div className="recent-comment-selectors"><label>Truyện<select value={selectedComicId} onChange={e=>{const c=comics.find(x=>x.id===e.target.value);setSelectedComicId(e.target.value);setSelectedChapterId(c?.chapters[0]?.id??'')}} required>{comics.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
 <label>Chương<select value={selectedChapterId} onChange={e=>setSelectedChapterId(e.target.value)} required>{(selectedComic?.chapters??[]).map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select></label></div>
 <label>Nội dung<textarea maxLength={1000} onChange={e=>setContent(e.target.value)} placeholder="Bạn muốn chia sẻ điều gì về chương truyện?" required rows={3} value={content}/></label>
 <div className="chapter-comment-form-footer"><span>Không cần tài khoản · Tối đa 1.000 ký tự</span><button className="button button-primary" disabled={loading||submitting||!selectedChapter} type="submit">{submitting?'Đang gửi…':'Đăng bình luận'}</button></div></form>
 {error&&<p className="chapter-comment-error" role="alert">{error}</p>}<div className="recent-comments-heading recent-comments-subheading"><h3>Bình luận mới nhất</h3></div>
 {loading?<p className="recent-comments-empty">Đang tải bình luận…</p>:comments.length===0?<p className="recent-comments-empty">Chưa có bình luận. Hãy mở đầu cuộc trò chuyện!</p>:
 <div className="recent-comments-list">{comments.map(c=><article className={c.parentId?'recent-comment-card is-reply':'recent-comment-card'} key={c.id}>
 <button className="recent-comment-open" onClick={()=>onOpen(c.comicId,c.chapterId)} type="button"><span className="recent-comment-location"><strong>{c.comicTitle}</strong><span>›</span><strong>{c.chapterTitle}</strong></span><span className="recent-comment-meta"><strong>{c.displayName}</strong>{c.isPinned&&<span className="comment-pinned-label">Đã ghim</span>}<time dateTime={c.createdAt}>{new Date(c.createdAt).toLocaleString('vi-VN',{dateStyle:'medium',timeStyle:'short'})}</time></span><span className="recent-comment-content">{c.parentId?'↳ Trả lời trong thảo luận: ':''}{c.content}</span></button>
 {canModerate&&!c.parentId&&<button className="chapter-comment-pin" onClick={()=>void togglePin(c)} type="button">{c.isPinned?'Bỏ ghim':'Ghim'}</button>}
 {canModerate&&<button className="chapter-comment-delete" onClick={()=>void remove(c.id)} type="button">Xóa</button>}
 {!c.parentId&&<button className="chapter-comment-reply" onClick={()=>{setReplyTo(c);setReplyContent('');setReplyName(displayName)}} type="button">Trả lời / Phản biện</button>}
 {replyTo?.id===c.id&&<form className="recent-reply-form" onSubmit={submitReply}>{!canModerate&&!loading&&<label>Biệt danh<input maxLength={40} onChange={e=>setReplyName(e.target.value)} required value={replyName}/></label>}<label>Ý kiến phản hồi<textarea maxLength={1000} onChange={e=>setReplyContent(e.target.value)} required rows={2} value={replyContent}/></label><div><button className="button button-primary" disabled={submitting} type="submit">Gửi trả lời</button><button className="chapter-comment-reply" onClick={()=>setReplyTo(null)} type="button">Hủy</button></div></form>}
 </article>)}</div>}</section>;
}