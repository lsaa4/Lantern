#!/usr/bin/env python3
"""
蜜柑计划 RSS 订阅扫描器 v2.2 - 安全与轻量检查增强版
"""
import re, json, sys, os, argparse, getpass
import urllib.request, urllib.parse, urllib.error, ssl
from html import unescape as html_unescape
from typing import List, Dict, Optional

if os.environ.get("MIKAN_INSECURE_SSL") == "1":
    ssl._create_default_https_context = ssl._create_unverified_context

MIKAN_BASE = "https://mikanani.me"
ALLOWED_DOWNLOAD_HOSTS = ("mikanani.me", "mikanime.tv")
MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
COOKIE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mikan_cookies.txt")
OUTPUT_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mikan_results.json")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"

# ═══════════════ Cookie Helpers ═══════════════

def load_cookie_str():
    if not os.path.exists(COOKIE_FILE): return None
    try:
        with open(COOKIE_FILE, "r", encoding="utf-8") as f: return f.read().strip()
    except Exception:
        return None

def save_cookie_str(cookie_str):
    with open(COOKIE_FILE, "w", encoding="utf-8") as f:
        f.write(cookie_str)
    try:
        os.chmod(COOKIE_FILE, 0o600)
    except Exception:
        pass

def merge_cookies(existing, set_cookie_headers):
    """合并 Set-Cookie 头到 cookie 字符串"""
    if not set_cookie_headers: return existing
    for h in set_cookie_headers:
        pair = h.split(";")[0].strip()
        if not pair or "=" not in pair: continue
        name = pair.split("=")[0]
        parts = [p for p in existing.split("; ") if p and not p.startswith(name + "=")]
        parts.append(pair)
        existing = "; ".join(parts)
    return existing

def is_allowed_mikan_url(url: str) -> bool:
    try:
        u = urllib.parse.urlparse(url)
        if u.scheme != "https":
            return False
        host = (u.hostname or "").lower()
        return any(host == h or host.endswith("." + h) for h in ALLOWED_DOWNLOAD_HOSTS)
    except Exception:
        return False

# ═══════════════ HTTP Helpers ═══════════════

class Response:
    def __init__(self, resp, max_bytes=None):
        self.status = resp.status
        if max_bytes is not None:
            data = resp.read(max_bytes + 1)
            if len(data) > max_bytes:
                raise ValueError(f"响应体超过最大限制 ({max_bytes} bytes)")
            self.body = data
        else:
            self.body = resp.read()
        self.headers = resp.headers
        for enc in ["utf-8", "gbk", "gb2312"]:
            try:
                self.text = self.body.decode(enc)
                return
            except Exception:
                pass
        self.text = self.body.decode("utf-8", errors="replace")

def http_get(url, cookie="", referer=None, max_bytes=None):
    headers = {"User-Agent": UA}
    if cookie: headers["Cookie"] = cookie
    if referer: headers["Referer"] = referer
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return Response(resp, max_bytes=max_bytes)

class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """不跟随重定向，保留原始响应（含 Set-Cookie）"""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

_no_redirect_opener = urllib.request.build_opener(NoRedirectHandler())

def http_post_no_redirect(url, data, cookie="", referer=None):
    """POST 请求，不跟随重定向（用于登录，捕获 302 的 Set-Cookie）"""
    headers = {"User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded"}
    if cookie: headers["Cookie"] = cookie
    if referer: headers["Referer"] = referer
    body = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=headers)
    try:
        with _no_redirect_opener.open(req, timeout=30) as resp:
            return Response(resp)
    except urllib.error.HTTPError as e:
        r = Response.__new__(Response)
        r.status = e.code
        r.body = e.read()
        r.headers = e.headers
        r.text = r.body.decode("utf-8", errors="replace")
        return r

# ═══════════════ Login ═══════════════

