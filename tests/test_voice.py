"""Drive the same worker protocol with a pipe stub. No microphone needed."""
import queue
import time
import unittest
from unittest.mock import patch

import friday
from voice import Voice

A = 'a'*32
B = 'b'*32


class FakePipe:
    def __init__(self):
        self.stdin = self.stdout = self
        self.incoming = queue.Queue()
        self.sent = []
        self.status = None

    def __iter__(self):
        return iter(self.incoming.get, None)

    def write(self, value):
        self.sent.append(value.rstrip())
        if value == "quit\n":
            self.terminate()

    def flush(self):
        pass

    def wait(self, timeout=None):
        return 0

    def close(self):
        pass

    def terminate(self):
        self.status = 0
        self.incoming.put(None)

    def poll(self):
        return self.status


class VoiceTests(unittest.TestCase):
    def setUp(self):
        self.pipe = FakePipe()
        self.voice = Voice(lambda: self.pipe)
        self.addCleanup(self.voice.close)
        self.voice.warm()

    def trigger(self, sid, event, payload='', expected=None):
        with self.voice.cv:
            self.pipe.incoming.put(sid+'\t'+event+'\t'+payload+'\n')
            self.assertTrue(self.voice.cv.wait_for(
                lambda: (self.voice.engine if sid=='-' and expected is None else self.voice.state)
                    == (expected or event), timeout=1), event)

    def request(self, route="listen", sid=A, **kwargs):
        return self.voice.request(route, dict(session=sid, **kwargs))

    def ready(self):
        self.trigger('-','ready','en-US')

    def test_warm_does_not_listen(self):
        self.ready()
        self.assertEqual(self.pipe.sent, [])
        self.assertEqual(self.voice.status(), {'state':'ready','language':'en-US'})

    def test_click_during_initialization_and_reuse(self):
        self.assertEqual(self.request()['state'], "warming")
        self.ready()
        self.assertEqual(self.pipe.sent, ['listen '+A+' quick'])
        self.trigger(A,'listening')
        self.trigger(A,'final','Calculator')
        self.assertEqual(self.request('voicepoll')['text'],'Calculator')
        self.request(sid=B,pace="relaxed")
        self.assertEqual(self.pipe.sent[-1], 'listen '+B+' relaxed')
        self.assertEqual(self.request('voicepoll',A)['state'],'cancelled')
        self.assertEqual(self.voice.text,'')

    def test_discard_before_ready_does_not_start_mic(self):
        self.request()
        self.request('voicestop', discard=True)
        self.ready()
        self.assertEqual(self.pipe.sent, [])

    def test_cancel_arrives_before_listen(self):
        self.ready()
        self.request('voicestop',discard=True)
        self.assertEqual(self.request()['state'],'cancelled')
        self.assertFalse(self.pipe.sent)

    def test_interrupt_isolation(self):
        self.ready()
        self.request()
        with self.assertRaises(ValueError):
            self.request(sid=B)
        self.request('voicestop',B,discard=True)
        self.assertEqual(len(self.pipe.sent),1)
        self.request('voicestop',discard=True)
        self.assertEqual(self.pipe.sent[-1], 'cancel '+A)
        self.trigger(A, 'final', 'late result', 'cancelled')
        self.assertEqual(self.voice.text,'')

    def test_partial_level_and_manual_stop(self):
        self.ready()
        self.request()
        self.trigger(A,'listening')
        with self.voice.cv:
            self.voice._event(A,'partial','Open Cal')
            self.voice._event(A,'level','67')
        r=self.request('voicepoll')
        self.assertEqual((r['text'],r['level']),('Open Cal',67))
        self.request('voicestop')
        self.assertEqual(self.pipe.sent[-1],'finish '+A)
        self.trigger(A,'empty','','uncertain')
        self.assertEqual(self.voice.text,'Open Cal')
        self.assertEqual(self.voice.level,0)

    def test_lost_browser_closes_mic_and_stuck_process(self):
        self.ready()
        self.request()
        with self.voice.cv:
            self.voice._check(self.voice.started+4)
            self.assertEqual(self.pipe.sent[-1],'cancel '+A)
            self.voice._check(self.voice.finishing+2)
            self.assertEqual(self.pipe.poll(),0)
            self.assertEqual(self.voice.state,'cancelled')

    def test_no_worker_commands_from_untrusted_input(self):
        self.ready()
        with self.assertRaises(ValueError):
            self.request(sid="not a session\nlisten")
        self.request(pace="quick\nquit")
        self.assertEqual(self.pipe.sent, ['listen '+A+' quick'])

    def test_no_installed_language(self):
        self.trigger('-','missing')
        self.assertEqual(self.request()['state'],'missing')
        self.assertFalse(self.pipe.sent)

    def test_after_timeout_clear_partial(self):
        self.ready()
        self.request()
        self.trigger(A,'uncertain','test')
        with self.voice.cv:
            self.voice._check(time.monotonic()+7)
            self.assertEqual(self.voice.text,'')

    def test_voice_preferences_and_preview(self):
        with patch("native.Catalog.refresh"):
            desktop=friday.Desktop(preview=True)
        self.addCleanup(desktop.db.db.close)
        desktop.dispatch('settings', {'language':'en-IN','voice':'browser','pace':'relaxed'})
        settings=desktop.dispatch('state',{})['settings']
        self.assertEqual((settings['voice'],settings['language'],settings['pace']),('browser','en-IN','relaxed'))
        for route in ('listen','voicestop','voicepoll','voiceprepare'):
            with self.assertRaises(ValueError):
                desktop.dispatch(route,{'session':A})
