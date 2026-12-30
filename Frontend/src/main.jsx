import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const configuredApi = import.meta.env.VITE_API_URL?.trim();
const API = (configuredApi || (import.meta.env.DEV ? 'http://127.0.0.1:5000' : '')).replace(/\/+$/, '');
const apiConfigurationError = !API
  ? 'Set VITE_API_URL to your deployed Flask API URL in Vercel project settings.'
  : import.meta.env.PROD && !API.startsWith('https://')
    ? 'VITE_API_URL must use HTTPS in production.'
    : /your-render-service|example\.com|<|>/.test(API.toLowerCase())
      ? 'VITE_API_URL is still the example placeholder. Set it to the real Render service URL in Vercel and redeploy.'
    : '';
const getInitialUser = () => localStorage.getItem('campusconnect.userId') || '';
async function request(path, options = {}) {
  if (apiConfigurationError) throw new Error(apiConfigurationError);
  const headers = { ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(options.headers || {}) };
  let response;
  try {
    response = await fetch(`${API}${path}`, { ...options, headers });
  } catch {
    throw new Error(`Could not reach the Flask API at ${API}. Check VITE_API_URL and the Render service status.`);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
const dateLabel = value => value ? new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Date to be announced';
const initials = value => String(value || 'CC').split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('');
function normalizeEvent(event) {
  return {
    ...event,
    name: event.name || event.event_name || event.title || event.event_title || 'Untitled event',
    event_date: event.event_date || event.date || event.start_date || event.starts_at,
    venue: event.venue || event.location || event.event_location || '',
    capacity: event.capacity ?? event.max_participants ?? event.max_attendees ?? event.seat_capacity ?? 0,
    status: event.status || 'open',
  };
}

function App() {
  const [role, setRole] = useState(localStorage.getItem('campusconnect.role') || 'Student');
  const [userId, setUserId] = useState(getInitialUser);
  const [identityDraft, setIdentityDraft] = useState(getInitialUser);
  const [events, setEvents] = useState([]);
  const [myRegs, setMyRegs] = useState([]);
  const [rosters, setRosters] = useState({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [modal, setModal] = useState(null);
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState({ name: '', description: '', category: 'Technical', event_date: '', start_time: '', end_time: '', venue: '', capacity: 100 });

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await request('/api/events');
      const list = Array.isArray(data) ? data : [];
      const counts = await Promise.all(list.map(async event => {
        try { return [event.id, await request(`/api/events/${event.id}/registrations`)]; }
        catch { return [event.id, []]; }
      }));
      setEvents(list.map(rawEvent => {
        const event = normalizeEvent(rawEvent);
        return { ...event, registrations: counts.find(([id]) => String(id) === String(event.id))?.[1] || [] };
      }));
      if (userId) {
        const registered = await request(`/api/me/registrations?user_id=${encodeURIComponent(userId)}`);
        setMyRegs(Array.isArray(registered) ? registered : []);
      } else setMyRegs([]);
      setError('');
    } catch (e) { setError(e.message); }
    finally { if (!quiet) setLoading(false); }
  }, [userId]);

  useEffect(() => { refresh(); const timer = setInterval(() => refresh(true), 12000); return () => clearInterval(timer); }, [refresh]);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(''), 3600); return () => clearTimeout(t); }, [notice]);
  const myRegEventIds = useMemo(() => new Set(myRegs.map(x => String(x.event_id))), [myRegs]);
  const visibleEvents = useMemo(() => events.filter(e => {
    const matches = `${e.name || ''} ${e.category || ''} ${e.venue || ''} ${e.description || ''}`.toLowerCase().includes(query.toLowerCase());
    return matches && (!onlyMine || myRegEventIds.has(String(e.id))) && (role !== 'Organizer' || !userId || String(e.organizer_id) === String(userId));
  }), [events, query, onlyMine, myRegEventIds, role, userId]);
  const totalRegistrations = events.reduce((n, e) => n + e.registrations.length, 0);

  function switchRole(next) { setRole(next); localStorage.setItem('campusconnect.role', next); setOnlyMine(false); }
  function saveIdentity(e) { e.preventDefault(); const id = identityDraft.trim(); setUserId(id); localStorage.setItem('campusconnect.userId', id); setNotice(id ? 'Current user ID saved' : 'User ID cleared'); }
  async function runAction(action, success) { setBusy(true); setError(''); try { await action(); await refresh(true); setNotice(success); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  function openCreate(event = null) {
    setSelected(event);
    setForm(event ? { name: event.name || '', description: event.description || '', category: event.category || 'Technical', event_date: String(event.event_date || event.date || '').slice(0, 10), start_time: String(event.start_time || '').slice(0, 5), end_time: String(event.end_time || '').slice(0, 5), venue: event.venue || '', capacity: event.capacity || 100 } : { name: '', description: '', category: 'Technical', event_date: '', start_time: '', end_time: '', venue: '', capacity: 100 });
    setModal('event');
  }
  async function saveEvent(e) {
    e.preventDefault();
    if (!userId) { setError('Set an organizer user ID before creating an event.'); return; }
    const payload = { title: form.name, capacity: Number(form.capacity), organizer_id: userId };
    await runAction(async () => {
      await request(selected ? `/api/events/${selected.id}` : '/api/events', { method: selected ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
      setModal(null);
    }, selected ? 'Event updated' : 'Event created');
  }
  const register = event => runAction(() => request('/api/registrations', { method: 'POST', body: JSON.stringify({ user_id: userId, event_id: event.id }) }), 'You’re registered.');
  const deregister = event => runAction(() => request('/api/registrations', { method: 'DELETE', body: JSON.stringify({ user_id: userId, event_id: event.id }) }), 'Registration cancelled.');
  const changeStatus = event => runAction(() => request(`/api/events/${event.id}`, { method: 'PATCH', body: JSON.stringify({ status: String(event.status || '').toLowerCase() === 'closed' ? 'open' : 'closed' }) }), String(event.status || '').toLowerCase() === 'closed' ? 'Registration reopened' : 'Registration closed');
  const removeEvent = event => { if (window.confirm(`Delete “${event.name}” and its registrations?`)) runAction(() => request(`/api/events/${event.id}`, { method: 'DELETE' }), 'Event deleted'); };
  const loadRoster = async event => { setSelected(event); setModal('roster'); try { const rows = await request(`/api/events/${event.id}/registrations`); setRosters(old => ({ ...old, [event.id]: rows })); } catch (e) { setError(e.message); } };

  return <div className="app-shell">
    <header className="topbar"><div className="brand"><div className="brand-mark">⌂</div><span>Campus<span className="brand-light">Connect</span></span></div>
      <nav className="top-links"><button className={role === 'Student' ? 'link active' : 'link'} onClick={() => switchRole('Student')}>Discover Events</button><button className={role === 'Organizer' ? 'link active' : 'link'} onClick={() => switchRole('Organizer')}>Organizer Hub</button></nav>
      <div className="role-switch"><button className={role === 'Student' ? 'chosen' : ''} onClick={() => switchRole('Student')}>Student</button><button className={role === 'Organizer' ? 'chosen' : ''} onClick={() => switchRole('Organizer')}>Organizer</button></div>
    </header>
    <div className="layout"><aside className="sidebar"><div className="side-caption">{role} Menu</div><button className="side-item selected" onClick={() => { setOnlyMine(false); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><span>◫</span>{role === 'Student' ? 'Discover Events' : 'Manage Events'}</button>{role === 'Student' && <button className={`side-item ${onlyMine ? 'selected' : ''}`} onClick={() => setOnlyMine(!onlyMine)}><span>✓</span>My Registrations <b>{myRegs.length}</b></button>}<div className="side-bottom"><div className="profile-avatar">{initials(userId)}</div><div className="profile-copy"><strong>{userId ? userId.slice(0, 19) : 'No user selected'}</strong><small>{role} workspace</small></div></div></aside>
    <main className="main"><section className="page-heading"><div><div className="eyebrow">CAMPUS LIFE, CONNECTED</div><h1>{role === 'Student' ? 'Find your next campus moment.' : 'Bring your campus ideas to life.'}</h1><p>{role === 'Student' ? 'Explore events, meet your people, and make the most of every opportunity.' : 'Create events, manage capacity, and keep your community in the loop.'}</p></div>{role === 'Organizer' && <button className="button primary" onClick={() => openCreate()}>＋ Create Event</button>}</section>
      <section className="identity-card"><div className="identity-icon">◎</div><div className="identity-text"><strong>Current {role.toLowerCase()} profile</strong><small>Enter an existing Supabase user ID to load your activity. This demo has no sign-in.</small></div><form onSubmit={saveIdentity} className="identity-form"><input aria-label="User ID" value={identityDraft} onChange={e => setIdentityDraft(e.target.value)} placeholder="Paste user UUID"/><button className="button small">Use profile</button></form></section>
      {role === 'Organizer' && <div className="metrics"><Metric label="Events created" value={visibleEvents.length} icon="▦"/><Metric label="Registrations" value={visibleEvents.reduce((a, e) => a + e.registrations.length, 0)} icon="♧"/><Metric label="Open for registration" value={visibleEvents.filter(e => !['closed', 'completed'].includes(String(e.status).toLowerCase())).length} icon="◷"/><Metric label="Seats available" value={visibleEvents.reduce((a, e) => a + Math.max(0, Number(e.capacity || 0) - e.registrations.length), 0)} icon="↗"/></div>}
      <div className="section-head"><div><h2>{onlyMine ? 'My registrations' : role === 'Student' ? 'Explore events' : 'Your events'}</h2><p>{role === 'Student' ? 'A little something for every interest.' : 'Everything you’re organizing, in one place.'}</p></div><div className="search"><span>⌕</span><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search events"/></div></div>
      {error && <div className="error-banner"><span>!</span>{error}<button onClick={() => setError('')}>Dismiss</button></div>}
      {loading ? <div className="loading"><div className="spinner"/>Loading events from Supabase…</div> : visibleEvents.length === 0 ? <div className="empty"><div className="empty-icon">✳</div><h3>{events.length ? 'No events match this view' : 'Your campus calendar is ready'}</h3><p>{events.length ? 'Try another search or switch views.' : role === 'Organizer' ? 'Create the first event for your campus.' : 'There are no events to show right now.'}</p>{role === 'Organizer' && !events.length && <button className="button primary" onClick={() => openCreate()}>Create an event</button>}</div> : <div className="event-grid">{visibleEvents.map(event => <EventCard key={event.id} event={event} role={role} registered={myRegEventIds.has(String(event.id))} userId={userId} busy={busy} onRegister={register} onDeregister={deregister} onEdit={openCreate} onDelete={removeEvent} onStatus={changeStatus} onRoster={loadRoster}/>)}</div>}
      <footer className="footer"><span>CampusConnect</span><span>Live data · refreshes automatically every 12 seconds</span></footer>
    </main></div>
    {modal === 'event' && <div className="overlay" onMouseDown={e => e.target === e.currentTarget && setModal(null)}><form className="dialog" onSubmit={saveEvent}><div className="dialog-head"><div><div className="eyebrow">EVENT MANAGEMENT</div><h2>{selected ? 'Edit event' : 'Create an event'}</h2></div><button type="button" className="icon-button" onClick={() => setModal(null)}>×</button></div><div className="form-grid"><label className="full">Event name<input required maxLength="140" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g. Robotics Summit"/></label><label className="full">Description<textarea required rows="3" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="What can attendees look forward to?"/></label><label>Category<select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>{['Technical', 'Cultural', 'Sports', 'Workshop', 'Creative'].map(x => <option key={x}>{x}</option>)}</select></label><label>Date<input required type="date" value={form.event_date} onChange={e => setForm({ ...form, event_date: e.target.value })}/></label><label>Starts at<input type="time" value={form.start_time} onChange={e => setForm({ ...form, start_time: e.target.value })}/></label><label>Ends at<input type="time" value={form.end_time} onChange={e => setForm({ ...form, end_time: e.target.value })}/></label><label>Venue<input required value={form.venue} onChange={e => setForm({ ...form, venue: e.target.value })} placeholder="Where is it happening?"/></label><label>Capacity<input required type="number" min="1" value={form.capacity} onChange={e => setForm({ ...form, capacity: e.target.value })}/></label></div><div className="dialog-actions"><button type="button" className="button outline" onClick={() => setModal(null)}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : selected ? 'Save changes' : 'Create event'}</button></div></form></div>}
    {modal === 'roster' && selected && <div className="overlay" onMouseDown={e => e.target === e.currentTarget && setModal(null)}><div className="dialog roster-dialog"><div className="dialog-head"><div><div className="eyebrow">PARTICIPANT ROSTER</div><h2>{selected.name}</h2><p>{rosters[selected.id]?.length ?? selected.registrations.length} registered students</p></div><button className="icon-button" onClick={() => setModal(null)}>×</button></div>{rosters[selected.id] ? rosters[selected.id].length ? <div className="roster-list">{rosters[selected.id].map((row, i) => <div className="roster-row" key={row.id || row.user_id || i}><div className="profile-avatar">{initials(row.user?.full_name || row.user?.name || row.user?.email || row.user_id)}</div><div><strong>{row.user?.full_name || row.user?.name || 'Student'}</strong><small>{row.user?.email || row.user_id}</small></div><span className="roster-date">{row.created_at ? dateLabel(row.created_at) : 'Registered'}</span></div>)}</div> : <div className="empty compact"><p>No registrations yet.</p></div> : <div className="loading"><div className="spinner"/>Loading registrations…</div>}<div className="dialog-actions"><button className="button outline" onClick={() => setModal(null)}>Close</button></div></div></div>}
    {notice && <div className="toast">✓ &nbsp;{notice}</div>}
  </div>;
}

function Metric({ label, value, icon }) { return <article className="metric"><span className="metric-icon">{icon}</span><div><small>{label}</small><strong>{value}</strong></div></article>; }
function EventCard({ event, role, registered, userId, busy, onRegister, onDeregister, onEdit, onDelete, onStatus, onRoster }) {
  const count = event.registrations.length;
  const capacity = Number(event.capacity || 0);
  const seats = Math.max(0, capacity - count);
  const closed = ['closed', 'completed', 'cancelled'].includes(String(event.status || '').toLowerCase());
  const percent = capacity ? Math.min(100, count / capacity * 100) : 0;
  const color = { Technical: 'cyan', Cultural: 'purple', Sports: 'green', Workshop: 'blue', Creative: 'amber' }[event.category] || 'blue';
  return <article className="event-card"><div className={`event-art art-${color}`}><div className="art-glow"/><div className="art-symbol">{({ Technical: '⌘', Cultural: '✧', Sports: '↗', Workshop: '◈', Creative: '◉' })[event.category] || '✳'}</div><span className="category-pill">{event.category || 'Campus event'}</span><span className={`status-pill ${closed ? 'closed' : 'open'}`}>● {closed ? String(event.status || 'Closed') : 'Registration open'}</span></div><div className="event-body"><div className="event-date">◷ &nbsp;{dateLabel(event.event_date || event.date)}{event.start_time && ` · ${String(event.start_time).slice(0, 5)}`}</div><h3>{event.name}</h3><p className="event-description">{event.description || 'Join your campus community for this upcoming event.'}</p><div className="event-location">⌖ &nbsp;{event.venue || 'Venue to be announced'}</div><div className="capacity"><div className="capacity-label"><span><b>{count}</b> registered</span><span>{seats} seats left</span></div><div className="progress"><i style={{ width: `${percent}%` }}/></div><div className="capacity-foot"><span>{event.organizer_name || 'Campus organizer'}</span><span>Capacity {capacity || '—'}</span></div></div>{role === 'Student' ? <button className={`button event-action ${registered ? 'outline' : 'primary'}`} disabled={busy || (!registered && (closed || seats <= 0 || !userId))} onClick={() => registered ? onDeregister(event) : onRegister(event)}>{registered ? 'Cancel registration' : closed ? 'Registration closed' : !seats ? 'Event full' : !userId ? 'Set profile to register' : 'Register now'} <span>→</span></button> : <div className="organizer-actions"><button className="button outline" onClick={() => onRoster(event)}>Participants <b>{count}</b></button><button className="button outline" onClick={() => onEdit(event)}>Edit</button><button className="button outline" onClick={() => onStatus(event)}>{closed ? 'Reopen' : 'Close'}</button><button className="button danger" onClick={() => onDelete(event)}>Delete</button></div>}</div></article>;
}
createRoot(document.getElementById('root')).render(<App/>);
