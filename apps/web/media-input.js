// Inline attachments are scoped to a single, confirmed chat turn. Keep file
// paths, names, and bytes out of provider URLs, text history, and usage records.
const MiB = 1024 * 1024;
const formats = new Map([
  ['image/jpeg', ['jpg','jpeg']], ['image/png', ['png']], ['image/webp', ['webp']],
  ['audio/mpeg', ['mp3']], ['audio/wav', ['wav']],
  ['video/mp4', ['mp4']], ['video/webm', ['webm']],
]);
const aliases = new Map([['audio/mp3','audio/mpeg'], ['audio/x-wav','audio/wav'],
  ['audio/wave','audio/wav'], ['image/jpg','image/jpeg']]);
const providers = {
  image: ['huggingface','openai','google','anthropic','openrouter','custom','ollama','github','mistral','xai','kimi','groq'],
  audio: ['google','openai','openrouter','custom'],
  video: ['google','openrouter','custom'],
};
function mimeFor(file) {
  const type = (file.type || '').split(';')[0].trim().toLowerCase();
  const ext = file.name?.toLowerCase().split('.').at(-1);
  for (const [mime, extensions] of formats) {
    if (extensions.includes(ext)) return mime;
  }
  return aliases.get(type) || type;
}
export function isMedia(file) {
  return /^(image|audio|video)\//.test(mimeFor(file));
}

function checkSize(mime, size) {
  if (!formats.has(mime)) throw Error('Use JPEG, PNG, WebP, MP3, WAV, MP4 or WebM.');
  if (!Number.isSafeInteger(size) || size < 1) throw Error('Choose a nonempty media file.');
  if (mime.startsWith('image/') && size > 4 * MiB) throw Error('Each image must be at most 4 MiB.');
  if (size > 8 * MiB) throw Error('Attach at most 8 MiB of media in total.');
}

// Catch mislabeled files before sending them. This is a format signature
// check, not a decoder: the provider still verifies the actual container.
function checkSignature(mime, bytes) {
  const riff = bytes.startsWith('RIFF');
  const matches = {
    'image/jpeg': bytes.startsWith('\xff\xd8\xff'),
    'image/png': bytes.startsWith('\x89PNG\r\n\x1a\n'),
    'image/webp': riff && bytes.slice(8,12) === 'WEBP',
    'audio/mpeg': bytes.startsWith('ID3') ||
      (bytes.charCodeAt(0) === 255 && (bytes.charCodeAt(1) & 0xe6) === 0xe2),
    'audio/wav': riff && bytes.slice(8,12) === 'WAVE',
    'video/mp4': bytes.slice(4,8) === 'ftyp' && !/^(?:avif|heic|heix|mif1)/.test(bytes.slice(8)),
    'video/webm': bytes.startsWith('\x1aE\xdf\xa3') && bytes.includes('webm'),
  };
  if (!matches[mime]) throw Error('The media header does not match the file format.');
}

export async function readMedia(file) {
  const mime = mimeFor(file);
  checkSize(mime, file.size);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size) throw Error('Could not read the complete media file.');
  checkSignature(mime, String.fromCharCode(...bytes.subarray(0,384)));
  // Whole triples avoid padding in the middle of the base64 payload.
  const parts = [], step = 3 * 8192;
  for (let i = 0; i < bytes.length; i += step) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + step))));
  }
  return {name:file.name, kind:mime.split('/')[0], mime, data:parts.join(''), size:file.size};
}

export function supportsMedia(media, account) {
  return media.every(({kind}) => providers[kind]?.includes(account.provider)
    && Array.isArray(account.modalities) && account.modalities.includes(kind));
}

export function validateMedia(media, account) {
  if (!Array.isArray(media) || media.length > 6) throw Error('Attach at most six media files.');
  let total = 0, estimate = 0;
  for (const {kind, mime, size, data} of media) {
    checkSize(mime, size);
    total += size;
    if (total > 8 * MiB) throw Error('Attach at most 8 MiB of media in total.');
    const padding = (3 - size % 3) % 3;
    if (kind !== mime.split('/')[0] || typeof data !== 'string' || data.length !== 4 * Math.ceil(size/3)
        || !data.endsWith('='.repeat(padding)) || /[^a-zA-Z0-9+/]/.test(data.slice(0, data.length - padding))) {
      throw Error('Invalid inline media.');
    }
    checkSignature(mime, atob(data.slice(0,512)));
    estimate += kind === 'image' ? 2048 : Math.max(256, Math.ceil(size / (kind === 'audio' ? 512 : 128)));
  }
  if (account && !supportsMedia(media, account)) {
    throw Error('Choose a provider and model supporting all attached formats. Check native inputs in Model capabilities.');
  }
  return estimate;
}

export function attachMedia(provider, body, media) {
  if (provider === 'google') {
    const contents = body.contents.slice();
    const last = contents.at(-1);
    contents[contents.length - 1] = {...last, parts:[...last.parts,
      ...media.map(({mime,data}) => ({inlineData:{mimeType:mime,data}}))]};
    return {...body,contents};
  }
  const messages = body.messages.slice();
  const last = messages.at(-1);
  const content = [{type:'text', text:last.content}];
  for (const {kind,mime,data} of media) {
    if (provider === 'anthropic') {
      content.push({type:'image', source:{type:'base64',media_type:mime,data}});
    } else if (kind === 'audio') {
      content.push({type:'input_audio', input_audio:{data,format:mime === 'audio/wav' ? 'wav' : 'mp3'}});
    } else {
      const type = kind === 'image' ? 'image_url' : 'video_url';
      content.push({type, [type]:{url:'data:' + mime + ';base64,' + data}});
    }
  }
  messages[messages.length - 1] = {...last,content};
  return {...body,messages};
}
