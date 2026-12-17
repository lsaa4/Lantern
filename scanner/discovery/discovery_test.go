package discovery

import (
	"net"
	"testing"
)

func mustCIDR(t *testing.T, cidr string) *net.IPNet {
	t.Helper()
	_, n, err := net.ParseCIDR(cidr)
	if err != nil {
		t.Fatalf("ParseCIDR(%s): %v", cidr, err)
	}
	return n
}

func TestIPsInSubnetEdgeCases(t *testing.T) {
	// /32 at end of IPv4 space must not wrap around and OOM!
	ips := IPsInSubnet(mustCIDR(t, "255.255.255.255/32"))
	if len(ips) != 1 || ips[0].String() != "255.255.255.255" {
		t.Fatalf("expected [255.255.255.255], got %v", ips)
	}

	// /31 point-to-point RFC 3021
	ips31 := IPsInSubnet(mustCIDR(t, "192.168.1.0/31"))
	if len(ips31) != 2 || ips31[0].String() != "192.168.1.0" || ips31[1].String() != "192.168.1.1" {
		t.Fatalf("expected 2 IPs for /31, got %v", ips31)
	}

	// /30 normal
	ips30 := IPsInSubnet(mustCIDR(t, "10.0.0.0/30"))
	if len(ips30) != 2 || ips30[0].String() != "10.0.0.1" || ips30[1].String() != "10.0.0.2" {
		t.Fatalf("expected [10.0.0.1 10.0.0.2], got %v", ips30)
	}

	// /24 normal
	ips24 := IPsInSubnet(mustCIDR(t, "192.168.10.5/24"))
	if len(ips24) != 254 || ips24[0].String() != "192.168.10.1" || ips24[253].String() != "192.168.10.254" {
		t.Fatalf("unexpected /24 result len=%d first=%v last=%v", len(ips24), ips24[0], ips24[len(ips24)-1])
	}

	// Oversized subnet (>4096 hosts) must return nil
	if ips16 := IPsInSubnet(mustCIDR(t, "10.0.0.0/16")); ips16 != nil {
		t.Fatalf("expected nil for /16 subnet, got len=%d", len(ips16))
	}
}

func TestNormalizeMAC(t *testing.T) {
	if got := normalizeMAC("aa-bb-cc-dd-ee-ff"); got != "aa:bb:cc:dd:ee:ff" {
		t.Fatalf("got %q", got)
	}
	if got := normalizeMAC("a:b:c:d:e:f"); got != "0a:0b:0c:0d:0e:0f" {
		t.Fatalf("got %q", got)
	}
}
