#!/usr/bin/env python3
"""
Lantern Network Diagnostics
Usage:
  python network_diag.py --ip 192.168.1.1 [--trace] [--dns] [--ports]
"""

import argparse
import concurrent.futures
import json
import platform
import re
import socket
import subprocess
import sys
import time

IS_WIN = platform.system() == "Windows"

COMMON_DIAG_PORTS = [21, 22, 23, 25, 53, 80, 110, 135, 139, 143, 443, 445, 993, 995, 1723, 3306, 3389, 5432, 5900, 6379, 8080, 8443, 9090, 27017]

def output(data):
    sys.stdout.write(json.dumps(data, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def ping_diag(ip, count=4, timeout=2):
    """Detailed ping diagnostics."""
    results = {"sent": count, "received": 0, "lost": 0, "times": [], "min": 0, "max": 0, "avg": 0, "ttl": 0}
    try:
        if IS_WIN:
            cmd = ["ping", "-n", str(count), "-w", str(timeout * 1000), ip]
        else:
            cmd = ["ping", "-c", str(count), "-W", str(timeout), ip]
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout * count + 5)
        if result.returncode != 0:
            results["lost"] = count
            return results

        # Parse RTTs
        if IS_WIN:
            times = re.findall(r"time[=< ](\d+)ms", result.stdout, re.IGNORECASE)
        else:
            times = re.findall(r"time=(\d+\.?\d*) ms", result.stdout)

        results["times"] = [float(t) for t in times]
        results["received"] = len(results["times"])
        results["lost"] = count - results["received"]

        if results["times"]:
            results["min"] = round(min(results["times"]), 1)
            results["max"] = round(max(results["times"]), 1)
            results["avg"] = round(sum(results["times"]) / len(results["times"]), 1)

        # Parse TTL
        m = re.search(r"TTL[= ](\d+)", result.stdout, re.IGNORECASE)
        if m:
            results["ttl"] = int(m.group(1))

        # Parse hostname from ping
        m = re.search(r"Pinging (\S+) \[", result.stdout)
        if m:
            results["resolved_name"] = m.group(1)

    except Exception as e:
        results["error"] = str(e)
        results["lost"] = count

    return results


def traceroute_diag(ip, max_hops=30, timeout=3):
    """Traceroute diagnostics."""
    hops = []
    try:
        if IS_WIN:
            cmd = ["tracert", "-d", "-h", str(max_hops), "-w", str(timeout * 1000), ip]
        else:
            cmd = ["traceroute", "-n", "-m", str(max_hops), "-w", str(timeout), ip]
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=max_hops * timeout + 10)

        for line in result.stdout.splitlines():
            line = line.strip()
            if not line or "tracert" in line.lower() or "traceroute" in line.lower():
                continue

            # Windows format: "  1    <1 ms    <1 ms    <1 ms  192.168.1.1"
            m = re.search(r"^\s*(\d+)\s+.*?(\d+\.\d+\.\d+\.\d+)", line)
            if m:
                hop = int(m.group(1))
                hop_ip = m.group(2)
                # Extract RTTs
                rtts = re.findall(r"(\d+)\s*ms", line)
                rtts_float = [float(r) for r in rtts[:3]] if rtts else []
                hop_data = {"hop": hop, "ip": hop_ip}
                if rtts_float:
                    hop_data["rtt_ms"] = [round(r, 1) for r in rtts_float]
                    hop_data["avg_ms"] = round(sum(rtts_float) / len(rtts_float), 1)
                hops.append(hop_data)
                continue

            # Linux format: " 1  192.168.1.1  0.123 ms  0.234 ms  0.345 ms"
            m = re.search(r"^\s*(\d+)\s+(\d+\.\d+\.\d+\.\d+|\*)\s+(.+)?", line)
            if m:
                hop = int(m.group(1))
                hop_ip = m.group(2)
                if hop_ip == "*":
                    hops.append({"hop": hop, "ip": "*", "timeout": True})
                else:
                    rtts = re.findall(r"(\d+\.?\d*)\s*ms", line)
                    rtts_float = [float(r) for r in rtts]
                    hop_data = {"hop": hop, "ip": hop_ip}
                    if rtts_float:
                        hop_data["rtt_ms"] = [round(r, 1) for r in rtts_float]
                        hop_data["avg_ms"] = round(sum(rtts_float) / len(rtts_float), 1)
                    hops.append(hop_data)

    except Exception as e:
        hops.append({"error": str(e)})

    return hops


