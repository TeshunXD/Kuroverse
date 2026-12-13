// UI component renderers

function cardHTML(m) {
  const score = getScore(m);
  const title = getTitle(m);
  const cover = getCover(m);
  const ep = m.episodes ? `${m.episodes} EP` : m.nextAiringEpisode ? `EP ${m.nextAiringEpisode.episode - 1}+` : '';
  return `
    <div class="card" onclick="openDetail(${m.id})">
      <div class="card-img">
        ${cover ? `<img src="${cover}" alt="${title}" loading="lazy">` : ''}
        <div class="overlay"></div>
        ${score ? `<div class="card-score ${scoreClass(score)}">★ ${score}</div>` : ''}
        ${ep ? `<div class="card-ep">${ep}</div>` : ''}
        <div class="play-icon"><div class="circle"><span class="material-symbols-rounded">play_arrow</span></div></div>
      </div>
      <div class="card-body">
        <h3 title="${title}">${title}</h3>
        <div class="meta">
          <span>${m.seasonYear || ''}</span>
          <span>${m.format || ''}</span>
        </div>
      </div>
    </div>`;
}

function cardGridHTML(list) {
  return `<div class="card-grid">${list.map(cardHTML).join('')}</div>`;
}

function skeletonCards(n = 12) {
  return `<div class="card-grid">${Array(n).fill(`
    <div class="card">
      <div class="card-img skeleton" style="aspect-ratio:3/4.3"></div>
      <div class="card-body">
        <div class="skeleton" style="height:16px;width:80%;margin-bottom:6px"></div>
        <div class="skeleton" style="height:12px;width:50%"></div>
      </div>
    </div>`).join('')}</div>`;
}

function sectionHTML(icon, title, content, seeAllRoute) {
  return `
    <section class="section">
      <div class="section-head">
        <h2><span class="material-symbols-rounded">${icon}</span> ${title}</h2>
        ${seeAllRoute ? `<button class="see-all" onclick="router.go('${seeAllRoute}')">See All →</button>` : ''}
      </div>
      ${content}
    </section>`;
}

function heroHTML(m) {
  const score = getScore(m);
  const title = getTitle(m);
  const banner = getBanner(m);
  const studio = getStudio(m);
  const desc = stripHtml(m.description);
  const airing = m.nextAiringEpisode;

  return `
    <div class="hero-bg">
      ${banner ? `<img src="${banner}" alt="">` : ''}
    </div>
    <div class="hero-content">
      <div class="hero-badges">
        <span class="badge badge-hot">Trending</span>
        ${score ? `<span class="badge badge-score">★ ${score}</span>` : ''}
        ${m.genres?.slice(0, 3).map(g => `<span class="badge badge-genre">${g}</span>`).join('') || ''}
      </div>
      <h1>${title}</h1>
      <p class="desc">${desc}</p>
      <div class="hero-meta">
        ${studio ? `<span><span class="material-symbols-rounded">movie</span> ${studio}</span>` : ''}
        ${m.seasonYear ? `<span><span class="material-symbols-rounded">calendar_month</span> ${m.seasonYear}</span>` : ''}
        ${m.episodes ? `<span><span class="material-symbols-rounded">theaters</span> ${m.episodes} Episodes</span>` : ''}
        ${airing ? `<span><span class="material-symbols-rounded">schedule</span> EP ${airing.episode} in ${formatTime(airing.timeUntilAiring)}</span>` : ''}
        <span>${m.status?.replace(/_/g, ' ') || ''}</span>
      </div>
      <div class="hero-actions">
        <button class="btn btn-accent" onclick="openDetail(${m.id})">
          <span class="material-symbols-rounded">play_arrow</span> Watch Now
        </button>
        <button class="btn btn-glass" onclick="toggleWl(${m.id}, this)">
          <span class="material-symbols-rounded">${Store.isInWatchlist(m.id) ? 'bookmark_added' : 'bookmark_add'}</span>
          ${Store.isInWatchlist(m.id) ? 'In My List' : 'Add to List'}
        </button>
      </div>
    </div>`;
}

