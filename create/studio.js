// Adapted 2026-12-29 from MedrixAI/tokvi workbench/client/app/create and
// lib/video-request. CheapBuddy sends account-bound media IDs to its own server.
export const ratios = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
export const modes = ['text', 'frames', 'reference'];
export const media = {
  first_frame: ['首帧', 'First frame', 'image', 1],
  last_frame: ['尾帧', 'Last frame', 'image', 1],
  reference_image: ['参考图片', 'Images', 'image', 9],
  reference_video: ['参考视频', 'Video', 'video', 3],
  reference_audio: ['参考音频', 'Audio', 'audio', 3],
};
export const formats = {
  image: ['image/jpeg,image/png,image/webp', 30, 'JPG, PNG, WebP'],
  video: ['video/mp4,video/quicktime,.mov', 50, 'MP4, MOV'],
  audio: ['audio/mpeg,audio/wav,audio/x-wav,.wav', 15, 'MP3, PCM WAV'],
};
export function fileMime(file) {
  const byExtension = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    mp4: 'video/mp4', mov: 'video/quicktime', wav: 'audio/wav', mp3: 'audio/mpeg' };
  if (file.type && file.type !== 'application/octet-stream') return file.type;
  return byExtension[file.name.split('.').pop().toLowerCase()] || 'application/octet-stream';
}
export const fields = {
  text: [],
  frames: ['first_frame', 'last_frame'],
  reference: ['reference_image', 'reference_video', 'reference_audio'],
};
export const money = value => '$' + Number(value).toLocaleString('en-US', {
  minimumFractionDigits: 2, maximumFractionDigits: 8,
});
export const modelName = id => id === 'MiniMax-H3' ? id : id?.replace('gpt-image-', 'GPT Image ');
export function restoreDraft(saved, models) {
  const images = models.filter(id => id.startsWith('gpt-image-'));
  const uploads = {};
  for (const [key, field] of Object.entries(media)) {
    const items = saved?.uploads?.[key];
    uploads[key] = Array.isArray(items) ? items.filter(item => typeof item?.id === 'string' &&
      typeof item.name === 'string' && Number.isFinite(Date.parse(item.expiresAt))).slice(0, field[3]) : [];
  }
  return {
    kind: saved?.kind === 'image' || (!saved?.kind && !models.includes('MiniMax-H3') && images.length) ? 'image' : 'video',
    mode: modes.includes(saved?.mode) ? saved.mode : 'text',
    imageModel: images.includes(saved?.imageModel) ? saved.imageModel : images[0],
    imagePrompt: typeof saved?.imagePrompt === 'string' ? Array.from(saved.imagePrompt).slice(0, 10000).join('') : '',
    prompt: typeof saved?.prompt === 'string' ? Array.from(saved.prompt).slice(0, 7000).join('') : '',
    seconds: Number.isInteger(saved?.seconds) && saved.seconds >= 4 && saved.seconds <= 15 ? saved.seconds : 6,
    ratio: [...ratios, 'adaptive'].includes(saved?.ratio) ? saved.ratio : '16:9',
    uploads,
  };
}

export function activeInputs(draft) {
  const { kind, mode, seconds, uploads, imageModel, imagePrompt, prompt } = draft;
  if (kind === 'image') return { kind, model: imageModel, prompt: imagePrompt };
  return {
    kind, model: 'MiniMax-H3', prompt, mode, seconds,
    ratio: mode === 'text' && draft.ratio === 'adaptive' ? '16:9' : draft.ratio,
    uploads: Object.fromEntries(fields[mode].map(key => [key, uploads[key].map(item => item.id)])),
  };
}

