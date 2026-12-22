import { publicMessage } from './public-copy.js';

export function localizedAnnouncementField(announcement, field, language) {
  const normalizedLanguage = String(language || '').toLowerCase();
  const preferredSuffix = normalizedLanguage.startsWith('zh') ? 'zh' : 'en';
  const fallbackSuffix = preferredSuffix === 'zh' ? 'en' : 'zh';
  const preferred = String(announcement?.[`${field}_${preferredSuffix}`] || '').trim();
  const fallback = String(announcement?.[`${field}_${fallbackSuffix}`] || '').trim();
  const legacy = String(announcement?.[field] || '').trim();

  const body = field === 'content' ? announcement?.content_md || announcement?.body : '';
  return publicMessage(preferred || fallback || legacy || body).trim();
}

export function localizedAnnouncementTitle(announcement, language) {
  return localizedAnnouncementField(announcement, 'title', language);
}

export function localizedAnnouncementContent(announcement, language) {
  return localizedAnnouncementField(announcement, 'content', language);
}

export function shouldShowLaunchNotice(launch, location, dismissedId) {
  return launch.active && !location.hash && !location.search && dismissedId !== launch.id;
}
