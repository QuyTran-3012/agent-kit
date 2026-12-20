import { html, useState, api } from '../lib.js';

export default function Screen({ project, go }) {
  const [path, setPath] = useState(project || '');
  const [packs, setPacks] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [selected, setSelected] = useState(['core']);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  function invalidate() { setPreview(null); setResult(null); }
  async function suggest() {
    setBusy(true); setError(''); invalidate(); setLoaded(false);
    try {
      const data = await api(`/api/list?${new URLSearchParams({ project: path })}`);
      setPacks(data.packs); setSuggestions(data.suggestions); setSelected(['core', ...data.suggestions.filter((name) => name !== 'core')]); setLoaded(true);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  async function submit(apply) {
    setBusy(true); setError('');
    const body = { project: path, packs: selected };
    if (apply) body.planId = preview.planId; else body.dryRun = true;
    try {
      const data = await api('/api/init', { method: 'POST', body });
      if (apply) { setResult(data); setPreview(null); } else setPreview(data);
    } catch (err) {
      if (err.status === 409 && err.code === 'plan-changed') { setPreview(null); setError('Dự án đã thay đổi, hãy xem trước lại'); }
      else setError(err.message);
    } finally { setBusy(false); }
  }
  const ordered = [...packs].sort((a, b) => Number(suggestions.includes(b.name)) - Number(suggestions.includes(a.name)) || a.name.localeCompare(b.name));
  const details = preview || result;
  return html`<div class="stack"><h2>Khởi tạo dự án</h2>
    ${error && html`<p class="error" role="alert">${error}</p>`}
    <div class="row"><label>Đường dẫn dự án <input value=${path} onInput=${(event) => { setPath(event.currentTarget.value); setLoaded(false); invalidate(); }} /></label><button class="btn" type="button" disabled=${busy || !path} onClick=${suggest}>Gợi ý</button></div>
    ${busy && html`<p>Đang tải…</p>`}
    ${loaded && html`<div class="stack"><fieldset><legend>Chọn pack</legend>${ordered.map((pack) => html`<label key=${pack.name}><input type="checkbox" checked=${selected.includes(pack.name)} disabled=${pack.name === 'core' || busy} onChange=${(event) => { setSelected(event.currentTarget.checked ? [...selected, pack.name] : selected.filter((name) => name !== pack.name)); invalidate(); }} /> ${suggestions.includes(pack.name) ? '⭐ ' : ''}${pack.name} ${pack.description || ''}</label>`)}</fieldset>
      <div class="row"><button class="btn" type="button" disabled=${busy} onClick=${() => submit(false)}>Xem trước</button>${preview && html`<button class="btn btn-primary" type="button" disabled=${busy} onClick=${() => submit(true)}>Áp dụng</button>`}</div></div>`}
    ${details && html`<section class="card"><h3>${result ? 'Kết quả' : 'Xem trước'}</h3><p>Plan ID: <span class="mono">${details.planId}</span></p><table class="table"><thead><tr><th>Thao tác</th><th>Đường dẫn</th></tr></thead><tbody>${(details.changes || []).map((change) => html`<tr><td>${change.op}</td><td class="mono">${change.path}</td></tr>`)}</tbody></table>
      ${(details.warnings || []).map((warning) => html`<p>${warning}</p>`)}${(details.todo || []).map((todo) => html`<p>${typeof todo === 'string' ? todo : todo.message}</p>`)}</section>`}
    ${result && html`<button class="btn btn-primary" type="button" onClick=${() => go(`#/p/${encodeURIComponent(path)}/skills`)}>Mở Skill</button>`}
  </div>`;
}
