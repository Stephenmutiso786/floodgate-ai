import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, AtSign, BadgeCheck, Bell, Camera, ChevronRight, CloudRain, Compass, Download, FileVideo, Heart, House, ImagePlus, Inbox, KeyRound, LayoutGrid, LockKeyhole, MessageCircle, MoreHorizontal, Music2, Play, Plus, RefreshCw, Search, Send, Settings as SettingsIcon, ShieldAlert, UserMinus, UserPlus, Users, UserRound, Video, Volume2, VolumeX, X } from 'lucide-react';
import './social-home.css';
import './social-feed.css';
import SocialToolPanel from './SocialToolPanel.jsx';
import CommunityGuidelines from './CommunityGuidelines.jsx';
import API_BASE from './apiBase.js';
import { apiConnectionMessage, fetchApi } from './apiFetch.js';
import PwaInstallButton from './PwaInstallButton.jsx';

async function publicRequest(path, init = {}) {
  let response;
  try {
    response = await fetchApi(`${API_BASE}${path}`, {
      credentials: 'include',
      ...init,
      headers: { 'X-FG-Request': 'web', ...(init.headers || {}) },
    });
  } catch (cause) {
    const error = new Error(apiConnectionMessage(`${API_BASE}${path}`));
    error.cause = cause;
    throw error;
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : body.detail?.message || `Request failed (${response.status}).`);
  return body;
}

function createScopedSocialApi(accessToken) {
  return async function scopedApi(path, options = {}) {
    const { responseType, onUploadProgress, ...requestOptions } = options;
    const isFormData = typeof FormData !== 'undefined' && requestOptions.body instanceof FormData;
    if (isFormData && typeof onUploadProgress === 'function') {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(requestOptions.method || 'POST', `${API_BASE}${path}`);
        xhr.withCredentials = true;
        xhr.setRequestHeader('X-FG-Request', 'web');
        xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
        Object.entries(requestOptions.headers || {}).forEach(([name, value]) => xhr.setRequestHeader(name, value));
        xhr.upload.addEventListener('progress', (event) => {
          if (event.lengthComputable) onUploadProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        });
        xhr.addEventListener('load', () => {
          let payload = {};
          try { payload = JSON.parse(xhr.responseText || '{}'); } catch { /* keep the request error below */ }
          if (xhr.status < 200 || xhr.status >= 300) {
            reject(new Error(typeof payload.detail === 'string' ? payload.detail : payload.detail?.message || `Request failed (${xhr.status}).`));
            return;
          }
          resolve(payload);
        });
        xhr.addEventListener('error', () => reject(new Error('The upload could not reach FLOOD GATE. Check your connection and retry.')));
        xhr.addEventListener('abort', () => reject(new Error('The upload was cancelled.')));
        if (requestOptions.signal) {
          if (requestOptions.signal.aborted) { xhr.abort(); return; }
          requestOptions.signal.addEventListener('abort', () => xhr.abort(), { once: true });
        }
        xhr.send(requestOptions.body);
      });
    }
    const response = await fetchApi(`${API_BASE}${path}`, {
      ...requestOptions,
      credentials: 'include',
      headers: { ...(requestOptions.body && typeof requestOptions.body !== 'string' && !isFormData ? { 'Content-Type': 'application/json' } : {}),
        'X-FG-Request': 'web', Authorization: `Bearer ${accessToken}`, ...(requestOptions.headers || {}) },
      body: requestOptions.body && typeof requestOptions.body !== 'string' && !isFormData
        ? JSON.stringify(requestOptions.body) : requestOptions.body,
    });
    if (responseType === 'blob') {
      if (!response.ok) {
        const failure = await response.json().catch(() => ({}));
        throw new Error(failure.detail || `Request failed (${response.status}).`);
      }
      return response.blob();
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : `Request failed (${response.status}).`);
    return payload;
  };
}

function timeLabel(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const hours = Math.max(0, Math.floor((Date.now() - date.getTime()) / 3600000));
  return hours < 1 ? 'just now' : hours < 24 ? `${hours}h ago` : date.toLocaleDateString();
}

function PostCaption({ caption, mentions = [], onProfile }) {
  const parts = String(caption || '').split(/(@[A-Za-z0-9_]{3,24}|#[A-Za-z0-9_]{1,64})/g);
  return <>{parts.map((part, index) => part.startsWith('@') && /^@[A-Za-z0-9_]{3,24}$/.test(part)
    ? <button type="button" className="fg-caption-mention" key={`${index}-${part}`} onClick={(event) => { event.stopPropagation(); onProfile?.(part.slice(1)); }}>{part}{mentions.find((person) => person.username?.toLowerCase() === part.slice(1).toLowerCase())?.badge_verified === true && <BadgeCheck className="fg-verified-mark" aria-label="Verified account" title="Verified FLOOD GATE account" />}</button>
    : part.startsWith('#') ? <span className="fg-caption-hashtag" key={`${index}-${part}`}>{part}</span> : part)}</>;
}

function PhotoMusicAction({ post, api, publicOnly, onNotice }) {
  const playerRef = useRef(null);
  const objectUrlRef = useRef('');
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => () => {
    const player = playerRef.current;
    if (player) { player.pause(); player.removeAttribute('src'); }
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
  }, [post.id]);
  async function toggleMusic() {
    try {
      let player = playerRef.current;
      if (!player) {
        setLoading(true);
        const blob = api && !publicOnly
          ? await api(post.audio_url, { responseType: 'blob' })
          : await fetch(`${API_BASE}${post.audio_url}`, { credentials: 'include', headers: { 'X-FG-Request': 'web' } })
            .then(async (response) => {
              if (!response.ok) throw new Error(`Soundtrack could not be loaded (${response.status}).`);
              return response.blob();
            });
        objectUrlRef.current = URL.createObjectURL(blob);
        player = new Audio(objectUrlRef.current);
        player.loop = true;
        player.addEventListener('play', () => setPlaying(true));
        player.addEventListener('pause', () => setPlaying(false));
        playerRef.current = player;
        setReady(true);
      }
      if (player.paused) {
        await player.play();
        setPlaying(true);
      } else {
        player.pause();
        setPlaying(false);
      }
    } catch (error) {
      setReady(Boolean(playerRef.current));
      onNotice?.(playerRef.current ? 'Sound is ready. Tap Sound again to play.' : error.message || 'Could not load this soundtrack.');
    } finally { setLoading(false); }
  }
  return <button className={`fg-action-button fg-photo-music ${playing ? 'playing' : ''}`} onClick={toggleMusic}
    aria-label={playing ? 'Pause photo soundtrack' : loading ? 'Loading photo soundtrack' : 'Play photo soundtrack'} title={post.audio_title || 'Photo soundtrack'}>
    {playing ? <Volume2 size={23} /> : <Music2 size={23} />}<small>{loading ? 'Loading' : playing ? 'Music' : ready ? 'Ready' : 'Sound'}</small>
  </button>;
}

function Avatar({ author, size = 'normal', api = null, publicOnly = false, refreshKey = 0 }) {
  const [src, setSrc] = useState('');
  const apiRef = useRef(api);
  apiRef.current = api;
  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    const picturePath = author?.profile_picture_url || (author?.has_profile_picture && author?.username
      ? `/api/v1/social/profiles/${encodeURIComponent(author.username)}/picture?v=${encodeURIComponent(author.updated_at || '')}`
      : null);
    const path = picturePath ? `${picturePath}${picturePath.includes('?') ? '&' : '?'}refresh=${refreshKey}` : null;
    if (!path) { setSrc(''); return () => {}; }
    if (!apiRef.current || publicOnly) { setSrc(`${API_BASE}${path}`); return () => {}; }
    apiRef.current(path, { responseType: 'blob' }).then((blob) => {
      if (!alive) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    }).catch(() => { if (alive) setSrc(''); });
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [author?.profile_picture_url, author?.updated_at, author?.has_profile_picture, author?.username, publicOnly, refreshKey]);
  return <span className={`social-avatar ${size}`}>{src ? <img src={src} alt="" loading="lazy" onError={() => setSrc('')} /> : (author?.username || author?.full_name || 'F').slice(0, 1).toUpperCase()}</span>;
}

function VerifiedLabel({ author, children }) {
  return <span className="fg-user-label">{children}{author?.badge_verified === true && <BadgeCheck className="fg-verified-mark" aria-label="Verified account" title="Verified FLOOD GATE account" />}</span>;
}

const PHOTO_FILTERS_UI = [
  ['original', 'Original', 'none'], ['warm', 'Warm', 'sepia(.2) saturate(1.15)'],
  ['cool', 'Cool', 'hue-rotate(12deg) saturate(.92)'], ['vivid', 'Vivid', 'saturate(1.35) contrast(1.06)'],
  ['mono', 'Mono', 'grayscale(1)'], ['soft', 'Soft', 'saturate(.88) contrast(.92)'],
];
const PHOTO_THEMES_UI = [
  ['classic', 'Classic'], ['sunset', 'Sunset'], ['ocean', 'Ocean'], ['earth', 'Earth'], ['rose', 'Rose'],
];
const THEME_OVERLAYS = {
  sunset: 'linear-gradient(145deg, #ff8c3a29, transparent 48%, #f4435c1f)',
  ocean: 'linear-gradient(145deg, #39c8ed24, transparent 52%, #194da51f)',
  earth: 'linear-gradient(145deg, #a6bd6021, transparent 52%, #5c402520)',
  rose: 'linear-gradient(145deg, #ff729326, transparent 55%, #81275b22)',
};

