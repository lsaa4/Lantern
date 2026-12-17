//go:build windows

package discovery

import (
	"encoding/binary"
	"fmt"
	"net"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	iphlpapi    = windows.NewLazySystemDLL("iphlpapi.dll")
	procSendARP = iphlpapi.NewProc("SendARP")
)

func sendARP(ip net.IP) (string, error) {
	ip4 := ip.To4()
	if ip4 == nil {
		return "", fmt.Errorf("not IPv4")
	}
	// Win32 SendARP expects IPAddr (ULONG) in network byte order (in_addr layout);
	// on little-endian Windows, reading the 4 bytes via LittleEndian produces the exact memory layout.
	destIP := binary.LittleEndian.Uint32(ip4)

	var macAddr [6]byte
	macLen := uint32(6)

	ret, _, _ := procSendARP.Call(
		uintptr(destIP),
		0,
		uintptr(unsafe.Pointer(&macAddr[0])),
		uintptr(unsafe.Pointer(&macLen)),
	)

	if ret != 0 {
		return "", syscall.Errno(ret)
	}

	return fmt.Sprintf("%02X:%02X:%02X:%02X:%02X:%02X",
		macAddr[0], macAddr[1], macAddr[2],
		macAddr[3], macAddr[4], macAddr[5]), nil
}
