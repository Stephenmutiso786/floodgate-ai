import React, { useEffect, useRef, useState } from 'react';
import { Camera, Heart, ImagePlus, LockKeyhole, MessageCircle, MoreHorizontal, Play, Send, ShieldAlert, UserMinus, UserPlus, Users, Video, X } from 'lucide-react';
import './social-home.css';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

async function publicRequest(path, init = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...init,
    headers: { 'X-FG-Request': 'web', ...(init.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : body.detail?.message || `Request failed (${response.status}).`);
  return body;
}

function timeLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const hours = Math.max(0, Math.floor((Date.now() - date.getTime()) / 3600000));
  return hours < 1 ? 'just now' : hours < 24 ? `${hours}h ago` : date.toLocaleDateString();
}

function Avatar({ author, size = 'normal' }) {
  return <span className={`social-avatar ${size}`}>{(author?.username || author?.full_name || 'F').slice(0, 1).toUpperCase()}</span>;
}

function Media({ item, api, publicOnly = false, controls = false }) {
  const [src, setSrc] = useState('');
  const videoRef = useRef(null);
  const apiRef = useRef(api);
  apiRef.current = api;
  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    if (!api || publicOnly) {
      setSrc(`${API_BASE}${item.media_url}`);
      return () => {};
    }
    apiRef.current(item.media_url, { responseType: 'blob' }).then((blob) => {
      if (!alive) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    }).catch(() => {});
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [item.media_url, publicOnly]);
  useEffect(() => {
    if (!videoRef.current || !src) return undefined;
    const video = videoRef.current;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio > 0.55) video.play().catch(() => {});
        else video.pause();
      }
    }, { threshold: [0, 0.55, 1] });
    observer.observe(video);
    return () => observer.disconnect();
  }, [src]);
  if (!src) return <div className="social-media-loading" aria-label="Loading watermarked media" />;
  return item.media_kind === 'video'
    ? <video ref={videoRef} className="social-media" src={src} playsInline muted loop controls={controls} preload="metadata" />
    : <img className="social-media" src={src} alt="Community post" loading="lazy" />;
}

function PostCard({ post, api, guest = false, userId, onAuth, onUpdate, onReport, onDelete }) {
  const [liked, setLiked] = useState(Boolean(post.liked_by_me));
  const [likes, setLikes] = useState(post.likes || 0);
  const [comments, setComments] = useState(null);
  const [commentText, setCommentText] = useState('');
  const [commentBusy, setCommentBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => { setLiked(Boolean(post.liked_by_me)); setLikes(post.likes || 0); }, [post.id, post.liked_by_me, post.likes]);
  async function toggleLike() {
    if (guest) {
      try {
        const result = await publicRequest(`/api/v1/social/public/posts/${post.id}/like`, { method: 'POST' });
        setLiked(result.liked); setLikes(result.likes);
      } catch (error) { setNotice(error.message); }
      return;
    }
    try {
      const result = await api(`/api/v1/social/posts/${post.id}/like`, { method: 'POST' });
      setLiked(result.liked); setLikes(result.likes);
    } catch (error) { setNotice(error.message); }
  }
  async function loadComments() {
    if (guest) { onAuth?.('Sign in to join the conversation.'); return; }
    if (comments) { setComments(null); return; }
    try { setComments(await api(`/api/v1/social/posts/${post.id}/comments`)); }
    catch (error) { setNotice(error.message); }
  }
  async function sendComment(event) {
    event.preventDefault();
    if (!commentText.trim()) return;
    setCommentBusy(true);
    try {
      const row = await api(`/api/v1/social/posts/${post.id}/comments`, { method: 'POST', body: { body: commentText } });
      setComments((rows) => [...(rows || []), row]); setCommentText('');
      onUpdate?.({ ...post, comments: (post.comments || 0) + 1 });
    } catch (error) { setNotice(error.message); }
    finally { setCommentBusy(false); }
  }
  return <article className="social-post-card" data-post-id={post.id}>
    <header className="social-post-header"><Avatar author={post.author} /><div className="social-post-byline"><b>@{post.author?.username || 'community'}</b><small>{post.author?.full_name} · {timeLabel(post.created_at)}</small></div><details className="social-post-menu"><summary aria-label="Post options"><MoreHorizontal size={19} /></summary><div><button onClick={() => guest ? onAuth?.('Sign in to report a post.') : onReport(post)}>Report post</button>{!guest && post.author?.id === userId && <button onClick={() => onDelete?.(post)}>Delete my post</button>}</div></details></header>
    {post.caption && <p className="social-post-caption">{post.caption}</p>}
    <div className="social-media-frame"><Media item={post} api={api} publicOnly={guest} /></div>
    <footer className="social-post-actions"><button className={liked ? 'liked' : ''} onClick={toggleLike} aria-pressed={liked}><Heart size={19} fill={liked ? 'currentColor' : 'none'} />{likes.toLocaleString()}</button><button onClick={loadComments}><MessageCircle size={19} />{post.comments || 0}</button><span className="social-watermark-note">Watermarked · FLOOD GATE</span></footer>
    {notice && <p className="social-inline-notice" role="status">{notice}</p>}
    {comments && <section className="social-comments"><div className="social-comments-list">{comments.length ? comments.map((comment) => <p key={comment.id}><b>@{comment.author?.username}</b> {comment.body}</p>) : <p className="social-subtle">No comments yet.</p>}</div><form onSubmit={sendComment}><input value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder="Write a comment…" maxLength="1200" /><button className="social-icon-button" disabled={commentBusy || !commentText.trim()} aria-label="Send comment"><Send size={15} /></button></form></section>}
  </article>;
}

