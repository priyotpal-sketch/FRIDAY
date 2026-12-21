"""Offline tests. Do not manipulate the desktop or use the user's database."""
import base64
import http.client
import json
import struct
import tempfile
import threading
import time
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import Mock, patch

import assistant
import friday
import native


class Commands(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.folder = Path(t.name).resolve()
        self.db = assistant.Store(":memory:")
        self.addCleanup(self.db.db.close)
        cat = native.Catalog(False)
        cat.apps = {s: ("exe", s + ".exe") for s in ("Notepad", "VS Code", "Calculator", "Google Chrome")}
        cat.launch = Mock()
        self.a = assistant.Assistant(self.db, cat, {"Downloads":self.folder}, self.folder/"Projects")

    def perform(self, text):
        return self.a.execute(self.a.plan(text)["ticket"])["results"]

    def test_combined_request_and_replay(self):
        r = self.a.plan("Hey Friday, can you please open VS Code and Calculator and remind me in 30 minutes to stretch")
        self.a.catalog.launch.assert_not_called()
        self.assertEqual([s["op"] for s in r["steps"]], ["app", "app", "remind"])
        self.assertFalse(self.db.snapshot()["reminders"])
        self.a.execute(r["ticket"])
        self.assertEqual(self.db.snapshot()["reminders"][0]["text"], "stretch")
        self.assertEqual(self.a.catalog.launch.call_count, 2)
        with self.assertRaises(ValueError):
            self.a.execute(r["ticket"])

    def test_expired_ticket(self):
        t = self.a.plan("Chrome kholo")["ticket"]
        with patch("assistant.time.monotonic", return_value=time.monotonic()+181):
            with self.assertRaises(ValueError):
                self.a.execute(t)
        self.a.catalog.launch.assert_not_called()

    def test_failure_skips_remaining(self):
        self.a.catalog.launch.side_effect = OSError()
        r = self.a.execute(self.a.plan("Open Notepad and Calculator")["ticket"])
        self.assertFalse(r["results"][0]["ok"])
        self.assertEqual(r["skipped"], 1)

    def test_unknown_apps_and_project_paths(self):
        for s in ("open cmd.exe", "open setup.msi","open test.bat","open demo.ps1","open file:///etc", "run powershell", "create folder ../escaped",
                  "create a React project called CON", "open http://example.org", "open Calculator and open badapp"):
            with self.subTest(text=s), self.assertRaises(ValueError):
                self.a.plan(s)
        self.assertFalse(self.a.pending)

    def test_commands_are_bounded(self):
        with self.assertRaises(ValueError):
            self.a.plan("Open "+" and ".join(["VS Code"]*9))
        self.assertEqual(self.a.plan("delete all of my files")["kind"], "chat")

    def test_create_react_without_overwriting(self):
        cmd = "Create a React project named Atlas in VS Code"
        self.assertTrue(self.perform(cmd)[0]["ok"])
        project = self.a.workspace/"Atlas"
        self.assertTrue((project/"main.jsx").exists())
        self.assertTrue(json.loads((project/"package.json").read_text())["private"])
        self.a.catalog.launch.assert_called_once_with("VS Code", ("exe", "VS Code.exe"), project)
        (project/"main.jsx").write_text("keep")
        self.assertFalse(self.perform(cmd)[0]["ok"])
        self.assertEqual((project/"main.jsx").read_text(),"keep")

    def test_ambiguous_window(self):
        rows = [{"id":str(i)+"-5","title":"note "+str(i),"app":"Notepad"} for i in (1,2)]
        with patch("native.windows", return_value=rows):
            with self.assertRaisesRegex(ValueError,"More than one"):
                self.a.plan("Close Notepad")
            self.assertEqual(self.a.window_action("left","","2-5")["item"], rows[1])

    def test_window_actions(self):
        row = {"id":"2-5","title":"Document · Visual Studio Code","app":"Code"}
        with patch("native.windows", return_value=[row]), patch("native.control",return_value="sent") as ctrl:
            for s,action in [("snap VS Code left","left"),("move VS Code to the right","right"),
                             ("maximize VS Code","maximize"),("switch to VS Code","focus"),
                             ("close VS Code","close"),("restore VS Code","restore"),("minimise VS Code","minimize")]:
                self.assertTrue(self.perform(s)[0]["ok"])
                ctrl.assert_called_with(row,action)

    def test_close_rechecks_window(self):
        row = {"id":"2-5","title":"unsaved","app":"Notepad"}
        with patch("native.windows", return_value=[{**row,"title":"different"}]), patch("native.user32") as user:
            with self.assertRaises(ValueError):
                native.control(row,"close")
            user.assert_not_called()
        win = Mock()
        with patch("native.windows", return_value=[row]),patch("native.user32", return_value=(win,None)):
            native.control(row,"close")
        self.assertEqual(win.PostMessageW.call_args.args[1],0x0010)

    def test_media(self):
        with patch("native.media", return_value="sent") as m:
            self.perform("volume down")
            m.assert_called_once_with("volume down")

    def test_browser_target(self):
        with patch.object(self.a.catalog,"browse") as browser:
            self.perform("Open GitHub in Chrome")
            browser.assert_called_once_with("Google Chrome",("exe","Google Chrome.exe"),"https://github.com/")

    def test_notepad_draft_preserves_text(self):
        body="Today’s list\n1. study graphs and open Notepad\n2. rest."
        r=self.a.plan("Open Notepad and write "+body)
        self.assertFalse(self.a.workspace.exists())
        self.assertEqual(len(r["steps"]),1)
        self.assertTrue(self.a.execute(r["ticket"])["results"][0]["ok"])
        self.assertEqual(next(self.a.workspace.glob("*.txt")).read_text(encoding="utf8"),body)

    def test_search_encoding(self):
        with patch("assistant.os.startfile",create=True) as start:
            self.perform("Search YouTube for C++ & graphs")
            start.assert_called_once_with("https://www.youtube.com/results?search_query=C%2B%2B%20%26%20graphs")

    def test_files_and_content(self):
        (self.folder/"DSA notes.txt").write_text("dijkstra algorithm")
        (self.folder/"DSA script.cmd").write_text("echo noop")
        (self.folder/".env").write_text("text")
        self.assertEqual(self.a.plan("find DSA in Downloads")["folder"],"Downloads")
        self.assertEqual(len(self.a.plan("open my DSA notes")["rows"]),1)
        self.assertFalse(self.a.files_response("dijkstra")["rows"])
        self.assertEqual(len(self.a.files_response("dijkstra",contents=True)["rows"]),1)
        self.assertFalse(self.a.files_response("env")["rows"])
        token = self.a.files_response("script")["rows"][0]["token"]
        with self.assertRaises(ValueError):
            self.a.file_action(token,"open")
        with self.assertRaises(ValueError):
            self.a.files_response("DSA","../")
        with self.assertRaises(ValueError):
            self.a.file_action("unknown","open")

    def test_full_study_routine(self):
        (self.folder/"DSA notes.pdf").write_bytes(b"placeholder")
        r=self.a.plan("Open VS Code, create a React project named Atlas, open my DSA notes and remind me to revise graphs at 8 PM")
        self.assertEqual([step["op"] for step in r["steps"]],["app","create","file","remind"])

    def test_notes_and_recall(self):
        self.perform("remember that my favourite language is C++")
        self.assertIn("C++",self.a.plan("what is my favourite language?")["message"])
        self.assertNotIn("C++",str(self.db.snapshot()["history"]))

    def test_math(self):
        self.assertEqual(assistant.calculate("What is 18% of 1200?"),"216")
        self.assertEqual(assistant.calculate("calculate 2^3+3"),"11")
        self.assertIsNone(assistant.calculate("os.system('no')"))
        with self.assertRaises(ValueError):
            assistant.calculate("2 / 0")

    def test_clock(self):
        now=datetime(2026,12,1,13,30)
        for s,day,hour in [("at 12 am",2,0),("at 12 pm",2,12),("at 8 PM",1,20),
                           ("tomorrow at 22:00",2,22),("at 8:00",2,8)]:
            due,label=assistant.parse_time("remind me to study "+s,now)
            self.assertEqual(datetime.fromtimestamp(due/1000),datetime(2026,12,day,hour))
            self.assertEqual(label,"study")
        for s in ("at 25:00","in 0 minutes","today at 7 AM","sometime"):
            with self.assertRaises(ValueError):
                assistant.parse_time("remind me to study "+s,now)

    def test_model_must_be_installed(self):
        with patch("assistant.models",return_value=[]):
            with self.assertRaises(ValueError):
                assistant.ask_model("test","Hi")

    def test_model_is_only_text(self):
        response={"message":{"content":"Open Calculator"}}
        with patch("assistant.models",return_value=["test"]),patch("assistant.model_request",return_value=response):
            self.assertEqual(assistant.ask_model("test","help"),"Open Calculator")
            self.assertFalse(self.a.pending)

    def test_model_planning_restrictions(self):
        with patch("assistant.models",return_value=["test"]),patch("assistant.model_request") as request:
            for commands in (["close Notepad"],["run cmd"],["open Calculator","open https://example.com"],[]):
                request.return_value={"message":{"content":json.dumps({"commands":commands})}}
                with self.assertRaises(ValueError):
                    self.a.propose("test","help")
            self.assertFalse(self.a.pending)
            request.return_value={"message":{"content":json.dumps({"commands":["open Calculator","open Notepad"]})}}
            result=self.a.propose("test","help")
            self.assertTrue(result["proposed"])
            self.a.catalog.launch.assert_not_called()
            self.a.execute(result["ticket"])
            self.assertEqual(self.a.catalog.launch.call_count,2)

    def test_highlights_are_excerpts(self):
        sample="Graphs have edges. Edges connect nodes. Some graphs have cycles. Nodes have labels. Trees have no cycles."
        rows=assistant.highlights(sample).splitlines()
        self.assertTrue(1<=len(rows)<=4)
        self.assertTrue(all(x in sample for x in rows))

    def test_bad_images(self):
        for b in (b"wrong format",b"\x89PNG\r\n\x1a\n0000IHDR"+struct.pack(">II",9000,9000)+bytes(10)):
            with self.assertRaises(ValueError):
                friday.checked_image(base64.b64encode(b).decode())


class Interface(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with patch.object(native.Catalog,"refresh"):
            cls.desktop=friday.Desktop(preview=True)
        cls.server=friday.ThreadingHTTPServer(("127.0.0.1",0),friday.Handler)
        cls.server.desktop=cls.desktop
        cls.addr="127.0.0.1:"+str(cls.server.server_port)
        threading.Thread(target=cls.server.serve_forever,daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.desktop.db.db.close()

    def request(self,route="state",values=None,headers=None):
        conn=http.client.HTTPConnection(self.addr,timeout=4)
        try:
            h={"Origin":"http://"+self.addr,"Content-Type":"application/json","X-Friday":self.desktop.token}
            h.update(headers or {})
            conn.request("POST","/api/"+route,json.dumps(values or {}),h)
            r=conn.getresponse()
            return r.status,json.loads(r.read())
        finally:
            conn.close()

    def test_origin_host_and_session(self):
        self.assertEqual(self.request()[0],200)
        for bad in ({"X-Friday":""},{"Origin":"https://example.org"},{"Host":"other.local"},{"Sec-Fetch-Site":"cross-site"},{"Content-Type":"text/plain"}):
            self.assertEqual(self.request(headers=bad)[0],403)

    def test_settings_and_routine(self):
        self.request("settings",{"pins":["Calculator"],"voice":"browser","sound":True})
        self.assertTrue(self.request()[1]["settings"]["sound"])
        self.assertEqual(self.request("routine",{"name":"Study","text":"open GitHub"})[0],200)
        plan=self.request("plan",{"text":"run study"})[1]
        self.assertEqual(plan["steps"][0]["op"],"web")
        self.request("cancel",{"ticket":plan["ticket"]})
        self.assertEqual(self.request("confirm",{"ticket":plan["ticket"]})[0],400)

    def test_preview_blocks_side_effects(self):
        p=self.request("plan",{"text":"Open GitHub"})[1]
        response=self.request("confirm",{"ticket":p["ticket"]})[1]
        self.assertFalse(response["results"][0]["ok"])
        self.assertEqual(self.request("listen")[0],400)
        self.assertEqual(self.request("files",{"text":"pdfs"})[0],400)

    def test_reminders(self):
        self.assertEqual(self.request("reminder",{"text":"test","due":1})[0],400)
        self.request("reminder",{"text":"test","due":int(time.time()*1000)+60000})
        r=self.request()[1]["reminders"][0]
        self.request("snooze",{"id":r["id"]})
        self.assertGreater(self.request()[1]["reminders"][0]["due"],r["due"])
        self.request("done",{"id":r["id"]})
        self.assertFalse(self.request()[1]["reminders"])


if __name__=="__main__":
    unittest.main()