function schedItemHTML(item) {
  const m = item.media;
  const title = getTitle(m);
  const cover = getCover(m);
  return `
    <div class="sched-item" onclick="openDetail(${m.id})">
      <div class="sched-thumb">${cover ? `<img src="${cover}" alt="">` : ''}</div>
      <div class="sched-info">
        <h4>${title}</h4>
        <p>Episode ${item.episode} · ${getStudio(m) || m.format || ''}</p>
      </div>
      <span class="sched-time">${formatTime(item.timeUntilAiring)}</span>
    </div>`;
}

// Detail modal
async function openDetail(id) {
  const modal = document.getElementById('detailModal');
  const content = document.getElementById('modalContent');
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';

  content.innerHTML = `
    <button class="modal-close" onclick="closeDetail()"><span class="material-symbols-rounded">close</span></button>
    <div class="modal-banner skeleton" style="height:320px"></div>
    <div class="modal-body" style="padding-top:24px">
      <div class="skeleton" style="height:28px;width:60%;margin-bottom:14px"></div>
      <div class="skeleton" style="height:14px;width:40%;margin-bottom:14px"></div>
      <div class="skeleton" style="height:80px;margin-bottom:20px"></div>
    </div>`;

  try {
    const m = await Store.cached(`detail-${id}`, () => AL.getById(id));
    const score = getScore(m);
    const title = getTitle(m);
    const banner = getBanner(m);
    const studio = getStudio(m);
    const desc = stripHtml(m.description);
    const chars = m.characters?.nodes || [];
    const airing = m.nextAiringEpisode;
    const epCount = m.episodes || (airing ? airing.episode - 1 : 12);

    content.innerHTML = `
      <button class="modal-close" onclick="closeDetail()"><span class="material-symbols-rounded">close</span></button>
      <div class="modal-banner">
        ${banner ? `<img src="${banner}" alt="${title}">` : ''}
      </div>
      <div class="modal-body">
        <h2>${title}</h2>
        ${m.title.romaji && m.title.english && m.title.romaji !== m.title.english ? `<p style="font-size:13px;color:var(--text-2);margin-bottom:10px">${m.title.romaji}</p>` : ''}
        <div class="modal-tags">
          ${m.genres?.map(g => `<span class="tag">${g}</span>`).join('') || ''}
          <span class="tag">${m.format || ''}</span>
          <span class="tag">${m.status?.replace(/_/g, ' ') || ''}</span>
        </div>
        <div class="modal-stats">
          ${score ? `<span><span class="material-symbols-rounded" style="color:var(--gold)">star</span> ${score}</span>` : ''}
          ${m.seasonYear ? `<span><span class="material-symbols-rounded">calendar_month</span> ${m.season || ''} ${m.seasonYear}</span>` : ''}
          ${m.episodes ? `<span><span class="material-symbols-rounded">theaters</span> ${m.episodes} Episodes</span>` : ''}
          ${m.duration ? `<span><span class="material-symbols-rounded">schedule</span> ${m.duration} min/ep</span>` : ''}
          ${studio ? `<span><span class="material-symbols-rounded">movie</span> ${studio}</span>` : ''}
          ${m.popularity ? `<span><span class="material-symbols-rounded">favorite</span> ${(m.popularity/1000).toFixed(0)}K</span>` : ''}
        </div>
        ${airing ? `<div style="padding:10px 14px;background:var(--accent-dim);border-radius:var(--radius-sm);margin-bottom:16px;font-size:13px;display:flex;align-items:center;gap:8px"><span class="material-symbols-rounded" style="color:var(--accent)">notifications_active</span> Episode ${airing.episode} airing in ${formatTime(airing.timeUntilAiring)}</div>` : ''}
        <p class="modal-desc">${desc}</p>
        <div class="modal-actions">
          <button class="btn btn-accent" onclick="launchPlayer(${m.id})">
            <span class="material-symbols-rounded">play_arrow</span> Watch Now
          </button>
          <button class="btn btn-glass" onclick="toggleWl(${m.id}, this)">
            <span class="material-symbols-rounded">${Store.isInWatchlist(m.id) ? 'bookmark_added' : 'bookmark_add'}</span>
            ${Store.isInWatchlist(m.id) ? 'In My List' : 'Add to List'}
          </button>
          ${m.trailer?.site === 'youtube' ? `<a class="btn btn-glass" href="https://youtube.com/watch?v=${m.trailer.id}" target="_blank" rel="noopener"><span class="material-symbols-rounded">smart_display</span> Trailer</a>` : ''}
        </div>

        ${chars.length ? `
          <h3 style="font-size:15px;font-weight:600;margin-bottom:12px">Characters</h3>
          <div class="char-row">
            ${chars.map(c => `<div class="char-card"><img src="${c.image?.medium || ''}" alt="${c.name.full}" loading="lazy"><p>${c.name.full}</p></div>`).join('')}
          </div>` : ''}

        <div class="ep-section">
          <h3>Episodes</h3>
          <div class="ep-grid" id="epGrid">
            ${Array.from({length: Math.min(epCount, 24)}, (_, i) => `
              <div class="ep-row" onclick="launchPlayer(${m.id}, ${i+1})">
                <span class="ep-num">${i+1}</span>
                <div class="ep-info"><h4>Episode ${i+1}</h4></div>
                <span class="ep-dur">${m.duration || 24} min</span>
              </div>`).join('')}
          </div>
          ${epCount > 24 ? `<button class="btn btn-glass btn-sm" style="margin-top:12px;width:100%;justify-content:center" onclick="showAllEps(${m.id}, ${epCount}, ${m.duration||24})">Show all ${epCount} episodes</button>` : ''}
        </div>
      </div>`;
  } catch (err) {
    content.innerHTML = `
      <button class="modal-close" onclick="closeDetail()"><span class="material-symbols-rounded">close</span></button>
      <div class="modal-body" style="padding:40px 28px">
        <div class="empty-state">
          <span class="material-symbols-rounded">error</span>
          <h3>Failed to load</h3>
          <p>${err.message}</p>
        </div>
      </div>`;
  }
}

