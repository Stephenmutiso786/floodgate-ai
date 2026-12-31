import React, { useEffect, useRef, useState } from 'react';
import { Camera, Compass, Heart, House, ImagePlus, Inbox, LockKeyhole, MessageCircle, MoreHorizontal, Play, Plus, Search, Send, Share2, ShieldAlert, UserMinus, UserPlus, Users, UserRound, Video, Volume2, VolumeX, X } from 'lucide-react';
import './social-home.css';
import './social-feed.css';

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

function Media({ item, api, publicOnly = false, controls = false, muted = true }) {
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
    ? <video ref={videoRef} className="social-media" src={src} playsInline muted={muted} loop controls={controls} preload="metadata" onClick={(event) => { if (controls) return; const video = event.currentTarget; if (video.paused) video.play().catch(() => {}); else video.pause(); }} />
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

export function PublicSocialHome({ onRequestAuth, onOpenTools }) {
  const [view, setView] = useState('for_you');
  const [posts, setPosts] = useState([]);
  const [stories, setStories] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [profile, setProfile] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [story, setStory] = useState(null);
  const [muted, setMuted] = useState(true);
  const [notice, setNotice] = useState('');
  const feedRef = useRef(null);
  const cursorRef = useRef(null);
  const loadingRef = useRef(false);
  const sharedPostRef = useRef(new URLSearchParams(window.location.search).get('social_post'));
  async function load(append = false) {
    if (loadingRef.current) return;
    loadingRef.current = true;
    if (append) setLoadingMore(true); else setLoading(true);
    try {
      const cursor = append && cursorRef.current ? `&before_id=${cursorRef.current}` : '';
      const [feed, storyRows] = await Promise.all([
        publicRequest(`/api/v1/social/feed?scope=for_you&limit=12${cursor}`),
        publicRequest('/api/v1/social/stories'),
      ]);
      let nextPosts = append ? [...posts, ...feed.posts] : feed.posts;
      if (!append && sharedPostRef.current) {
        try {
          const shared = await publicRequest(`/api/v1/social/posts/${encodeURIComponent(sharedPostRef.current)}`);
          nextPosts = [shared, ...nextPosts.filter((post) => post.id !== shared.id)];
        } catch (error) { setNotice(`Shared post could not be opened: ${error.message}`); }
      }
      setPosts(nextPosts);
      cursorRef.current = feed.next_before_id || null; setHasMore(Boolean(feed.next_before_id)); setStories(storyRows);
      if (sharedPostRef.current) window.setTimeout(() => feedRef.current?.querySelector(`[data-post-id="${sharedPostRef.current}"]`)?.scrollIntoView({ block: 'start' }), 80);
    } catch (error) { setNotice(error.message); }
    finally { loadingRef.current = false; setLoading(false); setLoadingMore(false); }
  }
  useEffect(() => { load(); }, []);
  async function searchProfiles(event) {
    event?.preventDefault?.();
    const term = search.trim().replace(/^@/, '');
    if (term.length < 2) { setProfiles([]); return; }
    try { setProfiles((await publicRequest(`/api/v1/social/profiles/search?q=${encodeURIComponent(term)}`)).users); }
    catch (error) { setNotice(error.message); }
  }
  async function openProfile(username) {
    try { setProfile(await publicRequest(`/api/v1/social/profiles/${encodeURIComponent(username)}`)); setView('profile'); }
    catch (error) { setNotice(error.message); }
  }
  function selectPost(post) {
    setPosts((current) => [post, ...current.filter((item) => item.id !== post.id)]);
    setView('for_you');
    window.setTimeout(() => feedRef.current?.querySelector(`[data-post-id="${post.id}"]`)?.scrollIntoView({ block: 'start' }), 80);
  }
  function join(reason = 'Create an account to follow people, comment, and start private chats.', mode = 'register') {
    onRequestAuth?.(reason, mode);
  }
  const items = [
    { id: 'for_you', label: 'Home', icon: House },
    { id: 'discover', label: 'Discover', icon: Compass },
    { id: 'create', label: 'Create', icon: Plus },
    { id: 'inbox', label: 'Inbox', icon: Inbox },
    { id: 'profile', label: 'Profile', icon: UserRound },
  ];
  function choose(id) {
    if (id === 'create') { join('Create a FLOOD GATE account to post photos, videos, and stories.'); return; }
    if (id === 'inbox' || id === 'profile') { join(`Sign in to use your ${id === 'inbox' ? 'private inbox' : 'community profile'}.`, 'login'); return; }
    setView(id);
  }
  return <div className="fg-social-app fg-social-public">
    <aside className="fg-social-sidebar" aria-label="Public community navigation"><button className="fg-social-brand" onClick={() => setView('for_you')}><span className="fg-brand-mark">F</span><span><b>FLOOD GATE</b><small>COMMUNITY</small></span></button><nav>{items.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? 'active' : ''} onClick={() => choose(id)}><Icon size={19} /><span>{label}</span></button>)}</nav><div className="fg-sidebar-bottom"><button onClick={onOpenTools}>Open public tools</button><button onClick={() => window.open('/api/v1/social/guidelines', '_blank', 'noopener')}>Community guidelines</button><button onClick={() => join('Join FLOOD GATE to post, follow, message, and report content.')}>Sign in or register</button></div></aside>
    <main className="fg-social-main">
      {(view === 'for_you' || view === 'following') && <header className="fg-desktop-feed-head"><button className={view === 'following' ? 'active' : ''} onClick={() => join('Sign in to see posts from accounts you follow.', 'login')}>Following</button><i /><button className={view === 'for_you' ? 'active' : ''} onClick={() => setView('for_you')}>For you</button></header>}
      <header className="fg-mobile-header"><button aria-label="Open public tools" onClick={onOpenTools}><span className="fg-brand-mark">F</span></button><div className="fg-feed-switch"><button onClick={() => join('Sign in to see posts from accounts you follow.', 'login')}>Following</button><i /><button className={view === 'for_you' ? 'active' : ''} onClick={() => setView('for_you')}>For you</button></div><button aria-label="Discover" onClick={() => setView('discover')}><Search size={21} /></button></header>
      {view === 'for_you' && <>
        {stories.length > 0 && <div className="fg-stories-strip"><button className="fg-story-add" onClick={() => join('Create an account to share a story.')}><span><Plus size={18} /></span><small>Your story</small></button>{stories.slice(0, 12).map((row) => <button key={row.id} className="fg-story-person" onClick={() => setStory(row)}><span><Avatar author={row.author} size="story" /></span><small>@{row.author.username}</small></button>)}</div>}
        <div className="fg-feed-scroll" ref={feedRef} onScroll={(event) => { const node = event.currentTarget; if (hasMore && !loadingMore && node.scrollHeight - node.scrollTop - node.clientHeight < 450) load(true); }}>
          {posts.map((post) => <FeedPost key={post.id} post={post} guest publicOnly api={null} user={null} muted={muted} onMute={() => setMuted((value) => !value)} onComments={() => join('Sign in to comment on this community post.', 'login')} onFollow={() => join('Create an account to follow this creator.')} onReport={() => join('Sign in to report content for moderator review.', 'login')} onProfile={openProfile} />)}
          {loading && <div className="fg-feed-loading">Loading public community posts…</div>}
          {!loading && !posts.length && <section className="fg-feed-empty"><span><Users size={25} /></span><h2>No public posts yet</h2><p>Community photos and videos will appear here when members share them.</p><button onClick={() => join('Create an account to share a post.')}>Join the community</button></section>}
          {notice && <div className="fg-public-notice" role="status">{notice}</div>}
          {hasMore && !loadingMore && <button className="fg-load-more" onClick={() => load(true)}>Load older posts</button>}
        </div>
      </>}
      {view === 'discover' && <section className="fg-discover-view"><header><span>FLOOD GATE COMMUNITY</span><h1>Discover</h1><p>Explore public posts and find community members.</p></header><form className="fg-discover-search" onSubmit={searchProfiles}><Search size={19} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search usernames" aria-label="Search usernames" /><button>Search</button></form>{profiles.length > 0 && <div className="fg-profile-results">{profiles.map((row) => <article key={row.id}><button className="fg-result-main" onClick={() => openProfile(row.username)}><Avatar author={row} /><span><b>@{row.username}</b><small>{row.full_name}</small></span></button><button className="fg-follow-cta" onClick={() => join('Create an account to follow this creator.')}>Follow</button></article>)}</div>}<div className="fg-explore-heading"><h2>Public posts</h2><button onClick={() => setView('for_you')}>Open feed</button></div><div className="fg-explore-grid">{posts.slice(0, 18).map((post) => <button key={post.id} onClick={() => selectPost(post)}><Media item={post} publicOnly muted /><span>{post.media_kind === 'video' && <Play size={16} fill="currentColor" />}{post.likes.toLocaleString()} likes</span></button>)}{!posts.length && <p>No public posts to explore yet.</p>}</div></section>}
      {view === 'profile' && profile && <section className="fg-profile-view"><header><span>PUBLIC COMMUNITY PROFILE</span><h1>@{profile.username}</h1><button onClick={() => join('Create an account to follow this creator.')}>Follow</button></header><div className="fg-profile-summary"><Avatar author={profile} size="large" /><div><h2>{profile.full_name}</h2><p>{profile.bio || 'FLOOD GATE community member'}</p><div><b>{profile.post_count ?? profile.posts.length}</b> posts <b>{profile.followers}</b> followers <b>{profile.following}</b> following</div></div></div><div className="fg-profile-posts">{profile.posts.map((post) => <button key={post.id} onClick={() => selectPost(post)}><Media item={post} publicOnly muted /><span>{post.media_kind === 'video' && <Play size={16} fill="currentColor" />} {post.likes.toLocaleString()} likes</span></button>)}{!profile.posts.length && <p>No public posts on this profile yet.</p>}</div></section>}
      {view === 'profile' && !profile && <section className="fg-discover-view"><p>Choose a public creator from Discover to see their profile.</p><button onClick={() => setView('discover')}>Discover people</button></section>}
    </main>
    <nav className="fg-mobile-nav" aria-label="Public community navigation">{items.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? 'active' : ''} onClick={() => choose(id)}>{id === 'create' ? <span className="fg-create-nav"><Icon size={20} /></span> : <Icon size={20} />}<small>{label}</small></button>)}</nav>
    {story && <div className="social-story-viewer" role="dialog" aria-modal="true" onMouseDown={() => setStory(null)}><div onMouseDown={(event) => event.stopPropagation()}><button onClick={() => setStory(null)} aria-label="Close story"><X size={18} /></button><div className="social-story-viewer-media"><Media item={story} publicOnly controls /></div><p><b>@{story.author.username}</b> {story.caption}</p><small>Expires {new Date(story.expires_at).toLocaleString()}</small></div></div>}
  </div>;
}

