import { html, api, useEffect, useState } from '../lib.js';
export default function Screen({ project }) {
  const [files, setFiles] = useState(['.agent-kit/ROUTER.md', '.agent-kit/lock.json']), [file, setFile] = useState('.agent-kit/ROUTER.md'), [content, setContent] = useState(null), [error, setError] = useState('');
  const path = (name) => '/api/view?project=' + encodeURIComponent(project) + '&file=' + encodeURIComponent(name);
  useEffect(() => {
    let active = true;
    setFiles(['.agent-kit/ROUTER.md', '.agent-kit/lock.json']); setFile('.agent-kit/ROUTER.md');
    api(path('.agent-kit/lock.json')).then((result) => {
      const lock = JSON.parse(result.content);
      if (active) setFiles([...new Set(['.agent-kit/ROUTER.md', '.agent-kit/lock.json', ...(lock.entries ?? []).map((entry) => entry.path).filter((p) => typeof p === 'string')])]);
    }).catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [project]);
  useEffect(() => {
    let active = true; setContent(null); setError('');
    api(path(file)).then((result) => { if (active) setContent(result.content); }).catch((e) => { if (active) setError(e.status === 403 ? 'Không được phép xem tệp này.' : e.status === 404 ? 'Không tìm thấy tệp này.' : e.message); });
    return () => { active = false; };
  }, [project, file]);
  return html`<section class="page stack"><h1>Xem tệp</h1><div class="card stack"><label>Tệp <select value=${file} onChange=${(e) => setFile(e.target.value)}>${files.map((name) => html`<option value=${name}>${name === '.agent-kit/ROUTER.md' ? 'ROUTER.md' : name}</option>`)}</select></label>${error && html`<p class="error" role="alert">${error}</p>`}${content === null ? !error && html`<p>Đang tải…</p>` : html`<pre class="mono">${content}</pre>`}</div></section>`;
}