def login_mikan(username, password, silent=False):
    """Returns (cookie_str, None) on success, or (None, error_message) on failure."""
    if not silent: print("[1/3] 获取登录页...")
    try:
        resp = http_get(f"{MIKAN_BASE}/Account/Login")
    except Exception as e:
        msg = f"无法访问登录页: {e}"
        if not silent: print(f"❌ {msg}")
        else: print(msg, file=sys.stderr)
        return (None, msg)
    m = re.search(r'name="__RequestVerificationToken"[^>]*value="([^"]+)"', resp.text)
    if not m:
        msg = "CSRF token 获取失败，网站结构可能已变更"
        if not silent: print(f"❌ {msg}")
        else: print(msg, file=sys.stderr)
        return (None, msg)
    csrf = m.group(1)

    jar = merge_cookies("", resp.headers.get_all("Set-Cookie") or [])

    if not silent: print("[2/3] 登录中...")
    try:
        resp = http_post_no_redirect(f"{MIKAN_BASE}/Account/Login", {
            "UserName": username, "Password": password,
            "RememberMe": "true", "__RequestVerificationToken": csrf,
        }, cookie=jar, referer=f"{MIKAN_BASE}/Account/Login")
    except Exception as e:
        msg = f"登录请求失败: {e}"
        if not silent: print(f"❌ {msg}")
        else: print(msg, file=sys.stderr)
        return (None, msg)

    if not silent:
        print(f"   Status: {resp.status}")
        new_cookies = resp.headers.get_all("Set-Cookie") or []
        print(f"   Set-Cookie count: {len(new_cookies)}")

    jar = merge_cookies(jar, resp.headers.get_all("Set-Cookie") or [])

    if resp.status == 200 and ("loginForm" in resp.text or "用户名或密码" in resp.text):
        msg = "用户名或密码错误"
        if not silent: print(f"❌ {msg}")
        else: print(msg, file=sys.stderr)
        return (None, msg)

    if resp.status not in (301, 302, 303, 307, 308):
        msg = f"登录返回异常状态码 {resp.status}，可能是网站验证页面"
        if not silent: print(f"⚠ {msg}")
        else: print(msg, file=sys.stderr)

    if not silent: print("[3/3] 验证登录...")
    try:
        resp = http_get(f"{MIKAN_BASE}/Home/MyBangumi", cookie=jar)
    except Exception as e:
        msg = f"验证登录失败: {e}"
        if not silent: print(f"❌ {msg}")
        else: print(msg, file=sys.stderr)
        return (None, msg)

    if not silent:
        print(f"   Status: {resp.status}, Size: {len(resp.text)}")
        print(f"   Has subscribe elements: {'js-subscribe_bangumi' in resp.text}")
        tm = re.search(r'<title>([^<]+)</title>', resp.text, re.I)
        print(f"   Page title: {tm.group(1) if tm else 'none'}")

    unescaped = html_unescape(resp.text)
    if "我的番组" not in unescaped:
        msg = "登录验证失败，Cookie 无效"
        if not silent: print(f"❌ {msg}")
        else: print(msg, file=sys.stderr)
        return (None, msg)

    save_cookie_str(jar)
    if not silent: print("✅ 登录成功")
    return (jar, None)


# ═══════════════ Subscription Scraper ═══════════════

def scrape_subscriptions(cookie, silent=False):
    if not silent: print("获取订阅列表...")
    resp = http_get(f"{MIKAN_BASE}/Home/MyBangumi", cookie=cookie)
    unescaped = html_unescape(resp.text)
    if "我的番组" not in unescaped:
        return None  # Cookie invalid / expired

    subs = []
    seen = set()
    for tag in re.finditer(r'<[^>]*js-subscribe_bangumi[^>]*>', resp.text):
        tag_str = tag.group()
        bid_m = re.search(r'data-bangumiid="(\d+)"', tag_str)
        if not bid_m: continue
        bangumi_id = int(bid_m.group(1))
        sg_m = re.search(r'data-subtitlegroupid="(\d*)"', tag_str)
        subgroup_id = int(sg_m.group(1)) if sg_m and sg_m.group(1) else 0

        key = (bangumi_id, subgroup_id)
        if key not in seen:
            seen.add(key)
            subs.append({"bangumiId": bangumi_id, "subgroupId": subgroup_id})

    if not silent: print(f"  找到 {len(subs)} 个订阅")
    return subs


# ═══════════════ RSS Parser ═══════════════

def parse_rss(xml):
    items = []
    for item_block in re.finditer(r'<item>([\s\S]*?)</item>', xml):
        block = item_block.group(1)
        title = re_tag(block, 'title')
        enc_url = re_attr(block, 'enclosure', 'url')
        enc_len = re_attr(block, 'enclosure', 'length')

        pub_date = re_tag(block, 'pubDate')
        if not pub_date:
            tm = re.search(r'<torrent[^>]*>([\s\S]*?)</torrent>', block)
            if tm: pub_date = re_tag(tm.group(1), 'pubDate')

        if title and enc_url:
            try:
                size_bytes = int(enc_len) if enc_len else 0
            except (ValueError, TypeError):
                size_bytes = 0
            clean_title = html_unescape(title)
            items.append({
                "title": clean_title,
                "torrentUrl": html_unescape(enc_url),
                "size": fmt_bytes(size_bytes),
                "sizeBytes": size_bytes,
                "pubDate": pub_date or "",
                "anime": normalize_anime_key(clean_title),
                "subgroup": extract_subgroup(clean_title),
                "displayName": display_anime_name(clean_title),
                "episode": extract_episode(clean_title),
            })
    return items

