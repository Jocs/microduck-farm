// Test-only TURN endpoint. It never listens on a LAN or public interface.
package main

import (
	"fmt"
	"github.com/pion/turn/v5"
	"net"
	"os"
	"os/signal"
	"syscall"
)

func main() {
	pw := os.Getenv("LOCAL_RELAY_SECRET")
	if len(pw) < 32 {
		os.Exit(2)
	}
	socket, err := net.ListenPacket("udp4", "127.0.0.1:0")
	if err != nil {
		panic(err)
	}
	realm := "farm.test"
	key := turn.GenerateAuthKey("test", realm, pw)
	s, err := turn.NewServer(turn.ServerConfig{Realm: realm, AuthHandler: func(r *turn.RequestAttributes) (string, []byte, bool) {
		return "test", key, r.Username == "test" && r.Realm == realm
	},
		PacketConnConfigs: []turn.PacketConnConfig{{PacketConn: socket, RelayAddressGenerator: &turn.RelayAddressGeneratorStatic{RelayAddress: net.IPv4(127, 0, 0, 1), Address: "127.0.0.1"}}}})
	if err != nil {
		panic(err)
	}
	fmt.Println(socket.LocalAddr().String())
	ch := make(chan os.Signal, 1)
	signal.Notify(ch, os.Interrupt, syscall.SIGTERM)
	<-ch
	_ = s.Close()
}