function YouTubeFeedPanel({ api = null, publicOnly = false }) {
  const [videos, setVideos] = useState([]);
  const [query, setQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [configured, setConfigured] = useState(true);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  async function load(nextQuery = '') {
    setLoading(true);
    setMessage('');
    try {
      const path = `/api/v1/videos${nextQuery ? `?q=${encodeURIComponent(nextQuery)}` : ''}`;
      const result = api && !publicOnly ? await api(path) : await publicRequest(path);
      setVideos(result.videos || []);
      setConfigured(Boolean(result.configured));
      setMessage(result.message || '');
      setActiveQuery(nextQuery);
    } catch (error) {
      setVideos([]);
      setMessage(error.message || 'The video feed could not be loaded.');
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  function submit(event) { event.preventDefault(); load(query.trim()); }
  return <section className="fg-youtube-feed">
    <div className="fg-explore-heading"><div><h2>Reels</h2><p>Flood awareness and community videos published on YouTube.</p></div><span>Cached for one hour</span></div>
    <form className="fg-discover-search fg-video-search" onSubmit={submit}><Search size={18} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search videos" aria-label="Search videos" /><button type="submit" disabled={loading}>{loading ? 'Loading…' : 'Search'}</button>{activeQuery && <button type="button" className="fg-clear-search" onClick={() => { setQuery(''); load(''); }}>Popular</button>}</form>
    {!configured && <p className="fg-video-empty">{message || 'The YouTube feed is not configured yet. A Super Admin can add the API key in API Management.'}</p>}
    {configured && !loading && !videos.length && <p className="fg-video-empty">{message || 'No videos are available in this feed right now.'}</p>}
    {loading && <p className="fg-video-empty">Loading YouTube videos…</p>}
    {!!videos.length && <div className="fg-youtube-grid">{videos.map((video) => <article className="fg-youtube-card" key={video.id}><div className="fg-youtube-player"><iframe src={`https://www.youtube-nocookie.com/embed/${video.id}`} title={video.title} loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen /></div><div><h3>{video.title}</h3><p>{video.description || 'No description provided.'}</p><small>{video.channel_title}{video.published_at ? ` · ${new Date(video.published_at).toLocaleDateString()}` : ''}</small></div></article>)}</div>}
  </section>;
}

function SocialSettings({ api, user, isPrivate, onPrivacy, onUserUpdated, onOpenWorkspace, onDeactivate, onManagePosts, onRefreshFeed, onSignOut, pictureVersion, onPictureChanged, flash, showError }) {
  const [draft, setDraft] = useState({ full_name: user.full_name || '', phone_number: user.phone_number || '', bio: user.bio || '' });
  const [username, setUsername] = useState(user.username || '');
  const [usernameState, setUsernameState] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [preferences, setPreferences] = useState(null);
  const [socialSettings, setSocialSettings] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [saving, setSaving] = useState(false);
  const [pictureBusy, setPictureBusy] = useState(false);
  const [usernameBusy, setUsernameBusy] = useState(false);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(() => {
    try { return localStorage.getItem('fg-reduce-motion') === 'true'; } catch { return false; }
  });
  useEffect(() => {
    setDraft({ full_name: user.full_name || '', phone_number: user.phone_number || '', bio: user.bio || '' });
    setUsername(user.username || '');
  }, [user.id, user.full_name, user.phone_number, user.bio, user.username]);
  useEffect(() => {
    api('/api/v1/auth/notification-preferences').then(setPreferences).catch((error) => showError?.(error.message));
    api('/api/v1/social/settings').then(setSocialSettings).catch((error) => showError?.(error.message));
    api('/api/v1/auth/sessions').then(setSessions).catch((error) => showError?.(error.message));
  }, [user.id]);
  useEffect(() => {
    document.documentElement.classList.toggle('fg-reduce-motion', reduceMotion);
    try { localStorage.setItem('fg-reduce-motion', String(reduceMotion)); } catch { /* browser storage can be disabled */ }
  }, [reduceMotion]);
  useEffect(() => {
    const normalized = username.trim().toLowerCase();
    if (normalized === user.username) { setUsernameState(true); setSuggestions([]); return undefined; }
    if (normalized.length < 3 || !/^[a-z0-9_]+$/.test(normalized)) { setUsernameState(null); setSuggestions([]); return undefined; }
    let alive = true;
    const timer = window.setTimeout(() => api(`/api/v1/auth/usernames/suggestions?username=${encodeURIComponent(normalized)}`)
      .then((result) => { if (alive) { setUsernameState(result.available); setSuggestions(result.suggestions || []); } })
      .catch(() => { if (alive) { setUsernameState(null); setSuggestions([]); } }), 220);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [username, user.username]);
  async function saveProfile(event) {
    event.preventDefault(); setSaving(true);
    try {
      const updated = await api('/api/v1/auth/profile', { method: 'PATCH', body: draft });
      onUserUpdated?.(updated);
      flash?.('Profile settings saved.');
    } catch (error) { showError?.(error.message); }
    finally { setSaving(false); }
  }
  async function saveUsername(event) {
    event.preventDefault();
    if (username.trim().toLowerCase() === user.username) return;
    setUsernameBusy(true);
    try {
      const updated = await api('/api/v1/auth/username', { method: 'PUT', body: { username } });
      onUserUpdated?.(updated); setUsernameState(true); flash?.(`Username changed to @${updated.username}.`);
    } catch (error) { showError?.(error.message); if (error.suggestions?.length) setSuggestions(error.suggestions); }
    finally { setUsernameBusy(false); }
  }
  async function uploadPicture(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const form = new FormData(); form.append('picture', file); setPictureBusy(true);
    try {
      await api('/api/v1/auth/profile-picture', { method: 'PUT', body: form });
      const updated = await api('/api/v1/auth/me');
      onUserUpdated?.(updated); onPictureChanged?.(); flash?.('Profile picture updated everywhere.');
    } catch (error) { showError?.(error.message); }
    finally { setPictureBusy(false); event.target.value = ''; }
  }
  async function updatePreference(key, value) {
    const previous = preferences;
    setPreferences((current) => ({ ...current, [key]: value }));
    try { setPreferences(await api('/api/v1/auth/notification-preferences', { method: 'PATCH', body: { [key]: value } })); }
    catch (error) { setPreferences(previous); showError?.(error.message); }
  }
  async function updateSocialSetting(key, value) {
    const previous = socialSettings;
    setSocialSettings((current) => current ? { ...current, [key]: value } : current);
    try { setSocialSettings(await api('/api/v1/social/settings', { method: 'PATCH', body: { [key]: value } })); }
    catch (error) { setSocialSettings(previous); showError?.(error.message); }
  }
  function scrollToSetting(id) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function sendPasswordReset() {
    setSecurityBusy(true);
    try {
      const result = await api('/api/v1/auth/password-reset/request', { method: 'POST', body: { email: user.email } });
      flash?.(result.message || 'Password reset instructions were sent if email delivery is available.');
    } catch (error) { showError?.(error.message); }
    finally { setSecurityBusy(false); }
  }
  async function revokeSession(session) {
    setSecurityBusy(true);
    try {
      await api(`/api/v1/auth/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' });
      setSessions((rows) => rows.filter((row) => row.id !== session.id));
      if (session.is_current) onSignOut?.();
      else flash?.('Device session ended.');
    } catch (error) { showError?.(error.message); }
    finally { setSecurityBusy(false); }
  }
  async function revokeAllSessions() {
    setSecurityBusy(true);
    try {
      await api('/api/v1/auth/logout-all', { method: 'POST' });
      onSignOut?.();
    } catch (error) { showError?.(error.message); setSecurityBusy(false); }
  }
  return <section className="fg-settings-view">
    <header className="fg-settings-hero"><span>YOUR ACCOUNT</span><h1>Settings and privacy</h1><p>Manage your account, community privacy, warnings, and app experience.</p><div className="fg-settings-account"><Avatar author={user} size="small" api={api} refreshKey={pictureVersion} /><span><b><VerifiedLabel author={user}>{user.full_name || user.username}</VerifiedLabel></b><small>@{user.username}</small></span><i>ACCOUNT</i></div></header>

    <nav className="fg-settings-directory" aria-label="Settings categories">
      <section><small>ACTIVITY</small>
        <button onClick={onManagePosts}><FileVideo size={17} /><span><b>Manage posts</b><small>Review your profile and posts</small></span><ChevronRight size={17} /></button>
        <button onClick={onRefreshFeed}><RefreshCw size={17} /><span><b>Content preferences</b><small>Refresh your For You feed</small></span><ChevronRight size={17} /></button>
        <button onClick={() => scrollToSetting('settings-notifications')}><Bell size={17} /><span><b>Notifications</b><small>Choose warning channels</small></span><ChevronRight size={17} /></button>
      </section>
      <section><small>ACCOUNT</small>
        <button onClick={() => scrollToSetting('settings-account')}><UserRound size={17} /><span><b>Account</b><small>Profile and username</small></span><ChevronRight size={17} /></button>
        <button onClick={() => scrollToSetting('settings-privacy')}><LockKeyhole size={17} /><span><b>Privacy</b><small>Posts, comments, messages, downloads</small></span><ChevronRight size={17} /></button>
        <button onClick={() => scrollToSetting('settings-security')}><KeyRound size={17} /><span><b>Security &amp; permissions</b><small>Password and signed-in devices</small></span><ChevronRight size={17} /></button>
      </section>
      <section><small>APP</small>
        <button onClick={() => scrollToSetting('settings-display')}><SettingsIcon size={17} /><span><b>App &amp; display</b><small>Accessibility preferences</small></span><ChevronRight size={17} /></button>
      </section>
    </nav>

    <div className="fg-settings-section-heading"><span><UserRound size={16} /></span><div><small>PROFILE</small><h2>Personal details</h2></div></div>
    <section className="fg-settings-card fg-settings-profile-card" id="settings-account"><div className="fg-settings-card-head"><div><h2>Profile information</h2><p>Your picture and verified badge appear next to your name across the community.</p></div><Avatar author={user} size="large" api={api} refreshKey={pictureVersion} /></div><label className="fg-picture-upload">{pictureBusy ? 'Uploading picture…' : <><Camera size={14} /> Change profile picture</>}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={uploadPicture} disabled={pictureBusy} /></label>
      <form className="fg-settings-form" onSubmit={saveProfile}><label>Full name<input value={draft.full_name} minLength="2" maxLength="160" required onChange={(event) => setDraft((current) => ({ ...current, full_name: event.target.value }))} /></label><label>Bio<textarea rows="3" maxLength="240" value={draft.bio} placeholder="Tell the community a little about yourself" onChange={(event) => setDraft((current) => ({ ...current, bio: event.target.value }))} /><small>{draft.bio.length}/240 characters</small></label><label>Phone number<input type="tel" inputMode="tel" placeholder="+254712345678" pattern="\+[1-9][0-9]{7,14}" value={draft.phone_number} onChange={(event) => setDraft((current) => ({ ...current, phone_number: event.target.value }))} /><small>Changing your number turns phone alerts off until you verify it again.</small></label><button disabled={saving || draft.full_name.trim().length < 2}>{saving ? 'Saving…' : 'Save profile'}</button></form>
    </section>

    <div className="fg-settings-section-heading"><span><BadgeCheck size={16} /></span><div><small>IDENTITY</small><h2>Username and verification</h2></div></div>
    <div className="fg-settings-grid">
      <section className="fg-settings-card"><div className="fg-settings-card-title"><span><BadgeCheck size={15} /></span><h2>Verified badge</h2></div><p>{user.role === 'SUPER_ADMIN' ? 'The Super Admin account is verified automatically. Its badge appears beside the account name throughout FLOOD GATE.' : user.legacy_badge_verified ? 'Your existing FLOOD GATE account keeps its badge. New accounts receive one after an administrator approves their identity application.' : 'Apply with your national ID and a live selfie. An authorized administrator reviews the application before a badge appears beside your name.'}</p>{user.badge_verified ? <small className="fg-setting-success">{user.legacy_badge_verified && user.role !== 'SUPER_ADMIN' ? 'Existing account badge · active across FLOOD GATE.' : 'Approved · your badge is active across FLOOD GATE.'}</small> : user.identity_status === 'pending' ? <small className="fg-setting-pending">Application received · waiting for administrator review.</small> : <><small>{user.identity_status === 'rejected' ? 'Your last application was not approved. You can submit updated evidence.' : 'Email confirmation alone does not grant this badge.'}</small><button type="button" className="fg-settings-link" onClick={() => onOpenWorkspace?.('Identity verification')}>{user.identity_status === 'rejected' ? 'Apply again' : 'Apply for verified badge'}<span>→</span></button></>}</section>
      <section className="fg-settings-card"><div className="fg-settings-card-title"><span><UserRound size={15} /></span><h2>Username</h2></div><p>Other members can find you with this unique username.</p><form className="fg-settings-form fg-username-form" onSubmit={saveUsername}><label>Username<input value={username} minLength="3" maxLength="24" pattern="[A-Za-z0-9_]+" required onChange={(event) => setUsername(event.target.value.toLowerCase())} /></label><button disabled={usernameBusy || usernameState !== true || username.trim().toLowerCase() === user.username}>{usernameBusy ? 'Saving…' : 'Save username'}</button></form>{usernameState === true && username.trim().toLowerCase() !== user.username && <small className="fg-setting-success">Username available</small>}{usernameState === false && <div className="fg-username-suggestions"><b>That username is taken. Try:</b>{suggestions.map((suggestion) => <button type="button" key={suggestion} onClick={() => setUsername(suggestion)}>@{suggestion}</button>)}</div>}</section>
    </div>

    <div className="fg-settings-section-heading"><span><LockKeyhole size={16} /></span><div><small>YOUR EXPERIENCE</small><h2>Privacy</h2></div></div>
    <div className="fg-settings-grid">
      <section className="fg-settings-card" id="settings-privacy"><div className="fg-settings-card-title"><span><LockKeyhole size={15} /></span><h2>Who can interact with you</h2></div><p>These options are enforced when people view, comment on, download, or message your account.</p><label className="fg-setting-toggle"><span><b>Private profile</b><small>Approve new followers before they can see your posts.</small></span><input type="checkbox" checked={isPrivate} onChange={onPrivacy} /></label>{socialSettings ? <><label className="fg-setting-toggle"><span><b>Allow comments</b><small>Let other members comment on your posts.</small></span><input type="checkbox" checked={socialSettings.allow_comments} onChange={(event) => updateSocialSetting('allow_comments', event.target.checked)} /></label><label className="fg-setting-toggle"><span><b>Allow direct messages</b><small>Messages remain limited to accounts that mutually follow each other.</small></span><input type="checkbox" checked={socialSettings.allow_messages} onChange={(event) => updateSocialSetting('allow_messages', event.target.checked)} /></label><label className="fg-setting-toggle"><span><b>Allow post downloads</b><small>Control whether other people can download your posted photos and videos.</small></span><input type="checkbox" checked={socialSettings.allow_downloads} onChange={(event) => updateSocialSetting('allow_downloads', event.target.checked)} /></label></> : <p>Loading privacy settings…</p>}</section>
      <section className="fg-settings-card" id="settings-notifications"><div className="fg-settings-card-title"><span><Bell size={15} /></span><h2>Flood warning notifications</h2></div><p>In-app warnings appear in your FLOOD GATE inbox. Email and phone delivery depend on account verification and the providers enabled by the platform. Browser push notifications are not available in this web release.</p>{preferences ? <><label className="fg-setting-toggle"><span><b>In-app warnings</b><small>Show approved warnings in your notification inbox.</small></span><input type="checkbox" checked={preferences.in_app_alerts_enabled} onChange={(event) => updatePreference('in_app_alerts_enabled', event.target.checked)} /></label><label className="fg-setting-toggle"><span><b>Email warnings</b><small>{preferences.channels_available.email ? 'Receive approved warnings by email.' : 'Email delivery is not configured by the platform.'}</small></span><input type="checkbox" checked={preferences.email_alerts_enabled} disabled={!preferences.channels_available.email} onChange={(event) => updatePreference('email_alerts_enabled', event.target.checked)} /></label><label className="fg-setting-toggle"><span><b>Phone warnings</b><small>{preferences.phone_verified ? `${preferences.phone_number} · platform delivery: ${preferences.phone_delivery_channel || 'not available'}` : 'Verify your phone number before enabling alerts.'}</small></span><input type="checkbox" checked={preferences.phone_alerts_enabled} disabled={!preferences.phone_verified || !preferences.channels_available.sms && !preferences.channels_available.whatsapp} onChange={(event) => updatePreference('phone_alerts_enabled', event.target.checked)} /></label>{!preferences.phone_verified && <button className="fg-settings-link" onClick={() => onOpenWorkspace?.('Alerts')}>Verify a phone number<span>→</span></button>}</> : <p>Loading notification settings…</p>}</section>
    </div>

    <div className="fg-settings-section-heading" id="settings-display"><span><SettingsIcon size={16} /></span><div><small>APP &amp; DISPLAY</small><h2>Display and accessibility</h2></div></div>
    <section className="fg-settings-card"><label className="fg-setting-toggle"><span><b>Reduce motion</b><small>Limit decorative animation in FLOOD GATE on this device.</small></span><input type="checkbox" checked={reduceMotion} onChange={(event) => setReduceMotion(event.target.checked)} /></label></section>

    <div className="fg-settings-section-heading" id="settings-security"><span><KeyRound size={16} /></span><div><small>SECURITY &amp; SUPPORT</small><h2>Signed-in devices and password</h2></div></div>
    <section className="fg-settings-card"><p>Review active browser sessions. Ending a session revokes its refresh token.</p><div className="fg-settings-session-list">{sessions.map((session) => <article key={session.id}><span><b>{session.user_agent || 'Browser session'}{session.is_current ? ' · This device' : ''}</b><small>{session.ip_address || 'IP not recorded'} · signed in {session.created_at ? new Date(session.created_at).toLocaleString() : 'at an unknown time'}</small></span><button disabled={securityBusy} onClick={() => revokeSession(session)}>End session</button></article>)}{!sessions.length && <small>No active device sessions found.</small>}</div><div className="fg-settings-security-actions"><button disabled={securityBusy} onClick={sendPasswordReset}>{securityBusy ? 'Working…' : 'Send password reset link'}</button><button disabled={securityBusy || !sessions.length} onClick={revokeAllSessions}>Sign out all devices</button></div></section>

    <div className="fg-settings-section-heading"><span><UserRound size={16} /></span><div><small>ACCOUNT</small><h2>Account controls</h2></div></div>
    <button className="fg-settings-account-link" onClick={() => onOpenWorkspace?.('My profile')}><span><b>Identity details and account management</b><small>Review your account information and security details.</small></span><span>Open <b>→</b></span></button>
    {user.role !== 'SUPER_ADMIN' && <section className="fg-settings-card fg-deactivate-card"><div><h2>Deactivate account</h2><p>Your posts and profile will be hidden. You can sign in later to reactivate this account.</p></div><button onClick={onDeactivate}>Deactivate account</button></section>}
  </section>;
}

async function downloadPostMedia(post, api) {
  const path = `/api/v1/social/posts/${post.id}/download`;
  let blob;
  if (api) blob = await api(path, { responseType: 'blob' });
  else {
    const response = await fetch(`${API_BASE}${path}`, { credentials: 'include', headers: { 'X-FG-Request': 'web' } });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.detail || `Download failed (${response.status}).`);
    }
    blob = await response.blob();
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `flood-gate-post-${post.id}.${post.media_kind === 'video' ? 'mp4' : 'jpg'}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function StreamVideo({ item, api, publicOnly, controls, muted, onAutoplayBlocked, suppressPlaybackUntilRef }) {
  const videoRef = useRef(null);
  const apiRef = useRef(api);
  const autoplayBlockedRef = useRef(onAutoplayBlocked);
  const requestedRef = useRef(false);
  const [src, setSrc] = useState('');
  const [active, setActive] = useState(false);
  apiRef.current = api;
  autoplayBlockedRef.current = onAutoplayBlocked;
  useEffect(() => {
    let alive = true;
    async function prepare() {
      if (requestedRef.current) return;
      requestedRef.current = true;
      if (!apiRef.current || publicOnly) { if (alive) setSrc(`${API_BASE}${item.media_url}`); return; }
      try {
        const result = await apiRef.current(`/api/v1/social/posts/${item.id}/media-token`, { method: 'POST' });
        if (alive) setSrc(`${API_BASE}${item.media_url}?stream_token=${encodeURIComponent(result.stream_token)}`);
      } catch { if (alive) setSrc(''); }
    }
    if (typeof IntersectionObserver === 'undefined') {
      setActive(true);
      prepare();
      return () => { alive = false; };
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        setActive(entry.isIntersecting && entry.intersectionRatio > 0.55);
        if (entry.isIntersecting) prepare();
      }
    }, { rootMargin: '250px 0px', threshold: [0, 0.2, 0.55, 1] });
    if (videoRef.current) observer.observe(videoRef.current);
    return () => { alive = false; observer.disconnect(); };
  }, [item.id, item.media_url, publicOnly]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;
    if (!active) { video.pause(); return; }
    video.muted = muted;
    video.play().catch((error) => {
      // Browsers block audible autoplay until the visitor interacts with the page.
      // Keep the reel playing and expose the sound control in that case.
      if (!muted && error?.name === 'NotAllowedError') {
        video.muted = true;
        video.play().catch(() => {});
        autoplayBlockedRef.current?.();
      }
    });
  }, [src, active, muted]);
  return <video ref={videoRef} className="social-media" src={src || undefined} playsInline muted={muted} loop controls={controls} preload={active ? 'auto' : 'none'} referrerPolicy="no-referrer" onClick={(event) => { if (controls || suppressPlaybackUntilRef?.current > Date.now()) return; const video = event.currentTarget; if (video.paused) video.play().catch(() => {}); else video.pause(); }} />;
}

function Media({ item, api, publicOnly = false, controls = false, muted = true, onAutoplayBlocked, suppressPlaybackUntilRef }) {
  const [src, setSrc] = useState('');
  const placeholderRef = useRef(null);
  const apiRef = useRef(api);
  apiRef.current = api;
  useEffect(() => {
    if (item.media_kind === 'video') return undefined;
    let alive = true;
    let objectUrl = '';
    setSrc('');
    let requested = false;
    async function load() {
      if (requested) return;
      requested = true;
      if (!apiRef.current || publicOnly) { if (alive) setSrc(`${API_BASE}${item.media_url}`); return; }
      try {
        const blob = await apiRef.current(item.media_url, { responseType: 'blob' });
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch { if (alive) setSrc(''); }
    }
    const node = placeholderRef.current;
    if (typeof IntersectionObserver === 'undefined' || !node) load();
    else {
      const observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); load(); }
      }, { rootMargin: '400px 0px' });
      observer.observe(node);
      return () => { alive = false; observer.disconnect(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [item.id, item.media_url, publicOnly]);
  if (item.media_kind === 'video') return <StreamVideo key={item.id} item={item} api={api} publicOnly={publicOnly} controls={controls} muted={muted} onAutoplayBlocked={onAutoplayBlocked} suppressPlaybackUntilRef={suppressPlaybackUntilRef} />;
  if (!src) return <div ref={placeholderRef} className="social-media-loading" aria-label="Loading watermarked media" />;
  return <img className="social-media" src={src} alt="Community post" loading="lazy" />;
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
  async function download() {
    try { await downloadPostMedia(post, api); setNotice('Watermarked FLOOD GATE media downloaded.'); }
    catch (error) { setNotice(error.message); }
  }
  return <article className="social-post-card" data-post-id={post.id}>
    <header className="social-post-header"><Avatar author={post.author} api={api} /><div className="social-post-byline"><b><VerifiedLabel author={post.author}>@{post.author?.username || 'community'}</VerifiedLabel></b><small><VerifiedLabel author={post.author}>{post.author?.full_name}</VerifiedLabel> · {timeLabel(post.created_at)}</small></div><details className="social-post-menu"><summary aria-label="Post options"><MoreHorizontal size={19} /></summary><div><button onClick={() => guest ? onAuth?.('Sign in to report a post.') : onReport(post)}>Report post</button>{!guest && post.author?.id === userId && <button onClick={() => onDelete?.(post)}>Delete my post</button>}</div></details></header>
    {post.caption && <p className="social-post-caption">{post.caption}</p>}
    <div className="social-media-frame"><Media item={post} api={api} publicOnly={guest} /></div>
    <footer className="social-post-actions"><button className={liked ? 'liked' : ''} onClick={toggleLike} aria-pressed={liked}><Heart size={19} fill={liked ? 'currentColor' : 'none'} />{likes.toLocaleString()}</button><button onClick={loadComments}><MessageCircle size={19} />{post.comments || 0}</button><button onClick={download} aria-label="Download watermarked post"><Download size={18} />Download</button><span className="social-watermark-note">Watermarked · FLOOD GATE</span></footer>
    {notice && <p className="social-inline-notice" role="status">{notice}</p>}
    {comments && <section className="social-comments"><div className="social-comments-list">{comments.length ? comments.map((comment) => <p key={comment.id}><b><VerifiedLabel author={comment.author}>@{comment.author?.username}</VerifiedLabel></b> {comment.body}</p>) : <p className="social-subtle">No comments yet.</p>}</div><form onSubmit={sendComment}><input value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder="Write a comment…" maxLength="1200" /><button className="social-icon-button" disabled={commentBusy || !commentText.trim()} aria-label="Send comment"><Send size={15} /></button></form></section>}
  </article>;
}

function Stories({ stories, onOpen }) {
  return <section className="social-stories" aria-label="Stories"><div className="social-stories-head"><b>Stories</b><small>Disappear after 24 hours</small></div><div className="social-stories-row">{stories.map((story) => <button key={story.id} className="social-story" onClick={() => onOpen(story)}><span className="social-story-ring"><Avatar author={story.author} size="story" /></span><b><VerifiedLabel author={story.author}>@{story.author.username}</VerifiedLabel></b></button>)}{!stories.length && <span className="social-subtle">No current stories. Share a short update to get started.</span>}</div></section>;
}

function UploadComposer({ api, kind = 'post', onCreated, showError, flash }) {
  const [file, setFile] = useState(null);
  const [caption, setCaption] = useState('');
  const [mediaKind, setMediaKind] = useState('image');
  const [photoFilter, setPhotoFilter] = useState('original');
  const [photoTheme, setPhotoTheme] = useState('classic');
  const [musicFile, setMusicFile] = useState(null);
  const [musicTitle, setMusicTitle] = useState('');
  const [musicRightsConfirmed, setMusicRightsConfirmed] = useState(false);
  const [taggedUsers, setTaggedUsers] = useState([]);
  const [tagQuery, setTagQuery] = useState('');
  const [tagSuggestions, setTagSuggestions] = useState([]);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionSuggestions, setMentionSuggestions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [preview, setPreview] = useState('');
  const [musicPreview, setMusicPreview] = useState('');
  const [dragging, setDragging] = useState(false);
  const captionRef = useRef(null);
  const captionLimit = kind === 'story' ? 500 : 2200;
  useEffect(() => {
    if (!file) { setPreview(''); return undefined; }
    const value = URL.createObjectURL(file); setPreview(value);
    return () => URL.revokeObjectURL(value);
  }, [file]);
  useEffect(() => {
    if (!musicFile) { setMusicPreview(''); return undefined; }
    const value = URL.createObjectURL(musicFile); setMusicPreview(value);
    return () => URL.revokeObjectURL(value);
  }, [musicFile]);
  useEffect(() => {
    if (kind === 'story' || tagQuery.trim().length < 2) { setTagSuggestions([]); return undefined; }
    let active = true;
    const timer = window.setTimeout(() => api(`/api/v1/social/profiles/search?q=${encodeURIComponent(tagQuery.trim())}`)
      .then((result) => { if (active) setTagSuggestions(result.users || []); })
      .catch(() => { if (active) setTagSuggestions([]); }), 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, kind, tagQuery]);
  useEffect(() => {
    if (kind === 'story' || mentionQuery.trim().length < 2) { setMentionSuggestions([]); return undefined; }
    let active = true;
    const timer = window.setTimeout(() => api(`/api/v1/social/profiles/search?q=${encodeURIComponent(mentionQuery.trim())}`)
      .then((result) => { if (active) setMentionSuggestions(result.users || []); })
      .catch(() => { if (active) setMentionSuggestions([]); }), 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, kind, mentionQuery]);
  function acceptFile(nextFile) {
    if (!nextFile) return;
    const nextKind = nextFile.type.startsWith('video/') ? 'video' : nextFile.type.startsWith('image/') ? 'image' : null;
    if (!nextKind || (nextKind === 'image' && !['image/jpeg', 'image/png', 'image/webp'].includes(nextFile.type)) || (nextKind === 'video' && !['video/mp4', 'video/quicktime', 'video/webm'].includes(nextFile.type))) {
      showError?.('Choose a JPG, PNG, WebP, MP4, MOV, or WebM file.');
      return;
    }
    const maxBytes = (nextKind === 'video' ? 30 : 15) * 1024 * 1024;
    if (nextFile.size > maxBytes) {
      showError?.(`${nextKind === 'video' ? 'Videos' : 'Images'} must be ${nextKind === 'video' ? '30' : '15'} MB or smaller.`);
      return;
    }
    setMediaKind(nextKind);
    setFile(nextFile);
    if (nextKind === 'video') { setMusicFile(null); setMusicTitle(''); setMusicRightsConfirmed(false); }
  }
  function chooseMusic(nextFile) {
    if (!nextFile) return;
    const supported = ['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/webm'];
    if (!supported.includes(nextFile.type)) { showError?.('Choose an MP3, M4A, AAC, OGG, WAV, or WebM audio file.'); return; }
    if (nextFile.size > 8 * 1024 * 1024) { showError?.('Soundtracks must be 8 MB or smaller.'); return; }
    setMusicFile(nextFile);
    if (!musicTitle.trim()) setMusicTitle(nextFile.name.replace(/\.[^.]+$/, '').slice(0, 120));
  }
  function updateCaption(event) {
    const next = event.target.value;
    setCaption(next);
    const cursor = event.target.selectionStart;
    const match = next.slice(0, cursor).match(/(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_]{2,24})$/);
    setMentionQuery(match?.[1] || '');
  }
  function insertMention(username) {
    const textarea = captionRef.current;
    const cursor = textarea?.selectionStart ?? caption.length;
    const before = caption.slice(0, cursor).replace(/@([A-Za-z0-9_]{2,24})$/, '');
    const after = caption.slice(cursor);
    const next = `${before}@${username} ${after}`;
    const nextCursor = before.length + username.length + 2;
    setCaption(next);
    setMentionQuery('');
    setMentionSuggestions([]);
    window.requestAnimationFrame(() => { textarea?.focus(); textarea?.setSelectionRange(nextCursor, nextCursor); });
  }
  function addTaggedUser(person) {
    if (taggedUsers.some((row) => row.id === person.id)) { setTagQuery(''); setTagSuggestions([]); return; }
    if (taggedUsers.length >= 10) { showError?.('You can tag up to 10 people on a post.'); return; }
    setTaggedUsers((rows) => [...rows, person]);
    setTagQuery(''); setTagSuggestions([]);
  }
  async function submit(event) {
    event.preventDefault();
    if (!file) { showError?.('Select an image or video first.'); return; }
    const body = new FormData(); body.append('media', file); body.append('media_kind', mediaKind); body.append('caption', caption);
    if (kind !== 'story') {
      body.append('photo_filter', photoFilter);
      body.append('photo_theme', photoTheme);
      body.append('tagged_usernames', JSON.stringify(taggedUsers.map((person) => person.username)));
      if (musicFile) {
        if (mediaKind !== 'image') { showError?.('Background music is available on photo posts.'); return; }
        if (!musicRightsConfirmed) { showError?.('Confirm that you own or have permission to use this audio.'); return; }
        body.append('music', musicFile);
        body.append('music_title', musicTitle);
        body.append('music_rights_confirmed', 'true');
      }
    }
    setBusy(true); setUploadProgress(null);
    try {
      const created = await api(`/api/v1/social/${kind === 'story' ? 'stories' : 'posts'}`, {
        method: 'POST', body, onUploadProgress: setUploadProgress,
      });
      setFile(null); setCaption(''); setMediaKind('image'); setPhotoFilter('original'); setPhotoTheme('classic');
      setMusicFile(null); setMusicTitle(''); setMusicRightsConfirmed(false); setTaggedUsers([]); onCreated?.(created);
      flash?.(kind === 'story' ? 'Story added. It will expire after 24 hours.' : 'Post published with compressed, FLOOD GATE watermarked media.');
    } catch (error) { showError?.(error.message); }
    finally { setBusy(false); setUploadProgress(null); }
  }
  const currentFilter = PHOTO_FILTERS_UI.find(([key]) => key === photoFilter)?.[2] || 'none';
  return <form className="social-composer fg-upload-composer" onSubmit={submit}>
    <div className="fg-composer-topline"><div><span>{kind === 'story' ? 'NEW STORY' : 'NEW POST'}</span><h2>{kind === 'story' ? 'Share a moment' : 'Create a post'}</h2><p>Choose media, add a caption, and share it with FLOOD GATE.</p></div><div className="fg-media-type-switch" role="group" aria-label="Choose media type"><button type="button" className={mediaKind === 'image' ? 'active' : ''} disabled={busy} onClick={() => { setMediaKind('image'); if (file?.type.startsWith('video/')) setFile(null); }}><ImagePlus size={15} />Photo</button><button type="button" className={mediaKind === 'video' ? 'active' : ''} disabled={busy} onClick={() => { setMediaKind('video'); if (file?.type.startsWith('image/')) setFile(null); setMusicFile(null); setMusicTitle(''); setMusicRightsConfirmed(false); }}><Video size={15} />Video</button></div></div>
    {preview ? <div className={`fg-upload-preview ${mediaKind}`}><div className="fg-upload-preview-stage" style={{ filter: currentFilter }}><div>{mediaKind === 'video' ? <video src={preview} controls muted playsInline /> : <img src={preview} alt="Preview of selected post media" />}</div>{THEME_OVERLAYS[photoTheme] && <span className="fg-preview-theme-overlay" style={{ background: THEME_OVERLAYS[photoTheme] }} />}</div><div className="fg-upload-file-row"><span className="fg-upload-file-icon">{mediaKind === 'video' ? <Video size={15} /> : <ImagePlus size={15} />}</span><span><b>{file.name}</b><small>{(file.size / (1024 * 1024)).toFixed(1)} MB · {photoFilter} filter · {photoTheme} theme</small></span><button type="button" disabled={busy} onClick={() => setFile(null)} aria-label="Remove selected media"><X size={17} /></button></div></div> : <label className={`fg-upload-dropzone ${dragging ? 'dragging' : ''} ${busy ? 'disabled' : ''}`} onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); if (!busy) acceptFile(event.dataTransfer.files?.[0]); }}><input type="file" accept={mediaKind === 'video' ? 'video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,image/webp'} onChange={(event) => { acceptFile(event.target.files?.[0]); event.target.value = ''; }} disabled={busy} /><span className="fg-upload-drop-icon">{mediaKind === 'video' ? <Video size={24} /> : <ImagePlus size={24} />}</span><b>Choose a {mediaKind === 'video' ? 'video' : 'photo'}</b><small>Drag it here or select it from your device</small><span className="fg-upload-select-button">Browse files</span><small>{mediaKind === 'video' ? 'MP4, MOV or WebM · up to 30 MB · 60 seconds' : 'JPG, PNG or WebP · up to 15 MB'}</small></label>}
    {kind !== 'story' && <section className="fg-creative-tools" aria-label="Photo filters and themes"><div className="fg-creative-section-head"><span><ImagePlus size={14} />Look</span><small>Applied to the uploaded media</small></div><div className="fg-filter-row" role="group" aria-label="Choose a filter">{PHOTO_FILTERS_UI.map(([key, label, filter]) => <button type="button" key={key} className={photoFilter === key ? 'active' : ''} onClick={() => setPhotoFilter(key)} disabled={busy}><span className={`fg-filter-swatch ${key}`} style={{ filter }} /><small>{label}</small></button>)}</div><div className="fg-theme-row" role="group" aria-label="Choose a theme">{PHOTO_THEMES_UI.map(([key, label]) => <button type="button" key={key} className={`fg-theme-chip ${key} ${photoTheme === key ? 'active' : ''}`} onClick={() => setPhotoTheme(key)} disabled={busy}><i />{label}</button>)}</div></section>}
    <div className="fg-upload-caption"><span><b>Caption</b><small>Tell people what they’re seeing. Type @ to mention someone.</small></span><textarea id={`fg-caption-${kind}`} aria-label="Caption" ref={captionRef} value={caption} onChange={updateCaption} rows={3} maxLength={captionLimit} placeholder={kind === 'story' ? 'What is happening today?' : 'Write a caption… use @username to mention someone'} /><small className="fg-caption-counter">{caption.length}/{captionLimit}</small>{mentionSuggestions.filter((person) => person.username).length > 0 && <div className="fg-person-suggestions" role="listbox" aria-label="Mention an account">{mentionSuggestions.filter((person) => person.username).slice(0, 6).map((person) => <button type="button" key={`mention-${person.id}`} onMouseDown={(event) => event.preventDefault()} onClick={() => insertMention(person.username)}><Avatar author={person} size="small" api={api} /><span><VerifiedLabel author={person}>@{person.username}</VerifiedLabel><small>{person.full_name}</small></span></button>)}</div>}</div>
    {kind !== 'story' && mediaKind === 'image' && <section className="fg-audio-tools"><div className="fg-creative-section-head"><span><Music2 size={14} />Photo soundtrack</span><small>Use audio you own or have permission to share</small></div><label className="fg-audio-picker"><input type="file" accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/ogg,audio/wav,audio/x-wav,audio/webm" onChange={(event) => { chooseMusic(event.target.files?.[0]); event.target.value = ''; }} disabled={busy} /><Music2 size={17} /><span><b>{musicFile ? musicFile.name : 'Add a music file'}</b><small>MP3, M4A, AAC, OGG, WAV, WebM · up to 8 MB</small></span><i>{musicFile ? 'Replace' : 'Browse'}</i></label>{musicFile && <><label className="fg-audio-title">Track label<input value={musicTitle} maxLength={120} onChange={(event) => setMusicTitle(event.target.value)} placeholder="Track name" /></label><audio className="fg-audio-preview" controls preload="metadata" src={musicPreview}>Your browser cannot preview this audio.</audio><label className="fg-rights-confirm"><input type="checkbox" checked={musicRightsConfirmed} onChange={(event) => setMusicRightsConfirmed(event.target.checked)} /><span>I own this recording or have permission to use it in this post.</span></label></>}</section>}
    {kind !== 'story' && <section className="fg-tag-tools"><label className="fg-tag-search"><span><AtSign size={14} />Tag people</span><input value={tagQuery} maxLength={24} onChange={(event) => setTagQuery(event.target.value.replace(/^@/, ''))} placeholder="Search by username or name" disabled={busy || taggedUsers.length >= 10} /></label>{taggedUsers.length > 0 && <div className="fg-tagged-people">{taggedUsers.map((person) => <span key={person.id}><VerifiedLabel author={person}>@{person.username}</VerifiedLabel><button type="button" onClick={() => setTaggedUsers((rows) => rows.filter((row) => row.id !== person.id))} aria-label={`Remove @${person.username}`}><X size={12} /></button></span>)}</div>}{tagSuggestions.filter((person) => person.username && !taggedUsers.some((row) => row.id === person.id)).length > 0 && <div className="fg-person-suggestions fg-tag-suggestions" role="listbox" aria-label="Tag an account">{tagSuggestions.filter((person) => person.username && !taggedUsers.some((row) => row.id === person.id)).slice(0, 6).map((person) => <button type="button" key={`tag-${person.id}`} onClick={() => addTaggedUser(person)}><Avatar author={person} size="small" api={api} /><span><VerifiedLabel author={person}>@{person.username}</VerifiedLabel><small>{person.full_name}</small></span><Plus size={14} /></button>)}</div>}</section>}
    {busy && <div className={`social-upload-progress ${uploadProgress === 100 ? 'processing' : ''}`} role="status" aria-live="polite"><div><b>{uploadProgress === 100 ? 'Saving your post' : 'Uploading media'}</b><span>{uploadProgress === 100 ? 'Upload complete · compressing and saving…' : uploadProgress == null ? 'Sending media to FLOOD GATE…' : `${uploadProgress}% uploaded`}</span></div><progress max="100" value={uploadProgress ?? undefined} aria-label={uploadProgress === 100 ? 'Media uploaded; post processing' : 'Media upload progress'} />{(uploadProgress == null || uploadProgress === 100) && <span className="social-upload-indeterminate" aria-hidden="true" />}</div>}
    <div className="fg-composer-footer"><p><span>Media is compressed and FLOOD GATE watermarked after upload.</span><small>Only add audio you have permission to share. Posts stay visible until you remove them.</small></p><button className="fg-publish-button" disabled={busy || !file || (kind !== 'story' && Boolean(musicFile) && !musicRightsConfirmed)}>{busy ? uploadProgress === 100 ? 'Finishing…' : 'Uploading…' : kind === 'story' ? 'Share story' : 'Post'}</button></div>
  </form>;
}

export function PublicSocialHome({ onRequestAuth, toolRequest }) {
  const [view, setView] = useState('for_you');
  const [posts, setPosts] = useState([]);
  const [pendingPosts, setPendingPosts] = useState([]);
  const [stories, setStories] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [profile, setProfile] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [story, setStory] = useState(null);
  const [muted, setMuted] = useState(false);
  const [activeTool, setActiveTool] = useState(null);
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
      const feedPosts = Array.isArray(feed?.posts) ? feed.posts : [];
      const nextStories = Array.isArray(storyRows) ? storyRows : [];
      if (!Array.isArray(feed?.posts) || !Array.isArray(storyRows)) {
        setNotice('The community feed returned incomplete data. Try again shortly.');
      }
      let nextPosts = append ? [...posts, ...feedPosts] : feedPosts;
      if (!append && sharedPostRef.current) {
        try {
          const shared = await publicRequest(`/api/v1/social/posts/${encodeURIComponent(sharedPostRef.current)}`);
          nextPosts = [shared, ...nextPosts.filter((post) => post.id !== shared.id)];
        } catch (error) { setNotice(`Shared post could not be opened: ${error.message}`); }
      }
      setPosts(nextPosts);
      cursorRef.current = feed?.next_before_id || null;
      setHasMore(Boolean(feed?.next_before_id));
      setStories(nextStories);
      if (sharedPostRef.current) window.setTimeout(() => feedRef.current?.querySelector(`[data-post-id="${sharedPostRef.current}"]`)?.scrollIntoView({ block: 'start' }), 80);
    } catch (error) { setNotice(error.message); }
    finally { loadingRef.current = false; setLoading(false); setLoadingMore(false); }
  }
  useEffect(() => { load(); }, []);
  async function syncLatestPosts() {
    try {
      const feed = await publicRequest('/api/v1/social/feed?scope=for_you&limit=12');
      if (!Array.isArray(feed?.posts)) {
        setNotice('Could not sync new community posts because the feed response was incomplete.');
        return;
      }
      const known = new Set([...posts, ...pendingPosts].map((post) => post.id));
      const incoming = feed.posts.filter((post) => !known.has(post.id));
      if (!incoming.length) return;
      if (!feedRef.current || feedRef.current.scrollTop < 120) {
        setPosts((rows) => [...incoming, ...rows.filter((row) => !incoming.some((post) => post.id === row.id))]);
      } else {
        setPendingPosts((rows) => [...incoming, ...rows.filter((row) => !incoming.some((post) => post.id === row.id))]);
      }
    } catch (error) { setNotice(`Could not sync new community posts: ${error.message}`); }
  }
  useEffect(() => {
    if (view !== 'for_you') return undefined;
    const timer = window.setInterval(syncLatestPosts, 45000);
    return () => window.clearInterval(timer);
  }, [view, posts, pendingPosts]);
  async function searchProfiles(event) {
    event?.preventDefault?.();
    const term = search.trim().replace(/^@/, '');
    if (term.length < 2) { setProfiles([]); return; }
    try {
      const result = await publicRequest(`/api/v1/social/profiles/search?q=${encodeURIComponent(term)}`);
      setProfiles(Array.isArray(result?.users) ? result.users : []);
    }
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
  function revealPendingPosts() {
    setPosts((rows) => [...pendingPosts, ...rows.filter((row) => !pendingPosts.some((post) => post.id === row.id))]);
    setPendingPosts([]);
    feedRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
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
    <aside className="fg-social-sidebar" aria-label="Public community navigation"><button className="fg-social-brand" onClick={() => setView('for_you')}><img className="fg-brand-logo" src="/brand/flood-gate-mark.svg" alt="" /><span><b>FLOOD GATE</b><small>COMMUNITY</small></span></button><nav>{items.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? 'active' : ''} onClick={() => choose(id)}><Icon size={19} /><span>{label}</span></button>)}</nav><div className="fg-sidebar-bottom"><button onClick={() => setView('discover')}>Discover community</button><button onClick={() => setView('guidelines')}>Community guidelines</button><button onClick={() => join('Join FLOOD GATE to post, follow, message, and report content.')}>Sign in or register</button><PwaInstallButton /></div></aside>
    <main className="fg-social-main">
      {(view === 'for_you' || view === 'following' || view === 'youtube') && <header className="fg-desktop-feed-head"><button className={view === 'following' ? 'active' : ''} onClick={() => join('Sign in to see posts from accounts you follow.', 'login')}>Following</button><i /><button className={view === 'for_you' ? 'active' : ''} onClick={() => setView('for_you')}>For you</button><i /><button className={view === 'youtube' ? 'active' : ''} onClick={() => setView('youtube')}>Reels</button></header>}
      <header className="fg-mobile-header"><button aria-label="Go to Home" onClick={() => setView('for_you')}><img className="fg-mobile-brand-logo" src="/brand/flood-gate-mark.svg" alt="" /></button><div className="fg-feed-switch"><button onClick={() => join('Sign in to see posts from accounts you follow.', 'login')}>Following</button><i /><button className={view === 'for_you' ? 'active' : ''} onClick={() => setView('for_you')}>For you</button><i /><button className={view === 'youtube' ? 'active' : ''} onClick={() => setView('youtube')}>Reels</button></div><button aria-label="Discover" onClick={() => setView('discover')}><Search size={21} /></button><PwaInstallButton compact /></header>
      {view === 'for_you' && <>
        {stories.length > 0 && <div className="fg-stories-strip"><button className="fg-story-add" onClick={() => join('Create an account to share a story.')}><span><Plus size={18} /></span><small>Your story</small></button>{stories.slice(0, 12).map((row) => <button key={row.id} className="fg-story-person" onClick={() => setStory(row)}><span><Avatar author={row.author} size="story" /></span><small><VerifiedLabel author={row.author}>@{row.author.username}</VerifiedLabel></small></button>)}</div>}
        <div className="fg-feed-scroll" ref={feedRef} onScroll={(event) => { const node = event.currentTarget; if (hasMore && !loadingMore && node.scrollHeight - node.scrollTop - node.clientHeight < 450) load(true); }}>
          {!!pendingPosts.length && <button className="fg-new-posts" onClick={revealPendingPosts}>{pendingPosts.length} new {pendingPosts.length === 1 ? 'post' : 'posts'} · tap to refresh</button>}
          {posts.map((post) => <FeedPost key={post.id} post={post} guest publicOnly api={null} user={null} muted={muted} onMute={() => setMuted((value) => !value)} onAutoplayBlocked={() => setMuted(true)} onComments={() => join('Sign in to comment on this community post.', 'login')} onFollow={() => join('Create an account to follow this creator.')} onReport={() => join('Sign in to report content for moderator review.', 'login')} onProfile={openProfile} />)}
          {loading && <div className="fg-feed-loading">Loading public community posts…</div>}
          {!loading && !posts.length && <section className="fg-feed-empty"><span><Users size={25} /></span><h2>No public posts yet</h2><p>Community photos and videos will appear here when members share them.</p><button onClick={() => join('Create an account to share a post.')}>Join the community</button></section>}
          {notice && <div className="fg-public-notice" role="status">{notice}</div>}
          {hasMore && !loadingMore && <button className="fg-load-more" onClick={() => load(true)}>Load older posts</button>}
        </div>
      </>}
      {view === 'youtube' && <section className="fg-discover-view fg-youtube-only"><YouTubeFeedPanel publicOnly /></section>}
      {view === 'guidelines' && <CommunityGuidelines onBack={() => setView('for_you')} />}
      {view === 'discover' && <section className="fg-discover-view"><header><span>FLOOD GATE COMMUNITY</span><h1>Discover</h1><p>Explore public posts, find community members, and open FLOOD GATE tools.</p></header><section className="fg-discover-tools"><div><span>FLOOD GATE TOOLS</span><h2>Explore services</h2><p>County forecasts, flood preparedness, livestock and agriculture information.</p></div><div className="fg-discover-tool-grid">{[{ section: 'overview', title: 'Flood watch', icon: ShieldAlert, desc: 'Approved public warnings and current forecast conditions.' }, { section: 'map', title: 'County map', icon: Compass, desc: 'Choose a county or map point to request its forecast.' }, { section: 'weather', title: 'Weather', icon: CloudRain, desc: 'Provider-sourced current conditions and hourly outlook.' }, { section: 'agriculture', title: 'Agriculture & livestock', icon: LayoutGrid, desc: 'Preparedness information and private farm tools.' }, { section: 'predictions', title: 'Model information', icon: Play, desc: 'See current flood-model validation and public status.' }, { section: 'alerts', title: 'Public warnings', icon: ShieldAlert, desc: 'Read active, administrator-approved warnings.' }, { section: 'education', title: 'Preparedness', icon: Users, desc: 'Plain-language safety and source guidance.' }].map(({ section, title, icon: Icon, desc }) => <button key={section} className={activeTool === section ? 'selected' : ''} aria-pressed={activeTool === section} onClick={() => setActiveTool((current) => current === section ? null : section)}><span><Icon size={18} /></span><b>{title}</b><small>{desc}</small><i>{activeTool === section ? 'Opened below' : 'Open tool →'}</i></button>)}</div></section>{activeTool && toolRequest && <div className="fg-public-tool-detail"><SocialToolPanel section={activeTool} request={toolRequest} onBack={() => setActiveTool(null)} onAuth={(reason) => join(reason, 'login')} /></div>}<form className="fg-discover-search" onSubmit={searchProfiles}><Search size={19} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search usernames" aria-label="Search usernames" /><button>Search</button></form>{profiles.length > 0 && <div className="fg-profile-results">{profiles.map((row) => <article key={row.id}><button className="fg-result-main" onClick={() => openProfile(row.username)}><Avatar author={row} /><span><b><VerifiedLabel author={row}>@{row.username}</VerifiedLabel></b><small><VerifiedLabel author={row}>{row.full_name}</VerifiedLabel></small></span></button><button className="fg-follow-cta" onClick={() => join('Create an account to follow this creator.')}>Follow</button></article>)}</div>}<div className="fg-explore-heading"><h2>Public posts</h2><button onClick={() => setView('for_you')}>Open feed</button></div><div className="fg-explore-grid">{posts.slice(0, 18).map((post) => <button key={post.id} onClick={() => selectPost(post)}><Media item={post} publicOnly muted /><span>{post.media_kind === 'video' && <Play size={16} fill="currentColor" />}{post.likes.toLocaleString()} likes</span></button>)}{!posts.length && <p>No public posts to explore yet.</p>}</div><YouTubeFeedPanel publicOnly /></section>}
      {view === 'profile' && profile && <section className="fg-profile-view"><header><span>PUBLIC COMMUNITY PROFILE</span><h1><VerifiedLabel author={profile}>@{profile.username}</VerifiedLabel></h1><button onClick={() => join('Create an account to follow this creator.')}>Follow</button></header><div className="fg-profile-summary"><Avatar author={profile} size="large" /><div><h2><VerifiedLabel author={profile}>{profile.full_name}</VerifiedLabel></h2><p>{profile.bio || 'FLOOD GATE community member'}</p><div><b>{profile.post_count ?? profile.posts.length}</b> posts <b>{profile.followers}</b> followers <b>{profile.following}</b> following</div></div></div><div className="fg-profile-posts">{profile.posts.map((post) => <button key={post.id} onClick={() => selectPost(post)}><Media item={post} publicOnly muted /><span>{post.media_kind === 'video' && <Play size={16} fill="currentColor" />} {post.likes.toLocaleString()} likes</span></button>)}{!profile.posts.length && <p>No public posts on this profile yet.</p>}</div></section>}
      {view === 'profile' && !profile && <section className="fg-discover-view"><p>Choose a public creator from Discover to see their profile.</p><button onClick={() => setView('discover')}>Discover people</button></section>}
    </main>
    <nav className="fg-mobile-nav" aria-label="Public community navigation">{items.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? 'active' : ''} onClick={() => choose(id)} aria-current={view === id ? 'page' : undefined}>{id === 'create' ? <span className="fg-create-nav"><Icon size={20} /></span> : <Icon size={20} />}<small>{label}</small></button>)}</nav>
    {story && <div className="social-story-viewer" role="dialog" aria-modal="true" onMouseDown={() => setStory(null)}><div onMouseDown={(event) => event.stopPropagation()}><button onClick={() => setStory(null)} aria-label="Close story"><X size={18} /></button><div className="social-story-viewer-media"><Media item={story} publicOnly controls /></div><p><b><VerifiedLabel author={story.author}>@{story.author.username}</VerifiedLabel></b> {story.caption}</p><small>Expires {new Date(story.expires_at).toLocaleString()}</small></div></div>}
  </div>;
}

function FeedPost({ post, api, user, guest = false, publicOnly = false, muted, onMute, onAutoplayBlocked, onComments, onFollow, onReport, onDelete, onProfile }) {
  const [liked, setLiked] = useState(Boolean(post.liked_by_me));
  const [likes, setLikes] = useState(post.likes || 0);
  const [notice, setNotice] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [heartBurst, setHeartBurst] = useState(false);
  const [heartBurstKey, setHeartBurstKey] = useState(0);
  const cardRef = useRef(null);
  const previousTapRef = useRef(null);
  const suppressPlaybackUntilRef = useRef(0);
  const likeRequestRef = useRef(false);
  const likedRef = useRef(liked);
  const heartBurstTimerRef = useRef(null);
  useEffect(() => () => window.clearTimeout(heartBurstTimerRef.current), []);
  useEffect(() => {
    const nextLiked = Boolean(post.liked_by_me);
    likedRef.current = nextLiked;
    setLiked(nextLiked);
    setLikes(post.likes || 0);
  }, [post.id, post.liked_by_me, post.likes]);
  useEffect(() => { likedRef.current = liked; }, [liked]);
  async function requestLikeToggle() {
    if (likeRequestRef.current) return;
    likeRequestRef.current = true;
    try {
      const result = guest
        ? await publicRequest(`/api/v1/social/public/posts/${post.id}/like`, { method: 'POST' })
        : await api(`/api/v1/social/posts/${post.id}/like`, { method: 'POST' });
      likedRef.current = result.liked;
      setLiked(result.liked); setLikes(result.likes);
    } catch (error) { setNotice(error.message); }
    finally { likeRequestRef.current = false; }
  }
  async function toggleLike() {
    await requestLikeToggle();
  }
  async function likeFromDoubleTap() {
    setHeartBurstKey((key) => key + 1);
    setHeartBurst(true);
    window.clearTimeout(heartBurstTimerRef.current);
    heartBurstTimerRef.current = window.setTimeout(() => setHeartBurst(false), 720);
    if (!likedRef.current) await requestLikeToggle();
  }
  function handleMediaPointerUp(event) {
    if (post.media_kind !== 'video' || event.button !== 0 || event.target.closest('button,a,input,textarea,select,.fg-post-actions')) return;
    const now = performance.now();
    const prior = previousTapRef.current;
    const closeEnough = prior && now - prior.at <= 320
      && Math.hypot(event.clientX - prior.x, event.clientY - prior.y) <= 48;
    if (!closeEnough) {
      previousTapRef.current = { at: now, x: event.clientX, y: event.clientY };
      return;
    }
    previousTapRef.current = null;
    const video = cardRef.current?.querySelector('video');
    const wasPaused = video?.paused;
    suppressPlaybackUntilRef.current = Date.now() + 450;
    event.preventDefault();
    likeFromDoubleTap();
    window.setTimeout(() => {
      if (!video?.isConnected) return;
      if (wasPaused) video.pause();
      else video.play().catch(() => {});
    }, 0);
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
  async function download() {
    try { await downloadPostMedia(post, guest || publicOnly ? null : api); setNotice('Watermarked FLOOD GATE media downloaded.'); }
    catch (error) { setNotice(error.message); }
  }
  function toggleSound() {
    const video = cardRef.current?.querySelector('video');
    const nextMuted = !muted;
    if (video) {
      video.muted = nextMuted;
      if (!nextMuted) video.play().catch(() => {});
    }
    onMute();
  }
  const author = post.author || {};
  const canComment = author.allow_comments !== false || author.id === user?.id;
  const canDownload = author.allow_downloads !== false || author.id === user?.id;
  const followLabel = author.following_me ? 'Following' : author.follow_pending ? 'Requested' : 'Follow';
  return <article ref={cardRef} className={`fg-feed-post${heartBurst ? ' double-tap-liked' : ''}`} data-post-id={post.id} data-theme={post.photo_theme || 'classic'} onPointerUp={handleMediaPointerUp}>
    <Media item={post} api={api} publicOnly={guest || publicOnly} muted={muted} onAutoplayBlocked={onAutoplayBlocked} suppressPlaybackUntilRef={suppressPlaybackUntilRef} />
    <div className="fg-video-gradient" aria-hidden="true" />
    <div key={heartBurstKey} className={`fg-double-tap-heart${heartBurst ? ' visible' : ''}`} aria-hidden="true"><Heart size={96} fill="currentColor" /></div>
    <div className="fg-post-meta">
      <button className="fg-author-name" onClick={() => onProfile(author.username)}><b><VerifiedLabel author={author}>@{author.username || 'community'}</VerifiedLabel></b></button>
      <p>{post.caption ? <PostCaption caption={post.caption} mentions={post.mentions} onProfile={onProfile} /> : ' '}</p>
      {post.tagged_users?.length > 0 && <div className="fg-post-tagged-users" aria-label="People tagged in this post">{post.tagged_users.slice(0, 5).map((person) => <button type="button" key={person.id} onClick={() => onProfile(person.username)}><VerifiedLabel author={person}>@{person.username}</VerifiedLabel></button>)}</div>}
      <small>FLOOD GATE community · {timeLabel(post.created_at)}</small>
      <span className="fg-post-watermark">FLOOD GATE</span>
    </div>
    <aside className="fg-post-actions" aria-label="Post actions">
      <div className="fg-author-action"><button className="fg-avatar-button" onClick={() => onProfile(author.username)}><Avatar author={author} api={api} /></button>{(!user || author.id !== user.id) && <button className={`fg-follow-dot ${author.following_me ? 'following' : ''}`} onClick={() => onFollow(post)} aria-label={followLabel} title={followLabel}>{author.following_me ? <span>✓</span> : author.follow_pending ? <span>…</span> : <Plus size={14} />}</button>}</div>
      <button className={`fg-action-button ${liked ? 'liked' : ''}`} onClick={toggleLike} aria-pressed={liked} aria-label={`${likes} likes`}><Heart size={27} fill={liked ? 'currentColor' : 'none'} /><small>{likes.toLocaleString()}</small></button>
      <button className="fg-action-button" onClick={() => onComments(post)} disabled={!canComment} title={canComment ? 'View comments' : 'Comments are turned off'} aria-label={canComment ? `${post.comments || 0} comments` : 'Comments are turned off'}><MessageCircle size={26} /><small>{canComment ? (post.comments || 0).toLocaleString() : 'Off'}</small></button>
      <button className="fg-action-button" onClick={share} aria-label="Share post"><Share2 size={25} /><small>Share</small></button>
      <button className="fg-action-button" onClick={download} disabled={!canDownload} title={canDownload ? 'Download post' : 'The creator turned off downloads'} aria-label={canDownload ? 'Download watermarked post' : 'Downloads are turned off'}><Download size={23} /><small>{canDownload ? 'Download' : 'Off'}</small></button>
      {post.media_kind === 'video' && <button className="fg-action-button" onClick={toggleSound} aria-pressed={!muted} aria-label={muted ? 'Turn sound on' : 'Mute video'}>{muted ? <VolumeX size={23} /> : <Volume2 size={23} />}<small>Sound</small></button>}
      {post.media_kind === 'image' && post.audio_url && <PhotoMusicAction post={post} api={api} publicOnly={guest || publicOnly} onNotice={setNotice} />}
      <div className="fg-post-menu-wrap"><button className="fg-action-button" onClick={() => setMenuOpen((open) => !open)} aria-label="More post options"><MoreHorizontal size={24} /><small>More</small></button>{menuOpen && <div className="fg-post-menu"><button onClick={() => { setMenuOpen(false); onReport(post); }}>Report</button>{user && author.id === user.id && <button onClick={() => { setMenuOpen(false); onDelete(post); }}>Delete post</button>}</div>}</div>
    </aside>
    {notice && <button className="fg-action-notice" onClick={() => setNotice('')} role="status">{notice}</button>}
  </article>;
}

export default function SocialHome({ api, user, flash, showError, onRequestAuth, onOpenWorkspace, onUserUpdated, onDeactivate, onSignOut, activeWorkspace = 'Home', workspaceContent = null, toolItems = [], impersonating = false, children }) {
  const [view, setView] = useState('for_you');
  const [posts, setPosts] = useState([]);
  const [pendingPosts, setPendingPosts] = useState([]);
  const [stories, setStories] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messageText, setMessageText] = useState('');
  const [chatUsername, setChatUsername] = useState('');
  const [profiles, setProfiles] = useState([]);
  const [suggestedProfiles, setSuggestedProfiles] = useState([]);
  const [suggestionsBusy, setSuggestionsBusy] = useState(false);
  const [suggestionsMessage, setSuggestionsMessage] = useState('');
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
  const [muted, setMuted] = useState(false);
  const [profile, setProfile] = useState(null);
  const [pictureVersion, setPictureVersion] = useState(0);
  const feedRef = useRef(null);
  const cursorRef = useRef(null);
  const loadingRef = useRef(false);
  const pendingPostRef = useRef(new URLSearchParams(window.location.search).get('social_post'));

  useEffect(() => {
    try { document.documentElement.classList.toggle('fg-reduce-motion', localStorage.getItem('fg-reduce-motion') === 'true'); }
    catch { document.documentElement.classList.remove('fg-reduce-motion'); }
    return () => document.documentElement.classList.remove('fg-reduce-motion');
  }, []);

  useEffect(() => {
    if (activeWorkspace !== 'Home') setView('workspace');
  }, [activeWorkspace]);

  async function loadFeed(scope = view, append = false) {
    if (loadingRef.current) return false;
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
      return true;
    } catch (error) { if (error.status !== 401) showError?.(error.message); return false; }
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
  async function loadSuggestedProfiles() {
    setSuggestionsBusy(true);
    setSuggestionsMessage('');
    try {
      const result = await api('/api/v1/social/profiles/suggestions?limit=8');
      setSuggestedProfiles(result.users || []);
      if (!(result.users || []).length) setSuggestionsMessage('More people will appear here as they join FLOOD GATE.');
    } catch (error) {
      setSuggestionsMessage(`Suggestions are unavailable right now. ${error.message}`);
    } finally { setSuggestionsBusy(false); }
  }
  useEffect(() => {
    if (view === 'for_you' || view === 'following') loadFeed(view);
    if (view === 'discover') {
      loadSuggestedProfiles();
      if (!posts.length) loadFeed('for_you');
    }
  }, [view, user.id]);
  useEffect(() => {
    if (view !== 'for_you') return undefined;
    const syncLatest = async () => {
      if (loadingRef.current || document.visibilityState === 'hidden') return;
      try {
        const latest = await api('/api/v1/social/feed?scope=for_you&limit=12');
        const existing = new Set(posts.map((post) => post.id));
        const unseen = latest.posts.filter((post) => !existing.has(post.id));
        if (!unseen.length) return;
        const atTop = !feedRef.current || feedRef.current.scrollTop < 80;
        if (atTop) setPosts((rows) => [...unseen, ...rows.filter((row) => !unseen.some((item) => item.id === row.id))]);
        else setPendingPosts((rows) => [...unseen, ...rows.filter((row) => !unseen.some((item) => item.id === row.id))]);
      } catch { /* Keep the current feed visible; the next refresh can retry. */ }
    };
    const timer = window.setInterval(syncLatest, 45000);
    return () => window.clearInterval(timer);
  }, [view, user.id, posts]);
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
      setSuggestedProfiles((rows) => rows.map((row) => row.id === profileRow.id ? { ...row, ...patch } : row));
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
      setSuggestedProfiles((rows) => rows.map((row) => row.id === profileRow.id ? { ...row, ...patch } : row));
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
    try { setProfile(await api(`/api/v1/social/profiles/${encodeURIComponent(username)}`)); showSocialView('profile'); }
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
  function showSocialView(nextView) {
    if (activeWorkspace !== 'Home') onOpenWorkspace?.('Home');
    setView(nextView);
  }
  function selectNav(id) {
    if (id === 'create') { setCreateKind('post'); setCreateOpen(true); return; }
    if (id === 'profile') { openProfile(user.username); return; }
    showSocialView(id === 'for_you' ? 'for_you' : id);
  }
  function openPost(post) {
    pendingPostRef.current = String(post.id);
    showSocialView('for_you');
    window.setTimeout(() => feedRef.current?.querySelector(`[data-post-id="${post.id}"]`)?.scrollIntoView({ block: 'start' }), 80);
  }
  function revealPendingPosts() {
    setPosts((rows) => [...pendingPosts, ...rows.filter((row) => !pendingPosts.some((item) => item.id === row.id))]);
    setPendingPosts([]);
    feedRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return <div className="fg-social-app">
    <aside className="fg-social-sidebar" aria-label="FLOOD GATE community navigation">
      <button className="fg-social-brand" onClick={() => showSocialView('for_you')}><img className="fg-brand-logo" src="/brand/flood-gate-mark.svg" alt="" /><span><b>FLOOD GATE</b><small>COMMUNITY</small></span></button>
      <nav>{navItems.map(({ id, label, icon: Icon }) => <button key={id} className={view === id || (id === 'for_you' && view === 'following') || (id === 'discover' && view === 'workspace') ? 'active' : ''} onClick={() => selectNav(id)}><Icon size={19} /><span>{label}</span>{id === 'inbox' && conversations.some((row) => row.unread_count > 0) && <i />}</button>)}</nav>
      {!!followRequests.length && <section className="fg-follow-requests"><b>Follow requests · {followRequests.length}</b>{followRequests.slice(0, 3).map((row) => <div key={row.id}><span><VerifiedLabel author={row.user}>@{row.user.username}</VerifiedLabel></span><button onClick={() => acceptFollow(row.id)}>Accept</button></div>)}</section>}
      <div className="fg-sidebar-bottom">{!impersonating && <button onClick={() => showSocialView('settings')}>Settings</button>}<button onClick={() => showSocialView('guidelines')}>Community guidelines</button>{!impersonating && <PwaInstallButton />}<div className="fg-sidebar-account"><button onClick={() => openProfile(user.username)}><Avatar author={user} api={api} refreshKey={pictureVersion} /><span><b>@{user.username}</b><small>{user.full_name}</small></span></button><button className="fg-sidebar-signout" onClick={onSignOut} aria-label="Sign out">Sign out</button></div></div>
    </aside>
    <main className="fg-social-main">
      {(view === 'for_you' || view === 'following' || view === 'youtube') && <header className="fg-desktop-feed-head"><button className={view === 'following' ? 'active' : ''} onClick={() => setView('following')}>Following</button><i /><button className={view === 'for_you' ? 'active' : ''} onClick={() => setView('for_you')}>For you</button><i /><button className={view === 'youtube' ? 'active' : ''} onClick={() => setView('youtube')}>Reels</button></header>}
      <header className={`fg-mobile-header ${['workspace', 'settings', 'guidelines'].includes(view) ? 'workspace-hidden' : ''}`}><button aria-label="Go to Home" onClick={() => showSocialView('for_you')}><img className="fg-mobile-brand-logo" src="/brand/flood-gate-mark.svg" alt="" /></button><div className="fg-feed-switch" role="tablist" aria-label="Feed selection"><button className={view === 'following' ? 'active' : ''} onClick={() => showSocialView('following')}>Following</button><i /><button className={view === 'for_you' ? 'active' : ''} onClick={() => showSocialView('for_you')}>For you</button><i /><button className={view === 'youtube' ? 'active' : ''} onClick={() => showSocialView('youtube')}>Reels</button></div><button aria-label="Discover" onClick={() => showSocialView('discover')}><Search size={21} /></button>{!impersonating && <PwaInstallButton compact />}</header>
      {(view === 'for_you' || view === 'following') && <>
        {stories.length > 0 && <div className="fg-stories-strip"><button className="fg-story-add" onClick={() => { setCreateKind('story'); setCreateOpen(true); }}><span><Plus size={18} /></span><small>Your story</small></button>{stories.slice(0, 12).map((item) => <button key={item.id} className="fg-story-person" onClick={() => setStory(item)}><span><Avatar author={item.author} size="story" api={api} refreshKey={pictureVersion} /></span><small><VerifiedLabel author={item.author}>@{item.author.username}</VerifiedLabel></small></button>)}</div>}
        <div className="fg-feed-scroll" ref={feedRef} onScroll={(event) => { const node = event.currentTarget; if (hasMore && !feedLoading && node.scrollHeight - node.scrollTop - node.clientHeight < 450) loadOlder(); }}>
          {pendingPosts.length > 0 && <button className="fg-new-posts" onClick={revealPendingPosts}>{pendingPosts.length} new {pendingPosts.length === 1 ? 'post' : 'posts'} · Show now</button>}
          {posts.map((post) => <FeedPost key={post.id} post={post} api={api} user={user} muted={muted} onMute={() => setMuted((value) => !value)} onAutoplayBlocked={() => setMuted(true)} onComments={openComments} onFollow={(row) => row.author.following_me ? unfollow(row.author) : follow(row.author)} onReport={reportPost} onDelete={deletePost} onProfile={openProfile} />)}
          {!posts.length && !feedLoading && <section className="fg-feed-empty"><span><Users size={25} /></span><h2>{view === 'following' ? 'Your Following feed is quiet' : 'Your community feed is ready'}</h2><p>{view === 'following' ? 'Follow FLOOD GATE community members to see their posts here.' : 'When people share community photos and videos, they appear here.'}</p><button onClick={() => setView(view === 'following' ? 'discover' : 'discover')}>Find people</button><button className="secondary" onClick={() => { setCreateKind('post'); setCreateOpen(true); }}>Create a post</button></section>}
          {feedLoading && <div className="fg-feed-loading">Loading community posts…</div>}
          {hasMore && !feedLoading && <button className="fg-load-more" onClick={loadOlder}>Load more posts</button>}
        </div>
      </>}
      {view === 'workspace' && <section className="fg-module-view" aria-label={`${activeWorkspace} FLOOD GATE module`}><header className="fg-module-header"><button type="button" onClick={() => { setView('discover'); onOpenWorkspace?.('Home'); }}><ArrowLeft size={17} /> Discover</button><div><span>FLOOD GATE MODULE</span><h1>{toolItems.find((item) => item.page === activeWorkspace)?.label || activeWorkspace}</h1></div></header><div className="fg-module-content">{workspaceContent}</div></section>}
      {view === 'youtube' && <section className="fg-discover-view fg-youtube-only"><YouTubeFeedPanel api={api} /></section>}
      {view === 'guidelines' && <CommunityGuidelines onBack={() => setView('for_you')} />}
      {view === 'discover' && <section className="fg-discover-view">
        <header><span>FLOOD GATE COMMUNITY</span><h1>Discover</h1><p>Find people, explore public posts, and open your FLOOD GATE tools.</p></header>
        <section className="fg-discover-tools"><div><span>FLOOD GATE TOOLS</span><h2>Platform modules</h2><p>Flood monitoring, weather, agriculture and account tools are available here.</p></div><div className="fg-discover-tool-grid">{toolItems.filter((item) => !['Home', 'My profile'].includes(item.page)).map(({ page, label, icon: Icon = LayoutGrid }) => <button key={page} onClick={() => { setView('workspace'); onOpenWorkspace?.(page); }}><span><Icon size={18} /></span><b>{label}</b><small>{({ Dashboard: 'Flood monitoring, forecasts and county map', Locations: 'Manage monitored locations', Weather: 'View sourced forecasts and weather history', 'Crop Scanner': 'Review crop photos and disease guidance', 'Livestock Health': 'Manage livestock health checks', 'Farm Predictions': 'Open farm and seasonal outlooks', 'My farms': 'Keep farm locations and records', Alerts: 'Warnings and delivery preferences', 'Community reports': 'Report local flooding and impacts', 'Operations report': 'Generate the operations PDF', Research: 'Review datasets and model governance', 'Agriculture & livestock': 'Agriculture knowledge and livestock tools', 'API Management': 'Configure provider connections', Administration: 'Manage users and platform records', 'Access Management': 'Review privileged access', 'Identity verification': 'Apply for a reviewed identity badge', 'Community safety': 'Moderate reports and appeals' })[page] || 'Open this FLOOD GATE module'}</small><i>Open module →</i></button>)}</div></section>
        <section className="fg-suggested-section" aria-labelledby="fg-suggested-heading"><div className="fg-suggested-heading"><div><span>COMMUNITY PICKS</span><h2 id="fg-suggested-heading">People to follow</h2></div><button type="button" onClick={loadSuggestedProfiles} disabled={suggestionsBusy}>{suggestionsBusy ? 'Refreshing…' : 'Refresh'}</button></div>{suggestionsBusy && !suggestedProfiles.length ? <p className="fg-suggestions-note">Finding community members…</p> : suggestedProfiles.length ? <div className="fg-suggested-grid">{suggestedProfiles.map((row) => <article key={row.id}><button className="fg-result-main" onClick={() => openProfile(row.username)}><Avatar author={row} api={api} refreshKey={pictureVersion} /><span><b><VerifiedLabel author={row}>@{row.username}</VerifiedLabel></b><small><VerifiedLabel author={row}>{row.full_name}</VerifiedLabel></small></span></button>{row.following_me ? <button className="fg-follow-state" onClick={() => unfollow(row)}>Following</button> : <button className="fg-follow-cta" onClick={() => follow(row)}>{row.follow_pending ? 'Requested' : 'Follow'}</button>}</article>)}</div> : <p className="fg-suggestions-note">{suggestionsMessage}</p>}</section>
        <form className="fg-discover-search" onSubmit={searchProfiles}><Search size={19} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search usernames" aria-label="Search usernames" /><button type="submit">Search</button></form>
        {profiles.length > 0 && <div className="fg-profile-results">{profiles.map((row) => <article key={row.id}><button className="fg-result-main" onClick={() => openProfile(row.username)}><Avatar author={row} api={api} refreshKey={pictureVersion} /><span><b><VerifiedLabel author={row}>@{row.username}</VerifiedLabel></b><small><VerifiedLabel author={row}>{row.full_name}</VerifiedLabel></small></span></button>{row.following_me ? <button className="fg-follow-state" onClick={() => unfollow(row)}>Following</button> : <button className="fg-follow-cta" onClick={() => follow(row)}>{row.follow_pending ? 'Requested' : 'Follow'}</button>}<button className="fg-block-cta" aria-label={`Block ${row.username}`} onClick={() => block(row)}><LockKeyhole size={15} /></button></article>)}</div>}
        <div className="fg-explore-heading"><h2>Community posts</h2><button onClick={() => setView('for_you')}>Open feed</button></div>
        <div className="fg-explore-grid">{posts.slice(0, 12).map((post) => <button key={post.id} onClick={() => openPost(post)}><Media item={post} api={api} muted /><span>{post.media_kind === 'video' && <Play size={16} fill="currentColor" />}{post.likes.toLocaleString()} likes</span></button>)}{!posts.length && <p>No public posts to explore yet.</p>}</div>
        <YouTubeFeedPanel api={api} />
        {!!followRequests.length && <section className="fg-requests-mobile"><h2>Follow requests</h2>{followRequests.map((row) => <div key={row.id}><span><VerifiedLabel author={row.user}>@{row.user.username}</VerifiedLabel></span><button onClick={() => acceptFollow(row.id)}>Accept</button></div>)}</section>}
      </section>}
      {view === 'inbox' && <section className="fg-inbox-view">
        <header><div><span>PRIVATE MESSAGES</span><h1>Inbox</h1></div><form onSubmit={startChat}><input value={chatUsername} onChange={(event) => setChatUsername(event.target.value)} placeholder="Start chat by username" autoComplete="off" aria-label="Username to start a chat" /><button disabled={!chatUsername.trim()}><Plus size={17} />New</button></form></header>
        <div className="fg-inbox-body"><div className="fg-conversation-list">{conversations.map((row) => <button key={row.id} className={row.id === conversationId ? 'active' : ''} onClick={() => { setConversationId(row.id); loadMessages(row.id); }}><Avatar author={row.partner} api={api} refreshKey={pictureVersion} /><span><b><VerifiedLabel author={row.partner}>@{row.partner.username}</VerifiedLabel></b><small>{row.last_message || 'Start the conversation'}</small></span>{row.unread_count > 0 && <i>{row.unread_count}</i>}</button>)}{!conversations.length && <p>No private chats yet. Search for a friend and follow each other to start a chat.</p>}</div>
          <section className="fg-chat-thread">{conversationId ? <><div className="fg-chat-thread-head"><b>{conversations.find((row) => row.id === conversationId)?.partner ? <VerifiedLabel author={conversations.find((row) => row.id === conversationId).partner}>@{conversations.find((row) => row.id === conversationId).partner.username}</VerifiedLabel> : 'Conversation'}</b><small>Messages are private between mutual follows.</small></div><div className="fg-chat-messages">{messages.map((message) => <article key={message.id} className={message.sender_id === user.id ? 'mine' : ''}><p>{message.body}</p><small>{timeLabel(message.created_at)}</small></article>)}{!messages.length && <p className="fg-chat-empty">Say hello.</p>}</div><form onSubmit={sendMessage}><input value={messageText} onChange={(event) => setMessageText(event.target.value)} placeholder="Write a message…" maxLength="4000" /><button disabled={busy || !messageText.trim()} aria-label="Send message"><Send size={18} /></button></form></> : <div className="fg-chat-empty"><MessageCircle size={29} /><b>Your private chats</b><span>Open a conversation with a friend by username.</span></div>}</section>
        </div>
      </section>}
      {view === 'profile' && <section className="fg-profile-view">
        <header><span>{impersonating ? 'SUPER ADMIN VIEW AS' : 'YOUR COMMUNITY PROFILE'}</span><h1><VerifiedLabel author={profile || user}>@{profile?.username || user.username}</VerifiedLabel></h1>{!impersonating && <button onClick={() => setView('settings')}><SettingsIcon size={15} /> Settings</button>}</header>
      <div className="fg-profile-summary"><Avatar author={profile || user} size="large" api={api} refreshKey={pictureVersion} /><div><h2><VerifiedLabel author={profile || user}>{profile?.full_name || user.full_name}</VerifiedLabel></h2><p>{profile?.bio || 'Flood Gate community member'}</p><div><b>{profile?.post_count ?? profile?.posts?.length ?? 0}</b> posts <b>{profile?.followers || 0}</b> followers <b>{profile?.following || 0}</b> following</div></div></div>
        {profile?.username !== user.username && profile && <div className="fg-profile-follow"><button className={profile.following_me ? 'following' : ''} onClick={() => profile.following_me ? unfollow(profile) : follow(profile)}>{profile.following_me ? 'Following' : profile.follow_pending ? 'Requested' : 'Follow'}</button><button onClick={() => block(profile)}><LockKeyhole size={15} />Block</button></div>}
        {profile?.username === user.username && <><label className="fg-private-setting"><span><b>Private profile</b><small>Approve new followers before they see your posts.</small></span><input type="checkbox" checked={isPrivate} onChange={changePrivacy} /></label><button className="fg-create-profile-post" onClick={() => { setCreateKind('post'); setCreateOpen(true); }}><Plus size={18} />Create a post</button>{!!followRequests.length && <section className="fg-profile-requests"><h2>Follow requests · {followRequests.length}</h2>{followRequests.map((row) => <div key={row.id}><span><VerifiedLabel author={row.user}>@{row.user.username}</VerifiedLabel></span><button onClick={() => acceptFollow(row.id)}>Accept</button></div>)}</section>}</>}
        <div className="fg-profile-posts">{profile?.posts?.map((post) => <button key={post.id} onClick={() => openPost(post)}><Media item={post} api={api} muted /><span>{post.media_kind === 'video' && <Play size={16} fill="currentColor" />} {post.likes.toLocaleString()} likes</span></button>)}{profile && !profile.posts?.length && <p>No posts on this profile yet.</p>}{!profile && <p>Loading profile…</p>}</div>
      </section>}
      {view === 'settings' && !impersonating && <SocialSettings api={api} user={user} isPrivate={isPrivate} onPrivacy={changePrivacy} onUserUpdated={(updated) => { onUserUpdated?.(updated); setProfile((current) => current ? { ...current, ...updated } : current); }} onOpenWorkspace={(target) => { setView('workspace'); onOpenWorkspace?.(target); }} onManagePosts={() => { void openProfile(user.username); }} onRefreshFeed={async () => { if (loadingRef.current) { flash?.('Your feed is already loading.'); return; } showSocialView('for_you'); cursorRef.current = null; feedRef.current?.scrollTo({ top: 0, behavior: 'smooth' }); if (await loadFeed('for_you')) flash?.('For You feed refreshed.'); }} onSignOut={onSignOut} onDeactivate={onDeactivate} pictureVersion={pictureVersion} onPictureChanged={() => { setPictureVersion((value) => value + 1); loadFeed('for_you'); openProfile(user.username); }} flash={flash} showError={showError} />}
    </main>
    <nav className="fg-mobile-nav" aria-label="Community navigation">{navItems.map(({ id, label, icon: Icon }) => <button key={id} className={view === id || (id === 'for_you' && view === 'following') || (id === 'discover' && view === 'workspace') ? 'active' : ''} onClick={() => selectNav(id)} aria-current={view === id || (id === 'for_you' && view === 'following') || (id === 'discover' && view === 'workspace') ? 'page' : undefined}>{id === 'create' ? <span className="fg-create-nav"><Icon size={20} /></span> : <Icon size={20} />}<small>{label}</small></button>)}</nav>
    {createOpen && <div className="fg-dialog-scrim" role="presentation" onMouseDown={() => setCreateOpen(false)}><section className="fg-create-dialog" role="dialog" aria-modal="true" aria-label={createKind === 'story' ? 'Create a story' : 'Create a post'} onMouseDown={(event) => event.stopPropagation()}><header><button onClick={() => setCreateOpen(false)} aria-label="Close composer"><X size={20} /></button><b>Create</b><span /><button className="fg-dialog-story-toggle" onClick={() => setCreateKind(createKind === 'story' ? 'post' : 'story')}>{createKind === 'story' ? 'Post instead' : 'Add story'}</button></header><UploadComposer api={api} kind={createKind} onCreated={createKind === 'story' ? shareStory : sharePost} flash={flash} showError={showError} /></section></div>}
    {story && <div className="social-story-viewer" role="dialog" aria-modal="true" onMouseDown={() => setStory(null)}><div onMouseDown={(event) => event.stopPropagation()}><button onClick={() => setStory(null)} aria-label="Close story"><X size={18} /></button><div className="social-story-viewer-media"><Media item={story} api={api} controls /></div><p><b><VerifiedLabel author={story.author}>@{story.author.username}</VerifiedLabel></b> {story.caption}</p><small>Expires {new Date(story.expires_at).toLocaleString()}</small></div></div>}
    {activeCommentPost && <div className="fg-sheet-scrim" role="presentation" onMouseDown={() => setActiveCommentPost(null)}><section className="fg-comments-sheet" role="dialog" aria-modal="true" aria-label="Post comments" onMouseDown={(event) => event.stopPropagation()}><header><b>Comments · {activeCommentPost.comments || 0}</b><button onClick={() => setActiveCommentPost(null)} aria-label="Close comments"><X size={19} /></button></header><div className="fg-comments-list">{comments.map((row) => <article key={row.id}><Avatar author={row.author} size="small" api={api} refreshKey={pictureVersion} /><p><b><VerifiedLabel author={row.author}>@{row.author?.username}</VerifiedLabel></b> {row.body}<small>{timeLabel(row.created_at)}</small></p></article>)}{!comments.length && !commentsBusy && <p className="fg-no-comments">No comments yet. Start the conversation.</p>}</div><form onSubmit={sendComment}><Avatar author={user} size="small" api={api} refreshKey={pictureVersion} /><input value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder="Add a comment…" maxLength="1200" /><button disabled={commentsBusy || !commentText.trim()} aria-label="Post comment"><Send size={17} /></button></form></section></div>}
    {children}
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

function SocialAdminControls({ api, admin, flash, showError }) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState([]);
  const [selectedUser, setSelectedUser] = useState(null);
  const [follows, setFollows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [impersonation, setImpersonation] = useState(null);
  const impersonationApi = useMemo(() => impersonation ? createScopedSocialApi(impersonation.access_token) : null,
    [impersonation?.access_token]);
  async function searchUsers(event) {
    event?.preventDefault?.();
    try { setUsers(await api(`/api/v1/social/admin/users?q=${encodeURIComponent(query.trim())}`)); }
    catch (error) { showError?.(error.message); }
  }
  async function loadFollows(userId) {
    try { setFollows(await api(`/api/v1/social/admin/follows?user_id=${userId}&direction=both`)); }
    catch (error) { showError?.(error.message); }
  }
  useEffect(() => { searchUsers(); chooseUser(admin); }, []);
  function chooseUser(target) {
    setSelectedUser(target);
    loadFollows(target.id);
  }
  async function editFollow(row) {
    if (!window.confirm(`Remove @${row.follower.username} → @${row.followed.username}? Do this only for a documented safety or support request.`)) return;
    setBusy(true);
    try {
      await api('/api/v1/social/admin/follows', { method: 'PUT', body: {
        follower_id: row.follower.id, followed_id: row.followed.id, status: 'removed',
      } });
      flash?.('Follow relationship removed and recorded in the audit log.');
      await loadFollows(selectedUser.id);
    } catch (error) { showError?.(error.message); }
    finally { setBusy(false); }
  }
  async function startImpersonation(target) {
    setBusy(true);
    try {
      const session = await api('/api/v1/social/admin/impersonations', { method: 'POST', body: { target_user_id: target.id } });
      setImpersonation({ ...session, access_token: session.access_token });
    } catch (error) { showError?.(error.message); }
    finally { setBusy(false); }
  }
  async function stopImpersonation() {
    if (!impersonation) return;
    try { await api(`/api/v1/social/admin/impersonations/${encodeURIComponent(impersonation.session_id)}/stop`, { method: 'POST' }); }
    catch (error) { showError?.(error.message); }
    finally { setImpersonation(null); }
  }
  return <>
    <section className="panel fg-admin-social-controls"><div className="section-heading compact"><div><h2>Community accounts and follows</h2><p>Review your followers and another account’s follow graph. Members create or accept their own follows; Super Admins can remove a relationship for a documented safety or support request.</p></div></div><form className="fg-admin-user-search" onSubmit={searchUsers}><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search usernames or names" /><button>Search</button></form>
      <div className="fg-admin-social-layout"><div className="fg-admin-user-list">{users.map((target) => <article key={target.id} className={selectedUser?.id === target.id ? 'active' : ''}><button onClick={() => chooseUser(target)}><span>{(target.username || target.full_name || 'F').slice(0, 1).toUpperCase()}</span><span><b><VerifiedLabel author={target}>@{target.username}</VerifiedLabel></b><small><VerifiedLabel author={target}>{target.full_name}</VerifiedLabel></small></span></button>{target.role !== 'SUPER_ADMIN' && target.role !== 'ADMIN' && target.id !== admin.id && <button className="fg-view-as" disabled={busy} onClick={() => startImpersonation(target)}>View as</button>}</article>)}{!users.length && <p>No active accounts match this search.</p>}</div>
        <div className="fg-admin-follow-panel">{selectedUser ? <><h3>Follows for <VerifiedLabel author={selectedUser}>@{selectedUser.username}</VerifiedLabel></h3><p className="fg-admin-follow-note">To have someone follow you, they can open your profile and choose Follow. This panel starts with your own account so you can review your current followers; select another account to inspect their connections.</p><div className="fg-admin-follow-list">{follows.map((row) => <article key={row.id}><div><b><VerifiedLabel author={row.follower}>@{row.follower.username}</VerifiedLabel> → <VerifiedLabel author={row.followed}>@{row.followed.username}</VerifiedLabel></b><small>{row.status}</small></div><button disabled={busy} onClick={() => editFollow(row)}>Remove</button></article>)}{!follows.length && <p>No follow relationships for this account yet.</p>}</div></> : <p>Select an account to see its followers and following.</p>}</div></div>
    </section>
    {impersonation && <div className="fg-impersonation-overlay" role="dialog" aria-modal="true" aria-label="Super Admin social impersonation"><header><div><b>Viewing FLOOD GATE as <VerifiedLabel author={impersonation.user}>@{impersonation.user.username}</VerifiedLabel></b><small>Time-limited social session · all changes are attributed to the Super Admin in the audit log.</small></div><button onClick={stopImpersonation}>Stop viewing as</button></header><SocialHome api={impersonationApi} user={{ ...impersonation.user, role: 'RESIDENT', is_active: true, account_status: 'active', profile_complete: true }} flash={flash} showError={showError} impersonating /></div>}
  </>;
}

export function CommunitySafety({ api, user, flash, showError }) {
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
  return <div className="community-safety"><div className="command-heading"><div><span className="command-eyebrow"><i /> SUPER ADMIN MODERATION</span><h1>Community safety</h1><p>Review user reports, record warnings, suspend or close accounts, and decide appeals.</p></div><button className="secondary" onClick={load}>Refresh queue</button></div><section className="panel social-moderation-guide"><ShieldAlert size={18} /><p>Moderation decisions and reasons are saved to the audit log. Warnings keep accounts active. Timed suspensions block posting until they expire. Closed users can still appeal.</p></section><SocialAdminControls api={api} admin={user} flash={flash} showError={showError} /><section className="panel"><h2>Open content reports</h2><label className="field">Moderation reason used for an action<input value={reason} onChange={(event) => setReason(event.target.value)} maxLength="1000" placeholder="Describe the guideline and evidence reviewed…" /></label>{reports.length ? reports.map((row) => <article className="social-report-row" key={row.id}><div className="social-report-head"><span className={`state-tag ${row.status}`}>{row.status}</span><b>{row.reason.replaceAll('_', ' ')}</b><small>{new Date(row.created_at).toLocaleString()}</small></div><p>Reported by <VerifiedLabel author={row.reporter}>@{row.reporter?.username || 'unknown'}</VerifiedLabel> · Account: <VerifiedLabel author={row.reported_user}>@{row.reported_user?.username || 'unknown'}</VerifiedLabel></p>{row.details && <p>{row.details}</p>}{row.post && <div className="social-reported-post"><b>Post #{row.post.id}</b><p>{row.post.caption || '(no caption)'}</p><small>{row.post.is_hidden ? 'Currently hidden' : 'Currently public'}</small></div>}<div className="social-moderation-actions"><button onClick={() => reviewReport(row, 'dismissed')}>Dismiss report</button><button onClick={() => reviewReport(row, 'reviewed')}>Mark reviewed</button>{row.post && <button onClick={() => hidePost(row, !row.post.is_hidden)}>{row.post.is_hidden ? 'Restore post' : 'Hide post'}</button>}{row.reported_user && <><button onClick={() => action(row, 'warn')}>Issue warning</button><button disabled={busy} onClick={() => action(row, 'suspend')}>Suspend 24 hours</button><button className="danger-button" disabled={busy} onClick={() => action(row, 'close')}>Close account</button></>}</div></article>) : <p className="social-subtle">No reports have been submitted.</p>}</section><section className="panel"><h2>Appeals</h2>{appeals.length ? appeals.map((row) => <article className="social-report-row" key={row.id}><div className="social-report-head"><span className={`state-tag ${row.status}`}>{row.status}</span><b><VerifiedLabel author={row.user}>@{row.user?.username}</VerifiedLabel></b><small>{new Date(row.created_at).toLocaleString()}</small></div><p>{row.message}</p>{row.status === 'pending' && <div className="social-moderation-actions"><button onClick={() => reviewAppeal(row, 'accepted')}>Accept and restore</button><button className="danger-button" onClick={() => reviewAppeal(row, 'rejected')}>Reject appeal</button></div>}</article>) : <p className="social-subtle">No appeals have been submitted.</p>}</section></div>;
}
