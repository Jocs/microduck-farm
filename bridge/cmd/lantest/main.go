// Command lantest is a loopback-only TLS integration fixture. The parent
// supplies a disposable credential on stdin, which is never written to disk.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"microduckfarm.dev/bridge/internal/farm"
	"net"
	"os"
	"regexp"
)

func main() {
	input := bufio.NewReader(os.Stdin)
	secret, err := input.ReadString('\n')
	if err != nil || !regexp.MustCompile("^[a-f0-9]{64}\n$").MatchString(secret) {
		os.Exit(2)
	}
	id, err := farm.Generate()
	if err != nil {
		os.Exit(2)
	}
	other, err := farm.Generate()
	if err != nil {
		os.Exit(2)
	}
	id.Admin = secret[:64]
	state := farm.NewState(id.ID())
	server, err := farm.LAN(id, state, farm.NewGrants(id))
	if err != nil {
		os.Exit(2)
	}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		os.Exit(2)
	}
	go farm.Listen(ctx, listener, server)
	defer server.Close()
	json.NewEncoder(os.Stdout).Encode(farm.Object{"id": id.ID(), "root": id.Root, "other": other.Root, "port": listener.Addr().(*net.TCPAddr).Port})
	io.Copy(io.Discard, input)
}
