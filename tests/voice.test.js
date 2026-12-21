'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { create, cleanCommand, combine } = require('../ui/voice.js');

const result = (transcript, isFinal = false) => Object.assign([{ transcript }], { isFinal });
function make() {
  const updates = [],
    finished = [],
    engines = [];
  class Engine {
    constructor() {
      engines.push(this);
    }
    start() {
      this.onaudiostart();
    }
    stop() {
      this.stopped = true;
    }
    abort() {
      this.aborted = true;
    }
  }
  return {
    updates,
    finished,
    engines,
    control: create({
      Engine,
      getId: () => 'a'.repeat(32),
      changed: (r) => updates.push(r),
      complete: (r) => finished.push(r),
    }),
  };
}

test('browser drafts show partial words and replace interim guesses', () => {
  const { updates, finished, engines, control } = make();
  control.start({ voice: 'browser' });
  const mic = engines[0];
  assert.equal(mic.lang, 'en-IN');
  assert.equal(mic.interimResults, true);
  mic.onresult({ results: [result('Open call')] });
  assert.equal(updates.at(-1).text, 'Open call');
  assert.equal(finished.length, 0);
  mic.onresult({ results: [result('Open Calculator', true)] });
  assert.equal(finished[0].text, 'Open Calculator');
  assert.equal(mic.aborted, true);
  assert.equal(control.active(), false);
});
test('recognizer result segments respect the latest hypothesis', () => {
  assert.deepEqual(combine([result('open ', true), result('VS code')]), {
    text: 'open VS code',
    complete: false,
  });
});
test('stop keeps partial words if no final words arrive', () => {
  const { finished, engines, control } = make();
  control.start({ voice: 'browser', language: 'en-GB' });
  const mic = engines[0];
  assert.equal(mic.lang, 'en-GB');
  mic.onresult({ results: [result('Open Downloads')] });
  control.finish();
  assert.equal(mic.stopped, true);
  mic.onend();
  assert.equal(finished[0].text, 'Open Downloads');
  assert.equal(finished[0].result, 'uncertain');
});
test('cancel discards words and ignores delayed events during a new request', () => {
  const { engines, finished, control } = make();
  control.start({ voice: 'browser' });
  const late = engines[0].onresult;
  control.cancel();
  control.start({ voice: 'browser' });
  late({ results: [result('Close everything', true)] });
  assert.equal(finished.length, 1);
  assert.equal(finished[0].text, '');
  assert.equal(control.active(), true);
  control.cancel();
});
test('denied permission leaves controls usable', () => {
  const { engines, finished, control } = make();
  control.start({ voice: 'browser' });
  engines[0].onerror({ error: 'not-allowed' });
  assert.match(finished[0].reason, /permission/);
  assert.equal(control.active(), false);
});
test('command corrections preserve dictation and number words', () => {
  assert.equal(cleanCommand('Hey Friday, open v s code and git hub'), 'open VS Code and GitHub');
  assert.equal(
    cleanCommand('remind me in twenty five minutes to rest'),
    'remind me in 25 minutes to rest',
  );
  assert.equal(cleanCommand('Open Notepad and write git hub'), 'Open Notepad and write git hub');
  assert.equal(cleanCommand('Search for twenty five minutes'), 'Search for twenty five minutes');
});
test('Windows partials go through the live UI without sending commands', async () => {
  const responses = [
    { state: 'starting' },
    { state: 'listening', level: 31, text: 'Open' },
    { state: 'final', text: 'Open Calculator' },
  ];
  const updates = [],
    routes = [];
  const complete = await new Promise((resolve) => {
    create({
      api: async (route) => {
        routes.push(route);
        return responses.shift();
      },
      getId: () => 'a'.repeat(32),
      changed: (r) => updates.push(r),
      complete: resolve,
    }).start({ voice: 'windows' });
  });
  assert.deepEqual(routes, ['listen', 'voicepoll', 'voicepoll']);
  assert.equal(updates.at(-1).level, 31);
  assert.equal(complete.text, 'Open Calculator');
});
