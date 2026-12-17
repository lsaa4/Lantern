#!/usr/bin/env python3
"""
Lantern Network Diagnostics
Usage:
  python network_diag.py --ip 192.168.1.1 [--trace] [--dns] [--ports]
"""

import argparse
import concurrent.futures
import ipaddress
import json
import platform
import re
import socket
import subprocess
import sys
import time

IS_WIN = platform.system() == "Windows"

COMMON_DIAG_PORTS = [21, 22, 23, 25, 53, 80, 110, 135, 139, 143, 443, 445, 993, 995, 1723, 3306, 3389, 5432, 5900, 6379, 8080, 8443, 9090, 27017]
HOSTNAME_RE = re.compile(r"^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$")


def output(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def validate_target(target: str) -> str:
    t = (target or "").strip()
    if not t or t.startswith("-") or len(t) > 253:
        raise ValueError("Invalid target IP/hostname")
    try:
        ipaddress.ip_address(t)
        return t
    except ValueError:
        if HOSTNAME_RE.match(t):
            return t
        raise ValueError("Invalid target IP/hostname")


def parse_ping_output(stdout: str, count: int):
    results = {"sent": count, "received": 0, "lost": 0, "times": [], "min": 0, "max": 0, "avg": 0, "ttl": 0}
    # Matches English (time=1ms, time<1ms, time=0.45 ms) and Chinese Windows (时间=1ms, 时间<1ms, 时间=1毫秒)
    times = re.findall(r"(?:time|时间)\s*[=<]\s*(\d+(?:\.\d+)?)\s*(?:ms|毫秒)", stdout, re.IGNORECASE)
    results["times"] = [float(t) for t in times]
    results["received"] = len(results["times"])
    results["lost"] = max(0, count - results["received"])

    if results["times"]:
        results["min"] = round(min(results["times"]), 1)
        results["max"] = round(max(results["times"]), 1)
        results["avg"] = round(sum(results["times"]) / len(results["times"]), 1)

    m = re.search(r"TTL\s*[=:]\s*(\d+)", stdout, re.IGNORECASE)
    if m:
        results["ttl"] = int(m.group(1))

    m = re.search(r"(?:Pinging|正在\s*Ping)\s+(\S+)\s+\[", stdout, re.IGNORECASE)
    if m:
        results["resolved_name"] = m.group(1)

    return results


def ping_diag(ip, count=4, timeout=2):
    """Detailed ping diagnostics."""
    results = {"sent": count, "received": 0, "lost": 0, "times": [], "min": 0, "max": 0, "avg": 0, "ttl": 0}
    try:
        if IS_WIN:
            cmd = ["ping", "-n", str(count), "-w", str(max(200, int(timeout * 1000))), ip]
        else:
            cmd = ["ping", "-c", str(count), "-W", str(max(1, int(timeout))), ip]
        result = subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=timeout * count + 5)
        parsed = parse_ping_output(result.stdout, count)
        if result.returncode != 0 and parsed["received"] == 0:
            parsed["lost"] = count
        return parsed
    except Exception as e:
        results["error"] = str(e)
        results["lost"] = count
        return results


def parse_traceroute_output(stdout: str):
    hops = []
    for line in stdout.splitlines():
        line = line.strip()
        if not line or "tracert" in line.lower() or "traceroute" in line.lower():
            continue

        # Timeout hop (Linux/Windows): " 2  *  *  *"
        m_star = re.match(r"^(\d+)\s+(?:\*\s*){1,3}(?:Request timed out\.|请求超时。)?$", line)
        if m_star:
            hops.append({"hop": int(m_star.group(1)), "ip": "*", "timeout": True})
            continue

        # Matches both Windows ("1 <1 ms <1 ms <1 ms 192.168.1.1" / "毫秒") and Linux ("1 192.168.1.1 0.123 ms ...")
        m = re.match(r"^(\d+)\s+.*?(\d+\.\d+\.\d+\.\d+)", line)
        if m:
            hop = int(m.group(1))
            hop_ip = m.group(2)
            rtts = re.findall(r"(?:<\s*)?(\d+(?:\.\d+)?)\s*(?:ms|毫秒)", line, re.IGNORECASE)
            rtts_float = [float(r) for r in rtts[:3]] if rtts else []
            hop_data = {"hop": hop, "ip": hop_ip}
            if rtts_float:
                hop_data["rtt_ms"] = [round(r, 1) for r in rtts_float]
                hop_data["avg_ms"] = round(sum(rtts_float) / len(rtts_float), 1)
            hops.append(hop_data)
    return hops


