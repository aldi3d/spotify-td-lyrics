(async function TDLyrics() {
  while (!Spicetify?.Player || !Spicetify?.CosmosAsync) {
    await new Promise((r) => setTimeout(r, 300));
  }

  const WS_URL = "ws://127.0.0.1:9980";
  // "single" = tampil 1 kata saja bergantian | "cumulative" = kata muncul bertahap jadi kalimat
  const WORD_MODE = "single";

  const LYRICSPLUS_MIRRORS = [
    "https://lyricsplus.prjktla.my.id",
    "https://lyricsplus.binimum.org",
    "https://lyricsplus.atomix.one",
  ];

  let ws = null;
  let reconnectTimer = null;
  let lyricData = { mode: "none", lines: [], words: [] };
  let audioData = { bpm: 0, energy: 0, beats: [] };
  let currentUri = "";
  let loadToken = 0;
  let lastPayloadStr = null;
  let lastWordKey = "";
  let lastWordNorm = "";
  let blinkUntil = 0;
  const REPEAT_BLINK_MS = 75; // durasi kedip (ms) saat kata yang sama berulang

  // Cache agar lagu yang diputar ulang langsung muncul 0ms tanpa request ulang
  const lyricsCache = new Map();
  const audioCache = new Map();

  async function fetchWithTimeout(url, timeoutMs = 4000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, { signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function cleanTitle(title) {
    return String(title || "")
      .replace(/\s*[\(\[][^)\]]*(feat|ft|remaster|live|edit|version|deluxe|bonus)[^)\]]*[\)\]]/gi, "")
      .replace(/\s*-\s*(remaster|live|radio|version|edit|single|deluxe|mono|stereo).*/gi, "")
      .trim();
  }

  // Normalisasi aksen Latin (é, ñ, ü -> e, n, u) agar aman di font 3D
  function stripDiacritics(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectWS();
    }, 2500);
  }

  function connectWS() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    try {
      const sock = new WebSocket(WS_URL);
      ws = sock;
      sock.onopen = () => {
        if (lastPayloadStr !== null && sock.readyState === WebSocket.OPEN) {
          sock.send(lastPayloadStr);
        }
      };
      sock.onclose = () => {
        if (ws === sock) ws = null;
        scheduleReconnect();
      };
      sock.onerror = () => {
        try { sock.close(); } catch {}
      };
    } catch {
      ws = null;
      scheduleReconnect();
    }
  }

  function sendState(state) {
    const payload = JSON.stringify({
      lyric: state.lyric && state.lyric.trim() ? state.lyric : " ",
      bpm: Number((state.bpm || 0).toFixed(2)),
      beat_pulse: Number((state.beatPulse || 0).toFixed(3)),
      energy: Number((state.energy || 0).toFixed(3)),
      playing: state.playing ? 1 : 0,
    });
    if (payload === lastPayloadStr) return;
    lastPayloadStr = payload;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(payload);
      } catch {
        scheduleReconnect();
      }
    }
  }

  function parseLRC(lrcText) {
    const result = [];
    if (!lrcText) return result;
    for (const raw of lrcText.split("\n")) {
      const matches = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!matches.length) continue;
      const text = raw.replace(/\[(\d+):(\d+(?:\.\d+)?)\]/g, "").trim();
      for (const m of matches) {
        const timeMs = (parseInt(m[1], 10) * 60 + parseFloat(m[2])) * 1000;
        result.push({ timeMs, text });
      }
    }
    result.sort((a, b) => a.timeMs - b.timeMs);
    return result;
  }

  function getTrackInfo() {
    const data = Spicetify.Player.data;
    const item = data?.item || data?.track;
    if (!item) return null;
    const title = item.name || item.metadata?.title || "";
    const artist =
      item.artists?.[0]?.name ||
      item.metadata?.artist_name ||
      "";
    const album = item.album?.name || item.metadata?.album_title || "";
    const durationSec = Math.round(
      (item.duration?.milliseconds || Spicetify.Player.getDuration() || 0) / 1000
    );
    const uri = item.uri || `${artist}-${title}`;
    const trackId = uri.startsWith("spotify:track:") ? uri.split(":")[2] : "";
    return { title, artist, album, durationSec, uri, trackId };
  }

  async function fetchBpmAndBeats(info) {
    if (audioCache.has(info.uri)) return audioCache.get(info.uri);
    let bpm = 0;
    let energy = 0;
    let beats = [];

    try {
      if (typeof Spicetify.getAudioData === "function" && info.uri) {
        const ad = await Promise.race([
          Spicetify.getAudioData(info.uri),
          new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3500)),
        ]);
        if (ad?.track?.tempo) bpm = Number(ad.track.tempo) || 0;
        if (Array.isArray(ad?.beats) && ad.beats.length) {
          beats = ad.beats.map((b) => ({
            startMs: (Number(b.start) || 0) * 1000,
            durMs: (Number(b.duration) || 0.5) * 1000,
          }));
        }
      }
    } catch {}

    if (info.trackId && (bpm <= 0 || energy <= 0)) {
      try {
        const res = await fetchWithTimeout(
          `https://api.reccobeats.com/v1/audio-features?ids=${encodeURIComponent(info.trackId)}`,
          3500
        );
        if (res.ok) {
          const json = await res.json();
          const feat = json?.content?.[0];
          if (feat) {
            if (bpm <= 0 && feat.tempo) bpm = Number(feat.tempo) || 0;
            if (typeof feat.energy === "number") energy = feat.energy;
          }
        }
      } catch {}
    }

    const result = { bpm, energy, beats };
    if (bpm > 0 || beats.length) audioCache.set(info.uri, result);
    return result;
  }

  // Sumber 1: LyricsPlus (Apple Music word-by-word, Musixmatch, Spotify, Netease)
  async function fetchLyricsPlus(info, titleOverride = null) {
    const titleToUse = titleOverride || info.title;
    const params = new URLSearchParams({
      title: titleToUse,
      artist: info.artist,
      source: "apple,lyricsplus,musixmatch,spotify,netease",
    });
    if (info.album && !titleOverride) params.set("album", info.album);
    if (info.durationSec > 0) params.set("duration", String(info.durationSec));

    for (const base of LYRICSPLUS_MIRRORS) {
      try {
        const res = await fetchWithTimeout(`${base}/v2/lyrics/get?${params.toString()}`, 3800);
        if (!res.ok) continue;
        const json = await res.json();
        if (!Array.isArray(json?.lyrics) || !json.lyrics.length) continue;

        const isWordSynced =
          String(json.type || "").toLowerCase() === "word" &&
          json.lyrics.some((l) => Array.isArray(l.syllabus) && l.syllabus.length > 0);

        if (isWordSynced) {
          const allWords = [];
          const lines = [];

          for (const line of json.lyrics) {
            const lineStart = Number(line.time) || 0;
            const lineEnd = lineStart + (Number(line.duration) || 1000);
            const lineWords = [];

            let curText = "";
            let curStart = null;
            let curEnd = 0;
            let curIsBg = null;

            const flushWord = () => {
              const cleaned = curText.trim();
              if (cleaned) {
                const wObj = {
                  startMs: curStart ?? lineStart,
                  endMs: curEnd || lineEnd,
                  text: cleaned,
                };
                lineWords.push(wObj);
                allWords.push(wObj);
              }
              curText = "";
              curStart = null;
              curEnd = 0;
              curIsBg = null;
            };

            for (const s of line.syllabus || []) {
              const isBg = Boolean(s.isBackground);
              if (curIsBg !== null && isBg !== curIsBg) {
                flushWord();
              }
              const raw = s.text || "";
              const sStart = Number(s.time) || lineStart;
              const sEnd = sStart + (Number(s.duration) || 200);
              if (curStart === null) {
                curStart = sStart;
                curIsBg = isBg;
              }
              curText += raw;
              curEnd = Math.max(curEnd, sEnd);

              if (/\s$/.test(raw)) {
                flushWord();
              }
            }
            flushWord();

            if (lineWords.length) {
              lineWords.sort((a, b) => a.startMs - b.startMs);
              lines.push({ timeMs: lineStart, endMs: lineEnd, words: lineWords });
            }
          }

          if (allWords.length) {
            allWords.sort((a, b) => a.startMs - b.startMs);
            return { mode: "word", lines, words: allWords };
          }
        }

        const lines = json.lyrics
          .map((l) => ({
            timeMs: Number(l.time) || 0,
            text: String(l.text || "").trim(),
          }))
          .filter((l) => l.text)
          .sort((a, b) => a.timeMs - b.timeMs);

        if (lines.length) {
          return { mode: "line", lines, words: [] };
        }
      } catch {}
    }
    return null;
  }

  // Sumber 2: Spotify Native Lyrics
  async function fetchSpotifyLyrics(trackId) {
    if (!trackId) return null;
    try {
      const res = await Promise.race([
        Spicetify.CosmosAsync.get(
          `https://spclient.wg.spotify.com/color-lyrics/v2/track/${trackId}?format=json&market=from_token`
        ),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000)),
      ]);
      const lyr = res?.lyrics;
      if (lyr?.syncType === "LINE_SYNCED" && Array.isArray(lyr.lines)) {
        const lines = lyr.lines
          .map((l) => ({
            timeMs: parseInt(l.startTimeMs, 10) || 0,
            text: (l.words || "").trim(),
          }))
          .sort((a, b) => a.timeMs - b.timeMs);
        if (lines.length) {
          return { mode: "line", lines, words: [] };
        }
      }
    } catch {}
    return null;
  }

  // Sumber 3: LRCLIB
  async function fetchLrclibLyrics(artist, title) {
    const candidates = [title];
    const cleaned = cleanTitle(title);
    if (cleaned && cleaned !== title) candidates.push(cleaned);

    for (const t of candidates) {
      try {
        const url = `https://lrclib.net/api/get?artist_name=${encodeURIComponent(artist)}&track_name=${encodeURIComponent(t)}`;
        let res = await fetchWithTimeout(url, 3800);
        let json = res.ok ? await res.json() : null;

        if (!json?.syncedLyrics) {
          const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(artist + " " + t)}`;
          const sRes = await fetchWithTimeout(searchUrl, 3800);
          const list = sRes.ok ? await sRes.json() : [];
          json = list.find((x) => x.syncedLyrics);
        }

        if (json?.syncedLyrics) {
          const lines = parseLRC(json.syncedLyrics);
          if (lines.length) {
            return { mode: "line", lines, words: [] };
          }
        }
      } catch {}
    }
    return null;
  }

  async function resolveLyrics(info) {
    if (lyricsCache.has(info.uri)) return lyricsCache.get(info.uri);

    let fetched = await fetchLyricsPlus(info);
    if (!fetched) {
      const cleaned = cleanTitle(info.title);
      if (cleaned && cleaned !== info.title) {
        fetched = await fetchLyricsPlus(info, cleaned);
      }
    }
    if (!fetched) fetched = await fetchSpotifyLyrics(info.trackId);
    if (!fetched) fetched = await fetchLrclibLyrics(info.artist, info.title);

    if (fetched) {
      if (lyricsCache.size > 100) {
        const firstKey = lyricsCache.keys().next().value;
        lyricsCache.delete(firstKey);
      }
      lyricsCache.set(info.uri, fetched);
    }
    return fetched;
  }

  function loadTrackData() {
    const info = getTrackInfo();
    if (!info || !info.title || info.uri === currentUri) return;

    const myToken = ++loadToken;
    currentUri = info.uri;
    lyricData = lyricsCache.get(info.uri) || { mode: "none", lines: [], words: [] };
    audioData = audioCache.get(info.uri) || { bpm: 0, energy: 0, beats: [] };

    if (lyricData.mode === "none") {
      sendState({ lyric: "", bpm: audioData.bpm, beatPulse: 0, energy: audioData.energy, playing: true });
    }

    // Jalankan lirik & BPM secara terpisah (independent) supaya BPM lambat tidak memblokir lirik!
    resolveLyrics(info).then((fetchedLyrics) => {
      if (myToken === loadToken && info.uri === currentUri && fetchedLyrics) {
        lyricData = fetchedLyrics;
      }
    });

    fetchBpmAndBeats(info).then((fetchedAudio) => {
      if (myToken === loadToken && info.uri === currentUri && fetchedAudio) {
        audioData = fetchedAudio;
      }
    });
  }

  function getBeatPulse(progress) {
    if (audioData.beats.length) {
      let bIdx = -1;
      for (let i = 0; i < audioData.beats.length; i++) {
        if (progress >= audioData.beats[i].startMs) bIdx = i;
        else break;
      }
      if (bIdx === -1) return 0;
      const b = audioData.beats[bIdx];
      const frac = Math.min(1, Math.max(0, (progress - b.startMs) / Math.max(100, b.durMs)));
      return Math.pow(1 - frac, 2);
    }
    if (audioData.bpm > 0) {
      const beatMs = 60000 / audioData.bpm;
      const frac = (progress % beatMs) / beatMs;
      return Math.pow(1 - frac, 2);
    }
    return 0;
  }

  function getActiveOutput(progress) {
    if (lyricData.mode === "word") {
      if (WORD_MODE === "cumulative") {
        let lineIdx = -1;
        for (let i = 0; i < lyricData.lines.length; i++) {
          if (progress >= lyricData.lines[i].timeMs) lineIdx = i;
          else break;
        }
        if (lineIdx === -1) return { key: "", text: "" };
        const line = lyricData.lines[lineIdx];
        if (progress > line.endMs + 400) return { key: "", text: "" };
        const shown = line.words.filter((w) => progress >= w.startMs).map((w) => w.text);
        return { key: `wc:${lineIdx}:${shown.length}`, text: shown.join(" ") };
      } else {
        let wIdx = -1;
        const words = lyricData.words;
        for (let i = 0; i < words.length; i++) {
          if (progress >= words[i].startMs) wIdx = i;
          else break;
        }
        if (wIdx === -1) return { key: "", text: "" };
        const w = words[wIdx];
        if (progress > w.endMs + 400) return { key: "", text: "" };
        return { key: `w:${wIdx}`, text: w.text };
      }
    }

    if (lyricData.mode === "line") {
      const lines = lyricData.lines;
      let idx = -1;
      for (let i = 0; i < lines.length; i++) {
        if (progress >= lines[i].timeMs) idx = i;
        else break;
      }
      if (idx === -1) return { key: "", text: "" };

      const line = lines[idx];
      const words = line.text.split(/\s+/).filter(Boolean);
      if (!words.length) return { key: "", text: "" };

      const nextTimeMs =
        idx + 1 < lines.length
          ? lines[idx + 1].timeMs
          : line.timeMs + Math.max(1200, words.length * 450);
      const rawDuration = Math.max(300, nextTimeMs - line.timeMs);
      const activeDuration = Math.min(rawDuration * 0.9, Math.max(900, words.length * 550));
      const elapsed = progress - line.timeMs;

      if (elapsed > activeDuration + 400) {
        return { key: "", text: "" };
      }

      if (words.length === 1) return { key: `l:${idx}:0`, text: words[0] };

      const weights = words.map((w) => Math.max(2, w.length + 1));
      const totalWeight = weights.reduce((a, b) => a + b, 0);

      let acc = 0;
      let wordIdx = words.length - 1;
      for (let i = 0; i < words.length; i++) {
        const wDur = (weights[i] / totalWeight) * activeDuration;
        if (elapsed < acc + wDur) {
          wordIdx = i;
          break;
        }
        acc += wDur;
      }

      if (WORD_MODE === "cumulative") {
        return { key: `lc:${idx}:${wordIdx}`, text: words.slice(0, wordIdx + 1).join(" ") };
      }
      return { key: `l:${idx}:${wordIdx}`, text: words[wordIdx] };
    }

    return { key: "", text: "" };
  }

  connectWS();
  Spicetify.Player.addEventListener("songchange", loadTrackData);
  loadTrackData();

  setInterval(() => {
    const info = getTrackInfo();
    const isPlaying = Boolean(info && Spicetify.Player.isPlaying());
    if (!isPlaying) {
      lastWordKey = "";
      lastWordNorm = "";
      blinkUntil = 0;
      sendState({
        lyric: "",
        bpm: audioData.bpm,
        beatPulse: 0,
        energy: audioData.energy,
        playing: false,
      });
      return;
    }

    if (info.uri && info.uri !== currentUri) {
      lastWordKey = "";
      lastWordNorm = "";
      blinkUntil = 0;
      loadTrackData();
    }

    const progress = Spicetify.Player.getProgress();
    const rawOut = lyricData.mode === "none" ? { key: "", text: "" } : getActiveOutput(progress);
    const cleanText = rawOut.text === "♪" ? "" : stripDiacritics(rawOut.text).trim();
    const out = { key: rawOut.key, text: cleanText };

    let lyric = out.text;
    if (out.key !== lastWordKey) {
      const norm = (out.text || "").toLowerCase().replace(/[^a-z0-9\u00C0-\u024F]/gi, "");
      if (norm && norm === lastWordNorm) {
        blinkUntil = performance.now() + REPEAT_BLINK_MS;
      }
      lastWordKey = out.key;
      lastWordNorm = norm;
    }
    if (performance.now() < blinkUntil) {
      lyric = "";
    }

    const beatPulse = getBeatPulse(progress);

    sendState({
      lyric,
      bpm: audioData.bpm,
      beatPulse,
      energy: audioData.energy,
      playing: true,
    });
  }, 25);
})();
