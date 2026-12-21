"""Local ChatGPT plan registration for FRIDAY. Credentials never enter the UI."""
import base64
import contextlib
import ctypes
from ctypes import wintypes
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import threading
import time
import urllib.parse
import uuid

from cloud import AUTH, CloudError, request

ISSUER = "https://auth.openai.com"
RESOURCE = "https://api.openai.com/v1"
START = "/api/accounts/authorize"
TOKEN = "/api/accounts/oauth/token"
PLAN = "chatgpt.tokens.use.direct"
DYNAMIC = "dynamic_agent_client"
VERIFIER = Path(__file__).resolve().with_name("verify_identity.cjs")


def encode(data):
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def node_path():
    for env in ("ProgramW6432","ProgramFiles","ProgramFiles(x86)"):
        if os.getenv(env):
            path=Path(os.environ[env])/"nodejs"/"node.exe"
            if path.is_file():
                return path
    raise CloudError("ChatGPT sign-in requires Node.js 18 or newer installed in Program Files. The API options work without it.")


def protect(data, decrypt=False):
    """Encrypt under the current Windows logon with Windows Data Protection API."""
    if os.name!="nt":
        raise CloudError("ChatGPT account storage requires Windows.")
    class Blob(ctypes.Structure):
        _fields_=[("length",wintypes.DWORD),("ptr",ctypes.c_void_p)]
    crypt=ctypes.windll.crypt32
    buf=ctypes.create_string_buffer(data)
    plain, result=Blob(len(data),ctypes.addressof(buf)),Blob()
    fn=crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    if not fn(ctypes.byref(plain),None,None,None,None,1,ctypes.byref(result)):
        raise CloudError("Windows could not unlock or protect the ChatGPT account store.")
    try:
        return ctypes.string_at(result.ptr,result.length)
    finally:
        ctypes.memset(result.ptr,0,result.length)
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(result.ptr))


class Vault:
    def __init__(self, root):
        self.path=root/"chatgpt.bin"
        self.mutex=threading.RLock()

    @contextlib.contextmanager
    def locked(self):
        # Serialize rotating token refreshes across FRIDAY processes.
        import msvcrt
        with self.mutex:
            try:
                with self.path.with_suffix(".lock").open("a+b") as f:
                    f.seek(0)
                    msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
                    try:
                        yield
                    finally:
                        f.seek(0)
                        msvcrt.locking(f.fileno(),msvcrt.LK_UNLCK,1)
            except OSError:
                raise CloudError("The Windows account store is busy or unavailable. Try again.") from None

    def read(self):
        if not self.path.exists():
            return {"host":"urn:uuid:"+str(uuid.uuid4()),"accounts":{}}
        try:
            return json.loads(protect(self.path.read_bytes(),True))
        except (ValueError,OSError):
            raise CloudError("Could not open this Windows user’s ChatGPT account store.") from None

    def write(self, data):
        encrypted=protect(json.dumps(data).encode())
        temp=self.path.with_suffix(".new")
        temp.write_bytes(encrypted)
        os.replace(temp,self.path)


def config():
    meta=request(AUTH,"/.well-known/openid-configuration")
    if (meta.get("issuer")!=ISSUER or meta.get("authorization_endpoint")!=ISSUER+START
            or meta.get("token_endpoint")!=ISSUER+TOKEN or meta.get("jwks_uri")!=ISSUER+"/.well-known/jwks.json"):
        raise CloudError("The OpenAI sign-in configuration was not recognized. Connection stopped.")
    return meta