function showAllEps(id, count, dur) {
  const grid = document.getElementById('epGrid');
  if (!grid) return;
  grid.innerHTML = Array.from({length: count}, (_, i) => `
    <div class="ep-row" onclick="launchPlayer(${id}, ${i+1})">
      <span class="ep-num">${i+1}</span>
      <div class="ep-info"><h4>Episode ${i+1}</h4></div>
      <span class="ep-dur">${dur} min</span>
    </div>`).join('');
}

function closeDetail() {
  document.getElementById('detailModal').classList.remove('open');
  document.body.style.overflow = '';
}

// Player
async function launchPlayer(anilistId, ep = 1) {
  closeDetail();
  const overlay = document.getElementById('playerOverlay');
  const titleEl = document.getElementById('playerTitle');
  const screen = document.getElementById('playerScreen');
  const sidebar = document.getElementById('playerSidebar');
  const sources = document.getElementById('playerSources');
  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';

  try {
    const m = await Store.cached(`detail-${anilistId}`, () => AL.getById(anilistId));
    const title = getTitle(m);
    const epCount = m.episodes || m.nextAiringEpisode?.episode - 1 || 12;
    titleEl.textContent = `${title} — Episode ${ep}`;

    // Episode sidebar
    const epListEl = document.getElementById('playerEpList');
    epListEl.innerHTML = Array.from({length: Math.min(epCount, 50)}, (_, i) => `
      <div class="ep-row ${i+1 === ep ? 'active' : ''}" onclick="launchPlayer(${anilistId}, ${i+1})">
        <span class="ep-num">${i+1}</span>
        <div class="ep-info"><h4>Episode ${i+1}</h4></div>
      </div>`).join('');

    if (Anivexa.available) {
      screen.innerHTML = `<div class="player-placeholder"><span class="material-symbols-rounded" style="font-size:48px;color:var(--accent)">hourglass_top</span><p>Loading sources...</p></div>`;
      sources.innerHTML = '<span class="label">Loading providers...</span>';

      const epData = await Anivexa.episodes(anilistId);
      if (epData) {
        const providers = Object.keys(epData).filter(k => !k.startsWith('_') && Array.isArray(epData[k]));
        sources.innerHTML = `<span class="label">Source:</span>` +
          providers.map((p, i) => `<button class="source-btn ${i===0?'active':''}" onclick="switchSource('${p}', ${anilistId}, ${ep}, this)">${p}</button>`).join('');

        if (providers.length) {
          await loadSource(providers[0], anilistId, ep);
        } else {
          screen.innerHTML = `<div class="player-placeholder"><span class="material-symbols-rounded" style="font-size:56px;color:var(--text-3)">cloud_off</span><p>No sources available for this title</p></div>`;
        }
      } else {
        screen.innerHTML = `<div class="player-placeholder"><span class="material-symbols-rounded" style="font-size:56px;color:var(--text-3)">cloud_off</span><p>Couldn't reach the Anivexa API</p><button class="btn btn-glass btn-sm" onclick="configAnivexa()"><span class="material-symbols-rounded">settings</span> Configure API</button></div>`;
        sources.innerHTML = '';
      }
    } else {
      screen.innerHTML = `<div class="player-placeholder">
        <span class="material-symbols-rounded" style="font-size:72px;color:var(--accent)">play_circle</span>
        <p style="max-width:360px;text-align:center;line-height:1.6">Connect your Anivexa API to enable streaming.<br>
        <button class="btn btn-glass btn-sm" style="margin-top:12px" onclick="configAnivexa()">
          <span class="material-symbols-rounded">settings</span> Configure API
        </button></p>
      </div>`;
      sources.innerHTML = '';
    }
  } catch (err) {
    screen.innerHTML = `<div class="player-placeholder"><span class="material-symbols-rounded" style="font-size:56px;color:var(--hot)">error</span><p>${err.message}</p></div>`;
  }
}

