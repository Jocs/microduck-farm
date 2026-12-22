package main

import (
	"context"
	"net"
	"path/filepath"
	"testing"
	"time"
)

func TestBootWaitsForMonitorOnce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "g.sock")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	connected := make(chan error, 1)
	go func() {
		c, err := connectMonitor(ctx, path)
		if c != nil {
			c.Close()
		}
		connected <- err
	}()
	time.Sleep(60 * time.Millisecond)
	l, err := net.Listen("unix", path)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	if err := <-connected; err != nil {
		t.Fatal(err)
	}
	cancel()
	if c, err := connectMonitor(ctx, path+".new"); err == nil {
		c.Close()
		t.Fatal("dial while canceled")
	}
}