function FeedPost({ post, api, user, guest = false, publicOnly = false, muted, onMute, onComments, onFollow, onReport, onDelete, onProfile }) {
  const [liked, setLiked] = useState(Boolean(post.liked_by_me));
  const [likes, setLikes] = useState(post.likes || 0);
  const [notice, setNotice] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { setLiked(Boolean(post.liked_by_me)); setLikes(post.likes || 0); }, [post.id, post.liked_by_me, post.likes]);
  async function toggleLike() {
    try {
      const result = guest
        ? await publicRequest(`/api/v1/social/public/posts/${post.id}/like`, { method: 'POST' })
        : await api(`/api/v1/social/posts/${post.id}/like`, { method: 'POST' });
      setLiked(result.liked); setLikes(result.likes);
    } catch (error) { setNotice(error.message); }
  }
  async function share() {
    const url = new URL(window.location.href);
    url.searchParams.set('social_post', post.id);
    const payload = { title: `FLOOD GATE · @${post.author?.username || 'community'}`, text: post.caption || 'Community post on FLOOD GATE', url: url.toString() };
    try {
      if (navigator.share) await navigator.share(payload);
      else { await navigator.clipboard.writeText(payload.url); setNotice('Post link copied.'); }
    } catch (error) { if (error.name !== 'AbortError') setNotice('Could not share this post from this browser.'); }
  }
  const author = post.author || {};
  const followLabel = author.following_me ? 'Following' : author.follow_pending ? 'Requested' : 'Follow';
  return <article className="fg-feed-post" data-post-id={post.id}>
    <Media item={post} api={api} publicOnly={guest || publicOnly} muted={muted} />
    <div className="fg-video-gradient" aria-hidden="true" />
    <div className="fg-post-meta">
      <button className="fg-author-name" onClick={() => onProfile(author.username)}><b>@{author.username || 'community'}</b>{author.identity_status === 'verified' && <span className="fg-verified-mark" aria-label="Identity reviewed">✓</span>}</button>
      <p>{post.caption || ' '}</p>
      <small>FLOOD GATE community · {timeLabel(post.created_at)}</small>
      <span className="fg-post-watermark">FLOOD GATE</span>
    </div>
    <aside className="fg-post-actions" aria-label="Post actions">
      <div className="fg-author-action"><button className="fg-avatar-button" onClick={() => onProfile(author.username)}><Avatar author={author} /></button>{(!user || author.id !== user.id) && <button className={`fg-follow-dot ${author.following_me ? 'following' : ''}`} onClick={() => onFollow(post)} aria-label={followLabel} title={followLabel}>{author.following_me ? <span>✓</span> : author.follow_pending ? <span>…</span> : <Plus size={14} />}</button>}</div>
      <button className={`fg-action-button ${liked ? 'liked' : ''}`} onClick={toggleLike} aria-pressed={liked} aria-label={`${likes} likes`}><Heart size={27} fill={liked ? 'currentColor' : 'none'} /><small>{likes.toLocaleString()}</small></button>
      <button className="fg-action-button" onClick={() => onComments(post)} aria-label={`${post.comments || 0} comments`}><MessageCircle size={26} /><small>{(post.comments || 0).toLocaleString()}</small></button>
      <button className="fg-action-button" onClick={share} aria-label="Share post"><Share2 size={25} /><small>Share</small></button>
      {post.media_kind === 'video' && <button className="fg-action-button" onClick={onMute} aria-label={muted ? 'Turn sound on' : 'Mute video'}>{muted ? <VolumeX size={23} /> : <Volume2 size={23} />}<small>Sound</small></button>}
      <div className="fg-post-menu-wrap"><button className="fg-action-button" onClick={() => setMenuOpen((open) => !open)} aria-label="More post options"><MoreHorizontal size={24} /><small>More</small></button>{menuOpen && <div className="fg-post-menu"><button onClick={() => { setMenuOpen(false); onReport(post); }}>Report</button>{user && author.id === user.id && <button onClick={() => { setMenuOpen(false); onDelete(post); }}>Delete post</button>}</div>}</div>
    </aside>
    {notice && <button className="fg-action-notice" onClick={() => setNotice('')} role="status">{notice}</button>}
  </article>;
}

