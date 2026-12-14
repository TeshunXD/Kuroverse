// Pure media formatting helpers.
function fmt(t) {
  if (!Number.isFinite(t) || t < 0) t = 0;
  t = Math.floor(t);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function resumeTime(progress) {
  const t = progress?.t, d = progress?.d;
  return Number.isFinite(t) && Number.isFinite(d) && d > 0 && t > 10 && t < d - Math.min(90, d * 0.1) ? t : 0;
}

function seekTarget(time, duration) {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) return null;
  return Math.max(0, Math.min(duration - 0.25, time));
}

function clampVolume(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

// Bound untrusted metadata to prevent accidentally allocating enormous arrays.
const MAX_EPISODES = 10000;
function episodeListFor(media, episodes, current, now = Date.now()) {
  const valid = n => Number.isSafeInteger(n) && n > 0 && n <= MAX_EPISODES;
  const known = (Array.isArray(episodes) ? episodes : []).filter(e => valid(e?.number));
  const byNum = new Map(known.map(e => [e.number, e]));
  const maxKnown = known.reduce((max, e) => Math.max(max, e.number), 0);
  const next = valid(media?.nextAiringEpisode?.episode) ? media.nextAiringEpisode.episode : null;
  const total = Math.max(valid(media?.episodes) ? media.episodes : Math.max(maxKnown, next ? next - 1 : 0), valid(current) ? current : 1);
  return Array.from({length:total}, (_, i) => {
    const number = i + 1;
    const e = byNum.get(number);
    const air = e?.airDate ? Date.parse(e.airDate) : NaN;
    return {number, title:'', thumbnail:'', filler:false, recap:false, airDate:'', ...e,
      title: typeof e?.title === 'string' ? e.title : '',
      upcoming: media?.status === 'NOT_YET_RELEASED' || (next !== null ? number >= next : Number.isFinite(air) && air > now + 86400000)};
  });
}

function adjacentEpisode(list, current, delta) {
  if (delta !== -1 && delta !== 1) return null;
  const numbers = list.filter(e => !e.upcoming).map(e => e.number);
  const i = numbers.indexOf(current);
  if (i >= 0) return numbers[i + delta] ?? null;
  const guess = current + delta;
  return numbers.includes(guess) ? guess : null;
}

export { fmt, resumeTime, seekTarget, clampVolume, episodeListFor, adjacentEpisode };
