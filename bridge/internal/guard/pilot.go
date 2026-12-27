package guard

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net"
	"sync"
	"time"

	"microduckfarm.dev/bridge/internal/zero"
)

// The monitor is the only process which owns the webpad cookie and sequence.
// A dead, stalled or disconnected Bridge cannot keep a nonzero input alive.
type Pad interface {
	Prepare(context.Context, bool) error
	Input(context.Context, string, float64, float64, float64, float64) error
	Holding() bool
	Release(context.Context) error
	Close()
}

type Order struct {
	Op, Lease                        string
	OriginalDrive, Gamepad, LeftKick bool
	X, Y, Turn, Pitch                float64
	Until                            int64
}

type Reply struct {
	Supply   *zero.SupplyFault `json:",omitempty"`
	Released bool
	Rejected bool
	OK       bool
	Reason   string
	Lease    string
}

type Link struct {
	mu     sync.Mutex
	conn   net.Conn
	in     *bufio.Reader
	broken bool
}

const Lost = "Independent monitor lost. Check the duck on site."
const TimedOut = "Drive input expired. Check the duck before taking control again."

func NewLink(conn net.Conn) *Link {
	return &Link{conn: conn, in: bufio.NewReaderSize(conn, 1024)}
}

// Only one transaction at a time. Never retry or reuse a stream after a
// timeout, so a delayed acceptance cannot be taken for a release receipt.
func (l *Link) Do(o Order) Reply {
	l.mu.Lock()
	defer l.mu.Unlock()
	lost := Reply{Reason: Lost}
	if l.broken {
		return lost
	}
	deadline := time.Now().Add(600 * time.Millisecond)
	if o.Op == "claim" {
		deadline = time.Now().Add(2450 * time.Millisecond)
	}
	if l.conn.SetDeadline(deadline) == nil && json.NewEncoder(l.conn).Encode(o) == nil {
		line, err := l.in.ReadSlice('\n')
		var r Reply
		if err == nil && json.Unmarshal(line, &r) == nil && (r.OK || r.Reason != "") {
			return r
		}
	}
	l.broken = true
	l.conn.Close()
	return lost
}

type pilot struct {
	pad               Pad
	lease             string
	deadline          time.Time
	fault             string
	gamepad, leftKick bool
}

func (g *pilot) release() error {
	if g.pad == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Millisecond)
	defer cancel()
	g.deadline = time.Time{}
	return g.pad.Release(ctx)
}

func (g *pilot) cancel(reason string) Reply {
	if g.release() != nil {
		reason = zero.BadStop
	}
	if g.pad != nil {
		g.pad.Close()
	}
	g.pad = nil
	g.lease = ""
	g.fault = reason
	return Reply{OK: reason == "", Reason: reason}
}

func (g *pilot) run(o Order, newPad func() Pad) Reply {
	now := time.Now()
	if !g.deadline.IsZero() && !now.Before(g.deadline) {
		g.cancel(TimedOut)
	}
	if o.Op == "check" {
		if o.Lease != g.lease {
			if g.lease != "" {
				return g.cancel(TimedOut)
			}
			return Reply{Reason: g.failure()}
		}
		return Reply{OK: true, Lease: g.lease}
	}
	if o.Op == "claim" {
		if o.Lease == "" || g.lease != "" {
			return Reply{Reason: zero.BadInput}
		}
		g.pad = newPad()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := g.pad.Prepare(ctx, o.OriginalDrive); err != nil {
			return g.cancel(err.Error())
		}
		g.gamepad = o.Gamepad && o.OriginalDrive
		g.leftKick = g.gamepad && o.LeftKick
		g.lease = o.Lease
		g.fault = ""
		return Reply{OK: true, Lease: g.lease}
	}
	if g.pad == nil || o.Lease == "" || o.Lease != g.lease {
		return Reply{Reason: g.failure()}
	}
	switch o.Op {
	case "stop":
		return g.cancel("")
	case "neutral":
		if err := g.release(); err != nil {
			return g.cancel(zero.BadStop)
		}
		return Reply{OK: true, Lease: g.lease}
	case "home", "walk", "hold", "drive", "head", "call", "chirp":
	default:
		if !g.gamepad || !zero.GamepadOnly(o.Op) || o.Op == "kick_left" && !g.leftKick {
			return g.cancel(zero.BadInput)
		}
	}
	due := time.UnixMilli(o.Until)
	if !now.Before(due) || due.Sub(now) > time.Second {
		return g.cancel(TimedOut)
	}
	// A slow upstream call cannot postpone a previous frame's watchdog.
	if !g.deadline.IsZero() && g.deadline.Before(due) {
		due = g.deadline
	}
	if cap := now.Add(165 * time.Millisecond); cap.Before(due) {
		due = cap
	}
	ctx, cancel := context.WithDeadline(context.Background(), due)
	defer cancel()
	err := g.pad.Input(ctx, o.Op, o.X, o.Y, o.Turn, o.Pitch)
	if errors.Is(err, zero.ErrBinding) && g.deadline.IsZero() && zero.GamepadOnly(o.Op) {
		// A local preflight refusal sent no input. Keep the existing
		// authorization and idle deadline, without retrying the button.
		return Reply{Rejected: true, Lease: g.lease, Reason: zero.BadBinding}
	}
	if err != nil {
		// A fresh press samples the original console independently. Carry
		// that sample across the process boundary even if release fails.
		r := g.cancel(err.Error())
		if errors.As(err, &r.Supply) {
			r.Released = r.Reason == zero.BadSupply
		}
		return r
	}
	if ctx.Err() != nil || !time.Now().Before(due) {
		return g.cancel(TimedOut)
	}
	held := g.pad.Holding()
	if o.Op == "drive" || o.Op == "head" || o.Op == "call" || o.Op == "power_hold" || o.Op == "roulade" || o.Op == "play_dead" && held {
		g.deadline = now.Add(Manual)
		return Reply{OK: true, Lease: g.lease}
	}
	if err := g.release(); err != nil {
		return g.cancel(zero.BadStop)
	}
	return Reply{OK: true, Lease: g.lease, Released: held || o.Op == "play_dead"}
}

func (g *pilot) failure() string {
	if g.fault != "" {
		return g.fault
	}
	return TimedOut
}

// WatchPilot uses monotonic read deadlines. Idle process health checks and
// control-session pulses never extend a drive frame's manual deadline.
func WatchPilot(conn net.Conn, newPad func() Pad) {
	defer conn.Close()
	in := bufio.NewReaderSize(conn, 1024)
	out := json.NewEncoder(conn)
	var g pilot
	defer g.cancel("link closed")
	for {
		due := g.deadline
		if due.IsZero() {
			due = time.Now().Add(4 * time.Second)
		}
		if conn.SetReadDeadline(due) != nil {
			return
		}
		line, err := in.ReadSlice('\n')
		if err != nil {
			if errors.Is(err, context.DeadlineExceeded) || isTimeout(err) {
				if len(line) == 0 && !g.deadline.IsZero() {
					g.cancel(TimedOut)
					continue
				}
			}
			return
		}
		var o Order
		if json.Unmarshal(line, &o) != nil {
			return
		}
		reply := g.run(o, newPad)
		writeBy := time.Now().Add(75 * time.Millisecond)
		if !g.deadline.IsZero() && g.deadline.Before(writeBy) {
			writeBy = g.deadline
		}
		if conn.SetWriteDeadline(writeBy) != nil || out.Encode(reply) != nil {
			return
		}
	}
}

func isTimeout(err error) bool {
	var ne net.Error
	return errors.As(err, &ne) && ne.Timeout()
}
