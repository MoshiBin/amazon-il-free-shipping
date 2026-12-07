"""Small AMO API helper used by the GitHub workflows.

Reads AMO_JWT_ISSUER / AMO_JWT_SECRET from the environment.

  python3 scripts/amo.py version-id 1.0.1        # print the AMO version ID for a version string
  python3 scripts/amo.py download <id> out.xpi   # download the signed XPI once it is public
"""
import base64, hashlib, hmac, json, os, sys, time, urllib.error, urllib.parse, urllib.request, uuid

ADDON = urllib.parse.quote("amazon-il-free-shipping@moshibin")  # GUID works wherever AMO takes an add-on ID
API = f"https://addons.mozilla.org/api/v5/addons/addon/{ADDON}"


def _b64(data):
    if isinstance(data, str):
        data = data.encode()
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _headers():
    now = int(time.time())
    head = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}))
    body = _b64(json.dumps({"iss": os.environ["AMO_JWT_ISSUER"], "jti": str(uuid.uuid4()), "iat": now, "exp": now + 300}))
    sig = _b64(hmac.new(os.environ["AMO_JWT_SECRET"].encode(), f"{head}.{body}".encode(), hashlib.sha256).digest())
    return {"Authorization": f"JWT {head}.{body}.{sig}"}


def _get(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=_headers())) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        sys.exit(f"AMO API error {e.code} for {url}: {e.read().decode(errors='replace')}")


def version_id(version):
    data = json.loads(_get(f"{API}/versions/?filter=all_with_unlisted&ordering=-created&page_size=10"))
    for v in data["results"]:
        if v["version"] == version:
            return v["id"]
    listed = ", ".join(f"{v['id']}={v['version']}" for v in data["results"])
    sys.exit(f"No AMO version {version}. Recent: {listed or 'none'}")


def download(vid, out):
    data = json.loads(_get(f"{API}/versions/{vid}/"))
    status = data.get("file", {}).get("status", "unknown")
    print(f"AMO file status: {status}")
    if status != "public":
        sys.exit("Not approved yet. Wait for Mozilla's review, then re-run.")
    with open(out, "wb") as f:
        f.write(_get(data["file"]["url"]))
    print(f"Saved {out}")


if __name__ == "__main__":
    cmd, *args = sys.argv[1:]
    if cmd == "version-id":
        print(version_id(args[0]))
    elif cmd == "download":
        download(*args)
    else:
        sys.exit(__doc__)