export default function SocialHome({ api, user, flash, showError, onRequestAuth, onOpenWorkspace }) {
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
  const [activeCommentPost, setActiveCommentPost] = useState(null);
  const [comments, setComments] = useState([]);
  const [commentText, setCommentText] = useState('');
  const [commentsBusy, setCommentsBusy] = useState(false);
  const [followRequests, setFollowRequests] = useState([]);
  const [isPrivate, setIsPrivate] = useState(Boolean(user.is_private));
  const [busy, setBusy] = useState(false);
  const [feedLoading, setFeedLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createKind, setCreateKind] = useState('post');
  const [muted, setMuted] = useState(true);
  const [profile, setProfile] = useState(null);
  const feedRef = useRef(null);
  const cursorRef = useRef(null);
  const loadingRef = useRef(false);
  const pendingPostRef = useRef(new URLSearchParams(window.location.search).get('social_post'));

  async function loadFeed(scope = view, append = false) {
    if (loadingRef.current) return;
    loadingRef.current = true; setFeedLoading(true);
    try {
      const before = append && cursorRef.current ? `&before_id=${cursorRef.current}` : '';
      const queryScope = scope === 'following' ? 'following' : 'for_you';
      const [feed, storyRows, requests] = await Promise.all([
        api(`/api/v1/social/feed?scope=${queryScope}&limit=12${before}`),
        api('/api/v1/social/stories'),
        api('/api/v1/social/follow-requests'),
      ]);
      let nextPosts = append ? [...posts, ...feed.posts] : feed.posts;
      const sharedId = pendingPostRef.current;
      if (!append && sharedId) {
        try {
          const sharedPost = await api(`/api/v1/social/posts/${encodeURIComponent(sharedId)}`);
          nextPosts = [sharedPost, ...nextPosts.filter((post) => post.id !== sharedPost.id)];
        } catch (error) { showError?.(`Shared post could not be opened: ${error.message}`); }
      }
      setPosts(nextPosts); setStories(storyRows); setFollowRequests(requests);
      cursorRef.current = feed.next_before_id || null; setHasMore(Boolean(feed.next_before_id));
      if (sharedId) window.setTimeout(() => feedRef.current?.querySelector(`[data-post-id="${sharedId}"]`)?.scrollIntoView({ block: 'start' }), 80);
    } catch (error) { if (error.status !== 401) showError?.(error.message); }
    finally { loadingRef.current = false; setFeedLoading(false); }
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
  useEffect(() => {
    if (view === 'for_you' || view === 'following') loadFeed(view);
    if (view === 'discover' && !posts.length) loadFeed('for_you');
  }, [view, user.id]);
  useEffect(() => {
    if (view !== 'inbox') return undefined;
    loadConversations();
    const timer = window.setInterval(loadConversations, 8000);
    return () => window.clearInterval(timer);
  }, [view]);
  useEffect(() => {
    if (!conversationId || view !== 'inbox') return undefined;
    loadMessages(conversationId);
    const timer = window.setInterval(() => loadMessages(conversationId), 4000);
    return () => window.clearInterval(timer);
  }, [conversationId, view]);

  async function searchProfiles(event) {
    event?.preventDefault?.();
    if (search.trim().length < 2) { setProfiles([]); return; }
    try { const result = await api(`/api/v1/social/profiles/search?q=${encodeURIComponent(search.trim().replace(/^@/, ''))}`); setProfiles(result.users); }
    catch (error) { showError?.(error.message); }
  }
  async function follow(profileRow) {
    try {
      const result = await api(`/api/v1/social/profiles/${encodeURIComponent(profileRow.username)}/follow`, { method: 'POST' });
      const patch = { following_me: result.status === 'active', follow_pending: result.status === 'pending' };
      setProfiles((rows) => rows.map((row) => row.id === profileRow.id ? { ...row, ...patch } : row));
      setPosts((rows) => rows.map((post) => post.author?.id === profileRow.id ? { ...post, author: { ...post.author, ...patch } } : post));
      setProfile((row) => row?.id === profileRow.id ? { ...row, ...patch } : row);
      flash?.(result.status === 'pending' ? `Follow request sent to @${profileRow.username}.` : `Following @${profileRow.username}.`);
    } catch (error) { showError?.(error.message); }
  }
  async function unfollow(profileRow) {
    try {
      await api(`/api/v1/social/profiles/${encodeURIComponent(profileRow.username)}/follow`, { method: 'DELETE' });
      const patch = { following_me: false, follow_pending: false };
      setProfiles((rows) => rows.map((row) => row.id === profileRow.id ? { ...row, ...patch } : row));
      setPosts((rows) => rows.map((post) => post.author?.id === profileRow.id ? { ...post, author: { ...post.author, ...patch } } : post));
      setProfile((row) => row?.id === profileRow.id ? { ...row, ...patch } : row);
      flash?.(`Unfollowed @${profileRow.username}.`);
    } catch (error) { showError?.(error.message); }
  }
  async function block(profileRow) {
    if (!window.confirm(`Block @${profileRow.username}? You will stop seeing one another’s posts and chats.`)) return;
    try {
      await api(`/api/v1/social/profiles/${encodeURIComponent(profileRow.username)}/block`, { method: 'POST' });
      setProfiles((rows) => rows.filter((row) => row.id !== profileRow.id));
      setPosts((rows) => rows.filter((post) => post.author?.id !== profileRow.id));
      flash?.(`@${profileRow.username} is blocked.`);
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
    try {
      const row = await api(`/api/v1/social/conversations/${encodeURIComponent(username)}`, { method: 'POST' });
      setChatUsername(''); setConversationId(row.id); setView('inbox'); await loadConversations();
    } catch (error) { showError?.(error.message); }
  }
  async function sendMessage(event) {
    event.preventDefault();
    if (!messageText.trim() || !conversationId) return;
    setBusy(true);
    try {
      const created = await api(`/api/v1/social/conversations/${conversationId}/messages`, { method: 'POST', body: { body: messageText } });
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
  async function openComments(post) {
    setActiveCommentPost(post); setComments([]); setCommentText('');
    try { setComments(await api(`/api/v1/social/posts/${post.id}/comments`)); }
    catch (error) { showError?.(error.message); }
  }
  async function sendComment(event) {
    event.preventDefault();
    if (!activeCommentPost || !commentText.trim()) return;
    setCommentsBusy(true);
    try {
      const row = await api(`/api/v1/social/posts/${activeCommentPost.id}/comments`, { method: 'POST', body: { body: commentText } });
      setComments((current) => [...current, row]); setCommentText('');
      setPosts((current) => current.map((post) => post.id === activeCommentPost.id ? { ...post, comments: (post.comments || 0) + 1 } : post));
    } catch (error) { showError?.(error.message); }
    finally { setCommentsBusy(false); }
  }
  async function openProfile(username = user.username) {
    if (!username) return;
    try { setProfile(await api(`/api/v1/social/profiles/${encodeURIComponent(username)}`)); setView('profile'); }
    catch (error) { showError?.(error.message); }
  }
  async function shareStory(created) { setStories((rows) => [created, ...rows.filter((row) => row.id !== created.id)]); setCreateOpen(false); }
  async function sharePost(created) { setPosts((rows) => [created, ...rows.filter((row) => row.id !== created.id)]); setCreateOpen(false); setView('for_you'); flash?.('Post published to Home.'); }
  async function loadOlder() { if (hasMore) await loadFeed(view, true); }
  const navItems = [
    { id: 'for_you', label: 'Home', icon: House },
    { id: 'discover', label: 'Discover', icon: Compass },
    { id: 'create', label: 'Create', icon: Plus },
    { id: 'inbox', label: 'Inbox', icon: Inbox },
    { id: 'profile', label: 'Profile', icon: UserRound },
  ];
  function selectNav(id) {
    if (id === 'create') { setCreateKind('post'); setCreateOpen(true); return; }
    if (id === 'profile') { openProfile(user.username); return; }
    if (id === 'for_you') setView('for_you');
    else setView(id);
  }
  function openPost(post) {
    pendingPostRef.current = String(post.id);
    setView('for_you');
    window.setTimeout(() => feedRef.current?.querySelector(`[data-post-id="${post.id}"]`)?.scrollIntoView({ block: 'start' }), 80);
  }

  return <div className="fg-social-app">
    <aside className="fg-social-sidebar" aria-label="FLOOD GATE community navigation">
      <button className="fg-social-brand" onClick={() => setView('for_you')}><span className="fg-brand-mark">F</span><span><b>FLOOD GATE</b><small>COMMUNITY</small></span></button>
      <nav>{navItems.map(({ id, label, icon: Icon }) => <button key={id} className={view === id || (id === 'for_you' && view === 'following') ? 'active' : ''} onClick={() => selectNav(id)}><Icon size={19} /><span>{label}</span>{id === 'inbox' && conversations.some((row) => row.unread_count > 0) && <i />}</button>)}</nav>
      {!!followRequests.length && <section className="fg-follow-requests"><b>Follow requests · {followRequests.length}</b>{followRequests.slice(0, 3).map((row) => <div key={row.id}><span>@{row.user.username}</span><button onClick={() => acceptFollow(row.id)}>Accept</button></div>)}</section>}
      <div className="fg-sidebar-bottom"><button onClick={() => onOpenWorkspace?.()}>Open FLOOD GATE tools</button><button onClick={() => window.open('/api/v1/social/guidelines', '_blank', 'noopener')}>Community guidelines</button></div>
    </aside>
    <main className="fg-social-main">
      {(view === 'for_you' || view === 'following') && <header className="fg-desktop-feed-head"><button className={view === 'following' ? 'active' : ''} onClick={() => setView('following')}>Following</button><i /><button className={view === 'for_you' ? 'active' : ''} onClick={() => setView('for_you')}>For you</button></header>}
      <header className="fg-mobile-header"><button aria-label="Open Flood Gate tools" onClick={() => onOpenWorkspace?.()}><span className="fg-brand-mark">F</span></button><div className="fg-feed-switch" role="tablist" aria-label="Feed selection"><button className={view === 'following' ? 'active' : ''} onClick={() => setView('following')}>Following</button><i /><button className={view === 'for_you' ? 'active' : ''} onClick={() => setView('for_you')}>For you</button></div><button aria-label="Discover" onClick={() => setView('discover')}><Search size={21} /></button></header>
      {(view === 'for_you' || view === 'following') && <>
        {stories.length > 0 && <div className="fg-stories-strip"><button className="fg-story-add" onClick={() => { setCreateKind('story'); setCreateOpen(true); }}><span><Plus size={18} /></span><small>Your story</small></button>{stories.slice(0, 12).map((item) => <button key={item.id} className="fg-story-person" onClick={() => setStory(item)}><span><Avatar author={item.author} size="story" /></span><small>@{item.author.username}</small></button>)}</div>}
        <div className="fg-feed-scroll" ref={feedRef} onScroll={(event) => { const node = event.currentTarget; if (hasMore && !feedLoading && node.scrollHeight - node.scrollTop - node.clientHeight < 450) loadOlder(); }}>
          {posts.map((post) => <FeedPost key={post.id} post={post} api={api} user={user} muted={muted} onMute={() => setMuted((value) => !value)} onComments={openComments} onFollow={(row) => row.author.following_me ? unfollow(row.author) : follow(row.author)} onReport={reportPost} onDelete={deletePost} onProfile={openProfile} />)}
          {!posts.length && !feedLoading && <section className="fg-feed-empty"><span><Users size={25} /></span><h2>{view === 'following' ? 'Your Following feed is quiet' : 'Your community feed is ready'}</h2><p>{view === 'following' ? 'Follow FLOOD GATE community members to see their posts here.' : 'When people share community photos and videos, they appear here.'}</p><button onClick={() => setView(view === 'following' ? 'discover' : 'discover')}>Find people</button><button className="secondary" onClick={() => { setCreateKind('post'); setCreateOpen(true); }}>Create a post</button></section>}
          {feedLoading && <div className="fg-feed-loading">Loading community posts…</div>}
          {hasMore && !feedLoading && <button className="fg-load-more" onClick={loadOlder}>Load more posts</button>}
        </div>
      </>}
      {view === 'discover' && <section className="fg-discover-view">
        <header><span>FLOOD GATE COMMUNITY</span><h1>Discover</h1><p>Find people and explore public community posts.</p></header>
        <form className="fg-discover-search" onSubmit={searchProfiles}><Search size={19} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search usernames" aria-label="Search usernames" /><button type="submit">Search</button></form>
        {profiles.length > 0 && <div className="fg-profile-results">{profiles.map((row) => <article key={row.id}><button className="fg-result-main" onClick={() => openProfile(row.username)}><Avatar author={row} /><span><b>@{row.username}</b><small>{row.full_name}</small></span></button>{row.following_me ? <button className="fg-follow-state" onClick={() => unfollow(row)}>Following</button> : <button className="fg-follow-cta" onClick={() => follow(row)}>{row.follow_pending ? 'Requested' : 'Follow'}</button>}<button className="fg-block-cta" aria-label={`Block ${row.username}`} onClick={() => block(row)}><LockKeyhole size={15} /></button></article>)}</div>}
        <div className="fg-explore-heading"><h2>Community posts</h2><button onClick={() => setView('for_you')}>Open feed</button></div>
        <div className="fg-explore-grid">{posts.slice(0, 12).map((post) => <button key={post.id} onClick={() => openPost(post)}><Media item={post} api={api} muted /><span>{post.media_kind === 'video' && <Play size={16} fill="currentColor" />}{post.likes.toLocaleString()} likes</span></button>)}{!posts.length && <p>No public posts to explore yet.</p>}</div>
        {!!followRequests.length && <section className="fg-requests-mobile"><h2>Follow requests</h2>{followRequests.map((row) => <div key={row.id}><span>@{row.user.username}</span><button onClick={() => acceptFollow(row.id)}>Accept</button></div>)}</section>}
      </section>}
      {view === 'inbox' && <section className="fg-inbox-view">
        <header><div><span>PRIVATE MESSAGES</span><h1>Inbox</h1></div><form onSubmit={startChat}><input value={chatUsername} onChange={(event) => setChatUsername(event.target.value)} placeholder="Start chat by username" autoComplete="off" aria-label="Username to start a chat" /><button disabled={!chatUsername.trim()}><Plus size={17} />New</button></form></header>
        <div className="fg-inbox-body"><div className="fg-conversation-list">{conversations.map((row) => <button key={row.id} className={row.id === conversationId ? 'active' : ''} onClick={() => { setConversationId(row.id); loadMessages(row.id); }}><Avatar author={row.partner} /><span><b>@{row.partner.username}</b><small>{row.last_message || 'Start the conversation'}</small></span>{row.unread_count > 0 && <i>{row.unread_count}</i>}</button>)}{!conversations.length && <p>No private chats yet. Search for a friend and follow each other to start a chat.</p>}</div>
          <section className="fg-chat-thread">{conversationId ? <><div className="fg-chat-thread-head"><b>{conversations.find((row) => row.id === conversationId)?.partner?.username ? `@${conversations.find((row) => row.id === conversationId).partner.username}` : 'Conversation'}</b><small>Messages are private between mutual follows.</small></div><div className="fg-chat-messages">{messages.map((message) => <article key={message.id} className={message.sender_id === user.id ? 'mine' : ''}><p>{message.body}</p><small>{timeLabel(message.created_at)}</small></article>)}{!messages.length && <p className="fg-chat-empty">Say hello.</p>}</div><form onSubmit={sendMessage}><input value={messageText} onChange={(event) => setMessageText(event.target.value)} placeholder="Write a message…" maxLength="4000" /><button disabled={busy || !messageText.trim()} aria-label="Send message"><Send size={18} /></button></form></> : <div className="fg-chat-empty"><MessageCircle size={29} /><b>Your private chats</b><span>Open a conversation with a friend by username.</span></div>}</section>
        </div>
      </section>}
      {view === 'profile' && <section className="fg-profile-view">
        <header><span>YOUR COMMUNITY PROFILE</span><h1>@{profile?.username || user.username}</h1><button onClick={() => onOpenWorkspace?.()}>FLOOD GATE tools</button></header>
        <div className="fg-profile-summary"><Avatar author={profile || user} size="large" /><div><h2>{profile?.full_name || user.full_name}</h2><p>{profile?.bio || 'Flood Gate community member'}</p><div><b>{profile?.post_count ?? profile?.posts?.length ?? 0}</b> posts <b>{profile?.followers || 0}</b> followers <b>{profile?.following || 0}</b> following</div></div></div>
        {profile?.username !== user.username && profile && <div className="fg-profile-follow"><button className={profile.following_me ? 'following' : ''} onClick={() => profile.following_me ? unfollow(profile) : follow(profile)}>{profile.following_me ? 'Following' : profile.follow_pending ? 'Requested' : 'Follow'}</button><button onClick={() => block(profile)}><LockKeyhole size={15} />Block</button></div>}
        {profile?.username === user.username && <><label className="fg-private-setting"><span><b>Private profile</b><small>Approve new followers before they see your posts.</small></span><input type="checkbox" checked={isPrivate} onChange={changePrivacy} /></label><button className="fg-create-profile-post" onClick={() => { setCreateKind('post'); setCreateOpen(true); }}><Plus size={18} />Create a post</button>{!!followRequests.length && <section className="fg-profile-requests"><h2>Follow requests · {followRequests.length}</h2>{followRequests.map((row) => <div key={row.id}><span>@{row.user.username}</span><button onClick={() => acceptFollow(row.id)}>Accept</button></div>)}</section>}</>}
        <div className="fg-profile-posts">{profile?.posts?.map((post) => <button key={post.id} onClick={() => openPost(post)}><Media item={post} api={api} muted /><span>{post.media_kind === 'video' && <Play size={16} fill="currentColor" />} {post.likes.toLocaleString()} likes</span></button>)}{profile && !profile.posts?.length && <p>No posts on this profile yet.</p>}{!profile && <p>Loading profile…</p>}</div>
      </section>}
    </main>
    <nav className="fg-mobile-nav" aria-label="Community navigation">{navItems.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? 'active' : ''} onClick={() => selectNav(id)} aria-current={view === id ? 'page' : undefined}>{id === 'create' ? <span className="fg-create-nav"><Icon size={20} /></span> : <Icon size={20} />}<small>{label}</small></button>)}</nav>
    {createOpen && <div className="fg-dialog-scrim" role="presentation" onMouseDown={() => setCreateOpen(false)}><section className="fg-create-dialog" role="dialog" aria-modal="true" aria-label={createKind === 'story' ? 'Create a story' : 'Create a post'} onMouseDown={(event) => event.stopPropagation()}><header><button onClick={() => setCreateOpen(false)} aria-label="Close composer"><X size={20} /></button><b>Create</b><span /><button className="fg-dialog-story-toggle" onClick={() => setCreateKind(createKind === 'story' ? 'post' : 'story')}>{createKind === 'story' ? 'Post instead' : 'Add story'}</button></header><UploadComposer api={api} kind={createKind} onCreated={createKind === 'story' ? shareStory : sharePost} flash={flash} showError={showError} /></section></div>}
    {story && <div className="social-story-viewer" role="dialog" aria-modal="true" onMouseDown={() => setStory(null)}><div onMouseDown={(event) => event.stopPropagation()}><button onClick={() => setStory(null)} aria-label="Close story"><X size={18} /></button><div className="social-story-viewer-media"><Media item={story} api={api} controls /></div><p><b>@{story.author.username}</b> {story.caption}</p><small>Expires {new Date(story.expires_at).toLocaleString()}</small></div></div>}
    {activeCommentPost && <div className="fg-sheet-scrim" role="presentation" onMouseDown={() => setActiveCommentPost(null)}><section className="fg-comments-sheet" role="dialog" aria-modal="true" aria-label="Post comments" onMouseDown={(event) => event.stopPropagation()}><header><b>Comments · {activeCommentPost.comments || 0}</b><button onClick={() => setActiveCommentPost(null)} aria-label="Close comments"><X size={19} /></button></header><div className="fg-comments-list">{comments.map((row) => <article key={row.id}><Avatar author={row.author} size="small" /><p><b>@{row.author?.username}</b> {row.body}<small>{timeLabel(row.created_at)}</small></p></article>)}{!comments.length && !commentsBusy && <p className="fg-no-comments">No comments yet. Start the conversation.</p>}</div><form onSubmit={sendComment}><Avatar author={user} size="small" /><input value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder="Add a comment…" maxLength="1200" /><button disabled={commentsBusy || !commentText.trim()} aria-label="Post comment"><Send size={17} /></button></form></section></div>}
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
