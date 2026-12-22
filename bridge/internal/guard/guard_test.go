package guard

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// Both helper roles execute in different OS processes. The test process never
// supplies a heartbeat and never calls the timeout code itself.
func TestRole(t *testing.T) {
	path := os.Getenv("FARM_TEST_SOCKET")
	switch os.Getenv("FARM_TEST_ROLE") {
	case "guard":
		if err := Run(t.Context(), path, func(r Request) { json.NewEncoder(os.Stdout).Encode(r) }); err != nil {
			os.Exit(2)
		}
	case "bridge":
		conn, err := net.Dial("unix", path)
		if err != nil {
			os.Exit(2)
		}
		defer conn.Close()
		if _, err = conn.Write([]byte("va")); err != nil {
			os.Exit(2)
		}
		fmt.Println("armed")
		for {
			time.Sleep(100 * time.Millisecond)
			if _, err = conn.Write([]byte{'p'}); err != nil {
				return
			}
		}
	}
}
func TestSurvivesKills(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "farm-guard-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "monitor")
	start := func(role string) (*exec.Cmd, *bufio.Scanner) {
		c := exec.CommandContext(t.Context(), os.Args[0], "-test.run=^TestRole$")
		c.Env = append(os.Environ(), "FARM_TEST_SOCKET="+path, "FARM_TEST_ROLE="+role)
		pipe, e := c.StdoutPipe()
		if e != nil {
			t.Fatal(e)
		}
		if e = c.Start(); e != nil {
			t.Fatal(e)
		}
		return c, bufio.NewScanner(pipe)
	}
	watchdog, events := start("guard")
	defer func() { watchdog.Process.Kill(); watchdog.Wait() }()
	for i := 0; i < 300; i++ {
		if _, e := os.Stat(path); e == nil {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	for _, what := range []string{"bridge-kill", "heartbeat-loss"} {
		for i := 1; i <= 20; i++ {
			c, s := start("bridge")
			if !s.Scan() || s.Text() != "armed" {
				t.Fatal("no motion lease")
			}
			if what == "bridge-kill" {
				time.Sleep(18 * time.Millisecond)
				if err := c.Process.Kill(); err != nil {
					t.Fatal(err)
				}
			}
			for _, kind := range []string{"zero", "exit"} {
				var r Request
				if !events.Scan() || json.Unmarshal(events.Bytes(), &r) != nil {
					t.Fatal("missing independent guard report")
				}
				t.Logf("%s #%02d %s %.3f ms (%s)", what, i, r.Kind, r.AfterMS, r.Reason)
				if r.Kind != kind || r.Confirmed || r.AfterMS > map[string]float64{"zero": 300, "exit": 1000}[kind] {
					t.Fatal("deadline or semantic failure")
				}
				if what == "heartbeat-loss" && (r.Reason != "timeout" || r.AfterMS < map[string]float64{"zero": 205, "exit": 810}[kind]) {
					t.Fatal("heartbeat timeout mismatch")
				}
			}
			if what != "bridge-kill" {
				c.Process.Kill()
			}
			c.Wait()
		}
	}
}
