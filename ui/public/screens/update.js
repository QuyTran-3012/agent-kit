import { html, api, useEffect, useState } from '../lib.js';
const show = (v) => typeof v === 'string' ? v : JSON.stringify(v);
export default function Screen({ project }) {
  const [info, setInfo] = useState(null), [error, setError] = useState(''), [preview, setPreview] = useState(null), [busy, setBusy] = useState(false);
  async function load() { try { setInfo(await api('/api/update-info?project=' + encodeURIComponent(project))); } catch (e) { setError(e.message); } }
  useEffect(() => { setInfo(null); setError(''); setPreview(null); load(); }, [project]);
  async function plan(type) {
    setBusy(true); setError(''); setPreview(null);
    try { const result = await api('/api/' + type, { method: 'POST', body: type === 'update' ? { project, dryRun: true } : { dryRun: true } }); setPreview({ type, result }); }
    catch (e) { if (e.body?.changes?.length || e.body?.warnings?.length || e.body?.error?.details) setPreview({ type, result: e.body, blocked: true }); setError(e.message); } finally { setBusy(false); }
  }
  async function apply() {
    setBusy(true); setError('');
    try { await api('/api/' + preview.type, { method: 'POST', body: { ...(preview.type === 'update' ? { project } : {}), planId: preview.result.planId } }); setPreview(null); await load(); }
    catch (e) { if (e.status === 409 && e.code === 'plan-changed') { setPreview(null); setError('Dự án đã thay đổi, hãy xem trước lại'); } else setError(e.message); } finally { setBusy(false); }
  }
  return html`<section class="page stack"><h1>Cập nhật</h1>${error && html`<p role="alert" class="error">${error}</p>`}${!info ? html`<p>Đang tải…</p>` : html`<div class="card stack"><dl class="facts"><dt>Kit trên máy</dt><dd class="mono">${info.machineVersion ?? '—'}</dd><dt>Bản ổn định mới nhất</dt><dd class="mono">${info.latestStable ?? '—'} ${info.machineVersion && info.latestStable && String(info.latestStable).replace(/^v/, '') === String(info.machineVersion) ? html`<span class="badge badge-ok">Đã mới nhất</span>` : html`<span class="badge badge-warn">Có bản khác</span>`}</dd><dt>Phiên bản project</dt><dd class="mono">${info.lockedVersion ?? '—'}</dd></dl><div class="row"><button class="btn" disabled=${busy} onClick=${() => plan('self-update')}>Cập nhật kit</button><button class="btn btn-primary" disabled=${busy} onClick=${() => plan('update')}>Cập nhật project</button></div></div>`}${preview && html`<div class="card stack"><h2>Xem trước ${preview.type === 'update' ? 'project' : 'kit'}</h2>${preview.type === 'self-update' && html`<p><strong>Xác nhận: thao tác này ghi vào bản cài đặt kit trên máy này.</strong></p>`}<p class="mono">Plan ID: ${preview.result.planId}</p><ul>${(preview.result.changes ?? []).map((c) => html`<li>${show(c)}</li>`)}</ul>${[...(preview.result.warnings ?? []), ...(preview.result.conflicts ?? []), ...(preview.result.error?.details ? [preview.result.error.details] : [])].map((w) => html`<p>${show(w)}</p>`)}<div class="row"><button class="btn btn-primary" disabled=${busy || preview.blocked || !preview.result.planId} onClick=${apply}>Áp dụng</button><button class="btn" onClick=${() => setPreview(null)}>Hủy</button></div></div>`}</section>`;
}