export const busyTask = task => ['pending', 'running', 'unknown'].includes(task?.status);
export function clearLegacyDrafts(storage) {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  for (const key of keys) if (/^cb-creation-\d+(?:-pending)?$/.test(key)) storage.removeItem(key);
}
export function imageBlob(image) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(image?.type) || typeof image.data !== 'string' || !image.data) throw Error('Invalid image');
  const bytes = Uint8Array.from(atob(image.data), character => character.charCodeAt(0));
  return new Blob([bytes], { type: image.type });
}
export const errors = {
  UNAVAILABLE: ['创作服务暂时不可用，请稍后重试。', 'The studio is unavailable. Try again later.'],
  NO_KEY: ['没有可用的 API Key，请到控制台开通或检查额度。', 'Create an API key or check your quota in the console.'],
  MODEL_UNAVAILABLE: ['当前账号暂无此模型的使用权限。', 'This model is unavailable for your account.'],
  QUOTE_UNAVAILABLE: ['暂时无法获取报价，请重试。', 'Price unavailable. Try again.'],
  QUOTE_CHANGED: ['报价已更新，请核对新金额再生成。', 'The price changed. Review the new estimate before generating.'],
  INSUFFICIENT_BALANCE: ['账户余额不足，请充值后再生成。', 'Insufficient balance. Top up before generating.'],
  RESERVATION_FAILED: ['无法预留本次费用，可能是余额不足或计费服务暂时不可用。请核对钱包余额和用量。', 'Could not reserve funds. Check your wallet balance and usage. Billing may be temporarily unavailable.'],
  INVALID_INPUT: ['请检查提示词、画幅和素材设置。', 'Check the prompt, aspect ratio and media settings.'],
  ID_CONFLICT: ['任务编号已被使用，请核对当前结果和用量。', 'This task ID is already in use. Check the current result and usage.'],
  TASK_ACTIVE: ['已有任务正在处理，请先查看本次结果。', 'A task is in progress. Check the current result.'],
  NOT_FOUND: ['本次结果已不可用，请核对账户用量。', 'This result is unavailable. Check account usage.'],
  RECEIPT_UNAVAILABLE: ['临时任务回执已失效。请先核对账户用量，避免重复生成。', 'The temporary receipt is unavailable. Check usage before generating again.'],
  RESULT_UNAVAILABLE: ['图片已返回，但原响应未能保留在当前页面。平台不保存副本，请先核对用量。', 'The image response is no longer available on this page. No copy is stored. Check usage before generating again.'],
  EXPIRED: ['文件已过期，无法预览或下载。', 'This file has expired and can no longer be viewed or downloaded.'],
  INVALID_MEDIA: ['素材不符合要求，请核对格式、尺寸、时长和大小。', 'Check the file format, dimensions, duration and size.'],
  MEDIA_UNAVAILABLE: ['素材已失效，请移除后重新上传。', 'Remove the unavailable media and upload it again.'],
  MEDIA_BUSY: ['素材检查繁忙，请稍后再试。', 'Media inspection is busy. Try again shortly.'],
  MEDIA_INSPECTION_UNAVAILABLE: ['暂时无法检查音视频，请稍后再试。', 'Audio and video inspection is unavailable. Try again later.'],
  MEDIA_UPLOAD_FAILED: ['上传失败，请重新选择文件。', 'Upload failed. Select the file again.'],
  UNCERTAIN: ['正在核对提交结果，请勿重复生成。', 'Checking your submission. Do not submit again.'],
  NETWORK: ['网络暂时不可用，请检查连接后重试。', 'Check your connection and try again.'],
};
export function message(code, t) {
  return t(...(Object.hasOwn(errors, code) ? errors[code] : errors.UNAVAILABLE));
}

export function studioClient(token, getToken, onEnd) {
  let user;
  const session = new AbortController();
  async function request(path, { data, file, signal, binary = false, head = false } = {}) {
    const check = () => {
      if (session.signal.aborted || token !== getToken()) throw new DOMException('Session changed', 'AbortError');
    };
    check();
    const headers = { Authorization: 'Bearer ' + token };
    if (user) headers['X-CheapBuddy-User'] = String(user);
    if (data) headers['Content-Type'] = 'application/json';
    if (file) headers['Content-Type'] = fileMime(file);
    const scope = new AbortController();
    const abort = () => scope.abort();
    const timeout = setTimeout(abort, data ? 360000 : file || binary ? 180000 : 35000);
    for (const s of [signal, session.signal]) {
      if (s?.aborted) abort();
      else s?.addEventListener('abort', abort, { once: true });
    }
    try {
      const response = await fetch('/create/api/' + path, {
        method: head ? 'HEAD' : data || file ? 'POST' : 'GET', body: data ? JSON.stringify(data) : file,
        headers, signal: scope.signal, cache: 'no-store', redirect: 'error', credentials: 'omit',
      });
      check();
      if (head && response.ok) return;
      if (binary && response.ok) {
        const blob = await response.blob();
        check();
        return blob;
      }
      const result = await response.json().catch(() => null);
      check();
      if (response.status === 401 || result?.code === 'ACCOUNT_CHANGED') {
        onEnd();
        throw new DOMException('Session ended', 'AbortError');
      }
      if (!response.ok || !result) {
        const code = result?.code || (response.status === 410 ? 'EXPIRED' :
          response.status >= 500 || response.ok ? 'NETWORK' : 'UNAVAILABLE');
        throw Object.assign(new Error(code), { code });
      }
      if (path === 'session') {
        if (!Number.isSafeInteger(result.user?.id) || !Array.isArray(result.models)) throw new Error('Invalid session');
        user = result.user.id;
      }
      return result;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      session.signal.removeEventListener('abort', abort);
    }
  }
  return { request, close: () => session.abort() };
}
