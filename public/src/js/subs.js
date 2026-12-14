// Subtitle parsing (SRT / WebVTT / ASS) into plain cues: { start, end, text, top }
const Subs = {
  detect(text, hint = '') {
    const head = text.slice(0, 400);
    if (/\[Script Info\]|\[Events\]/i.test(head) || /\.(ass|ssa)$/i.test(hint)) return 'ass';
    if (/^﻿?WEBVTT/.test(head)) return 'vtt';
    return 'srt';
  },

  parse(text, hint) {
    const type = this.detect(text, hint);
    const cues = type === 'ass' ? this.parseAss(text) : this.parseSrtVtt(text);
    const seen = new Set();
    return cues
      .filter(c => c.text && c.end > c.start)
      .filter(c => {
        const key = `${c.start}|${c.end}|${c.text}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => a.start - b.start);
  },

  time(str) {
    const m = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/.exec(str);
    if (!m) return NaN;
    const frac = m[4].length === 3 ? +m[4] / 1000 : m[4].length === 2 ? +m[4] / 100 : +m[4] / 10;
    return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + frac;
  },

  parseSrtVtt(text) {
    const cues = [];
    const blocks = text.replace(/\r/g, '').split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.split('\n');
      const i = lines.findIndex(l => l.includes('-->'));
      if (i < 0) continue;
      const [a, b] = lines[i].split('-->');
      const start = this.time(a);
      const end = this.time(b);
      if (isNaN(start) || isNaN(end)) continue;
      const top = /line:\s*(?:0|[0-9]%|1[0-9]%)/.test(b);
      const body = lines.slice(i + 1).join('\n')
        .replace(/<[^>]*>/g, '')
        .replace(/\{\\[^}]*\}/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .trim();
      cues.push({ start, end, text: body, top });
    }
    return cues;
  },

  parseAss(text) {
    const cues = [];
    let inEvents = false;
    let fmt = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
    for (const raw of text.replace(/\r/g, '').split('\n')) {
      const line = raw.trim();
      if (/^\[.*\]$/.test(line)) { inEvents = /^\[events\]$/i.test(line); continue; }
      if (!inEvents) continue;
      if (/^format\s*:/i.test(line)) {
        fmt = line.slice(line.indexOf(':') + 1).split(',').map(s => s.trim().toLowerCase());
        continue;
      }
      if (!/^dialogue\s*:/i.test(line)) continue;
      const parts = line.slice(line.indexOf(':') + 1).split(',');
      const textIdx = fmt.indexOf('text');
      if (textIdx < 0 || parts.length < fmt.length) continue;
      const field = name => (parts[fmt.indexOf(name)] || '').trim();
      const rawText = parts.slice(textIdx).join(',');
      if (/\\p[1-9]/.test(rawText)) continue; // vector drawing, not text
      const start = this.time(field('start'));
      const end = this.time(field('end'));
      if (isNaN(start) || isNaN(end)) continue;
      const top = /\\an[789]/.test(rawText) || /\\(?:pos|move)\(/.test(rawText);
      const body = rawText
        .replace(/\{[^}]*\}/g, '')
        .replace(/\\N/gi, '\n')
        .replace(/\\h/g, ' ')
        .replace(/[ \t]+\n/g, '\n')
        .trim();
      cues.push({ start, end, text: body, top });
    }
    return cues;
  },

  // Cues active at time t (cues must be sorted by start)
  at(cues, t) {
    const out = [];
    let lo = 0, hi = cues.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= t) lo = mid + 1; else hi = mid;
    }
    // Long cues can start well before t; scan back a bounded window.
    for (let i = lo - 1; i >= 0 && i >= lo - 200; i--) {
      if (cues[i].end > t) out.push(cues[i]);
    }
    return out.reverse();
  }
};

export { Subs };