def re_tag(xml, tag):
    m = re.search(rf'<{tag}[^>]*>([\s\S]*?)</{tag}>', xml, re.I)
    return m.group(1).strip() if m else ""

def re_attr(xml, tag, attr):
    m = re.search(rf'<{tag}[^>]*{attr}=["\']([^"\']*)["\']', xml, re.I)
    return m.group(1) if m else ""

def fmt_bytes(b):
    if not b: return "0 B"
    for unit in ["B", "KB", "MB", "GB", "TB"]:
        if b < 1024: return f"{b:.1f} {unit}"
        b /= 1024
    return f"{b:.1f} TB"

def normalize_anime_key(title):
    n = re.sub(r'^[【\[][^】\]]+[】\]]\s*', '', title)
    n = re.sub(r'\s*\[[^\]]*\]', '', n)
    n = re.sub(r'\s*\([^)]*\)$', '', n)
    n = re.sub(r'\s*[-–]\s*\d{1,3}(\s*v\d+)?$', '', n, flags=re.I)
    n = re.sub(r'\s*第?\d{1,3}(\.\d+)?(v\d+)?\s*(话|集|回)', '', n)
    n = re.sub(r'\s*[/／]\s*$', '', n)
    n = re.sub(r'\s+', ' ', n).strip()
    parts = [p.strip() for p in n.split('/')]
    en = next((p for p in parts if re.search(r'[a-zA-Z]', p)), None)
    return en.lower() if en else n.lower()

def display_anime_name(title):
    n = re.sub(r'^[【\[][^】\]]+[】\]]\s*', '', title)
    n = re.sub(r'\s*\[[^\]]*\]', '', n)
    n = re.sub(r'\s*\([^)]*\)$', '', n)
    n = re.sub(r'\s*[-–]\s*\d{1,3}(\s*v\d+)?$', '', n, flags=re.I)
    n = re.sub(r'\s*第?\d{1,3}(\.\d+)?(v\d+)?\s*(话|集|回)', '', n)
    n = re.sub(r'\s*[/／]\s*$', '', n)
    return re.sub(r'\s+', ' ', n).strip() or title

def extract_subgroup(title):
    m = re.match(r'^[【\[]([^】\]]*)[】\]]', title)
    return m.group(1) if m else "其他"

def extract_episode(title):
    m = re.search(r'[\[【\s](\d{1,3})(?:v\d+)?[\]】\s]', title)
    return int(m.group(1)) if m else 0


# ═══════════════ Main ═══════════════

def fetch_all(cookie, silent=False):
    try:
        subs = scrape_subscriptions(cookie, silent=silent)
    except Exception as e:
        return {"error": f"获取订阅失败: {e}", "items": [], "animes": [], "subscriptions": 0, "total": 0}
    if subs is None:
        return {"error": "登录已过期，请重新登录", "items": [], "animes": [], "subscriptions": 0, "total": 0}
    if not subs:
        return {"error": "未找到已订阅番剧", "items": [], "animes": [], "subscriptions": 0, "total": 0}

    all_items = []
    errors = []
    for i, sub in enumerate(subs):
        bid, sgid = sub["bangumiId"], sub["subgroupId"]
        try:
            url = f"{MIKAN_BASE}/RSS/Bangumi?bangumiId={bid}" + (f"&subgroupid={sgid}" if sgid > 0 else "")
            if not silent: print(f"  [{i+1}/{len(subs)}] bangumiId={bid} ...", end=" ")
            xml = http_get(url).text
            items = parse_rss(xml)
            all_items.extend(items)
            if not silent: print(f"{len(items)} 集")
        except Exception as e:
            errors.append(f"bangumiId={bid}: {e}")
            if not silent: print(f"❌ {e}")

    animes = {}
    order = []
    for it in all_items:
        key = it["anime"]
        if key not in animes:
            animes[key] = {"title": it["displayName"], "groups": {}, "items": []}
            order.append(key)
        animes[key]["items"].append(it)
        grp = it["subgroup"]
        if grp not in animes[key]["groups"]:
            animes[key]["groups"][grp] = []
        animes[key]["groups"][grp].append(it)

    for a in animes.values():
        for g in a["groups"].values():
            g.sort(key=lambda x: x["pubDate"], reverse=True)

    result = {
        "items": all_items,
        "animes": [animes[k] for k in order],
        "total": len(all_items),
        "subscriptions": len(subs),
        "errors": errors if errors else None,
    }

    try:
        with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
    except Exception:
        pass

    return result


