import { html, useEffect, useState } from '../lib.js';

const labels = { installed: 'Đã cài', modified: 'Sửa tay', stale: 'Cũ', global: 'Có ở global', plugin: 'Plugin', platform: 'Có sẵn trong nền tảng', local: 'Local', 'not-installed': 'Chưa cài', unsupported: 'Không hỗ trợ' };
const action = (status) => ['not-installed', 'global'].includes(status) ? 'add' : ['installed', 'modified', 'stale'].includes(status) ? 'remove' : null;
const text = (value) => typeof value === 'string' ? value : JSON.stringify(value);
export default function Screen({ project }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [pack, setPack] = useState(''), [kind, setKind] = useState(''), [status, setStatus] = useState(''), [search, setSearch] = useState('');
  const [selected, setSelected] = useState([]), [preview, setPreview] = useState(null);
  async function load() { try { setData(await apiList()); } catch (e) { setError(e.message); } }
  function apiList() { return api('/api/list?project=' + encodeURIComponent(project)); }
  useEffect(() => { setData(null); setSelected([]); setPreview(null); setError(''); load(); }, [project]);
  async function plan() {
    const rows = data.items.filter((item) => selected.includes(item.id));
    const next = rows.some((item) => action(item.status) === 'add') ? 'add' : 'remove';
    const ids = rows.filter((item) => action(item.status) === next).map((item) => item.id);
    if (!ids.length) return;
    setBusy(true); setError('');
    try { const result = await api('/api/' + next, { method: 'POST', body: { project, ids, dryRun: true } }); setPreview({ type: next, ids, result }); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function apply() {
    setBusy(true); setError('');
    try {
      await api('/api/' + preview.type, { method: 'POST', body: { project, ids: preview.ids, planId: preview.result.planId } });
      setSelected(selected.filter((id) => !preview.ids.includes(id))); setPreview(null); await load();
    } catch (e) { if (e.status === 409 && e.code === 'plan-changed') { setPreview(null); setError('Dự án đã thay đổi, hãy xem trước lại'); } else setError(e.message); }
    finally { setBusy(false); }
  }
  const rows = (data?.items ?? []).filter((item) => (!pack || (item.packs ?? []).includes(pack)) && (!kind || item.kind === kind) && (!status || item.status === status) && `${item.name} ${item.id}`.toLowerCase().includes(search.toLowerCase()));
  return html`<section class="page stack"><h1>Skill</h1>${error && html`<p class="error" role="alert">${error}</p>`}${!data ? html`<p>Đang tải…</p>` : html`
    <div class="card row"><label>Tìm kiếm <input value=${search} onInput=${(e) => setSearch(e.target.value)} /></label><label>Gói <select value=${pack} onChange=${(e) => setPack(e.target.value)}><option value="">Tất cả</option>${(data.packs ?? []).map((p) => html`<option value=${p.name}>${p.name}</option>`)}</select></label><label>Loại <select value=${kind} onChange=${(e) => setKind(e.target.value)}><option value="">Tất cả</option>${[...new Set(data.items.map((i) => i.kind))].map((v) => html`<option value=${v}>${v}</option>`)}</select></label><label>Trạng thái <select value=${status} onChange=${(e) => setStatus(e.target.value)}><option value="">Tất cả</option>${Object.entries(labels).map(([v, label]) => html`<option value=${v}>${label}</option>`)}</select></label></div>
    <div class="card table-wrap"><table class="table"><thead><tr><th>Chọn</th><th>Tên</th><th>Loại</th><th>Gói</th><th>Giấy phép</th><th>Trạng thái</th></tr></thead><tbody>${rows.map((item) => html`<tr><td>${action(item.status) && html`<input type="checkbox" aria-label=${'Chọn ' + item.name} checked=${selected.includes(item.id)} onChange=${(e) => { setPreview(null); setSelected(e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id)); }} />`}</td><td>${item.name}${item.installCommand && html`<div class="muted">Cài bằng lệnh: <code class="mono">${item.installCommand}</code></div>`}</td><td>${item.kind}</td><td>${(item.packs ?? []).join(', ')}</td><td>${item.license ?? '—'}</td><td><span class=${'badge ' + (item.status === 'installed' ? 'badge-ok' : item.status === 'modified' || item.status === 'stale' ? 'badge-warn' : 'badge-muted')}>${labels[item.status] ?? item.status}</span></td></tr>`)}</tbody></table></div>
    <div class="row"><button class="btn btn-primary" disabled=${busy || !selected.length} onClick=${plan}>Xem trước</button>${selected.length > (preview?.ids.length ?? selected.length) && html`<span>Thêm trước, sau đó xem trước việc gỡ.</span>`}</div>
    ${preview && html`<div class="card stack"><h2>${preview.type === 'add' ? 'Thêm' : 'Gỡ'}: xem trước</h2><p class="mono">Plan ID: ${preview.result.planId}</p><ul>${(preview.result.changes ?? []).map((c) => html`<li>${text(c)}</li>`)}</ul>${(preview.result.warnings ?? []).map((w) => html`<p>${text(w)}</p>`)}<button class="btn btn-primary" disabled=${busy} onClick=${apply}>Áp dụng</button></div>`}`}</section>`;
}
import { api } from '../lib.js';
