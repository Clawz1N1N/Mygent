/** One explicitly requested transfer. No persistent credentials or background sync. */
export const cloudTargets = [
  { id: 'google', label: 'Google Drive', hint: 'ID файлу для читання або заміни. Залиште порожнім для нового файлу. Потрібен токен Google Drive.' },
  { id: 'onedrive', label: 'OneDrive', hint: 'Токен Microsoft Graph. Файл у корені диска, URL залиште порожнім.' },
  { id: 'dropbox', label: 'Dropbox', hint: 'Токен Dropbox. Файл у корені доступної теки, URL залиште порожнім.' },
  { id: 'webdav', label: 'WebDAV', hint: 'Повна адреса файлу. За потреби вкажіть токен Bearer або Basic із префіксом.' },
  { id: 's3', label: 'S3', hint: 'Підписана HTTPS-адреса для однієї операції PUT або GET. Залиште токен порожнім.' },
  { id: 'custom', label: 'Власне сховище / NAS', hint: 'Повна адреса файлу для PUT і GET, за потреби токен Bearer.' },
];

const limit = 8 * 1024 * 1024;
class CloudError extends Error {}

function checkedArchive(text) {
  if (typeof text !== 'string' || text.length > limit || new TextEncoder().encode(text).length > limit) {
    throw new CloudError('Потрібна зашифрована копія розміром до 8 МіБ.');
  }
  let archive;
  try { archive = JSON.parse(text); } catch {}
  if (archive?.format !== 'mygent-archive-v1' || Object.keys(archive).length !== 4 ||
      !['salt', 'iv', 'ciphertext'].every(name =>
        typeof archive[name] === 'string' && /^[a-zA-Z0-9+/]+={0,2}$/.test(archive[name])) ||
      !/^[a-zA-Z0-9+/]{22}==$/.test(archive.salt) || archive.iv.length !== 16 ||
      archive.ciphertext.length < 24 || archive.ciphertext.length % 4 !== 0) {
    throw new CloudError('Невірний формат зашифрованої копії Mygent.');
  }
  // A parsed, reserialized object cannot carry extra plaintext fields via duplicate JSON keys.
  return JSON.stringify(archive);
}

function checkedUrl(value, localAllowed = false) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new CloudError('Вкажіть повну адресу файлу.'); }
  const local = localAllowed && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if ((parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) ||
      parsed.username || parsed.password || parsed.hash || parsed.pathname === '/') {
    throw new CloudError('Вкажіть HTTPS-адресу файлу без логіна, пароля та фрагмента.');
  }
  return parsed;
}

