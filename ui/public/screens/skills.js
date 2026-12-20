import { html, useEffect, useState } from '../lib.js';

const labels = { installed: 'Đã cài', modified: 'Sửa tay', stale: 'Cũ', global: 'Có ở global', plugin: 'Plugin', platform: 'Có sẵn trong nền tảng', local: 'Local', 'not-installed': 'Chưa cài', unsupported: 'Không hỗ trợ' };
const present = (status) => ['installed', 'modified', 'stale'].includes(status);
// An installed item that only a pack provides cannot be removed on its own: its pack has to go.
const viaPacks = (item) => present(item.status) && !(item.reasons ?? []).includes('direct') ? (item.reasons ?? []).filter((r) => r.startsWith('pack:')).map((r) => r.slice(5)) : [];
const action = (item) => ['not-installed', 'global'].includes(item.status) ? 'add' : present(item.status) && !viaPacks(item).length ? 'remove' : null;
const text = (value) => typeof value === 'string' ? value : JSON.stringify(value);
export default function Screen({ project }) {
  const [kind, setKind] = useState(''), [pack, setPack] = useState('');
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(''), [search, setSearch] = useState(''), [page, setPage] = useState(1), [size, setSize] = useState(20);
  const [selected, setSelected] = useState([]), [preview, setPreview] = useState(null), [detail, setDetail] = useState(null);
  async function load() { try { setData(await apiList()); } catch (e) { setError(e.message); } }
  function apiList() { return api('/api/list?project=' + encodeURIComponent(project)); }
  useEffect(() => { const close = (e) => { if (e.key === 'Escape') setDetail(null); }; addEventListener('keydown', close); return () => removeEventListener('keydown', close); }, []);
  useEffect(() => { setDetail(null); setData(null); setSelected([]); setPreview(null); setError(''); load(); }, [project]);
  async function plan(only) {
    const rows = data.items.filter((item) => (only ?? selected).includes(item.id));
    const next = rows.some((item) => action(item) === 'add') ? 'add' : 'remove';
    const ids = rows.filter((item) => action(item) === next).map((item) => item.id);
    if (!ids.length) return;
    if (only) setSelected(only);
    setBusy(true); setError('');
    try { const result = await api('/api/' + next, { method: 'POST', body: { project, ids, dryRun: true } }); setPreview({ type: next, ids, result }); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function planPack(packs) {
    setBusy(true); setError('');
    try { const result = await api('/api/remove', { method: 'POST', body: { project, packs, dryRun: true } }); setPreview({ type: 'remove', ids: [], packs, result }); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function apply() {
    setBusy(true); setError('');
    try {
      await api('/api/' + preview.type, { method: 'POST', body: { project, ids: preview.ids, ...(preview.packs ? { packs: preview.packs } : {}), planId: preview.result.planId } });
      setSelected(selected.filter((id) => !preview.ids.includes(id))); setPreview(null); await load();
    } catch (e) { if (e.status === 409 && e.code === 'plan-changed') { setPreview(null); setError('Dự án đã thay đổi, hãy xem trước lại'); } else setError(e.message); }
    finally { setBusy(false); }
  }
  const all = data?.items ?? [];
  const match = (item, skip) => (skip === 'pack' || !pack || (item.packs ?? []).includes(pack)) && (skip === 'kind' || !kind || item.kind === kind) && (!status || item.status === status) && `${item.name} ${item.id}`.toLowerCase().includes(search.toLowerCase());
  const rows = all.filter((item) => match(item));
  const kinds = [...new Set(all.map((i) => i.kind))].sort();
  const packNames = (data?.packs ?? []).map((p) => p.name);
  const count = (test, skip) => all.filter((item) => match(item, skip) && test(item)).length;
  const choice = (label, active, n, onClick) => html`<li><button type="button" class=${'filter' + (active ? ' active' : '')} aria-current=${active ? 'true' : undefined} onClick=${onClick}><span>${label}</span><span class="count">${n}</span></button></li>`;
  useEffect(() => { setKind(''); setPack(''); }, [project]);
  useEffect(() => { setPage(1); }, [kind, pack, status, search, size, project]);
  useEffect(() => { scrollTo(0, 0); }, [page]);
  const pages = Math.max(1, Math.ceil(rows.length / size)), current = Math.min(page, pages);
  const shown = rows.slice((current - 1) * size, current * size);
  const rowAction = (item, close) => { const a = action(item); const packs = viaPacks(item); if (packs.length) return packs.includes('core') ? html`<span class="muted">Bắt buộc (gói core)</span>` : html`<button type="button" class="btn btn-sm" disabled=${busy} onClick=${() => { if (close) setDetail(null); planPack(packs); }}>Gỡ gói ${packs.join(', ')}</button>`; return a && html`<button type="button" class=${'btn btn-sm ' + (a === 'add' ? 'btn-primary' : '')} disabled=${busy} onClick=${() => { if (close) setDetail(null); plan([item.id]); }}>${a === 'add' ? '+ Thêm' : 'Gỡ'}</button>`; };
  const badge = (item) => html`<span class=${'badge ' + (item.status === 'installed' ? 'badge-ok' : item.status === 'modified' || item.status === 'stale' ? 'badge-warn' : 'badge-muted')}>${labels[item.status] ?? item.status}</span>`;
  const field = (label, value) => value && value.length ? html`<dt>${label}</dt><dd>${value}</dd>` : null;
  return html`<section class="page stack">${error && html`<p class="error" role="alert">${error}</p>`}${!data ? html`<p>Đang tải…</p>` : html`
    <div class="split">
      <aside class="filters" aria-label="Bộ lọc">
        <h2>Loại</h2><ul>${choice('Tất cả', !kind, count(() => true, 'kind'), () => setKind(''))}${kinds.map((v) => choice(v, kind === v, count((i) => i.kind === v, 'kind'), () => setKind(v)))}</ul>
        <h2>Gói</h2><ul>${choice('Tất cả', !pack, count(() => true, 'pack'), () => setPack(''))}${packNames.filter((v) => pack === v || count((i) => (i.packs ?? []).includes(v), 'pack') > 0).map((v) => choice(v, pack === v, count((i) => (i.packs ?? []).includes(v), 'pack'), () => setPack(v)))}</ul>
      </aside>
      <div class="stack">
        <div class="card row"><label>Tìm kiếm <input value=${search} onInput=${(e) => setSearch(e.target.value)} /></label><label>Trạng thái <select value=${status} onChange=${(e) => setStatus(e.target.value)}><option value="">Tất cả</option>${Object.entries(labels).map(([v, label]) => html`<option value=${v}>${label}</option>`)}</select></label><span class="muted">${rows.length} mục</span></div>
        ${preview && html`<div class="card stack"><h2>${preview.type === 'add' ? 'Thêm' : 'Gỡ'}: xem trước</h2><p class="mono">Plan ID: ${preview.result.planId}</p><ul>${(preview.result.changes ?? []).map((c) => html`<li><b>${c.op ?? ''}</b> <code class="mono">${c.path ?? text(c)}</code>${c.id && html` <span class="muted">(${c.id})</span>`}</li>`)}</ul>${(preview.result.warnings ?? []).map((w) => html`<p>${text(w)}</p>`)}<div class="row"><button class="btn btn-primary" disabled=${busy} onClick=${apply}>Áp dụng</button><button class="btn" onClick=${() => setPreview(null)}>Hủy</button></div></div>`}
        <div class="card table-wrap"><table class="table"><thead><tr><th>Chọn</th><th>Tên</th><th>Loại</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>${shown.map((item) => html`<tr><td>${action(item) && html`<input type="checkbox" aria-label=${'Chọn ' + item.name} checked=${selected.includes(item.id)} onChange=${(e) => { setPreview(null); setSelected(e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id)); }} />`}</td><td>${item.name}${item.installCommand && html`<div class="muted">Cài bằng lệnh: <code class="mono">${item.installCommand}</code></div>`}<div class="muted clamp">${item.when}</div></td><td>${item.kind}</td><td>${badge(item)}</td><td><div class="actions">${rowAction(item)}<button type="button" class="btn btn-sm" onClick=${() => setDetail(item)}>Details</button></div></td></tr>`)}</tbody></table></div>
        <nav class="pager" aria-label="Phân trang"><button type="button" class="btn btn-sm" disabled=${current <= 1} onClick=${() => setPage(current - 1)}>‹ Trước</button><span>Trang ${current} / ${pages}</span><button type="button" class="btn btn-sm" disabled=${current >= pages} onClick=${() => setPage(current + 1)}>Sau ›</button><label class="per">Mỗi trang <select value=${size} onChange=${(e) => setSize(Number(e.target.value))}>${[10, 20, 50, 100].map((n) => html`<option value=${n}>${n}</option>`)}</select></label></nav>
        <div class="row"><button class="btn btn-primary" disabled=${busy || !selected.length} onClick=${() => plan()}>Xem trước mục đã chọn (${selected.length})</button>${selected.length > (preview?.ids.length ?? selected.length) && html`<span>Thêm trước, sau đó xem trước việc gỡ.</span>`}</div>
      </div>
    </div>
    ${detail && html`<div class="drawer-backdrop" onClick=${() => setDetail(null)}></div><aside class="drawer" role="dialog" aria-label=${'Chi tiết ' + detail.name}><div class="row"><h2>${detail.name}</h2><button type="button" class="btn btn-sm" aria-label="Đóng" onClick=${() => setDetail(null)}>✕</button></div><p>${badge(detail)}</p>${detail.when && html`<p>${detail.when}</p>`}<dl class="facts">${field('ID', html`<code class="mono">${detail.id}</code>`)}${field('Loại', detail.kind)}${field('Gói', (detail.packs ?? []).join(', '))}${field('Giấy phép', detail.license)}${field('Agent', (detail.agents ?? []).join(', '))}${field('Lý do cài', (detail.reasons ?? []).join(', '))}${field('File bị sửa', (detail.conflicts ?? []).join(', '))}${field('Lệnh cài', detail.installCommand && html`<code class="mono">${detail.installCommand}</code>`)}</dl>${rowAction(detail, true)}</aside>`}`}</section>`;
}
import { api } from '../lib.js';
