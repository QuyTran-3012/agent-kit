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
  const [kind, setKind] = useState(''), [pack, setPack] = useState(''), [facets, setFacets] = useState(null);
  const current = route(hash);
  const go = (next) => { if (location.hash === next) setHash(next); else location.hash = next; };
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const projectKey = current.project ?? '';
  useEffect(() => { setKind(''); setPack(''); setFacets(null); }, [projectKey]);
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
  const mainLinks = [['projects', 'Projects', '▤'], ['catalog', 'Catalog', '▦'], ['machine', 'Máy', '⚙']];
  const activeTab = tabs.find(([id]) => id === current.name);
  const crumbs = [['Projects', '#/projects']];
  if (projectBase) crumbs.push([projectName, projectBase + 'skills'], [activeTab?.[1] ?? '', null]);
  else if (current.name === 'init') crumbs.push(['Khởi tạo dự án', null]);
  else if (current.name !== 'projects') crumbs.splice(0, 1, [current.name === 'catalog' ? 'Catalog' : 'Máy', null]);
  else crumbs[0][1] = null;
  return html`<div class="app">
    <aside class="side">
      <h1 class="brand">Agent Kit</h1>
      <nav class="nav" aria-label="Điều hướng chính">
        ${mainLinks.map(([id, label, icon]) => html`<a href=${`#/${id}`} aria-current=${current.name === id || (id === 'projects' && (current.name === 'init' || (projectBase && true))) ? 'page' : undefined}><span class="ico" aria-hidden="true">${icon}</span>${label}</a>`)}
      </nav>
      ${projectBase && html`<div class="side-project"><h2>${projectName}</h2><nav class="nav" aria-label="Dự án">
        ${tabs.map(([id, label]) => html`<a href=${projectBase + id} aria-current=${current.name === id ? 'page' : undefined}>${label}</a>`)}
      </nav></div>`}
      ${current.name === 'skills' && facets && html`<div class="side-filters">
        ${[['Loại', facets.kinds, kind, setKind], ['Gói', facets.packs, pack, setPack]].map(([title, list, active, set]) => html`<h2>${title}</h2><ul>${list.map(([value, n]) => html`<li><button type="button" class=${'filter' + (active === value ? ' active' : '')} aria-current=${active === value ? 'true' : undefined} onClick=${() => set(value)}><span>${value || 'Tất cả'}</span><span class="count">${n}</span></button></li>`)}</ul>`)}
      </div>`}
    </aside>
    <div class="content">
      ${current.name !== 'projects' && html`<nav class="crumbs" aria-label="Vị trí">
        <a class="back" href="#/projects">← Quay lại</a>
        ${crumbs.map(([label, href], i) => html`${i > 0 && html`<span aria-hidden="true">/</span>`}${href ? html`<a href=${href}>${label}</a>` : html`<span aria-current="page">${label}</span>`}`)}
      </nav>`}
      <main class="page">${Screen ? html`<${Screen} project=${current.project} go=${go} kind=${kind} pack=${pack} setFacets=${setFacets} />` : loaded.missing && loaded.name === current.name ? html`<p>Chưa có màn hình này</p>` : html`<p>Đang tải…</p>`}</main>
    </div>
  </div>`;
}
render(html`<${App} />`, document.getElementById('app'));
