import { html, api, useEffect, useState } from '../lib.js';
const format = (v) => Array.isArray(v) ? v.map(format).join(', ') : v && typeof v === 'object' ? JSON.stringify(v) : v ?? '—';
export default function Screen() {
  const [data, setData] = useState(null), [error, setError] = useState('');
  useEffect(() => { api('/api/catalog').then(setData).catch((e) => setError(e.message)); }, []);
  return html`<section class="page stack"><h1>Catalog</h1>${error && html`<p class="error" role="alert">${error}</p>`}${!data ? html`<p>Đang tải…</p>` : html`<div class="card table-wrap"><h2>Gói</h2><table class="table"><thead><tr><th>Tên</th><th>Mô tả</th><th>Thành phần</th></tr></thead><tbody>${(data.packs ?? []).map((p) => html`<tr><td>${p.name}</td><td>${p.description}</td><td>${format(p.items)}</td></tr>`)}</tbody></table></div><div class="card table-wrap"><h2>Thành phần</h2><table class="table"><thead><tr><th>Tên</th><th>Loại</th><th>Giấy phép</th><th>Yêu cầu</th></tr></thead><tbody>${(data.items ?? []).map((i) => html`<tr><td>${i.name ?? i.id}</td><td>${i.kind}</td><td>${format(i.license)}</td><td>${format(i.requires)}</td></tr>`)}</tbody></table></div>`}</section>`;
}
