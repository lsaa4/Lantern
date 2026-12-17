"""Lantern Deep Scanner — Precise device identification via multi-source fusion.

Phases:
  1. ARP discovery (all hosts in subnet)
  2. ICMP ping + TTL OS fingerprinting
  3. TCP service detection (port scan + banner grab)
  4. HTTP/HTTPS probe (server header, title, SSL cert)
  5. SSDP / mDNS / NetBIOS enrichment
  6. Multi-signal fusion → device type + OS + confidence

Output: JSON-lines to stdout (matching Go scanner Device struct).
"""
import argparse
import ipaddress
import json
import os
import re
import socket
import struct
import subprocess
import sys
import time
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed

os.chdir(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# ── Vendor → Device Type ──────────────────────────────────────
VENDOR_TYPE_MAP = {
    "apple": "desktop", "microsoft": "desktop", "intel": "desktop",
    "dell": "desktop", "hp": "desktop", "lenovo": "desktop",
    "acer": "desktop", "msi": "desktop", "gigabyte": "desktop",
    "asus": "desktop", "razer": "desktop", "amd": "desktop",
    "nvidia": "desktop", "vmware": "virtual", "virtual": "virtual",
    "qemu": "virtual", "xiaomi": "phone", "samsung": "phone",
    "huawei": "phone", "oppo": "phone", "vivo": "phone",
    "oneplus": "phone", "realme": "phone", "motorola": "phone",
    "google": "phone", "meizu": "phone", "nothing": "phone",
    "tp-link": "router", "tplink": "router", "d-link": "router",
    "netgear": "router", "ubiquiti": "router", "cisco": "router",
    "h3c": "router", "mikrotik": "router", "fortinet": "router",
    "zte": "router", "ruijie": "router", "tenda": "router",
    "mercusys": "router", "aruba": "router", "juniper": "router",
    "synology": "nas", "qnap": "nas", "terramaster": "nas",
    "asustor": "nas", "wd": "nas", "raspberry": "server",
    "esp32": "iot", "esp8266": "iot", "tuya": "iot",
    "shelly": "iot", "sonoff": "iot", "aqara": "iot",
    "yeelight": "iot", "roborock": "iot", "logitech": "iot",
    "hikvision": "camera", "dahua": "camera", "reolink": "camera",
    "ring": "camera", "arlo": "camera", "wyze": "camera",
    "brother": "printer", "canon": "printer", "epson": "printer",
    "xerox": "printer", "sonos": "smart", "roku": "smart",
    "chromecast": "smart", "amazon": "smart", "lg": "tv",
    "sony": "tv", "philips": "tv", "sharp": "tv", "hisense": "tv",
    "tcl": "tv", "skyworth": "tv", "konka": "tv", "changhong": "tv",
    "panasonic": "tv", "vizio": "tv", "playstation": "gaming",
    "nintendo": "gaming", "xbox": "gaming",
}

VENDOR_OS_MAP = {
    "apple": "macOS", "microsoft": "Windows", "intel": "Windows",
    "dell": "Windows", "hp": "Windows", "lenovo": "Windows",
    "acer": "Windows", "msi": "Windows", "razer": "Windows",
    "gigabyte": "Windows", "amd": "Windows", "nvidia": "Windows",
    "xiaomi": "Android", "samsung": "Android", "huawei": "Android",
    "oppo": "Android", "vivo": "Android", "oneplus": "Android",
    "realme": "Android", "motorola": "Android", "google": "Android",
    "meizu": "Android", "nothing": "Android",
    "vmware": "Virtual", "virtual": "Virtual", "qemu": "Virtual",
    "synology": "Linux", "qnap": "Linux", "raspberry": "Linux",
    "tp-link": "Embedded", "d-link": "Embedded", "netgear": "Embedded",
    "cisco": "Embedded", "ubiquiti": "Embedded", "mikrotik": "Embedded",
    "fortinet": "Embedded", "hikvision": "Embedded", "dahua": "Embedded",
    "reolink": "Embedded", "brother": "Embedded", "canon": "Embedded",
    "epson": "Embedded", "xerox": "Embedded",
    "esp32": "Embedded", "esp8266": "Embedded",
    "tuya": "Embedded", "shelly": "Embedded",
}

# ── Port → Service name (common ports) ────────────────────────
PORT_SERVICE_MAP = {
    21: "ftp", 22: "ssh", 23: "telnet", 25: "smtp", 53: "dns",
    67: "dhcp", 80: "http", 110: "pop3", 111: "rpc", 135: "epmap",
    139: "netbios", 143: "imap", 161: "snmp", 389: "ldap",
    443: "https", 445: "smb", 514: "syslog", 515: "lpd",
    548: "afp", 554: "rtsp", 587: "smtps", 631: "ipp",
    873: "rsync", 993: "imaps", 995: "pop3s", 1080: "socks",
    1433: "mssql", 1521: "oracle", 1723: "pptp", 2049: "nfs",
    3128: "squid", 3306: "mysql", 3389: "rdp", 3689: "daap",
    5000: "upnp", 5001: "synology", 5353: "mdns", 5357: "wsd",
    5432: "postgres", 5672: "amqp", 5900: "vnc", 6379: "redis",
    6690: "synology-ds", 6800: "aria2", 7000: "aria2", 8000: "http-alt",
    8006: "proxmox", 8080: "http-proxy", 8089: "splunk",
    8096: "jellyfin", 8123: "homeassistant", 8200: "minidlna",
    8443: "https-alt", 8888: "http-alt", 8989: "sonarr",
    9000: "php-fpm", 9090: "cockpit", 9091: "transmission",
    9100: "printer", 9117: "jackett", 9200: "elasticsearch",
    9696: "prowlarr", 11211: "memcached", 27017: "mongodb",
    32400: "plex", 50000: "upnp-dlna", 51413: "transmission",
}

# Scan ports: common service ports ordered by popularity
SCAN_PORTS = sorted(PORT_SERVICE_MAP.keys())

# ── Helpers ────────────────────────────────────────────────────
def emit_device(ip, mac="", hostname="", vendor="", device_type="unknown",
                os="", source="python", confidence=0.0, is_online=False,
                is_local=False, open_ports=None, hw_info=None):
    obj = {
        "ip": ip, "mac": mac, "hostname": hostname,
        "vendor": vendor, "device_type": device_type, "os": os,
        "source": source, "confidence": confidence,
        "is_online": is_online, "is_local": is_local,
    }
    if open_ports:
        obj["open_ports"] = open_ports
    if hw_info:
        obj["hw_info"] = hw_info
    print(json.dumps(obj, ensure_ascii=False), flush=True)

def emit_progress(phase, done, total):
    obj = {"type": "progress", "phase": phase, "done": done, "total": total, "ip": "0.0.0.0"}
    print(json.dumps(obj), flush=True)

def emit_summary(total, duration_ms):
    obj = {"type": "summary", "total": total, "duration_ms": duration_ms, "ip": "0.0.0.0"}
    print(json.dumps(obj), flush=True)

# ── Phase 1: ARP Discovery ────────────────────────────────────
def arp_scan_system(network=None):
    """Parse system ARP cache (Windows/Linux/macOS), skipping broadcast/multicast/non-subnet entries."""
    results = {}
    try:
        import platform
        if platform.system().lower() == "windows":
            out = subprocess.check_output(["arp", "-a"], text=True, errors="replace", timeout=8)
        else:
            try:
                out = subprocess.check_output(["arp", "-a", "-n"], text=True, errors="replace", timeout=8)
            except Exception:
                out = subprocess.check_output(["ip", "neigh", "show"], text=True, errors="replace", timeout=8)
        for line in out.split("\n"):
            line = line.strip()
            if not line or "Interface" in line or "Internet" in line or "FAILED" in line or "INCOMPLETE" in line:
                continue
            parts = line.split()
            ip = None
            mac = None
            for part in parts:
                token = part.strip("()")
                try:
                    ip_obj = ipaddress.ip_address(token)
                    if ip_obj.version == 4 and not ip_obj.is_multicast and not ip_obj.is_loopback and str(ip_obj) != "255.255.255.255":
                        ip = str(ip_obj)
                except Exception:
                    pass
                clean = token.replace("-", ":").replace(".", ":")
                if clean.count(":") == 5 and len(clean) == 17 and re.match(r"^[0-9a-fA-F:]+$", clean):
                    mac = clean.upper()
            if ip and mac and mac != "FF:FF:FF:FF:FF:FF" and mac != "00:00:00:00:00:00":
                if network is not None:
                    ip_obj = ipaddress.ip_address(ip)
                    if ip_obj not in network:
                        continue
                    if network.prefixlen < 31 and (ip_obj == network.network_address or ip_obj == network.broadcast_address):
                        continue
                results[ip] = mac
    except Exception:
        pass
    return results

def ping_host(ip, timeout=2):
    """Ping a host, return (reachable, ttl)."""
    try:
        import platform
        is_win = platform.system().lower() == "windows"
        ms = max(200, int(timeout * 1000))
        if is_win:
            cmd = ["ping", "-n", "1", "-w", str(ms), str(ip)]
        else:
            cmd = ["ping", "-c", "1", "-W", str(max(1, int(timeout))), str(ip)]
        r = subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=timeout + 3)
        if r.returncode == 0:
            ttl = 0
            m = re.search(r"ttl[=:]\s*(\d+)", r.stdout, re.IGNORECASE)
            if m:
                ttl = int(m.group(1))
            # On Windows, 'Destination host unreachable' can still exit 0 without TTL=
            if is_win and ttl <= 0:
                return False, 0
            return True, ttl
        return False, 0
    except Exception:
        return False, 0

