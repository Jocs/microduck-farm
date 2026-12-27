// Package guard runs in a separate process. An actuator sink must confirm actual
// braking independently. This build emits requests only, never a hardware success.
package guard

import (
	"context"
	"errors"
	"io"
	"net"
	"os"
	"time"
)

const Manual = 205 * time.Millisecond
const Autonomous = 810 * time.Millisecond

type Request struct {
	Kind      string
	AfterMS   float64
	Reason    string
	Confirmed bool
}
type Sink func(Request)

func Monitor(conn net.Conn, sink Sink) {
	defer conn.Close()
	var manual, auto time.Time
	check := func(why string) {
		now := time.Now()
		if !manual.IsZero() && (why != "timeout" || now.Sub(manual) >= Manual) {
			sink(Request{"zero", float64(now.Sub(manual).Microseconds()) / 1000, why, false})
			manual = time.Time{}
		}
		if !auto.IsZero() && (why != "timeout" || now.Sub(auto) >= Autonomous) {
			sink(Request{"exit", float64(now.Sub(auto).Microseconds()) / 1000, why, false})
			auto = time.Time{}
		}
	}
	defer check("link closed")
	var b [1]byte
	for {
		check("timeout")
		deadline := time.Now().Add(4 * time.Second)
		if !manual.IsZero() {
			deadline = manual.Add(Manual)
		}
		if !auto.IsZero() && auto.Add(Autonomous).Before(deadline) {
			deadline = auto.Add(Autonomous)
		}
		if conn.SetReadDeadline(deadline) != nil {
			return
		}
		if _, err := io.ReadFull(conn, b[:]); err != nil {
			if os.IsTimeout(err) && (!manual.IsZero() || !auto.IsZero()) {
				continue
			}
			return
		}
		check("timeout")
		switch b[0] {
		case 'v':
			manual = time.Now()
		case 'a':
			auto = time.Now()
		case 'x':
			check("stop requested")
		case 'p': // idle process liveness never renews motion authority
		default:
			return
		}
	}
}
func Run(ctx context.Context, path string, sink Sink) error {
	return Serve(ctx, path, func(conn net.Conn) { Monitor(conn, sink) })
}

func Serve(ctx context.Context, path string, handle func(net.Conn)) error {
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	l, err := net.Listen("unix", path)
	if err != nil {
		return err
	}
	defer l.Close()
	if err = os.Chmod(path, 0600); err != nil {
		return err
	}
	go func() { <-ctx.Done(); l.Close() }()
	for {
		conn, err := l.Accept()
		if ctx.Err() != nil && errors.Is(err, net.ErrClosed) {
			return nil
		}
		if err != nil {
			return err
		}
		// One Bridge, one authority, never retain an old stream across reconnects.
		handle(conn)
	}
}