def print_summary(result):
    if result.get("error"):
        print(f"\n❌ {result['error']}"); return
    print(f"\n{'='*60}")
    print(f"  🍊 蜜柑计划 | {result['subscriptions']}订阅 | {len(result['animes'])}番剧 | {result['total']}种子")
    print(f"{'='*60}\n")
    for anime in result["animes"]:
        print(f"📺 {anime['title']}  ({len(anime['items'])}集 | {len(anime['groups'])}字幕组)")
        for grp, items in anime["groups"].items():
            print(f"  🏷 [{grp}] x{len(items)}")
            for it in items:
                ep = f"EP{it['episode']:02d}" if it['episode'] else "  --"
                print(f"    {ep}  {it['size']:>8s}  {it['title'][:70]}")
        print()


def read_credentials_from_stdin():
    raw = sys.stdin.read()
    stripped = raw.strip()
    if stripped.startswith("{"):
        try:
            obj = json.loads(stripped)
            return str(obj.get("username") or "").strip(), str(obj.get("password") or "")
        except Exception:
            pass
    lines = raw.splitlines()
    username = lines[0].strip() if len(lines) >= 1 else ""
    password = lines[1].rstrip("\r\n") if len(lines) >= 2 else ""
    return username, password


def main():
    parser = argparse.ArgumentParser(description="蜜柑计划 RSS 扫描器")
    parser.add_argument("--login", action="store_true", help="强制重新登录")
    parser.add_argument("--cookie", action="store_true", help="使用已保存的 cookie")
    parser.add_argument("--check", action="store_true", help="仅检查登录状态和订阅数量，不拉取 RSS")
    parser.add_argument("--json", action="store_true", help="静默模式，仅输出 JSON")
    parser.add_argument("--download", action="store_true", help="下载模式：从 stdin 读取 URL，输出 base64 编码的 torrent 数据")
    args = parser.parse_args()

    # ── Download mode ──
    if args.download:
        import base64
        url = sys.stdin.readline().strip()
        if not url:
            print(json.dumps({"error": "未提供下载 URL"}, ensure_ascii=False))
            return
        if not is_allowed_mikan_url(url):
            print(json.dumps({"error": "仅允许从蜜柑计划官方域名下载种子"}, ensure_ascii=False))
            return
        cookie = load_cookie_str()
        try:
            resp = http_get(url, cookie=cookie or "", max_bytes=MAX_DOWNLOAD_BYTES)
            b64 = base64.b64encode(resp.body).decode("ascii")
            print(json.dumps({"data": b64, "size": len(resp.body)}, ensure_ascii=False))
        except Exception as e:
            print(json.dumps({"error": f"下载失败: {e}"}, ensure_ascii=False))
        return

    # ── Lightweight login/subscription check mode ──
    if args.check:
        cookie = load_cookie_str()
        if not cookie:
            print(json.dumps({"loggedIn": False, "subscriptions": 0, "error": "未登录"}, ensure_ascii=False))
            return
        try:
            subs = scrape_subscriptions(cookie, silent=True)
            if subs is None:
                print(json.dumps({"loggedIn": False, "subscriptions": 0, "error": "Cookie 已过期"}, ensure_ascii=False))
            else:
                print(json.dumps({"loggedIn": True, "subscriptions": len(subs)}, ensure_ascii=False))
        except Exception as e:
            print(json.dumps({"loggedIn": False, "subscriptions": 0, "error": str(e)}, ensure_ascii=False))
        return

    cookie = None

    if not args.login:
        cookie = load_cookie_str()
        if cookie and not args.json: print("📦 使用已保存的 Cookie")
        elif not cookie and not args.json: print("📦 未找到 Cookie，需要登录")

    if args.login or cookie is None:
        if args.json:
            username, password = read_credentials_from_stdin()
        else:
            print("\n🔑 登录蜜柑计划")
            username = input("用户名: ").strip()
            password = getpass.getpass("密码: ")
        if not username or not password:
            r = {"error": "用户名和密码不能为空"}
            if args.json: print(json.dumps(r, ensure_ascii=False))
            else: print("❌ 用户名和密码不能为空")
            return
        cookie, err = login_mikan(username, password, silent=args.json)
        if err is not None:
            r = {"error": err}
            if args.json: print(json.dumps(r, ensure_ascii=False))
            else: print(f"❌ {err}")
            return

    result = fetch_all(cookie, silent=args.json)

    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        print_summary(result)


if __name__ == "__main__":
    main()