async function read(response, max = limit) {
  if (Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    throw new CloudError('Завелика відповідь сховища.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.length;
      if (bytes > max) throw new CloudError('Завелика відповідь сховища.');
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function send(url, method, headers, body, signal) {
  const response = await fetch(url, {
    method, headers, body, signal, redirect: 'error', referrerPolicy: 'no-referrer',
    credentials: 'omit', cache: 'no-store',
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new CloudError('Сховище повернуло HTTP ' + response.status + '. Перевірте адресу та права.');
  }
  return response;
}

async function googleDrive(id, upload, filename, body, auth, signal) {
  if ((id || !upload) && !/^[\w-]{1,256}$/.test(id)) throw new CloudError('Вкажіть ID файлу Google Drive.');
  const root = 'https://www.googleapis.com';
  if (!upload) return send(root + '/drive/v3/files/' + id + '?alt=media', 'GET', auth, undefined, signal);
  const path = '/upload/drive/v3/files' + (id ? '/' + id : '');
  const metadata = JSON.stringify(id ? {} : { name: filename });
  // Resumable protocol accepts the entire archive in one PUT, including files above 5 MB.
  const session = await send(root + path + '?uploadType=resumable&fields=id', id ? 'PATCH' : 'POST',
    { ...auth, 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'application/json' },
    metadata, signal);
  const location = session.headers.get('location');
  if (!location) throw new CloudError('Google Drive не надав адресу завантаження. Перевірте CORS.');
  const destination = checkedUrl(location);
  if (destination.origin !== root || !destination.pathname.startsWith('/upload/drive/')) {
    throw new CloudError('Неочікувана адреса завантаження Google Drive.');
  }
  const result = await send(destination.href, 'PUT', { ...auth, 'Content-Type': 'application/json' }, body, signal);
  const data = JSON.parse(await read(result, 65536));
  if (typeof data.id !== 'string' || !/^[\w-]{1,256}$/.test(data.id)) throw new CloudError('Немає ID файлу Google Drive.');
  return 'Збережено в Google Drive. ID файлу — ' + data.id;
}

async function oneDrive(upload, filename, body, auth, signal) {
  const path = 'https://graph.microsoft.com/v1.0/me/drive/root:/' + encodeURIComponent(filename);
  if (upload) return send(path + ':/content', 'PUT', { ...auth, 'Content-Type': 'application/json' }, body, signal);
  // Graph /content redirects. Get a short-lived file URL explicitly and omit the Graph credential.
  const meta = await send(path + '?$select=id,@microsoft.graph.downloadUrl', 'GET', auth, undefined, signal);
  const data = JSON.parse(await read(meta, 65536));
  const destination = checkedUrl(data['@microsoft.graph.downloadUrl']);
  if (destination.port || !['.1drv.com', '.sharepoint.com', '.onedrive.live.com', '.storage.live.com']
    .some(suffix => destination.hostname.endsWith(suffix))) {
    throw new CloudError('Неочікувана адреса завантаження OneDrive.');
  }
  return send(destination.href, 'GET', {}, undefined, signal);
}

function dropbox(upload, filename, body, auth, signal) {
  const path = '/' + filename;
  const args = JSON.stringify(upload ? { path, mode: 'overwrite' } : { path })
    .replace(/[^\x20-\x7e]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  const headers = { ...auth, 'Dropbox-API-Arg': args };
  if (upload) headers['Content-Type'] = 'application/octet-stream';
  return send('https://content.dropboxapi.com/2/files/' + (upload ? 'upload' : 'download'),
    'POST', headers, body, signal);
}

export async function transfer({ target, action, url = '', token = '', filename = 'mygent.json', body, signal }) {
  try {
    signal?.throwIfAborted();
    if (!cloudTargets.some(t => t.id === target) || !['put', 'get'].includes(action)) {
      throw new CloudError('Виберіть сховище та операцію.');
    }
    if (!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,180}$/u.test(filename) || /[. ]$/.test(filename)) {
      throw new CloudError('Вкажіть назву файлу без шляху.');
    }
    token = token.trim();
    url = url.trim();
    if (['google', 'onedrive', 'dropbox'].includes(target) && !token) throw new CloudError('Потрібен токен сховища.');
    if (url && ['onedrive', 'dropbox'].includes(target)) throw new CloudError('Залиште адресу порожньою.');
    if (target === 's3' && token) throw new CloudError('Для підписаної адреси S3 не передавайте токен.');
    const upload = action === 'put';
    const data = upload ? checkedArchive(body) : undefined;
    const auth = {};
    if (token) {
      const prefixed = /^Bearer /i.test(token) || (target === 'webdav' && /^Basic /i.test(token));
      auth.Authorization = prefixed ? token : 'Bearer ' + token;
    }
    let response;
    switch (target) {
      case 'google':
        response = await googleDrive(url, upload, filename, data, auth, signal);
        if (upload) return response;
        break;
      case 'onedrive':
        response = await oneDrive(upload, filename, data, auth, signal);
        break;
      case 'dropbox':
        response = await dropbox(upload, filename, data, auth, signal);
        break;
      default: {
        const endpoint = checkedUrl(url, target !== 's3');
        if (upload) auth['Content-Type'] = 'application/json';
        response = await send(endpoint.href, upload ? 'PUT' : 'GET', auth, data, signal);
      }
    }
    if (!upload) {
      const raw = await read(response);
      checkedArchive(raw);
      return raw;
    }
    await response.body?.cancel();
    return 'Зашифровану копію збережено.';
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof CloudError) throw error;
    throw new CloudError('Не вдалося передати копію. Перевірте з’єднання, CORS та відповідь сховища.');
  }
}
