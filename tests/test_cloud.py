"""Provider contracts and account isolation. No live provider, API key or browser."""
import base64
import io
import json
import os
from pathlib import Path
import secrets
import tempfile
import time
import unittest
from unittest.mock import Mock, patch
from urllib.parse import urlsplit, parse_qs, urlencode

import accounts
import cloud
import friday
import native


class Providers(unittest.TestCase):
    def setUp(self):
        self.accounts = Mock()
        self.accounts.status.return_value={"accounts":[]}
        self.c=cloud.Cloud(self.accounts)
        self.key="sk-"+secrets.token_hex(18)
        self.claude="sk-ant-"+secrets.token_hex(18)
        self.openai_rows=[dict(id="gpt-test",name="GPT test")]

    def test_response_stream(self):
        events=io.BytesIO(b'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hi"}\n\n'
                          b'data: {"type":"response.output_text.delta","delta":" there"}\n\n'
                          b'data: {"type":"response.completed","response":{"status":"completed"}}\n\n')
        self.assertEqual(cloud.read_stream(events)["text"],"Hi there")

    def test_incomplete_and_failed(self):
        for stream in [b'data: {"type":"response.output_text.delta","delta":"partial"}\n\n',
                       b'data: {"type":"response.incomplete"}\n\n',
                       b'data: {"type":"error","code":"other"}\n\n']:
            with self.assertRaises(cloud.CloudError):
                cloud.read_stream(io.BytesIO(stream))
        failure=b'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}\n\n'
        with self.assertRaisesRegex(cloud.CloudError,"Manage usage"):
            cloud.read_stream(io.BytesIO(failure))

    def test_session_api_key_lifetime(self):
        with patch("cloud.catalog",return_value=self.openai_rows),patch("cloud.respond",return_value="answer") as respond:
            first=self.c.connect("openai",self.key)
            self.assertNotIn(self.key,json.dumps([first,self.c.status()]))
            self.assertEqual(self.c.run("openai",first["account"],"gpt-test","rules","question"),"answer")
            self.assertEqual(respond.call_args.args[1],self.key)
            self.c.disconnect("openai",first["account"])
            with self.assertRaises(cloud.CloudError):
                self.c.run("openai",first["account"],"gpt-test","rules","question")
            self.assertFalse(self.c.keys)

    def test_unavailable_model_and_cross_provider(self):
        with patch("cloud.catalog",return_value=self.openai_rows),patch("cloud.respond") as send:
            account=self.c.connect("openai",self.key)["account"]
            for provider,model in (("openai","other"),("claude","gpt-test")):
                with self.assertRaises(cloud.CloudError):
                    self.c.run(provider,account,model,"rules","text")
            send.assert_not_called()

    def test_wrong_key_does_not_leave_pc(self):
        with patch("cloud.request") as req:
            for p,key in [("openai",self.claude),("claude",self.key),("openai","password"),("other",self.key)]:
                with self.assertRaises(cloud.CloudError):
                    self.c.connect(p,key)
            req.assert_not_called()

    def test_no_credentials_in_error_and_no_redirect(self):
        http=Mock()
        res=http.return_value.getresponse.return_value
        res.read.return_value=json.dumps({"error":{"message":self.key}}).encode()
        with patch("cloud.http.client.HTTPSConnection",http):
            for status in (301,401,403,429,500):
                res.status=status
                with self.assertRaises(cloud.CloudError) as e:
                    cloud.catalog("openai",self.key)
                self.assertNotIn(self.key,str(e.exception))
            self.assertEqual(http.call_count,5)
            with self.assertRaises(cloud.CloudError):
                cloud.request("unknown.invalid","/v1/models")
            self.assertEqual(http.call_count,5)

    def test_approved_openai_request(self):
        with patch("cloud.request",return_value={"text":"reply"}) as req:
            for p in ("chatgpt","openai"):
                answer=cloud.respond(p,self.key,"gpt-test","system","user",[{"role":"system","content":"drop"}],
                                     "selected text","PNG")
                self.assertEqual(answer,"reply")
                self.assertEqual(req.call_args.args,("api.openai.com","/v1/responses"))
                payload=req.call_args.kwargs["data"]
                self.assertFalse(payload["store"])
                self.assertTrue(payload["stream"])
                self.assertNotIn("drop",str(payload))
                self.assertIn("data:image/png;base64,PNG",str(payload))
                self.assertEqual("max_output_tokens" in payload,p=="openai")

    def test_claude_message(self):
        output={"content":[{"type":"thinking"},{"type":"text","text":"ok"}]}
        with patch("cloud.request",return_value=output) as req:
            answer=cloud.respond("claude",self.claude,"claude-test","rules","question",
                                 [{"role":"user","content":"hi"},{"role":"assistant","content":"hello"}],"ocr","PNG")
            self.assertEqual(answer,"ok")
            self.assertEqual(req.call_args.args,("api.anthropic.com","/v1/messages"))
            self.assertEqual(req.call_args.kwargs["headers"]["x-api-key"],self.claude)
            body=req.call_args.kwargs["data"]
            self.assertEqual(body["system"],"rules")
            self.assertEqual(body["messages"][-1]["content"][0]["source"]["data"],"PNG")

    def test_different_catalog_formats(self):
        with patch("cloud.request",return_value={"models":[
                {"slug":"ok","visibility":"list","display_name":"Available"},
                {"slug":"no","visibility":"hidden"}]}) as req:
            self.assertEqual(cloud.catalog("chatgpt","dummy"),[{"id":"ok","name":"Available"}])
            req.return_value={"data":[{"id":"gpt-image-test"},{"id":"gpt-chat"},{"id":"claude-test"}]}
            self.assertEqual(cloud.catalog("openai","dummy")[0]["id"],"gpt-chat")
            self.assertEqual(cloud.catalog("claude","dummy")[0]["id"],"claude-test")

    def test_cloud_permission_boundaries(self):
        with patch.object(native.Catalog,"refresh"):
            app=friday.Desktop(True)
        self.addCleanup(app.db.db.close)
        app.cloud=Mock()
        app.preview=False
        d=dict(provider="claude",model="claude-test",account="test",text="hello")
        for args in (d,dict(d,allowCloud=True,context="screen"),dict(d,allowCloud=True,useMemory=True)):
            with self.assertRaises(cloud.CloudError):
                app.dispatch("chat",args)
        app.cloud.run.assert_not_called()
        app.cloud.run.return_value="open Calculator"
        app.dispatch("note",{"text":"do not share"})
        reply=app.dispatch("chat",dict(d,allowCloud=True))
        self.assertEqual(reply["kind"],"info")
        self.assertFalse(app.agent.pending)
        self.assertNotIn("do not share",str(app.cloud.run.call_args))

    def test_planner_never_sends_install_list_or_runs(self):
        with patch.object(native.Catalog,"refresh"):
            app=friday.Desktop(True)
        self.addCleanup(app.db.db.close)
        app.preview=False
        app.agent.catalog.apps={"Calculator":("exe","calc.exe"),"Private App":("exe","example")}
        app.cloud=Mock()
        app.cloud.run.return_value='{"commands":["open Calculator"]}'
        args=dict(provider="chatgpt",account="test",model="gpt-test",text="Open Calculator",allowCloud=True)
        with patch.object(app.agent.catalog,"launch") as launch:
            plan=app.dispatch("propose",args)
            self.assertEqual(plan["kind"],"plan")
            self.assertNotIn("Private App",str(app.cloud.run.call_args))
            launch.assert_not_called()
            app.cloud.run.return_value='{"commands":["run shell"]}'
            with self.assertRaises(ValueError):
                app.dispatch("propose",args)
            launch.assert_not_called()