function Stories({ stories, onOpen }) {
  return <section className="social-stories" aria-label="Stories"><div className="social-stories-head"><b>Stories</b><small>Disappear after 24 hours</small></div><div className="social-stories-row">{stories.map((story) => <button key={story.id} className="social-story" onClick={() => onOpen(story)}><span className="social-story-ring"><Avatar author={story.author} size="story" /></span><b>@{story.author.username}</b></button>)}{!stories.length && <span className="social-subtle">No current stories. Share a short update to get started.</span>}</div></section>;
}

function UploadComposer({ api, kind = 'post', onCreated, showError, flash }) {
  const [file, setFile] = useState(null);
  const [caption, setCaption] = useState('');
  const [mediaKind, setMediaKind] = useState('image');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!file) { setPreview(''); return undefined; }
    const value = URL.createObjectURL(file); setPreview(value);
    return () => URL.revokeObjectURL(value);
  }, [file]);
  async function submit(event) {
    event.preventDefault();
    if (!file) { showError?.('Select an image or video first.'); return; }
    const body = new FormData(); body.append('media', file); body.append('media_kind', mediaKind); body.append('caption', caption);
    setBusy(true);
    try {
      const created = await api(`/api/v1/social/${kind === 'story' ? 'stories' : 'posts'}`, { method: 'POST', body });
      setFile(null); setCaption(''); setMediaKind('image'); onCreated?.(created);
      flash?.(kind === 'story' ? 'Story added. It will expire after 24 hours.' : 'Post published with compressed, FLOOD GATE watermarked media.');
    } catch (error) { showError?.(error.message); }
    finally { setBusy(false); }
  }
  return <form className="social-composer" onSubmit={submit}>
    <div className="social-composer-heading"><span className="social-composer-icon">{kind === 'story' ? <Camera size={18} /> : <ImagePlus size={18} />}</span><div><b>{kind === 'story' ? 'Add a story' : 'Share with the community'}</b><small>Images and videos are compressed and watermarked before they are saved.</small></div></div>
    <label className="social-caption-label"><span>{kind === 'story' ? 'Story text' : 'Caption'}</span><textarea value={caption} onChange={(event) => setCaption(event.target.value)} rows={kind === 'story' ? 2 : 3} maxLength={kind === 'story' ? 500 : 2200} placeholder={kind === 'story' ? 'What is happening today?' : 'Share a moment or a useful update…'} /></label>
    <div className="social-upload-controls"><select aria-label="Media type" value={mediaKind} onChange={(event) => { setMediaKind(event.target.value); setFile(null); }}><option value="image">Photo</option><option value="video">Video · up to 60 seconds</option></select><label className="social-file-pick">{mediaKind === 'video' ? <Video size={16} /> : <ImagePlus size={16} />}Choose {mediaKind}<input type="file" accept={mediaKind === 'video' ? 'video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,image/webp'} onChange={(event) => setFile(event.target.files?.[0] || null)} /></label>{file && <small>{file.name} · {(file.size / (1024 * 1024)).toFixed(1)} MB</small>}<button className="primary" disabled={busy || !file}>{busy ? 'Processing…' : kind === 'story' ? 'Share story' : 'Post'}</button></div>
    {preview && <div className="social-upload-preview">{mediaKind === 'video' ? <video src={preview} controls muted /> : <img src={preview} alt="Selected media preview" />}<button type="button" className="social-preview-remove" onClick={() => setFile(null)} aria-label="Remove selected media"><X size={15} /></button></div>}
    <p className="social-media-limit">Images: up to 15 MB · videos: up to 30 MB and 60 seconds · posts stay visible until you remove them.</p>
  </form>;
}

