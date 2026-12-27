// Command lantest is a loopback-only TLS integration fixture. The parent
// supplies a disposable credential on stdin, which is never written to disk.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"microduckfarm.dev/bridge/internal/farm"
	"microduckfarm.dev/bridge/internal/guard"
	"microduckfarm.dev/bridge/internal/zero"
	"net"
	"os"
	"regexp"
)

// No connection to the device API is possible from this fixture.
type virtualMonitor struct{}

func (virtualMonitor) Do(o guard.Order) guard.Reply {
	return guard.Reply{OK: true, Lease: o.Lease}
}

func main() {
	input := bufio.NewReader(os.Stdin)
	secret, err := input.ReadString('\n')
	if err != nil || !regexp.MustCompile("^[a-f0-9]{64}(:[a-f0-9]{64})?\n$").MatchString(secret) {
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
	if len(secret) == 130 {
		public := secret[65:129]
		state.ConfigurePilot(virtualMonitor{}, farm.Hash(id.Admin), public)
		yes, no, count, age, temp, volt := true, false, 15, 12., 26., 7.3
		state.Update(zero.Snapshot{Version: "1.0.377", Firmware: zero.PilotFirmware, Online: true, Mode: "motion", Phase: "control", Fresh: true, Age: &age, Current: &count, Total: &count, Hottest: &temp, Volts: &volt, IMU: &yes, Input: "drive", Controlled: &no, Pad: &no,
			Motion: &zero.MotionReport{Active: "none", Input: "drive", Homed: &yes, Policy: &yes, Gamepad: &no, Controlled: &no, SourceAgeMS: age}})
	} else {
		state.ConfigurePilot(virtualMonitor{}, farm.Hash(id.Admin), "")
	}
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
