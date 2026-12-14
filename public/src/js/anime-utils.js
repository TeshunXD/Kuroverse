// Helpers
const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];

function cap(s) {
  return s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : '';
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function getCurrentSeason() {
  const m = new Date().getMonth();
  if (m < 3) return 'WINTER';
  if (m < 6) return 'SPRING';
  if (m < 9) return 'SUMMER';
  return 'FALL';
}

function getTitle(media) {
  return media?.title?.english || media?.title?.romaji || media?.title?.native || 'Unknown';
}

function getCover(media) {
  return media.coverImage?.extraLarge || media.coverImage?.large || '';
}

function getBanner(media) {
  return media.bannerImage || getCover(media);
}

function getScore(media) {
  return media.averageScore ? (media.averageScore / 10).toFixed(1) : null;
}

function scoreClass(score) {
  if (!score) return 'low';
  const n = parseFloat(score);
  if (n >= 8) return 'high';
  if (n >= 6.5) return 'mid';
  return 'low';
}

function getStudio(media) {
  return media.studios?.nodes?.[0]?.name || '';
}

function stripHtml(s) {
  if (!s) return '';
  return s.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

function formatTime(seconds) {
  if (!seconds || seconds < 0) return '';
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export { GENRES, cap, esc, getCurrentSeason, getTitle, getCover, getBanner, getScore, scoreClass, getStudio, stripHtml, formatTime };
