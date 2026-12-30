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
      cues.push({ start, end, text: body, top, style: field('style') });
    }
    // Karaoke effects place every syllable on its own. As plain text that is a pile of fragments, so leave them out.
    const bit = c => c.top && c.text.length <= 4 && !/\s/.test(c.text) ? `${c.style}|${Math.floor(c.start / 4)}` : '';
    const bits = {};
    for (const c of cues) { const k = bit(c); if (k) bits[k] = (bits[k] || 0) + 1; }
    return cues.filter(c => !(bits[bit(c)] >= 6));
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
  },

  // ---------- which language ----------
  NAMES: {
    en: 'English', es: 'Spanish', pt: 'Portuguese', fr: 'French', de: 'German', it: 'Italian', id: 'Indonesian', ms: 'Malay',
    vi: 'Vietnamese', tr: 'Turkish', pl: 'Polish', nl: 'Dutch', ro: 'Romanian', sv: 'Swedish', da: 'Danish', no: 'Norwegian',
    fi: 'Finnish', hu: 'Hungarian', cs: 'Czech', fil: 'Filipino', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', 'zh-Hans': 'Chinese (Simplified)', 'zh-Hant': 'Chinese (Traditional)', th: 'Thai',
    ar: 'Arabic', fa: 'Persian', he: 'Hebrew', ru: 'Russian', uk: 'Ukrainian', el: 'Greek', hi: 'Hindi', bn: 'Bengali',
    ta: 'Tamil', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada'
  },
  FILE_CODES: {
    eng: 'en', enm: 'en', spa: 'es', por: 'pt', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', ind: 'id', may: 'ms', msa: 'ms',
    vie: 'vi', tur: 'tr', pol: 'pl', dut: 'nl', nld: 'nl', rum: 'ro', ron: 'ro', swe: 'sv', dan: 'da', nor: 'no', nob: 'no',
    fin: 'fi', hun: 'hu', cze: 'cs', ces: 'cs', fil: 'fil', tgl: 'fil', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', tha: 'th',
    ara: 'ar', per: 'fa', fas: 'fa', heb: 'he', rus: 'ru', ukr: 'uk', gre: 'el', ell: 'el', hin: 'hi', ben: 'bn', tam: 'ta', tel: 'te',
    mal: 'ml', kan: 'kn'
  },
  SCRIPTS: [
    ['ja', /[\u3040-\u30ff]/g], ['ko', /[\uac00-\ud7af]/g], ['zh', /[\u4e00-\u9fff]/g], ['th', /[\u0e00-\u0e7f]/g], ['ar', /[\u0600-\u06ff]/g],
    ['he', /[\u0590-\u05ff]/g], ['ru', /[\u0400-\u04ff]/g], ['el', /[\u0370-\u03ff]/g], ['hi', /[\u0900-\u097f]/g], ['bn', /[\u0980-\u09ff]/g],
    ['ta', /[\u0b80-\u0bff]/g], ['te', /[\u0c00-\u0c7f]/g], ['kn', /[\u0c80-\u0cff]/g], ['ml', /[\u0d00-\u0d7f]/g]
  ],
  // Frequent words in dialogue, without accents removed.
  WORDS: {
    en: "the you and is that it's to of what i'm this don't your are have was my with for we they he she be not do just know can't will if of there who how",
    es: 'que de no la el es y en lo un una por qué me se te los con para mi está pero eso muy sí yo tú su las como más esto aquí bien usted del al todo ya',
    pt: 'que não de o a é você um uma e eu do da isso para com está em se me mas os foi muito bem meu sim aqui ele ela por ser vou tem mais nós ao na no',
    fr: "je de est pas le la vous tu que c'est et les à un une ne il qui en ça des pour dans mais j'ai on ce elle suis avec oui moi du sur bien nous plus",
    de: 'ich das ist du nicht die und es der wir sie ein was zu mir in den mit ja wie dich auf aber eine hast habe war so mich hier auch dem bin noch wenn für',
    it: 'che non di è la il un per sono una mi si ho cosa lo ti ma con come se questo hai qui bene sei io le del della tu perché più ci al gli anche',
    id: 'yang aku kau tidak itu ini kamu dan di saya apa akan untuk dengan dia kita bisa ada tak sudah karena mereka kami tapi jangan hanya sangat lagi dari kalian seperti telah kalau begitu',
    ms: 'yang saya awak tak itu ini dan di apa akan untuk dengan dia kita boleh ada tidak sudah kerana mereka kami tapi jangan hanya sangat lagi dari nak mahu macam telah kalau begitu encik',
    vi: 'là không tôi anh cậu có của và một cái này đã cho em người được thì mình đi ta những với nó gì chúng rồi sẽ ở như ra đó làm phải',
    tr: 'bir bu ne ve için ben sen çok değil mi ama da de o var bana seni evet hayır gibi daha benim şey kadar beni sana yok ki onu neden iyi',
    pl: 'nie to się na w że co jest z ja jak do ale tak mnie ty za mi już jestem tylko tego cię dla czy masz tu ciebie wszystko być może',
    nl: 'ik je het de is dat een niet en wat van we in ze hij op te zijn er met die voor maar heb me ben als dit ook hier wil naar',
    ro: 'nu să e o de și ce în la un am mă că eu pe te este cu ai mai ești asta sunt da pentru dar tu bine acum fi',
    sv: 'jag det är du inte att en och vi har på som för med den vad av till han så kan ska om här mig dig ett var men de',
    da: 'jeg det er du ikke at en og vi har på som for med den hvad af til han så kan skal om her mig dig et var men de der',
    no: 'jeg det er du ikke at en og vi har på som for med den hva av til han så kan skal om her meg deg et var men de der',
    fi: 'on ei se en että ja hän mitä minä olen sinä tämä mutta oli minun niin kun nyt olet mikä vain voi ole me jos kuin sen',
    hu: 'a az nem hogy és is egy ez van én te meg mit csak de ha volt már most vagy itt ki mi kell még azt ezt vagyok igen',
    cs: 'to je se že na ne jsem a co v jsi ty si já tak ale mi jak do mě pro ho by tady za když už bude mám',
    fil: 'ang ng sa na ako ko mo ka hindi ay mga ito siya kung ni at niya lang ba naman ikaw po may wala si akin yung nang'
  },

  // Language of a track from its text, as a key of NAMES. '' when the text doesn't settle it.
  language(cues) {
    let use = cues.filter(c => !c.top);
    if (use.length < 20) use = cues;
    const step = Math.max(1, Math.floor(use.length / 400));
    const text = use.filter((_, i) => i % step === 0).map(c => c.text).join('\n').toLowerCase().replace(/[\u2018\u2019]/g, "'").normalize('NFC');
    const latin = (text.match(/[a-z\u00c0-\u024f\u1e00-\u1eff]/g) || []).length;
    const found = this.SCRIPTS.map(([lang, re]) => ({ lang, n: (text.match(re) || []).length }));
    const kana = found[0].n;
    const top = found.sort((a, b) => b.n - a.n)[0];
    if (top.n >= 4 && top.n * 2 > latin) {
      if (top.lang === 'zh' && kana * 5 > top.n) return 'ja';
      if (top.lang === 'zh') {
        const n = re => (text.match(re) || []).length, hans = n(/[们这说对时会吗个来为么]/g), hant = n(/[們這說對時會嗎個來為麼]/g);
        return hans > hant ? 'zh-Hans' : hant > hans ? 'zh-Hant' : 'zh';
      }
      if (top.lang === 'ru' && /[іїєґ]/.test(text)) return 'uk';
      if (top.lang === 'ar' && (text.match(/[پچژگ]/g) || []).length * 50 > top.n) return 'fa';
      return top.lang;
    }
    const words = text.match(/[a-z\u00c0-\u024f\u1e00-\u1eff]+(?:'[a-z]+)?/g) || [];
    const counts = new Map();
    for (const w of words) counts.set(w, (counts.get(w) || 0) + 1);
    const score = Object.entries(this.WORDS).map(([lang, list]) => {
      const set = new Set(list.split(' '));
      let hits = 0;
      for (const w of set) hits += counts.get(w) || 0;
      return { lang, hits };
    }).sort((a, b) => b.hits - a.hits);
    const [a, b] = score;
    return a.hits >= 2 && a.hits >= words.length * 0.1 && a.hits >= b.hits * 1.1 ? a.lang : '';
  },

  // What a track holds: its language, how much of the episode has spoken lines, whether it describes sounds.
  inspect(cues) {
    const said = cues.filter(c => !c.top);
    let sig = cues.length;
    for (const c of cues) for (let i = 0; i < c.text.length; i++) sig = (sig * 31 + c.text.charCodeAt(i) + c.start) | 0;
    return {
      lang: this.language(cues), sig,
      lines: said.length, minutes: new Set(said.map(c => Math.floor(c.start / 60))).size,
      end: cues.reduce((m, c) => Math.max(m, c.end), 0),
      cc: said.length > 0 && said.filter(c => /^[-\s]*[[(♪]/m.test(c.text)).length > said.length * 0.08
    };
  },

  // Kuroto names its files "<id>_por_14.ass": language and track number of the release. A hint, not proof.
  file(url) {
    let path = '';
    try {
      const u = new URL(url, location.href);
      path = new URL(u.searchParams.get('url') || u.href, location.href).pathname;
    } catch {}
    const m = /(?:^|[_/])([a-z]{3})_(\d+)\.[a-z]+$/i.exec(path);
    return { path, lang: (m && this.FILE_CODES[m[1].toLowerCase()]) || '', no: m ? +m[2] : 0 };
  }
};
