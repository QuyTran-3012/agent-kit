import { html, useEffect, useState, api } from '../lib.js';

export default function Screen({ go }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [root, setRoot] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      const [projects, roots] = await Promise.all([api('/api/projects'), api('/api/roots')]);
      setData({ projects: projects.projects, roots: roots.roots }); setError('');
    } catch (err) { setError(err.message); }
  }
  useEffect(() => { load(); }, []);
  async function change(method, path) {
    setBusy(true); setError('');
    try { await api('/api/roots', { method, body: { path } }); if (method === 'POST') setRoot(''); await load(); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return html`<div class="stack"><h2>Dự án</h2>
    ${error && html`<p class="error" role="alert">${error}</p>`}
    ${!data ? html`<p>${error ? 'Không thể tải dự án.' : 'Đang tải…'}</p>` : html`<div class="stack">
      <table class="table"><thead><tr><th>Tên</th><th>Đường dẫn</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>
        ${data.projects.map((item) => html`<tr key=${item.path}><td>${item.name}</td><td class="mono">${item.path}</td><td><span class=${`badge ${item.state === 'initialized' ? 'badge-ok' : 'badge-muted'}`}>${item.state === 'initialized' ? `Đã khởi tạo${item.kitVersion ? ` · ${item.kitVersion}` : ''}` : 'Chưa khởi tạo'}</span></td><td><button class="btn" type="button" onClick=${() => go(item.state === 'initialized' ? `#/p/${encodeURIComponent(item.path)}/skills` : `#/init?project=${encodeURIComponent(item.path)}`)}>${item.state === 'initialized' ? 'Mở' : 'Init'}</button></td></tr>`)}
      </tbody></table>
      <section class="card"><h3>Thư mục gốc</h3><form class="row" onSubmit=${(event) => { event.preventDefault(); change('POST', root); }}><label>Đường dẫn tuyệt đối <input value=${root} required onInput=${(event) => setRoot(event.currentTarget.value)} /></label><button class="btn btn-primary" disabled=${busy}>Thêm thư mục gốc</button></form>
        <ul>${data.roots.map((path) => html`<li key=${path}><span class="mono">${path}</span> <button class="btn" type="button" disabled=${busy} onClick=${() => change('DELETE', path)}>Bỏ</button></li>`)}</ul>
      </section></div>`}
  </div>`;
}