def dns_diag(ip):
    """DNS/reverse DNS diagnostics."""
    result = {"hostname": "", "ptr": "", "aliases": []}
    try:
        # Forward lookup (if hostname provided)
        try:
            socket.inet_aton(ip)
            is_ip = True
        except Exception:
            is_ip = False

        if is_ip:
            try:
                hostname, aliases, _ = socket.gethostbyaddr(ip)
                result["hostname"] = hostname
                result["aliases"] = list(aliases)
            except Exception:
                pass

            # PTR via nslookup
            try:
                r = subprocess.run(["nslookup", ip], capture_output=True, text=True, timeout=5)
                m = re.search(r"Name:\s*(\S+)", r.stdout)
                if m and not result["hostname"]:
                    result["hostname"] = m.group(1)
                m = re.search(r"(.*)\s+name = (.+)", r.stdout)
                if m:
                    result["ptr"] = m.group(2).strip().rstrip(".")
            except Exception:
                pass
        else:
            # Hostname provided, resolve IP
            try:
                addrs = socket.getaddrinfo(ip, None)
                ips = list(set(a[4][0] for a in addrs))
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

    open_ports = []

    def check_port(port):
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.settimeout(timeout)
            if sock.connect_ex((ip, port)) == 0:
                sock.close()
                return port
            sock.close()
        except Exception:
            pass
        return None

    with concurrent.futures.ThreadPoolExecutor(max_workers=50) as executor:
        results = executor.map(check_port, ports)

    open_ports = [p for p in results if p is not None]
    return sorted(open_ports)


def whois_diag(ip):
    """Simple WHOIS lookup (public IPs only)."""
    info = {}
    try:
        # Check if private IP
        parts = ip.split(".")
        if len(parts) == 4:
            octets = [int(p) for p in parts]
            if octets[0] == 10:
                info["network"] = "Private (Class A: 10.0.0.0/8)"
            elif octets[0] == 172 and 16 <= octets[1] <= 31:
                info["network"] = "Private (Class B: 172.16.0.0/12)"
            elif octets[0] == 192 and octets[1] == 168:
                info["network"] = "Private (Class C: 192.168.0.0/16)"
            elif octets[0] == 127:
                info["network"] = "Loopback"
            else:
                info["network"] = "Public IP"

        # Try WHOIS via socket
        if info.get("network") == "Public IP":
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.settimeout(5)
            sock.connect(("whois.iana.org", 43))
            sock.send((ip + "\r\n").encode())
            data = b""
            while True:
                chunk = sock.recv(4096)
                if not chunk:
                    break
                data += chunk
            sock.close()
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
    parser.add_argument("--ip", required=True, help="Target IP address")
    parser.add_argument("--trace", action="store_true", help="Run traceroute")
    parser.add_argument("--dns", action="store_true", help="Run DNS diagnostics")
    parser.add_argument("--ports", action="store_true", help="Quick port scan")
    parser.add_argument("--ping-count", type=int, default=4, help="Ping count")
    parser.add_argument("--timeout", type=int, default=2, help="Ping timeout in seconds")

    args = parser.parse_args()

    result = {"ip": args.ip, "timestamp": time.time()}

    # Ping
    result["ping"] = ping_diag(args.ip, args.ping_count, args.timeout)

    # Traceroute
    if args.trace:
        result["traceroute"] = traceroute_diag(args.ip, max_hops=30, timeout=args.timeout)

    # DNS
    if args.dns:
        result["dns"] = dns_diag(args.ip)

    # Port scan
    if args.ports:
        result["open_ports"] = port_scan_diag(args.ip, timeout=max(0.3, args.timeout / 4))

    # WHOIS (public IPs only)
    result["whois"] = whois_diag(args.ip)

    output(result)


if __name__ == "__main__":
    main()