def traceroute_diag(ip, max_hops=30, timeout=3):
    """Traceroute diagnostics."""
    try:
        if IS_WIN:
            cmd = ["tracert", "-d", "-h", str(max_hops), "-w", str(max(500, int(timeout * 1000))), ip]
        else:
            cmd = ["traceroute", "-n", "-m", str(max_hops), "-w", str(max(1, int(timeout))), ip]
        result = subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=max_hops * timeout + 10)
        return parse_traceroute_output(result.stdout)
    except Exception as e:
        return [{"error": str(e)}]


def dns_diag(ip):
    """DNS/reverse DNS diagnostics."""
    result = {"hostname": "", "ptr": "", "aliases": []}
    try:
        try:
            ipaddress.ip_address(ip)
            is_ip = True
        except ValueError:
            is_ip = False

        if is_ip:
            try:
                hostname, aliases, _ = socket.gethostbyaddr(ip)
                result["hostname"] = hostname
                result["aliases"] = list(aliases)
            except Exception:
                pass

            try:
                r = subprocess.run(["nslookup", ip], capture_output=True, text=True, errors="replace", timeout=5)
                m = re.search(r"(?:Name|名称):\s*(\S+)", r.stdout)
                if m and not result["hostname"]:
                    result["hostname"] = m.group(1)
                m = re.search(r"(.*)\s+name\s*=\s*(.+)", r.stdout, re.IGNORECASE)
                if m:
                    result["ptr"] = m.group(2).strip().rstrip(".")
            except Exception:
                pass
        else:
            try:
                addrs = socket.getaddrinfo(ip, None)
                ips = sorted(set(a[4][0] for a in addrs))
                result["ips"] = ips
            except Exception:
                pass
    except Exception:
        pass
    return result


def port_scan_diag(ip, ports=None, timeout=0.5):
    """Quick port scan for diagnostics."""
    if ports is None:
        ports = COMMON_DIAG_PORTS

    def check_port(port):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                sock.settimeout(timeout)
                if sock.connect_ex((ip, port)) == 0:
                    return port
        except Exception:
            pass
        return None

    with concurrent.futures.ThreadPoolExecutor(max_workers=50) as executor:
        results = executor.map(check_port, ports)

    return sorted(p for p in results if p is not None)


def whois_diag(ip):
    """Simple WHOIS lookup (public IPs only)."""
    info = {}
    try:
        ip_obj = ipaddress.ip_address(ip)
        if ip_obj.is_loopback:
            info["network"] = "Loopback"
        elif ip_obj.is_link_local:
            info["network"] = "Link-Local"
        elif ip_obj.is_multicast:
            info["network"] = "Multicast"
        elif ip_obj.is_private:
            info["network"] = "Private"
        elif not ip_obj.is_global:
            info["network"] = "Reserved"
        else:
            info["network"] = "Public IP"

        if info.get("network") == "Public IP":
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
                sock.settimeout(5)
                sock.connect(("whois.iana.org", 43))
                sock.sendall((ip + "\r\n").encode())
                data = b""
                while len(data) < 65536:
                    chunk = sock.recv(4096)
                    if not chunk:
                        break
                    data += chunk
            text = data.decode("utf-8", errors="replace")
            for line in text.splitlines():
                if ":" in line:
                    k, v = line.split(":", 1)
                    k = k.lower().strip()
                    v = v.strip()
                    if k in ("organisation", "org-name", "netname", "descr", "country"):
                        info[k] = v
    except Exception:
        pass
    return info


def main():
    parser = argparse.ArgumentParser(description="Lantern Network Diagnostics")
    parser.add_argument("--ip", required=True, help="Target IP address or hostname")
    parser.add_argument("--trace", action="store_true", help="Run traceroute")
    parser.add_argument("--dns", action="store_true", help="Run DNS diagnostics")
    parser.add_argument("--ports", action="store_true", help="Quick port scan")
    parser.add_argument("--ping-count", type=int, default=4, help="Ping count")
    parser.add_argument("--timeout", type=int, default=2, help="Ping timeout in seconds")

    args = parser.parse_args()
    try:
        target = validate_target(args.ip)
    except ValueError as e:
        output({"error": str(e)})
        sys.exit(1)

    result = {"ip": target, "timestamp": time.time()}
    result["ping"] = ping_diag(target, max(1, min(args.ping_count, 20)), max(1, min(args.timeout, 10)))

    if args.trace:
        result["traceroute"] = traceroute_diag(target, max_hops=30, timeout=max(1, min(args.timeout, 10)))

    if args.dns:
        result["dns"] = dns_diag(target)

    if args.ports:
        result["open_ports"] = port_scan_diag(target, timeout=max(0.3, args.timeout / 4))

    result["whois"] = whois_diag(target)
    output(result)


if __name__ == "__main__":
    main()