let hlsInstance = null;

function destroyHls() {
  if (hlsInstance) { hlsInstance.destroy(); hlsInstance = null; }
}

function pickStream(data) {
  const list = data?.sources || data?.streams || data?.data?.sources || [];
  if (Array.isArray(list) && list.length) {
    const s = list.find(x => x.isM3U8 || x.type === 'hls' || /\.m3u8/.test(x.url || x.file || '')) || list[0];
    return { url: s.url || s.file, hls: !!(s.isM3U8 || s.type === 'hls' || /\.m3u8/.test(s.url || s.file || '')) };
  }
  const direct = data?.url || data?.stream || data?.hls || data?.m3u8;
  if (direct) return { url: direct, hls: /\.m3u8/.test(direct) || !!data?.hls || !!data?.m3u8 };
  return null;
}

function pickSubs(data) {
  const subs = data?.subtitles || data?.tracks || [];
  return Array.isArray(subs) ? subs.filter(t => (t.url || t.file) && (!t.kind || /caption|subtitle/i.test(t.kind))) : [];
}

function playStream(screen, stream, subs) {
  destroyHls();
  const video = document.createElement('video');
  video.controls = true; video.autoplay = true; video.playsInline = true;
  video.crossOrigin = 'anonymous';
  subs.forEach((t, i) => {
    const tr = document.createElement('track');
    tr.kind = 'subtitles'; tr.src = t.url || t.file;
    tr.label = t.lang || t.label || `Sub ${i + 1}`;
    if (i === 0 || t.default) tr.default = true;
    video.appendChild(tr);
  });
  screen.innerHTML = '';
  screen.appendChild(video);

  if (stream.hls && window.Hls && Hls.isSupported()) {
    hlsInstance = new Hls({ enableWorker: true });
    hlsInstance.loadSource(stream.url);
    hlsInstance.attachMedia(video);
    hlsInstance.on(Hls.Events.ERROR, (_, d) => {
      if (d.fatal) {
        destroyHls();
        screen.innerHTML = `<div class="player-placeholder"><span class="material-symbols-rounded" style="font-size:56px;color:var(--hot)">error</span><p>This source failed to play. Try another source.</p></div>`;
      }
    });
  } else {
    video.src = stream.url; // Safari plays HLS natively; MP4 works everywhere
  }
}

