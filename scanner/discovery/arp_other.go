//go:build !windows

package discovery

import (
	"fmt"
	"net"
)

func sendARP(ip net.IP) (string, error) {
	return "", fmt.Errorf("SendARP not supported on this platform")
}
