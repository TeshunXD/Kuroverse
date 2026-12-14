// Pure player markup; media and DOM events are owned by the controller.
const ic = name => `<span class="material-symbols-rounded">${name}</span>`;

function playerMarkup() {
  return `
    <div class="kp" data-ref="root">
      <header class="kp-top">
        <button class="kp-icon" data-act="close" title="Back (Esc)" aria-label="Close player">${ic('arrow_back')}</button>
        <div class="kp-heading">
          <div class="kp-title" data-ref="title"></div>
          <div class="kp-subtitle" data-ref="subtitle"></div>
        </div>
        <div class="kp-seg" data-ref="langSeg" role="group" aria-label="Audio language">
          <button data-lang="sub">SUB</button><button data-lang="dub">DUB</button>
        </div>
        <button class="kp-icon kp-desktop" data-act="keys" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">${ic('keyboard')}</button>
      </header>
      <div class="kp-main">
        <div class="kp-col">
          <div class="kp-stage" data-ref="stage">
            <video data-ref="video" playsinline preload="auto"></video>
            <div class="kp-frame" data-ref="frame"></div>
            <div class="kp-subs" data-ref="subs"><div class="kp-subs-top" data-ref="subsTop"></div><div class="kp-subs-bottom" data-ref="subsBottom"></div></div>
            <div class="kp-flash" data-ref="flash"></div>
            <button class="kp-bigplay" data-act="play" data-ref="bigPlay" aria-label="Play">${ic('play_arrow')}</button>
            <button class="kp-skip" data-act="skip" data-ref="skip"></button>
            <div class="kp-resume" data-ref="resume">Resumed at <b data-ref="resumeAt"></b><button data-act="restart">Start over</button></div>
            <div class="kp-next" data-ref="nextCard">
              <div class="kp-next-label">Up next</div>
              <div class="kp-next-title" data-ref="nextTitle"></div>
              <div class="kp-next-actions">
                <button class="kp-btn kp-btn-accent" data-act="playNext">${ic('skip_next')} Play now <span data-ref="nextCount"></span></button>
                <button class="kp-btn" data-act="cancelNext">Cancel</button>
              </div>
            </div>
            <div class="kp-controls" data-ref="controls">
              <div class="kp-progress" data-ref="progress">
                <div class="kp-track">
                  <div class="kp-buffered" data-ref="buffered"></div>
                  <div class="kp-chapters" data-ref="chapters"></div>
                  <div class="kp-played" data-ref="played"></div>
                  <div class="kp-knob" data-ref="knob"></div>
                </div>
                <div class="kp-tip" data-ref="tip"></div>
              </div>
              <div class="kp-row">
                <button data-act="play" data-ref="playBtn" title="Play (k)" aria-label="Play">${ic('play_arrow')}</button>
                <button data-act="back10" title="Back 10s (j)" aria-label="Back 10 seconds">${ic('replay_10')}</button>
                <button data-act="fwd10" title="Forward 10s (l)" aria-label="Forward 10 seconds">${ic('forward_10')}</button>
                <button data-act="next" data-ref="nextBtn" title="Next episode (n)" aria-label="Next episode">${ic('skip_next')}</button>
                <div class="kp-vol">
                  <button data-act="mute" data-ref="muteBtn" title="Mute (m)" aria-label="Mute">${ic('volume_up')}</button>
                  <input type="range" min="0" max="1" step="0.01" data-ref="vol" aria-label="Volume">
                </div>
                <div class="kp-time"><span data-ref="cur">0:00</span><span class="kp-time-sep">/</span><span data-ref="dur">0:00</span></div>
                <div class="kp-spacer"></div>
                <button data-act="cc" data-ref="ccBtn" title="Subtitles (c)" aria-label="Subtitles">${ic('closed_caption')}</button>
                <button data-act="settings" data-ref="setBtn" title="Settings" aria-label="Settings">${ic('settings')}</button>
                <button data-act="pip" data-ref="pipBtn" title="Picture-in-picture (i)" aria-label="Picture-in-picture">${ic('picture_in_picture_alt')}</button>
                <button data-act="theater" class="kp-desktop" title="Theater mode (t)" aria-label="Theater mode">${ic('width_wide')}</button>
                <button data-act="fullscreen" data-ref="fsBtn" title="Fullscreen (f)" aria-label="Fullscreen">${ic('fullscreen')}</button>
              </div>
            </div>
            <div class="kp-menu" data-ref="menu"></div>
            <div class="kp-status" data-ref="status">
              <div class="kp-spinner"></div>
              <div class="kp-status-icon" data-ref="statusIcon"></div>
              <div class="kp-status-title" data-ref="statusTitle"></div>
              <div class="kp-status-text" data-ref="statusText"></div>
              <div class="kp-status-actions" data-ref="statusActions"></div>
            </div>
            <div class="kp-keys" data-ref="keys">
              <div class="kp-keys-card">
                <div class="kp-keys-head"><h3>Keyboard shortcuts</h3><button class="kp-icon" data-act="keys" aria-label="Close">${ic('close')}</button></div>
                <dl>
                  <dt>Space / K</dt><dd>Play / pause</dd>
                  <dt>← / →</dt><dd>Seek 5s</dd>
                  <dt>J / L</dt><dd>Seek 10s</dd>
                  <dt>↑ / ↓</dt><dd>Volume</dd>
                  <dt>M</dt><dd>Mute</dd>
                  <dt>F</dt><dd>Fullscreen</dd>
                  <dt>C</dt><dd>Subtitles on / off</dd>
                  <dt>S</dt><dd>Skip intro / outro</dd>
                  <dt>N / P</dt><dd>Next / previous episode</dd>
                  <dt>&lt; / &gt;</dt><dd>Slower / faster</dd>
                  <dt>0 – 9</dt><dd>Jump to 0% – 90%</dd>
                  <dt>T</dt><dd>Theater mode</dd>
                  <dt>I</dt><dd>Picture-in-picture</dd>
                  <dt>Esc</dt><dd>Close</dd>
                </dl>
              </div>
            </div>
          </div>
          <div class="kp-bar">
            <div class="kp-bar-nav">
              <button class="kp-btn" data-act="prev" data-ref="prevEp">${ic('skip_previous')}<span>Prev</span></button>
              <button class="kp-btn" data-act="next" data-ref="nextEp"><span>Next</span>${ic('skip_next')}</button>
            </div>
            <div class="kp-source" data-ref="source">
              <button class="kp-btn kp-src-btn" data-act="sourceMenu" data-ref="srcBtn" aria-haspopup="true" aria-expanded="false" title="Video source">
                ${ic('cell_tower')}<span class="kp-src-label" data-ref="srcLabel">Auto</span>${ic('expand_more')}
              </button>
              <div class="kp-src-menu" data-ref="srcMenu" role="menu" aria-label="Video source"></div>
            </div>
            <div class="kp-toggles">
              <label class="kp-toggle"><input type="checkbox" data-pref="autoNext"><span>Auto next</span></label>
              <label class="kp-toggle kp-skip-pref"><input type="checkbox" data-pref="autoSkipIntro"><span>Auto skip intro</span></label>
              <label class="kp-toggle kp-skip-pref"><input type="checkbox" data-pref="autoSkipOutro"><span>Auto skip outro</span></label>
            </div>
          </div>
        </div>
        <aside class="kp-eps">
          <div class="kp-eps-head">
            <h3>Episodes <span data-ref="epCount"></span></h3>
            <input type="search" placeholder="Search # or title" data-ref="epSearch" aria-label="Search episodes">
          </div>
          <div class="kp-ranges" data-ref="epRanges"></div>
          <div class="kp-ep-list" data-ref="epList"></div>
        </aside>
      </div>
    </div>`;
}

export { ic, playerMarkup };
