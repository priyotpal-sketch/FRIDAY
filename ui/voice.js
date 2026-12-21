'use strict';

// Voice only drafts text. None of these paths sends a message or runs a command.
const FridayVoice = (() => {
  const errors = {
    'not-allowed': 'Microphone permission was denied. Allow it for this tab or use Win + H.',
    'service-not-allowed': 'This browser blocked speech recognition. Try Windows mode or Win + H.',
    'audio-capture': 'No microphone input. Check your Windows input device and microphone permission.',
    'no-speech': 'No words heard. Wait for Listening, then try again.',
    'language-not-supported': 'Choose a different recognition language in Settings.',
    network: 'Browser speech service unavailable. Check your connection or select Windows mode.',
    missing: 'No English Windows recognizer was found. You can try browser dictation or Win + H.',
    error:
      'Windows dictation could not start. Check Windows microphone access or try browser dictation.',
    empty: 'No clear words heard. Try again or choose longer pauses in Settings.',
    timeout: 'Listening timed out. Please try again.',
    unsupported: 'Speech recognition is unavailable in this browser. Try Windows mode or Win + H.',
  };

  function cleanCommand(value) {
    // Leave chat, searches, notes and free dictation untouched.
    if (/^(?:hey )?friday[, ]+/i.test(value)) value = value.replace(/^(?:hey )?friday[, ]+/i, '');
    if (
      /^(?:please )?(?:open|launch|focus|close|switch to|snap|minimi[sz]e|maximi[sz]e|restore)\b/i.test(
        value,
      ) &&
      !/\b(?:write|type|search|remember|remind|create)\b/i.test(value)
    ) {
      return value
        .replace(/\bv[. ]*s[. ]*code\b/gi, 'VS Code')
        .replace(/\bchat g[. ]*p[. ]*t\b/gi, 'ChatGPT')
        .replace(/\bgit hub\b/gi, 'GitHub')
        .replace(/\bleet code\b/gi, 'LeetCode')
        .replace(/\byou tube\b/gi, 'YouTube')
        .replace(/\bwhats? app\b/gi, 'WhatsApp');
    }
    if (!/^(?:please )?(?:remind me|set (?:a )?(?:timer|reminder))\b/i.test(value)) return value;
    const nums =
      'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
        ' ',
      );
    const tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60 };
    return value.replace(
      /\b(in|after|for|at) ([a-z]+)(?:[ -]([a-z]+))?(?=\s+(?:seconds?|minutes?|hours?|days?|am|pm)\b)/gi,
      (whole, pre, a, b) => {
        a = a.toLowerCase();
        const v = tens[a] || nums.indexOf(a);
        if (v < 1) return whole;
        const unit = b ? nums.indexOf(b.toLowerCase()) : 0;
        if (b && (!tens[a] || unit < 1 || unit > 9)) return whole;
        return pre + ' ' + (v + unit);
      },
    );
  }

  function combine(results) {
    const parts = [];
    let complete = true;
    for (let i = 0; i < results.length; i++) {
      parts.push(results[i][0].transcript.trim());
      if (!results[i].isFinal) complete = false;
    }
    return { text: parts.join(' ').trim(), complete: parts.length > 0 && complete };
  }

  function create({ api, Engine, changed, complete, getId }) {
    let run = null;
    function update(s, status, text = s.text, level = 0) {
      if (run !== s) return;
      s.text = text;
      changed({ status, text, level, engine: s.engine });
    }
    function done(s, result, reason = '') {
      if (run !== s) return;
      clearTimeout(s.limit);
      clearTimeout(s.wait);
      run = null;
      if (s.rec) {
        s.rec.onresult = s.rec.onend = s.rec.onerror = s.rec.onaudiostart = s.rec.onspeechstart = null;
        try {
          s.rec.abort();
        } catch {}
      }
      complete({ result, text: result === 'cancelled' ? '' : s.text, reason, engine: s.engine });
      s.text = '';
    }
    function remoteStop(s, discard) {
      return api('voicestop', { session: s.id, discard }).catch(() => null);
    }
    function cancel() {
      const s = run;
      if (!s) return;
      if (s.engine === 'windows') remoteStop(s, true);
      done(s, 'cancelled');
    }
    function fail(s, code, explanation = '') {
      const message =
        explanation ||
        errors[code] ||
        'Dictation failed. Check microphone access or try another voice engine.';
      done(s, s.text ? 'uncertain' : 'error', message);
    }
    function finish() {
      const s = run;
      if (!s || s.finishing) return;
      s.finishing = true;
      update(s, 'finishing');
      s.wait = setTimeout(
        () => {
          if (s.engine === 'windows') remoteStop(s, true);
          if (s.text) done(s, 'uncertain');
          else fail(s, 'empty');
        },
        s.engine === 'windows' ? 1800 : 850,
      );
      if (s.engine === 'windows') remoteStop(s, false);
      else {
        try {
          s.rec.stop();
        } catch {
          if (s.text) done(s, 'uncertain');
          else fail(s, 'empty');
        }
      }
    }
    async function windows(s, pace) {
      try {
        let r = await api('listen', { session: s.id, pace });
        if (run !== s) {
          await remoteStop(s, true);
          return;
        }
        for (;;) {
          if (run !== s) return;
          s.text = r.text || s.text;
          if (['final', 'uncertain', 'cancelled'].includes(r.state)) {
            done(s, r.state);
            return;
          }
          if (!['warming', 'starting', 'listening', 'finishing', 'cancelling'].includes(r.state)) {
            fail(s, r.state);
            return;
          }
          update(s, s.finishing ? 'finishing' : r.state, s.text, r.level);
          r = await api('voicepoll', { session: s.id, revision: r.revision });
        }
      } catch (e) {
        if (run === s) {
          remoteStop(s, true);
          fail(s, 'error', e.message);
        }
      }
    }
    function browser(s, language) {
      if (!Engine) {
        fail(s, 'unsupported');
        return;
      }
      try {
        const rec = (s.rec = new Engine());
        rec.lang = language;
        rec.interimResults = true;
        rec.continuous = false;
        rec.onaudiostart = () => {
          if (!s.finishing) update(s, 'listening');
        };
        rec.onspeechstart = () => {
          if (!s.finishing) update(s, 'hearing');
        };
        rec.onresult = (e) => {
          if (run !== s) return;
          const { text, complete } = combine(e.results);
          if (!text) return;
          update(s, s.finishing ? 'finishing' : 'hearing', text);
          if (complete) done(s, 'final');
        };
        rec.onerror = (e) => fail(s, e.error);
        rec.onend = () => {
          if (s.text) done(s, 'uncertain');
          else fail(s, 'no-speech');
        };
        rec.start();
      } catch (e) {
        fail(s, 'unsupported');
      }
    }
    function start({ voice = 'windows', language = 'en-IN', pace = 'quick' }) {
      if (run) return;
      const s = (run = { engine: voice, text: '', finishing: false, id: getId() });
      s.limit = setTimeout(() => {
        if (run === s) finish();
      }, 24000);
      update(s, 'starting');
      if (voice === 'windows') windows(s, pace);
      else browser(s, language);
    }
    return { start, cancel, finish, active: () => !!run };
  }
  return { create, combine, cleanCommand };
})();
if (typeof module !== 'undefined') module.exports = FridayVoice;