def identity(token, client, nonce):
    keys=request(AUTH, "/.well-known/jwks.json").get("keys",[])
    data=json.dumps(dict(keys=keys,token=token,client=client,nonce=nonce,issuer=ISSUER))
    env={k:v for k,v in os.environ.items() if k.upper() in {"SYSTEMROOT","TEMP","TMP","WINDIR"}}
    try:
        r=subprocess.run([str(node_path()),str(VERIFIER)],input=data.encode(),capture_output=True,env=env,
                         timeout=8,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        if r.returncode==0:
            return json.loads(r.stdout)
    except (ValueError,OSError,subprocess.TimeoutExpired):
        pass
    raise CloudError("Could not verify the identity returned by OpenAI. No account was connected.")


def bundle(data, old=None):
    old=old or {}
    scopes=data.get("scope",old.get("scope",""))
    if not isinstance(scopes,str) or PLAN not in scopes.split():
        raise CloudError("ChatGPT plan usage wasn’t granted. Reconnect and allow plan usage if eligible.")
    ttl=data.get("expires_in",0)
    if isinstance(ttl,str) and ttl.isdigit():
        ttl=int(ttl)
    if not isinstance(ttl,(float,int)) or ttl<=0 or not data.get("access_token"):
        raise CloudError("The authorization response was incomplete. Sign in again.")
    return {"access":data["access_token"],"refresh":data.get("refresh_token") or old.get("refresh",""),
            "identity":data.get("id_token") or old.get("identity",""),
            "expires":time.time()+ttl,"scope":scopes}


class Accounts:
    def __init__(self, root):
        self.vault=Vault(root)
        self.guard=threading.RLock()
        self.pending=None
        self.callback=""
        self.message=""
        self.last=""
        self.records=[]
        if self.vault.path.exists():
            try:
                self._display(self.vault.read())
            except (OSError,CloudError):
                self.message="Windows could not open the ChatGPT account store."

    def _display(self, store):
        self.records=[{"id":k,"label":v["label"],"connected":bool(v.get("tokens"))}
                      for k,v in store["accounts"].items()]

    def status(self):
        with self.guard:
            if self.pending and self.pending["deadline"]<time.monotonic():
                self.pending=None
                self.message="Sign-in timed out. Try again."
            return dict(accounts=self.records,connecting=bool(self.pending),message=self.message,last=self.last)

    def start(self, account):
        if not self.callback or not re.fullmatch(r"http://127\.0\.0\.1:\d+/auth/callback",self.callback):
            raise CloudError("Start the local FRIDAY launcher first.")
        node_path()
        config()
        with self.guard, self.vault.locked():
            store=self.vault.read()
            existing=store["accounts"].get(account)
            if account and not existing:
                raise CloudError("Choose a saved registration or add an account.")
            self.vault.write(store)
            client=existing["client"] if existing else DYNAMIC
            state,nonce,verifier=(secrets.token_urlsafe(40) for _ in range(3))
            query=dict(client_id=client,ext_agent_host_id=store["host"],response_type="code",
                       redirect_uri=self.callback,resource=RESOURCE,state=state,nonce=nonce,
                       scope="openid profile email offline_access resource.invoke "+PLAN,
                       code_challenge=encode(hashlib.sha256(verifier.encode()).digest()),code_challenge_method="S256")
            if not existing:
                query["agent_name_hint"]="FRIDAY"
            elif existing.get("tokens",{}).get("identity"):
                query["id_token_hint"]=existing["tokens"]["identity"]
            self.pending=dict(state=state,nonce=nonce,verifier=verifier,client=client,account=account,
                              deadline=time.monotonic()+300)
            self.message="Finish sign-in in your browser, then return to FRIDAY."
            self.last=""
            try:
                os.startfile(ISSUER+START+"?"+urllib.parse.urlencode(query))
            except OSError:
                self.cancel()
                raise CloudError("OpenAI sign-in could not open the default browser.") from None
        return self.status()

    def cancel(self):
        with self.guard:
            self.pending=None
            self.message="Sign-in cancelled."
            return self.status()

    def accept(self, query):
        args=urllib.parse.parse_qs(query,keep_blank_values=True,max_num_fields=20)
        if any(len(v)!=1 for v in args.values()):
            raise CloudError("Ambiguous sign-in response.")
        params={k:v[0] for k,v in args.items()}
        with self.guard:
            p=self.pending
            if not p or p["deadline"]<time.monotonic() or not secrets.compare_digest(
                    p["state"].encode(),params.get("state","").encode()):
                raise CloudError("Sign-in was cancelled or expired.")
            self.pending=None
            self.message="Sign-in failed. Reconnect to try again."
            try:
                self._exchange(p,params)
            except CloudError as exc:
                self.message=str(exc)
                raise
            except (OSError,KeyError,TypeError,ValueError):
                raise CloudError(self.message) from None

    def _exchange(self, p, params):
        if "error" in params or not params.get("code"):
            raise CloudError("Sign-in was declined or incomplete. No new connection was made.")
        client=params.get("client_id",p["client"])
        if (client==DYNAMIC or (p["account"] and client!=p["client"]) or
                not re.fullmatch(r"[A-Za-z0-9_.:-]{3,256}",client)):
            raise CloudError("Registration did not match the expected client.")
        data=request(AUTH,TOKEN,form=True,data=dict(grant_type="authorization_code",client_id=client,
                     code=params["code"],code_verifier=p["verifier"],redirect_uri=self.callback,resource=RESOURCE))
        claims=identity(data["id_token"],client,p["nonce"])
        with self.vault.locked():
            store=self.vault.read()
            records=store["accounts"]
            account=p["account"] or secrets.token_hex(12)
            old=records.get(account)
            if p["account"] and (not old or old["client"]!=client or old["sub"]!=claims["sub"]):
                raise CloudError("That is a different account. Choose Add account instead.")
            if not old and any(row["client"]==client for row in records.values()):
                raise CloudError("Already registered. Reconnect that saved account.")
            label=old["label"] if old else "Account "+str(len(records)+1)+" · "+(claims["email"] or "ChatGPT")
            row=dict(client=client,sub=claims["sub"],label=label)
            try:
                row["tokens"]=bundle(data)
            except CloudError:
                if not old:
                    records[account]=row
                    self.vault.write(store)
                    self._display(store)
                raise
            records[account]=row
            self.vault.write(store)
            self._display(store)
            self.last=account
            self.message="Connected. Load models and choose one to start chatting."

    def access(self, account):
        with self.guard, self.vault.locked():
            store=self.vault.read()
            row=store["accounts"].get(account,{})
            tokens=row.get("tokens")
            if not tokens or PLAN not in tokens["scope"].split():
                raise CloudError("Sign in with ChatGPT and allow plan usage first.")
            if tokens["expires"]<time.time()+90:
                if not tokens["refresh"]:
                    raise CloudError("Session expired. Sign in again.")
                data=request(AUTH,TOKEN,form=True,data=dict(grant_type="refresh_token",client_id=row["client"],
                             refresh_token=tokens["refresh"],resource=RESOURCE))
                row["tokens"]=tokens=bundle(data,tokens)
                self.vault.write(store)
            return tokens["access"]

    def signout(self, account):
        with self.guard, self.vault.locked():
            self.pending=None
            self.last=""
            store=self.vault.read()
            row=store["accounts"].get(account)
            if not row:
                raise CloudError("Account unavailable.")
            refresh=row.get("tokens",{}).get("refresh")
            revoked=False
            if refresh:
                for attempt in range(2):
                    try:
                        endpoint=config().get("revocation_endpoint","")
                        if not endpoint.startswith(ISSUER+"/"):
                            break
                        request(AUTH,endpoint[len(ISSUER):],form=True,data=dict(token=refresh,
                                token_type_hint="refresh_token",client_id=row["client"]))
                        revoked=True
                        break
                    except CloudError as exc:
                        if attempt or 0<exc.status<500:
                            break
                        time.sleep(.5)
            row.pop("tokens",None)
            self.vault.write(store)
            self._display(store)
            self.message=("Signed out of ChatGPT." if revoked else
                          "Signed out locally. Remote revocation wasn’t confirmed. Disconnect FRIDAY in ChatGPT Settings.")
            return self.message
