import { html, api, stream, useEffect, useState } from '../lib.js';
export default function Screen({ project }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [command, setCommand] = useState(null), [confirm, setConfirm] = useState(''), [log, setLog] = useState(''), [running, setRunning] = useState(false);
  async function load() { try { setData(await api('/api/doctor?project=' + encodeURIComponent(project))); } catch (e) { setError(e.message); } }
  useEffect(() => { setData(null); setError(''); setCommand(null); setLog(''); load(); }, [project]);
  async function install() {
    setRunning(true); setError(''); setLog('');
    try {
      const result = await api('/api/doctor/install', { method: 'POST', body: { project, id: command.id, confirm } });
      setCommand(null);
      await stream('/api/doctor/log/' + encodeURIComponent(result.jobId), (event, data) => {
        if (event === 'data') setLog((current) => current + data.text);
        if (event === 'exit') { setLog((current) => current + `\nMã thoát: ${data.code ?? '—'}${data.signal ? ` (${data.signal})` : ''}\n`); load(); }
      });
    } catch (e) { setError(e.message); } finally { setRunning(false); }
  }
  return html`<section class="page stack"><h1>Doctor</h1>${error && html`<p class="error" role="alert">${error}</p>`}${!data ? html`<p>Đang kiểm tra…</p>` : html`<div class="card table-wrap"><table class="table"><thead><tr><th>Công cụ</th><th>Trạng thái</th><th>Phiên bản</th><th>Lệnh cài đặt</th></tr></thead><tbody>${(data.tools ?? []).map((tool) => html`<tr><td>${tool.id}</td><td>${tool.state}</td><td>${tool.version ?? '—'}</td><td>${tool.installCommand && html`<span class="mono">${tool.installCommand.display}</span> ${tool.installCommand.runnable !== false && html`<button class="btn" disabled=${running} onClick=${() => { setCommand(tool.installCommand); setConfirm(''); }}>Cài</button>`}`}</td></tr>`)}</tbody></table></div>`}${command && html`<div class="card stack"><h2>Xác nhận lệnh cài đặt</h2><p>Nhập lại chính xác lệnh sau để chạy:</p><pre class="mono">${command.display}</pre><label>Lệnh xác nhận <input class="mono" value=${confirm} onInput=${(e) => setConfirm(e.target.value)} /></label><div class="row"><button class="btn btn-danger" disabled=${running || confirm !== command.display} onClick=${install}>Chạy lệnh</button><button class="btn" onClick=${() => setCommand(null)}>Hủy</button></div></div>`}${(log || running) && html`<div class="card"><h2>Nhật ký</h2><pre class="log" aria-live="polite">${log || 'Đang chạy…'}</pre></div>`}</section>`;
}
