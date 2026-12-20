import { html, render, useEffect, useState, captureToken } from './lib.js';

const token = captureToken();
const screens = ['projects', 'init', 'skills', 'update', 'doctor', 'view', 'catalog', 'machine'];
const tabs = [['skills', 'Skill'], ['update', 'Cập nhật'], ['doctor', 'Doctor'], ['view', 'Xem']];
function route(hash) {
  const [pathname, query = ''] = (hash || '#/projects').slice(1).split('?');
  const parts = pathname.split('/');
  try {
    if (parts[1] === 'p' && parts[2] && tabs.some(([id]) => id === parts[3]) && parts.length === 4) {
      return { name: parts[3], project: decodeURIComponent(parts[2]) };
    }
    if (['projects', 'init', 'catalog', 'machine'].includes(parts[1]) && parts.length === 2) {
      return { name: parts[1], project: parts[1] === 'init' ? new URLSearchParams(query).get('project') || undefined : undefined };
    }
  } catch { /* Invalid routes fall back to the project list. */ }
  return { name: 'projects' };
}
function App() {
  const [hash, setHash] = useState(location.hash);
  const [loaded, setLoaded] = useState({});
  const current = route(hash);
  const go = (next) => { if (location.hash === next) setHash(next); else location.hash = next; };
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    let active = true;
    setLoaded({ name: current.name, loading: true });
    if (screens.includes(current.name)) import(`./screens/${current.name}.js`).then((module) => {
      if (active) setLoaded({ name: current.name, screen: module.default });
    }).catch(() => { if (active) setLoaded({ name: current.name, missing: true }); });
    return () => { active = false; };
  }, [current.name]);
  if (!token) return html`<main class="page"><p role="alert">Mở lại bằng URL do agent-kit ui in ra</p></main>`;
  const Screen = loaded.name === current.name && loaded.screen;
  const projectBase = current.project && hash.startsWith('#/p/') ? `#/p/${encodeURIComponent(current.project)}/` : null;
  const projectName = current.project?.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  return html`<div class="app">
    <header><h1>Agent Kit</h1><nav class="nav" aria-label="Điều hướng chính">
      ${[['projects', 'Projects'], ['catalog', 'Catalog'], ['machine', 'Máy']].map(([id, label]) => html`<a href=${`#/${id}`} aria-current=${current.name === id ? 'page' : undefined}>${label}</a>`)}
    </nav></header>
    ${projectBase && html`<section><h2>${projectName}</h2><nav class="nav" aria-label="Dự án">
      ${tabs.map(([id, label]) => html`<a href=${projectBase + id} aria-current=${current.name === id ? 'page' : undefined}>${label}</a>`)}
    </nav></section>`}
    <main class="page">${Screen ? html`<${Screen} project=${current.project} go=${go} />` : loaded.missing && loaded.name === current.name ? html`<p>Chưa có màn hình này</p>` : html`<p>Đang tải…</p>`}</main>
  </div>`;
}
render(html`<${App} />`, document.getElementById('app'));