async function loadSource(provider, anilistId, ep) {
  const screen = document.getElementById('playerScreen');
  destroyHls();
  screen.innerHTML = `<div class="player-placeholder"><span class="material-symbols-rounded" style="font-size:48px;color:var(--accent)">hourglass_top</span><p>Loading ${provider}...</p></div>`;
  try {
    const data = await Anivexa.watch(provider, anilistId, 'sub', `${provider}-${ep}`);
    const stream = pickStream(data);
    if (stream?.url) {
      playStream(screen, stream, pickSubs(data));
    } else if (data?.embed) {
      screen.innerHTML = `<div class="player-placeholder"><span class="material-symbols-rounded" style="font-size:56px;color:var(--accent)">link</span><p>This source only offers an external player</p><a href="${data.embed}" target="_blank" rel="noopener" class="btn btn-glass btn-sm" style="margin-top:8px">Open Player</a></div>`;
    } else {
      screen.innerHTML = `<div class="player-placeholder"><span class="material-symbols-rounded" style="font-size:56px;color:var(--text-3)">cloud_off</span><p>No stream found for this episode. Try another source.</p></div>`;
    }
  } catch {
    screen.innerHTML = `<div class="player-placeholder"><span class="material-symbols-rounded" style="font-size:56px;color:var(--hot)">error</span><p>Failed to load source</p></div>`;
  }
}

async function switchSource(provider, anilistId, ep, btn) {
  document.querySelectorAll('.source-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  await loadSource(provider, anilistId, ep);
}

function closePlayer() {
  destroyHls();
  document.getElementById('playerScreen').innerHTML = '';
  document.getElementById('playerOverlay').classList.remove('open');
  document.body.style.overflow = '';
}

function configAnivexa() {
  const screen = document.getElementById('playerScreen');
  let current = '';
  try { current = localStorage.getItem('kv_anivexa_url') || ''; } catch {}
  screen.innerHTML = `<form class="player-placeholder" id="apiForm" style="width:min(420px,90%)">
    <span class="material-symbols-rounded" style="font-size:48px;color:var(--accent)">settings</span>
    <label for="apiUrl" style="font-size:14px">Anivexa API URL</label>
    <input id="apiUrl" type="url" placeholder="https://your-anivexa.example.com" value="${current}"
      style="width:100%;padding:10px 14px;background:var(--bg-2);border:1px solid var(--border);border-radius:var(--radius-sm);color:var(--text-0);font:400 14px var(--font)">
    <div style="display:flex;gap:8px">
      <button type="submit" class="btn btn-accent btn-sm">Save</button>
      <button type="button" class="btn btn-glass btn-sm" id="apiClear">Clear</button>
    </div>
  </form>`;
  const save = val => {
    const clean = val.trim().replace(/\/+$/, '');
    try { clean ? localStorage.setItem('kv_anivexa_url', clean) : localStorage.removeItem('kv_anivexa_url'); } catch {}
    toast(clean ? 'Anivexa API saved. Pick an episode to play.' : 'Anivexa API cleared');
  };
  document.getElementById('apiForm').addEventListener('submit', e => { e.preventDefault(); save(document.getElementById('apiUrl').value); });
  document.getElementById('apiClear').addEventListener('click', () => { document.getElementById('apiUrl').value = ''; save(''); });
}

// Utils
function toggleWl(id, btn) {
  const added = Store.toggleWatchlist(id);
  toast(added ? 'Added to watchlist' : 'Removed from watchlist');
  if (btn) {
    btn.innerHTML = `<span class="material-symbols-rounded">${added ? 'bookmark_added' : 'bookmark_add'}</span> ${added ? 'In My List' : 'Add to List'}`;
  }
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2200);
}