export function PublicSocialHome({ onRequestAuth }) {
  const [posts, setPosts] = useState([]);
  const [stories, setStories] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [beforeId, setBeforeId] = useState(null);
  const [openedStory, setOpenedStory] = useState(null);
  async function load(append = false) {
    setLoading(true); setError('');
    try {
      const [feed, storyRows] = await Promise.all([
        publicRequest(`/api/v1/social/feed?${append && beforeId ? `before_id=${beforeId}&` : ''}limit=12`),
        publicRequest('/api/v1/social/stories'),
      ]);
      setPosts((current) => append ? [...current, ...feed.posts] : feed.posts);
      setBeforeId(feed.next_before_id || null); setStories(storyRows);
    } catch (reason) { setError(reason.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  return <div className="public-social-home"><div className="public-social-heading"><div><span className="profile-card-kicker">FLOOD GATE COMMUNITY</span><h2>Home</h2><p>Public posts and stories from community members. Sign in to post, follow people, comment, and message friends.</p></div><button className="primary" onClick={() => onRequestAuth?.('Create an account to post, follow and message people.', 'register')}>Join FLOOD GATE</button></div>
    <div className="public-social-grid"><div className="social-feed-column"><Stories stories={stories} onOpen={setOpenedStory} />{error && <div className="social-error">{error}</div>}{posts.map((post) => <PostCard key={post.id} post={post} guest onAuth={(reason) => onRequestAuth?.(reason)} />)}{loading && <div className="social-empty">Loading community posts…</div>}{!loading && !posts.length && !error && <div className="social-empty"><Users size={22} /><b>No public posts yet</b><span>When a community member shares a post, it will appear here.</span></div>}{beforeId && !loading && <button className="secondary social-load-more" onClick={() => load(true)}>Load older posts</button>}</div><aside className="social-public-aside"><section><span className="profile-card-kicker">COMMUNITY GUIDELINES</span><h3>Share with care</h3><ul><li>Respect people and their privacy.</li><li>Only share media you have permission to post.</li><li>Report abuse or harmful content for moderator review.</li></ul><button className="text-button" onClick={() => onRequestAuth?.('Sign in to report content and use community tools.')}>Sign in for community tools <LockKeyhole size={14} /></button></section><section className="social-trust-note"><ShieldAlert size={17} /><p>Posts are community submissions. FLOOD GATE does not automatically verify user claims or detect every copyright, nudity, or harmful-content violation.</p></section></aside></div>
    {openedStory && <div className="social-story-viewer" role="dialog" aria-modal="true" onMouseDown={() => setOpenedStory(null)}><div onMouseDown={(event) => event.stopPropagation()}><button onClick={() => setOpenedStory(null)} aria-label="Close story"><X size={18} /></button><div className="social-story-viewer-media"><Media item={openedStory} publicOnly controls /></div><p><b>@{openedStory.author.username}</b> {openedStory.caption}</p><small>Expires {new Date(openedStory.expires_at).toLocaleString()}</small></div></div>}
  </div>;
}

export default function SocialHome({ api, user, flash, showError, onRequestAuth }) {
  const [view, setView] = useState('for_you');
  const [posts, setPosts] = useState([]);
  const [stories, setStories] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messageText, setMessageText] = useState('');
  const [chatUsername, setChatUsername] = useState('');
  const [profiles, setProfiles] = useState([]);
  const [search, setSearch] = useState('');
  const [story, setStory] = useState(null);
  const [followRequests, setFollowRequests] = useState([]);
  const [isPrivate, setIsPrivate] = useState(Boolean(user.is_private));
  const [busy, setBusy] = useState(false);
  const feedRef = useRef(null);

  async function loadFeed(scope = view) {
    try {
      const [feed, storyRows, requests] = await Promise.all([
        api(`/api/v1/social/feed?scope=${scope === 'following' ? 'following' : 'for_you'}&limit=18`),
        api('/api/v1/social/stories'),
        api('/api/v1/social/follow-requests'),
      ]);
      setPosts(feed.posts); setStories(storyRows); setFollowRequests(requests);
    } catch (error) { if (error.status !== 401) showError?.(error.message); }
  }
  async function loadConversations() {
    try { setConversations(await api('/api/v1/social/conversations')); }
    catch (error) { showError?.(error.message); }
  }
  async function loadMessages(id = conversationId) {
    if (!id) return;
    try { setMessages(await api(`/api/v1/social/conversations/${id}/messages?limit=120`)); }
    catch (error) { showError?.(error.message); }
  }
  useEffect(() => { loadFeed(view); }, [view, user.id]);
  useEffect(() => {
    if (view !== 'chats') return undefined;
    loadConversations();
    const timer = window.setInterval(loadConversations, 8000);
    return () => window.clearInterval(timer);
  }, [view]);
  useEffect(() => {
    if (!conversationId || view !== 'chats') return undefined;
    loadMessages(conversationId);
    const timer = window.setInterval(() => loadMessages(conversationId), 4000);
    return () => window.clearInterval(timer);
  }, [conversationId, view]);

  async function searchProfiles(event) {
    event?.preventDefault?.();
    if (search.trim().length < 2) return;
    try { const result = await api(`/api/v1/social/profiles/search?q=${encodeURIComponent(search.trim().replace(/^@/, ''))}`); setProfiles(result.users); }
    catch (error) { showError?.(error.message); }
  }
  async function follow(profile) {
    try {
      const result = await api(`/api/v1/social/profiles/${encodeURIComponent(profile.username)}/follow`, { method: 'POST' });
      setProfiles((rows) => rows.map((row) => row.id === profile.id ? { ...row, following_me: result.status === 'active', follow_pending: result.status === 'pending' } : row));
      flash?.(result.status === 'pending' ? `Follow request sent to @${profile.username}.` : `Following @${profile.username}.`);
      loadFeed(view);
    } catch (error) { showError?.(error.message); }
  }
  async function unfollow(profile) {
    try { await api(`/api/v1/social/profiles/${encodeURIComponent(profile.username)}/follow`, { method: 'DELETE' });
      setProfiles((rows) => rows.map((row) => row.id === profile.id ? { ...row, following_me: false, follow_pending: false } : row));
      flash?.(`Unfollowed @${profile.username}.`); loadFeed(view);
    } catch (error) { showError?.(error.message); }
  }
  async function block(profile) {
    if (!window.confirm(`Block @${profile.username}? You will stop seeing one another’s posts and chats.`)) return;
    try { await api(`/api/v1/social/profiles/${encodeURIComponent(profile.username)}/block`, { method: 'POST' });
      setProfiles((rows) => rows.filter((row) => row.id !== profile.id)); flash?.(`@${profile.username} is blocked.`); loadFeed(view);
    } catch (error) { showError?.(error.message); }
  }
  async function acceptFollow(id) {
    try { await api(`/api/v1/social/follow-requests/${id}/accept`, { method: 'POST' }); setFollowRequests((rows) => rows.filter((row) => row.id !== id)); flash?.('Follow request accepted.'); }
    catch (error) { showError?.(error.message); }
  }
  async function startChat(event) {
    event.preventDefault();
    const username = chatUsername.trim().replace(/^@/, '');
    if (!username) return;
    try { const row = await api(`/api/v1/social/conversations/${encodeURIComponent(username)}`, { method: 'POST' });
      setChatUsername(''); setConversationId(row.id); setView('chats'); await loadConversations();
    } catch (error) { showError?.(error.message); }
  }
  async function sendMessage(event) {
    event.preventDefault();
    if (!messageText.trim() || !conversationId) return;
    setBusy(true);
    try { const created = await api(`/api/v1/social/conversations/${conversationId}/messages`, { method: 'POST', body: { body: messageText } });
      setMessages((rows) => [...rows, created]); setMessageText(''); loadConversations();
    } catch (error) { showError?.(error.message); }
    finally { setBusy(false); }
  }
  async function changePrivacy(event) {
    const checked = event.target.checked;
    setIsPrivate(checked);
    try { await api('/api/v1/social/privacy', { method: 'PATCH', body: { is_private: checked } }); flash?.(checked ? 'Your profile is private. New followers must be approved.' : 'Your profile and posts are public.'); }
    catch (error) { setIsPrivate(!checked); showError?.(error.message); }
  }
  async function reportPost(post) {
    const reason = window.prompt('Why are you reporting this post? Enter harassment, hate, nudity, spam, copyright, privacy, or other.');
    if (!reason) return;
    try { await api('/api/v1/social/reports', { method: 'POST', body: { post_id: post.id, reason } }); flash?.('Report sent to the FLOOD GATE moderation queue.'); }
    catch (error) { showError?.(error.message); }
  }
  async function deletePost(post) {
    if (!window.confirm('Delete this post? This removes the stored media and its comments.')) return;
    try { await api(`/api/v1/social/posts/${post.id}`, { method: 'DELETE' }); setPosts((rows) => rows.filter((row) => row.id !== post.id)); flash?.('Post deleted.'); }
    catch (error) { showError?.(error.message); }
  }
  async function uploadStory(created) { setStories((rows) => [created, ...rows.filter((row) => row.id !== created.id)]); }

  return <div className="social-home">
    <div className="social-home-heading"><div><span className="profile-card-kicker">FLOOD GATE COMMUNITY</span><h1>Home</h1><p>Share photos and short videos, follow people, and talk privately with mutual follows.</p></div><button className="secondary" onClick={() => setView(view === 'chats' ? 'for_you' : 'chats')}><MessageCircle size={16} />{view === 'chats' ? 'Back to feed' : 'Chats'}</button></div>
    <div className="social-layout"><div className="social-main-column">
      <div className="social-view-tabs" role="tablist"><button className={view === 'for_you' ? 'active' : ''} onClick={() => setView('for_you')}>For you</button><button className={view === 'following' ? 'active' : ''} onClick={() => setView('following')}>Following</button><button className={view === 'chats' ? 'active' : ''} onClick={() => setView('chats')}>Messages</button></div>
      {view !== 'chats' ? <>
        <Stories stories={stories} onOpen={setStory} />
        <UploadComposer api={api} onCreated={(post) => { setPosts((rows) => [post, ...rows]); feedRef.current?.scrollIntoView({ behavior: 'smooth' }); }} flash={flash} showError={showError} />
        <UploadComposer api={api} kind="story" onCreated={uploadStory} flash={flash} showError={showError} />
        <div className="social-feed-stack" ref={feedRef}>{posts.map((post) => <PostCard key={post.id} post={post} api={api} userId={user.id} onReport={reportPost} onDelete={deletePost} />)}{!posts.length && <div className="social-empty"><Users size={24} /><b>{view === 'following' ? 'No posts from your follows yet' : 'Your community feed is ready'}</b><span>{view === 'following' ? 'Follow people to see their public posts here.' : 'Share a photo or short video to start the conversation.'}</span></div>}</div>
      </> : <section className="social-chat-panel"><div className="social-chat-list"><form className="social-new-chat" onSubmit={startChat}><label>Start a chat with a friend by username<input value={chatUsername} onChange={(event) => setChatUsername(event.target.value)} placeholder="@username" autoComplete="off" /></label><button className="primary" disabled={!chatUsername.trim()}><Send size={15} />Open chat</button><small>Both accounts must follow each other. Private messages are not public posts.</small></form><div className="social-conversations">{conversations.map((row) => <button key={row.id} className={row.id === conversationId ? 'active' : ''} onClick={() => { setConversationId(row.id); loadMessages(row.id); }}><Avatar author={row.partner} /><span><b>@{row.partner.username}</b><small>{row.last_message}</small></span></button>)}{!conversations.length && <p className="social-subtle">No chats yet. Find a friend by username after you both follow each other.</p>}</div></div><section className="social-chat-thread">{conversationId ? <><div className="social-chat-messages">{messages.map((message) => <article key={message.id} className={message.sender_id === user.id ? 'mine' : ''}><p>{message.body}</p><small>{timeLabel(message.created_at)}</small></article>)}{!messages.length && <p className="social-subtle">Send the first message.</p>}</div><form onSubmit={sendMessage}><input value={messageText} onChange={(event) => setMessageText(event.target.value)} placeholder="Write a private message…" maxLength="4000" /><button className="primary" disabled={busy || !messageText.trim()} aria-label="Send message"><Send size={16} /></button></form></> : <div className="social-chat-placeholder"><MessageCircle size={26} /><b>Your private chats</b><span>Choose a conversation or enter a friend’s username.</span></div>}</section></section>}
    </div><aside className="social-side-column">
      <section className="social-side-card"><div className="social-side-profile"><Avatar author={user} /><div><b>{user.full_name}</b><small>@{user.username}</small></div></div><label className="social-switch"><input type="checkbox" checked={isPrivate} onChange={changePrivacy} /><span>Private profile</span></label><small>Private profiles require approval for new followers. Public posts can be seen without signing in.</small></section>
      <section className="social-side-card"><h3>Find people</h3><form className="social-search-users" onSubmit={searchProfiles}><input aria-label="Search users by username" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search @username" /><button className="social-icon-button" aria-label="Search users"><Users size={16} /></button></form>{profiles.map((profile) => <article className="social-search-result" key={profile.id}><Avatar author={profile} size="small" /><span><b>@{profile.username}</b><small>{profile.full_name}</small></span>{profile.following_me ? <button title="Unfollow" onClick={() => unfollow(profile)}><UserMinus size={15} /></button> : profile.follow_pending ? <small>Requested</small> : <button title="Follow" onClick={() => follow(profile)}><UserPlus size={15} /></button>}<button className="social-block-button" title="Block account" onClick={() => block(profile)}><LockKeyhole size={13} /></button></article>)}</section>
      {!!followRequests.length && <section className="social-side-card"><h3>Follow requests <span className="social-count-pill">{followRequests.length}</span></h3>{followRequests.map((request) => <div className="social-follow-request" key={request.id}><span>@{request.user.username}</span><button onClick={() => acceptFollow(request.id)}>Approve</button></div>)}</section>}
      <section className="social-side-card"><h3>Community guidelines</h3><p>Respect people, protect private information, and only share media you have permission to post.</p><button className="text-button" onClick={() => window.open('/api/v1/social/guidelines', '_blank', 'noopener')}>Read the full guidelines <ShieldAlert size={14} /></button></section>
    </aside></div>
    {story && <div className="social-story-viewer" role="dialog" aria-modal="true" onMouseDown={() => setStory(null)}><div onMouseDown={(event) => event.stopPropagation()}><button onClick={() => setStory(null)} aria-label="Close story"><X size={18} /></button><div className="social-story-viewer-media"><Media item={story} api={api} controls /></div><p><b>@{story.author.username}</b> {story.caption}</p><small>Expires {new Date(story.expires_at).toLocaleString()}</small></div></div>}
  </div>;
}

export function UsernameSetup({ api, user, onComplete }) {
  const [username, setUsername] = useState((user.full_name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24));
  const [suggestions, setSuggestions] = useState([]);
  const [available, setAvailable] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const normalized = username.trim().toLowerCase();
    if (normalized.length < 3 || !/^[a-z0-9_]+$/.test(normalized)) { setAvailable(null); setSuggestions([]); return undefined; }
    let alive = true;
    const timer = window.setTimeout(() => api(`/api/v1/auth/usernames/suggestions?username=${encodeURIComponent(normalized)}`)
      .then((result) => { if (alive) { setAvailable(result.available); setSuggestions(result.suggestions || []); } })
      .catch(() => { if (alive) { setAvailable(null); setSuggestions([]); } }), 180);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [username]);
  async function save(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { onComplete(await api('/api/v1/auth/username', { method: 'PUT', body: { username } })); }
    catch (reason) { setError(reason.message); if (reason.suggestions?.length) setSuggestions(reason.suggestions); }
    finally { setBusy(false); }
  }
  return <main className="username-setup"><section><span className="profile-card-kicker">ONE LAST PROFILE STEP</span><h1>Choose your username</h1><p>Your unique username helps people find you, follow you, and start a private chat when you follow each other.</p><form onSubmit={save}><label className="field">Username<input value={username} onChange={(event) => { setUsername(event.target.value.toLowerCase()); setError(''); }} minLength="3" maxLength="24" pattern="[A-Za-z0-9_]+" required autoComplete="username" /><small>3–24 letters, numbers, or underscores</small></label>{available === true && <p className="username-available">This username is available.</p>}{available === false && <div className="username-suggestions"><b>That username is taken. Try one of these:</b>{suggestions.map((item) => <button type="button" key={item} onClick={() => setUsername(item)}>@{item}</button>)}</div>}{error && <p className="form-error">{error}</p>}<button className="primary" disabled={busy || available === false || available === null}>{busy ? 'Saving…' : 'Save username and continue'}</button></form></section></main>;
}

export function AccountRestriction({ api, user, onUpdated, onSignOut }) {
  const [data, setData] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/api/v1/social/me/appeal').then(setData).catch((error) => setMessage(error.message)); }, [user.id]);
  async function appeal(event) {
    event.preventDefault(); setBusy(true); setMessage('');
    try { await api('/api/v1/social/me/appeal', { method: 'POST', body: { message } }); setMessage('Your appeal has been submitted for moderator review.'); setData(await api('/api/v1/social/me/appeal')); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }
  async function reactivate() {
    try { onUpdated(await api('/api/v1/auth/reactivate', { method: 'POST' })); }
    catch (error) { setMessage(error.message); }
  }
  return <main className="username-setup"><section><span className="profile-card-kicker">ACCOUNT ACCESS</span><h1>{user.account_status === 'deactivated' ? 'Your account is deactivated' : 'Your account is restricted'}</h1><p>{user.account_status === 'deactivated' ? 'Your profile and posts are hidden. Sign in to reactivate this account.' : 'A FLOOD GATE Super Admin restricted this account after a community review. You can read the action and submit an appeal.'}</p>{message && <p className="social-inline-notice" role="status">{message}</p>}{user.account_status === 'deactivated' ? <button className="primary" onClick={reactivate}>Reactivate account</button> : <><div className="social-moderation-history">{data?.actions?.map((action) => <article key={action.id}><b>{action.action.toUpperCase()}</b><p>{action.reason}</p><small>{timeLabel(action.created_at)}{action.expires_at ? ` · ends ${new Date(action.expires_at).toLocaleString()}` : ''}</small></article>)}</div>{data?.appeals?.map((item) => <article className="social-appeal-record" key={item.id}><b>Appeal {item.status}</b><p>{item.message}</p>{item.reviewer_note && <small>Moderator note: {item.reviewer_note}</small>}</article>)}{!data?.appeals?.some((item) => item.status === 'pending') && <form onSubmit={appeal}><label className="field">Your appeal<textarea value={message} onChange={(event) => setMessage(event.target.value)} minLength="20" maxLength="2000" rows="5" required /></label><button className="primary" disabled={busy || message.trim().length < 20}>{busy ? 'Submitting…' : 'Submit appeal'}</button></form>}</>}<button className="text-button" onClick={onSignOut}>Sign out</button></section></main>;
}

export function CommunitySafety({ api, flash, showError }) {
  const [reports, setReports] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    try { const [nextReports, nextAppeals] = await Promise.all([api('/api/v1/social/admin/reports'), api('/api/v1/social/admin/appeals')]); setReports(nextReports); setAppeals(nextAppeals); }
    catch (error) { showError?.(error.message); }
  }
  useEffect(() => { load(); }, []);
  async function reviewReport(row, decision) {
    try { await api(`/api/v1/social/admin/reports/${row.id}?status_value=${decision}`, { method: 'PATCH' }); setReports((items) => items.map((item) => item.id === row.id ? { ...item, status: decision } : item)); flash?.(`Report marked ${decision}.`); }
    catch (error) { showError?.(error.message); }
  }
  async function action(row, actionName) {
    const targetId = row.reported_user?.id;
    if (!targetId) { showError?.('This report has no account to action.'); return; }
    const actionReason = reason.trim() || window.prompt(`Reason for ${actionName} (at least 10 characters):`) || '';
    if (actionReason.trim().length < 10) { showError?.('Enter a moderation reason with at least 10 characters.'); return; }
    if (actionName === 'close' && !window.confirm(`Permanently close @${row.reported_user.username}'s FLOOD GATE account? They can still submit an appeal.`)) return;
    setBusy(true);
    try { await api('/api/v1/social/admin/actions', { method: 'POST', body: { user_id: targetId, report_id: row.id, action: actionName, reason: actionReason, suspension_hours: actionName === 'suspend' ? 24 : null } }); setReason(''); flash?.(`Account action recorded: ${actionName}.`); load(); }
    catch (error) { showError?.(error.message); }
    finally { setBusy(false); }
  }
  async function hidePost(row, hidden) {
    if (!row.post) return;
    const actionReason = reason.trim() || window.prompt(`${hidden ? 'Hide' : 'Restore'} this post. Enter the moderation reason:`) || '';
    if (actionReason.trim().length < 10) { showError?.('Enter a moderation reason with at least 10 characters.'); return; }
    try { await api(`/api/v1/social/admin/posts/${row.post.id}/hide?hidden=${hidden}&reason=${encodeURIComponent(actionReason)}`, { method: 'POST' }); setReports((items) => items.map((item) => item.id === row.id ? { ...item, post: { ...item.post, is_hidden: hidden } } : item)); flash?.(hidden ? 'Post hidden from public feeds.' : 'Post restored to public feeds.'); }
    catch (error) { showError?.(error.message); }
  }
  async function reviewAppeal(row, status) {
    const note = window.prompt(`Moderator note for the ${status} appeal (at least 10 characters):`) || '';
    if (note.trim().length < 10) return;
    try { await api(`/api/v1/social/admin/appeals/${row.id}/review`, { method: 'POST', body: { status, reviewer_note: note } }); flash?.(`Appeal ${status}.`); load(); }
    catch (error) { showError?.(error.message); }
  }
  return <div className="community-safety"><div className="command-heading"><div><span className="command-eyebrow"><i /> SUPER ADMIN MODERATION</span><h1>Community safety</h1><p>Review user reports, record warnings, suspend or close accounts, and decide appeals.</p></div><button className="secondary" onClick={load}>Refresh queue</button></div><section className="panel social-moderation-guide"><ShieldAlert size={18} /><p>Moderation decisions and reasons are saved to the audit log. Warnings keep accounts active. Timed suspensions block posting until they expire. Closed users can still appeal.</p></section><section className="panel"><h2>Open content reports</h2><label className="field">Moderation reason used for an action<input value={reason} onChange={(event) => setReason(event.target.value)} maxLength="1000" placeholder="Describe the guideline and evidence reviewed…" /></label>{reports.length ? reports.map((row) => <article className="social-report-row" key={row.id}><div className="social-report-head"><span className={`state-tag ${row.status}`}>{row.status}</span><b>{row.reason.replaceAll('_', ' ')}</b><small>{new Date(row.created_at).toLocaleString()}</small></div><p>Reported by @{row.reporter?.username || 'unknown'} · Account: @{row.reported_user?.username || 'unknown'}</p>{row.details && <p>{row.details}</p>}{row.post && <div className="social-reported-post"><b>Post #{row.post.id}</b><p>{row.post.caption || '(no caption)'}</p><small>{row.post.is_hidden ? 'Currently hidden' : 'Currently public'}</small></div>}<div className="social-moderation-actions"><button onClick={() => reviewReport(row, 'dismissed')}>Dismiss report</button><button onClick={() => reviewReport(row, 'reviewed')}>Mark reviewed</button>{row.post && <button onClick={() => hidePost(row, !row.post.is_hidden)}>{row.post.is_hidden ? 'Restore post' : 'Hide post'}</button>}{row.reported_user && <><button onClick={() => action(row, 'warn')}>Issue warning</button><button disabled={busy} onClick={() => action(row, 'suspend')}>Suspend 24 hours</button><button className="danger-button" disabled={busy} onClick={() => action(row, 'close')}>Close account</button></>}</div></article>) : <p className="social-subtle">No reports have been submitted.</p>}</section><section className="panel"><h2>Appeals</h2>{appeals.length ? appeals.map((row) => <article className="social-report-row" key={row.id}><div className="social-report-head"><span className={`state-tag ${row.status}`}>{row.status}</span><b>@{row.user?.username}</b><small>{new Date(row.created_at).toLocaleString()}</small></div><p>{row.message}</p>{row.status === 'pending' && <div className="social-moderation-actions"><button onClick={() => reviewAppeal(row, 'accepted')}>Accept and restore</button><button className="danger-button" onClick={() => reviewAppeal(row, 'rejected')}>Reject appeal</button></div>}</article>) : <p className="social-subtle">No appeals have been submitted.</p>}</section></div>;
}
