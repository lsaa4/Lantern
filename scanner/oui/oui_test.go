package oui

import "testing"

func TestOUILookupAndRandom(t *testing.T) {
	// Locally administered MAC with unknown OUI -> empty vendor & IsRandom true
	if !IsRandom("02:11:22:33:44:55") {
		t.Fatalf("expected IsRandom true for 02:11:22:33:44:55")
	}
	if v := Lookup("02:11:22:33:44:55"); v != "" {
		t.Fatalf("expected empty vendor for unknown LAA MAC, got %q", v)
	}
	// Known LAA OUI (52:54:00 QEMU) must still resolve even though LAA bit is set
	if v := Lookup("52:54:00:12:34:56"); v == "" {
		t.Fatalf("expected known vendor for 52:54:00 QEMU LAA OUI, got empty")
	}
	// Empty / invalid MAC -> empty
	if v := Lookup(""); v != "" {
		t.Fatalf("expected empty for blank MAC, got %q", v)
	}
	// Known Apple OUI should resolve
	if v := Lookup("00:03:93:11:22:33"); v == "" {
		t.Fatalf("expected known vendor for 00:03:93, got empty")
	}
}