@unittest.skipUnless(os.name=="nt","Uses a temporary Windows user-protected store")
class SignIn(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.auth=accounts.Accounts(Path(t.name))
        self.auth.callback="http://127.0.0.1:54321/auth/callback"
        self.client="oaiapp_test"
        self.grant={"access_token":"fake-access","id_token":"testing-id","refresh_token":"test-refresh",
                    "expires_in":3600,"scope":accounts.PLAN+" offline_access"}
        for name in ("config","identity","request","node_path","os.startfile"):
            p=patch("accounts."+name)
            setattr(self,name.split(".")[-1],p.start())
            self.addCleanup(p.stop)
        self.identity.return_value={"sub":"fake-sub","email":""}
        self.request.return_value=self.grant
        self.config.return_value={"revocation_endpoint":accounts.ISSUER+"/revoke"}

    def begin(self,account=""):
        self.auth.start(account)
        u=urlsplit(self.startfile.call_args.args[0])
        self.assertEqual(u.netloc,"auth.openai.com")
        p=parse_qs(u.query)
        self.assertEqual(p["code_challenge_method"],["S256"])
        self.assertEqual(p["redirect_uri"],[self.auth.callback])
        return p

    def finish(self,p):
        self.auth.accept(urlencode({"state":p["state"][0],"client_id":self.client,"code":"fixture"}))
        return self.auth.status()["last"]

    def test_flow_and_renewal(self):
        p=self.begin()
        account=self.finish(p)
        self.assertEqual(self.request.call_args.kwargs["data"]["client_id"],self.client)
        self.assertEqual(self.auth.access(account),"fake-access")
        self.assertNotIn("fake-access",json.dumps(self.auth.status()))
        self.assertNotIn(b"fake-access",self.auth.vault.path.read_bytes())
        with self.assertRaises(cloud.CloudError):
            self.finish(p)
        returning=self.begin(account)
        self.assertEqual(returning["ext_agent_host_id"],p["ext_agent_host_id"])
        self.assertEqual(returning["client_id"],[self.client])
        self.assertNotIn("agent_name_hint",returning)
        self.assertNotEqual(returning["nonce"],p["nonce"])
        self.identity.return_value["sub"]="wrong-account"
        with self.assertRaises(cloud.CloudError):
            self.finish(returning)
        self.assertEqual(self.auth.access(account),"fake-access")

    def test_refresh_rotation_and_signout(self):
        account=self.finish(self.begin())
        vault=self.auth.vault
        state=vault.read()
        state["accounts"][account]["tokens"]["expires"]=time.time()-1
        vault.write(state)
        self.request.return_value={"access_token":"second","refresh_token":"new","expires_in":900}
        self.assertEqual(self.auth.access(account),"second")
        self.assertEqual(vault.read()["accounts"][account]["tokens"]["refresh"],"new")
        self.auth.signout(account)
        self.assertEqual(self.request.call_args.kwargs["data"]["token"],"new")
        self.assertNotIn("tokens",vault.read()["accounts"][account])
        self.assertEqual(self.begin(account)["client_id"],[self.client])

    def test_incorrect_state_or_denied(self):
        p=self.begin()
        for query in ("state=wrong&code=test","state=a&state=b",urlencode({"state":p["state"][0],"error":"access_denied"})):
            with self.assertRaises(cloud.CloudError):
                self.auth.accept(query)
        self.request.assert_not_called()

    def test_missing_scope(self):
        self.grant["scope"]="openid"
        with self.assertRaisesRegex(cloud.CloudError,"wasn’t granted"):
            self.finish(self.begin())
        self.assertFalse(self.auth.status()["accounts"][0]["connected"])

    def test_missing_issued_id(self):
        p=self.begin()
        with self.assertRaises(cloud.CloudError):
            self.auth.accept(urlencode({"state":p["state"][0],"code":"test"}))
        self.request.assert_not_called()

    def test_signout_network_error_clears_credentials(self):
        account=self.finish(self.begin())
        self.request.side_effect=cloud.CloudError("network")
        with patch("accounts.time.sleep"):
            self.assertIn("wasn’t confirmed",self.auth.signout(account))
        self.assertFalse(self.auth.status()["accounts"][0]["connected"])