# ── Phase 3: TCP Port Scan ────────────────────────────────────
def tcp_connect(ip, port, timeout=1.5):
    """Try TCP connect, return (open, banner_bytes)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.settimeout(timeout)
            if sock.connect_ex((ip, port)) == 0:
                banner = b""
                try:
                    sock.settimeout(2)
                    banner = sock.recv(1024)
                except Exception:
                    pass
                return True, banner
            return False, b""
    except Exception:
        return False, b""

# ── Phase 4a: HTTP Probe ──────────────────────────────────────
def http_probe(ip, port=80, timeout=3):
    """GET / and return (status, server_header, title, ssl_subject)."""
    import ssl as _ssl_module
    for scheme, use_ssl in [("http", False), ("https", True)]:
        p = 443 if use_ssl else (port or 80)
        sock = None
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.settimeout(timeout)
            if use_ssl:
                ctx = _ssl_module.create_default_context()
                ctx.check_hostname = False
                ctx.verify_mode = _ssl_module.CERT_NONE
                sock = ctx.wrap_socket(sock, server_hostname=ip)
            if sock.connect_ex((ip, p)) != 0:
                continue
            req = f"GET / HTTP/1.0\r\nHost: {ip}\r\nUser-Agent: Lantern/2.0\r\n\r\n"
            sock.settimeout(timeout)
            sock.sendall(req.encode())
            data = b""
            while True:
                try:
                    chunk = sock.recv(4096)
                    if not chunk:
                        break
                    data += chunk
                    if len(data) > 65536:
                        break
                except Exception:
                    break
            if not data:
                continue
            text = data.decode("utf-8", errors="replace")
            lines = text.split("\r\n")
            status = 0
            if lines:
                parts = lines[0].split()
                if len(parts) >= 2:
                    try:
                        status = int(parts[1])
                    except Exception:
                        pass
            server = ""
            for line in lines[1:]:
                if line.lower().startswith("server:"):
                    server = line.split(":", 1)[1].strip()
                    break
            title = ""
            m_body = re.search(r"<title[^>]*>(.*?)</title>", text, re.IGNORECASE | re.DOTALL)
            if m_body:
                title = m_body.group(1).strip()
            ssl_subject = ""
            if use_ssl:
                tf_name = None
                try:
                    from ssl import get_server_certificate as _gsc
                    cert_pem = _gsc((ip, 443), timeout=3)
                    import tempfile, os as _os
                    tf = tempfile.NamedTemporaryFile(delete=False, suffix=".pem")
                    tf_name = tf.name
                    tf.write(cert_pem.encode())
                    tf.close()
                    import subprocess as _sp
                    r2 = _sp.run(["openssl", "x509", "-noout", "-subject", "-in", tf_name],
                                 capture_output=True, text=True, timeout=5)
                    if r2.returncode == 0:
                        ssl_subject = r2.stdout.strip()
                except Exception:
                    pass
                finally:
                    if tf_name:
                        try:
                            os.unlink(tf_name)
                        except Exception:
                            pass
            return {"status": status, "server": server, "title": title,
                    "ssl_subject": ssl_subject, "scheme": scheme, "port": p}
        except Exception:
            pass
        finally:
            if sock is not None:
                try:
                    sock.close()
                except Exception:
                    pass
    return None

def banner_interpret(b):
    """Extract service name/version from raw banner bytes."""
    try:
        t = b.decode("utf-8", errors="replace").strip()
        if not t:
            return None
        first_line = t.split("\r\n")[0].split("\n")[0].strip()
        first_line = re.sub(r"[\x00-\x1f]", " ", first_line)[:120].strip()
        return first_line if first_line else None
    except Exception:
        return None

# ── Phase 5: SSDP / mDNS ──────────────────────────────────────
def ssdp_discover(timeout=2.0):
    """M-SEARCH SSDP/UPnP devices."""
    results = []
    try:
        msg = "\r\n".join([
            "M-SEARCH * HTTP/1.1",
            "HOST: 239.255.255.250:1900",
            "MAN: \"ssdp:discover\"",
            "MX: 2",
            "ST: ssdp:all",
            "", ""])
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(timeout)
        sock.sendto(msg.encode(), ("239.255.255.250", 1900))
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                sock.settimeout(max(0, deadline - time.time()))
                data, addr = sock.recvfrom(4096)
                text = data.decode("utf-8", errors="replace")
                hdrs = {}
                st = loc = svr = ""
                for line in text.split("\r\n"):
                    if ":" in line:
                        k, v = line.split(":", 1)
                        hdrs[k.strip().upper()] = v.strip()
                st = hdrs.get("ST", "")
                loc = hdrs.get("LOCATION", "")
                svr = hdrs.get("SERVER", "")
                if addr[0]:
                    results.append({"ip": addr[0], "st": st, "location": loc, "server": svr})
            except socket.timeout:
                break
            except Exception:
                pass
        sock.close()
    except Exception:
        pass
    return results

# ── Phase 6: Device Classification (fusion) ───────────────────
def classify_device(vendor, hostname, ttl, ports, http_info, ssdp_results):
    """Multi-signal fusion → (device_type, os_name, confidence)."""
    vendor_lower = (vendor or "").lower()
    hostname_lower = (hostname or "").lower()
    dt_votes = {}
    os_votes = {}

    # 1. MAC vendor → type
    for key, dt in sorted(VENDOR_TYPE_MAP.items(), key=lambda x: -len(x[0])):
        if key in vendor_lower:
            dt_votes[dt] = dt_votes.get(dt, 0) + 0.4
            break

    # 2. MAC vendor → OS
    for key, os_name in sorted(VENDOR_OS_MAP.items(), key=lambda x: -len(x[0])):
        if key in vendor_lower:
            os_votes[os_name] = os_votes.get(os_name, 0) + 0.35
            break

    # 3. TTL → OS
    if ttl and ttl > 0:
        if ttl <= 64:
            os_votes["Linux"] = os_votes.get("Linux", 0) + 0.15
            os_votes["macOS"] = os_votes.get("macOS", 0) + 0.05
            os_votes["Android"] = os_votes.get("Android", 0) + 0.05
        elif ttl <= 128:
            os_votes["Windows"] = os_votes.get("Windows", 0) + 0.25
        else:
            os_votes["Embedded"] = os_votes.get("Embedded", 0) + 0.2

    # 4. Ports → device type + OS
    port_set = set(ports or [])
    if {135, 445, 139} & port_set:
        os_votes["Windows"] = os_votes.get("Windows", 0) + 0.3
        dt_votes["desktop"] = dt_votes.get("desktop", 0) + 0.2
    if 22 in port_set:
        os_votes["Linux"] = os_votes.get("Linux", 0) + 0.2
        dt_votes["server"] = dt_votes.get("server", 0) + 0.1
    if 3389 in port_set:
        os_votes["Windows"] = os_votes.get("Windows", 0) + 0.2
        dt_votes["desktop"] = dt_votes.get("desktop", 0) + 0.15
    if 80 in port_set or 443 in port_set:
        dt_votes["router"] = dt_votes.get("router", 0) + 0.08
        dt_votes["server"] = dt_votes.get("server", 0) + 0.05
    if 80 in port_set and 53 in port_set:
        dt_votes["router"] = dt_votes.get("router", 0) + 0.3
    if 9100 in port_set or 631 in port_set:
        dt_votes["printer"] = dt_votes.get("printer", 0) + 0.5
    if 554 in port_set or 3702 in port_set:
        dt_votes["camera"] = dt_votes.get("camera", 0) + 0.25
    if {21, 25, 110, 3306, 5432, 6379, 1433, 1521, 27017} & port_set:
        dt_votes["server"] = dt_votes.get("server", 0) + 0.15
        os_votes["Linux"] = os_votes.get("Linux", 0) + 0.05
    if 548 in port_set or 5353 in port_set:
        os_votes["macOS"] = os_votes.get("macOS", 0) + 0.1
    if 1723 in port_set or 53 in port_set:
        dt_votes["router"] = dt_votes.get("router", 0) + 0.15
    if 23 in port_set:
        dt_votes["router"] = dt_votes.get("router", 0) + 0.1
        dt_votes["server"] = dt_votes.get("server", 0) + 0.05
    if 5000 in port_set or 5001 in port_set:
        dt_votes["nas"] = dt_votes.get("nas", 0) + 0.3
    if 8096 in port_set or 32400 in port_set or 8200 in port_set:
        dt_votes["server"] = dt_votes.get("server", 0) + 0.15
        dt_votes["nas"] = dt_votes.get("nas", 0) + 0.1
    if 8123 in port_set:
        dt_votes["iot"] = dt_votes.get("iot", 0) + 0.3
    if 5900 in port_set:
        dt_votes["desktop"] = dt_votes.get("desktop", 0) + 0.15
    if {6800, 9091, 51413} & port_set:
        dt_votes["nas"] = dt_votes.get("nas", 0) + 0.1
    if 8006 in port_set:
        dt_votes["server"] = dt_votes.get("server", 0) + 0.25
        dt_votes["virtual"] = dt_votes.get("virtual", 0) + 0.15

    # 5. HTTP server header & title → type + OS
    if http_info:
        if http_info.get("server"):
            svr = http_info["server"].lower()
            if any(w in svr for w in ["routeros", "mikrotik"]):
                dt_votes["router"] = dt_votes.get("router", 0) + 0.4
                os_votes["Embedded"] = os_votes.get("Embedded", 0) + 0.2
            elif any(w in svr for w in ["openwrt", "luci"]):
                dt_votes["router"] = dt_votes.get("router", 0) + 0.4
                os_votes["Linux"] = os_votes.get("Linux", 0) + 0.2
            elif "iis" in svr or "microsoft" in svr:
                dt_votes["desktop"] = dt_votes.get("desktop", 0) + 0.15
                os_votes["Windows"] = os_votes.get("Windows", 0) + 0.2
            elif "apache" in svr:
                dt_votes["server"] = dt_votes.get("server", 0) + 0.15
                os_votes["Linux"] = os_votes.get("Linux", 0) + 0.1
            elif "nginx" in svr:
                dt_votes["server"] = dt_votes.get("server", 0) + 0.1
                os_votes["Linux"] = os_votes.get("Linux", 0) + 0.1
            elif "synology" in svr:
                dt_votes["nas"] = dt_votes.get("nas", 0) + 0.5
            elif "upnp" in svr:
                dt_votes["router"] = dt_votes.get("router", 0) + 0.1

        http_title = (http_info.get("title") or "").lower()
        if "router" in http_title or "login" in http_title:
            dt_votes["router"] = dt_votes.get("router", 0) + 0.1
        if "synology" in http_title:
            dt_votes["nas"] = dt_votes.get("nas", 0) + 0.4
        if "qnap" in http_title:
            dt_votes["nas"] = dt_votes.get("nas", 0) + 0.4
        if "home assistant" in http_title:
            dt_votes["iot"] = dt_votes.get("iot", 0) + 0.3
        if "plex" in http_title:
            dt_votes["server"] = dt_votes.get("server", 0) + 0.2

    # 6. Hostname patterns
    if hostname_lower:
        patterns = [
            ("router", 0.15, ["router", "gateway", "gw.", "ap-", "wifi"]),
            ("nas", 0.2, ["nas", "diskstation", "ts-", "mycloud"]),
            ("camera", 0.2, ["cam", "camera", "ipc", "nvr"]),
            ("printer", 0.2, ["printer", "print", "mfp"]),
            ("phone", 0.15, ["iphone", "android", "galaxy", "pixel", "oneplus", "xiaomi"]),
            ("server", 0.1, ["server", "srv-", "prod-", "db-"]),
            ("desktop", 0.05, ["desktop", "pc-", "laptop", "macbook"]),
        ]
        for dt, w, ks in patterns:
            if any(k in hostname_lower for k in ks):
                dt_votes[dt] = dt_votes.get(dt, 0) + w

    # 7. SSDP enrichment
    for ssdp_entry in (ssdp_results or []):
        if "InternetGatewayDevice" in ssdp_entry.get("st", ""):
            dt_votes["router"] = dt_votes.get("router", 0) + 0.4
        elif "MediaRenderer" in ssdp_entry.get("st", ""):
            dt_votes["smart"] = dt_votes.get("smart", 0) + 0.3
        elif "MediaServer" in ssdp_entry.get("st", ""):
            dt_votes["server"] = dt_votes.get("server", 0) + 0.15

    # Determine winner
    best_dt = max(dt_votes, key=dt_votes.get) if dt_votes else "unknown"
    best_dt_conf = dt_votes.get(best_dt, 0)
    if best_dt == "unknown" and not dt_votes:
        best_dt_conf = 0.2

    best_os = max(os_votes, key=os_votes.get) if os_votes else "unknown"
    best_os_conf = os_votes.get(best_os, 0)

    # Normalize confidence
    dt_confidence = min(best_dt_conf, 0.95)
    os_confidence = min(best_os_conf, 0.9)
    overall = max(dt_confidence, os_confidence, 0.1)

    return best_dt, best_os, overall

# ── OUI Vendor Lookup (simple prefix match from arp) ──────────
try:
    from scapy.all import ARP, Ether, srp
    HAS_SCAPY = True
except ImportError:
    HAS_SCAPY = False

from oui_data import OUI_MAP

def lookup_vendor(mac):
    """Lookup vendor from MAC OUI prefix."""
    if not mac:
        return ""
    clean = mac.upper().replace(":", "").replace("-", "").replace(".", "")[:6]
    return OUI_MAP.get(clean, "")

# ── Main Scanner ──────────────────────────────────────────────
def get_local_subnet():
    try:
        hostname = socket.gethostname()
        ip = socket.gethostbyname(hostname)
        if not ip.startswith("127."):
            parts = ip.split(".")
            return f"{parts[0]}.{parts[1]}.{parts[2]}.0/24"
    except Exception:
        pass
    return ""

def main():
    parser = argparse.ArgumentParser(description="Lantern Deep Scanner")
    parser.add_argument("--subnet", default="")
    parser.add_argument("--concurrency", type=int, default=200)
    parser.add_argument("--enrich-concurrency", type=int, default=30)
    parser.add_argument("--icmp-timeout", type=int, default=2000)
    parser.add_argument("--portscan", action="store_true", default=False)
    parser.add_argument("--port-concurrency", type=int, default=50)
    parser.add_argument("--port-timeout", type=int, default=1500)
    parser.add_argument("--snmp", action="store_true", default=False)
    parser.add_argument("--mdns", action="store_true", default=False)
    parser.add_argument("--ssdp", action="store_true", default=False)
    parser.add_argument("--netbios", action="store_true", default=False)
    parser.add_argument("--http", action="store_true", default=False)
    parser.add_argument("--extra-ports", default="")
    parser.add_argument("--ipv6", action="store_true", default=False)

    args = parser.parse_args()
    subnet_str = args.subnet or get_local_subnet()
    if not subnet_str:
        print(json.dumps({"error": "no subnet detected"}), flush=True)
        sys.exit(1)

    subnet_strs = [s.strip() for s in subnet_str.split(",")]

    extra_ports = list(SCAN_PORTS)
    if args.extra_ports:
        for ep in args.extra_ports.split(","):
            try:
                extra_ports.append(int(ep.split(":")[0]))
            except Exception:
                pass
    extra_ports = sorted(set(extra_ports))

    t0 = time.time()
    total_devices = 0
    seen = set()
    icmp_timeout_s = args.icmp_timeout / 1000.0
    port_timeout_s = max(0.3, args.port_timeout / 1000.0)

    for sub_s in subnet_strs:
        try:
            network = ipaddress.ip_network(sub_s, strict=False)
            all_ips = [str(ip) for ip in (network.hosts() if network.prefixlen < 31 else network)]
        except Exception:
            sys.stderr.write(f"Invalid subnet: {sub_s}\n")
            sys.stderr.flush()
            continue

        # Remove local IP
        try:
            local_ip = socket.gethostbyname(socket.gethostname())
            if local_ip in all_ips:
                all_ips.remove(local_ip)
        except Exception:
            pass

        sys.stderr.write(f"\n{'='*50}\n[DeepScan] Subnet: {sub_s}\n")
        sys.stderr.flush()

        # ── Phase 1: ARP Discovery ──────────────────────────
        sys.stderr.write("[1/5] ARP cache discovery...\n")
        sys.stderr.flush()
        arp_macs = arp_scan_system(network)
        sys.stderr.write(f"  ARP entries: {len(arp_macs)}\n")
        sys.stderr.flush()

        # ── Phase 2: ICMP Ping + TTL ────────────────────────
        sys.stderr.write("[2/5] ICMP ping sweep + TTL OS detection...\n")
        sys.stderr.flush()
        ping_results = {}
        concurrency = min(args.concurrency, 500)
        with ThreadPoolExecutor(max_workers=concurrency) as ex:
            futures = {ex.submit(ping_host, ip, icmp_timeout_s): ip for ip in all_ips}
            done_count = 0
            for future in as_completed(futures):
                ip = futures[future]
                try:
                    online, ttl = future.result(timeout=5)
                    if online:
                        ping_results[ip] = ttl
                except Exception:
                    pass
                done_count += 1
                if done_count % 100 == 0:
                    emit_progress("icmp_sweep", done_count, len(all_ips))
        emit_progress("icmp_sweep", len(all_ips), len(all_ips))
        online_count = len(ping_results)
        sys.stderr.write(f"  Online: {online_count} / {len(all_ips)}\n")
        sys.stderr.flush()

        # Pre-warm ARP (ping all to populate system cache)
        if not HAS_SCAPY:
            sys.stderr.write("  Pre-warming ARP cache...\n")
            sys.stderr.flush()
            with ThreadPoolExecutor(max_workers=min(concurrency, 300)) as ex:
                warm_ips = list(set(all_ips[:500]) - set(ping_results.keys()))
                for ip in warm_ips:
                    ex.submit(ping_host, ip, 0.3)
            arp_macs = arp_scan_system(network)
            sys.stderr.write(f"  ARP entries (post-warm): {len(arp_macs)}\n")
            sys.stderr.flush()

        # ── Phase 3: Port Scan ──────────────────────────────
        port_map = {}
        if args.portscan:
            sys.stderr.write("[3/5] TCP port scan + banner grab...\n")
            sys.stderr.flush()
            online_ips = list(ping_results.keys())
            with ThreadPoolExecutor(max_workers=min(args.port_concurrency, 200)) as ex:
                task_futures = {}
                for ip in online_ips:
                    task_futures[ex.submit(scan_ports_for_ip, ip, extra_ports, port_timeout_s)] = ip
                done = 0
                for future in as_completed(task_futures):
                    ip = task_futures[future]
                    try:
                        ports, banners = future.result(timeout=30)
                        if ports:
                            port_map[ip] = (ports, banners)
                    except Exception:
                        pass
                    done += 1
                    if done % 20 == 0:
                        emit_progress("port_scan", done, len(online_ips))
            emit_progress("port_scan", len(online_ips), len(online_ips))
            sys.stderr.write(f"  Devices with open ports: {len(port_map)}\n")
            sys.stderr.flush()

        # ── Phase 4: HTTP Probe ─────────────────────────────
        http_info_map = {}
        if args.http:
            sys.stderr.write("[4/5] HTTP/HTTPS probe + device fingerprinting...\n")
            sys.stderr.flush()
            http_targets = []
            for ip in ping_results:
                info = port_map.get(ip, ([], {}))
                ports_set = set(info[0]) if info else set()
                if 80 in ports_set or 443 in ports_set:
                    http_targets.append(ip)
            if not http_targets:
                http_targets = list(ping_results.keys())[:50]
            with ThreadPoolExecutor(max_workers=20) as ex:
                futures = {ex.submit(http_probe, ip): ip for ip in http_targets}
                done = 0
                for future in as_completed(futures):
                    ip = futures[future]
                    try:
                        result = future.result(timeout=10)
                        if result:
                            http_info_map[ip] = result
                    except Exception:
                        pass
                    done += 1
                    if done % 25 == 0:
                        emit_progress("http_probe", done, len(http_targets))
            sys.stderr.write(f"  HTTP responses: {len(http_info_map)}\n")
            sys.stderr.flush()

        # ── Phase 5: SSDP / mDNS ─────────────────────────────
        ssdp_data = []
        if args.ssdp:
            sys.stderr.write("[5/5] SSDP/UPnP discovery...\n")
            sys.stderr.flush()
            ssdp_data = ssdp_discover(timeout=2.5)
            sys.stderr.write(f"  SSDP responses: {len(ssdp_data)}\n")
            sys.stderr.flush()

        # ── Phase 6: Classify & Emit ────────────────────────
        sys.stderr.write("Classifying devices...\n")
        sys.stderr.flush()

        ssdp_by_ip = {}
        for entry in ssdp_data:
            ip = entry.get("ip", "")
            if ip:
                if ip not in ssdp_by_ip:
                    ssdp_by_ip[ip] = []
                ssdp_by_ip[ip].append(entry)

        emit_count = 0

        # Emit devices from ARP table
        for ip, mac in arp_macs.items():
            if ip in seen:
                continue
            seen.add(ip)
            online = ip in ping_results
            ttl_val = ping_results.get(ip, 0)
            ports_raw, banners = port_map.get(ip, ([], {}))
            hw = {"ttl": ttl_val} if ttl_val else {}
            ports_list = []
            for p in ports_raw:
                svc = PORT_SERVICE_MAP.get(p, "")
                banner_str = banners.get(p, "")
                entry = {"port": p, "service": svc or "", "protocol": "tcp"}
                if banner_str:
                    entry["banner"] = banner_str[:200]
                ports_list.append(entry)
            if ports_list:
                hw["source"] = "python+tcp"

            http_info = http_info_map.get(ip)
            resolved_host = resolve_hostname(ip) if online else ""
            vendor_name = lookup_vendor(mac) or ""

            dt, os_name, conf = classify_device(
                vendor_name or mac or "",
                resolved_host,
                ttl_val, [p["port"] for p in ports_list],
                http_info, ssdp_by_ip.get(ip, [])
            )

            if http_info:
                if not hw.get("model") and http_info.get("server"):
                    hw["model"] = http_info["server"]
                if http_info.get("title"):
                    hw["http_title"] = http_info.get("title")[:200]

            src = "python"
            if args.portscan and ports_list:
                src = "python+tcp"
            if http_info:
                src = "python+http"

            emit_device(ip, mac=mac,
                        hostname=resolved_host,
                        vendor=vendor_name,
                        device_type=dt, os=os_name, source=src,
                        confidence=conf, is_online=online,
                        open_ports=ports_list if ports_list else None,
                        hw_info=hw if hw else None)
            emit_count += 1

        # Emit ping-only devices not in ARP
        for ip in ping_results:
            if ip not in seen:
                seen.add(ip)
                ports_raw, _ = port_map.get(ip, ([], {}))
                ports_list = []
                for p in ports_raw:
                    entry = {"port": p, "service": PORT_SERVICE_MAP.get(p, ""), "protocol": "tcp"}
                    ports_list.append(entry)
                http_info = http_info_map.get(ip)
                resolved_host = resolve_hostname(ip)
                dt, os_name, conf = classify_device(
                    "", resolved_host,
                    ping_results[ip], [p["port"] for p in ports_list],
                    http_info, ssdp_by_ip.get(ip, [])
                )
                hw = {"ttl": ping_results[ip]}
                if ports_list:
                    hw["source"] = "python+tcp"
                emit_device(ip, hostname=resolved_host,
                            device_type=dt, os=os_name, source="python+icmp",
                            confidence=conf, is_online=True,
                            open_ports=ports_list if ports_list else None,
                            hw_info=hw)
                emit_count += 1

        total_devices += emit_count
        sys.stderr.write(f"  Subnet done: {emit_count} devices\n")
        sys.stderr.flush()

    duration_ms = int((time.time() - t0) * 1000)
    emit_summary(total_devices, duration_ms)
    sys.stderr.write(f"\n[DeepScan] Complete: {total_devices} devices in {duration_ms}ms\n")
    sys.stderr.flush()


def scan_ports_for_ip(ip, ports, timeout):
    """Scan all ports for one IP, return (open_port_nums, {port: banner_str})."""
    open_ports = []
    banners = {}
    with ThreadPoolExecutor(max_workers=min(50, len(ports))) as ex:
        futures = {}
        for port in ports:
            futures[ex.submit(tcp_connect, ip, port, timeout)] = port
        for future in as_completed(futures):
            port = futures[future]
            try:
                is_open, banner_bytes = future.result(timeout=3)
                if is_open:
                    open_ports.append(port)
                    banner_str = banner_interpret(banner_bytes)
                    if banner_str:
                        banners[port] = banner_str
            except Exception:
                pass
    return open_ports, banners


def resolve_hostname(ip):
    try:
        return socket.gethostbyaddr(ip)[0]
    except Exception:
        return ""


if __name__ == "__main__":
    main()
