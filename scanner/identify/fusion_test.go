package identify

import "testing"

func TestFuseSignals(t *testing.T) {
	// Apple iPhone should be classified as phone + iOS (not desktop/macOS)
	dt, osName, _, _ := Fuse(Signal{
		MACVendor: "Apple",
		Hostname:  "Zhang-iPhone",
	})
	if dt != "phone" || osName != "iOS" {
		t.Fatalf("expected phone/iOS, got %s/%s", dt, osName)
	}

	// OpenWrt SNMP should be router + Embedded (not generic Linux)
	dt, osName, _, _ = Fuse(Signal{
		SNMPDescr: "Linux OpenWrt 5.15.134 #0 SMP",
	})
	if dt != "router" || osName != "Embedded" {
		t.Fatalf("expected router/Embedded for OpenWrt, got %s/%s", dt, osName)
	}

	// HTTPType router signal
	dt, _, _, _ = Fuse(Signal{
		HTTPType: "router",
	})
	if dt != "router" {
		t.Fatalf("expected router from HTTPType, got %s", dt)
	}

	// Synology SNMP should be nas + Linux
	dt, osName, _, _ = Fuse(Signal{
		SNMPDescr: "Linux DiskStation Synology 4.4.302+",
	})
	if dt != "nas" || osName != "Linux" {
		t.Fatalf("expected nas/Linux for Synology, got %s/%s", dt, osName)
	}

	// 8-char truncated OUI vendor (Microsof -> Windows desktop)
	dt, osName, _, _ = Fuse(Signal{
		MACVendor: "Microsof",
	})
	if dt != "desktop" || osName != "Windows" {
		t.Fatalf("expected desktop/Windows for Microsof, got %s/%s", dt, osName)
	}
}
