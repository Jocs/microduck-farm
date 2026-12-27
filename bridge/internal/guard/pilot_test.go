package guard

import (
	"context"
	"errors"
	"net"
	"sync/atomic"
	"testing"
	"time"

	"microduckfarm.dev/bridge/internal/zero"
)

type fakePad struct {
	active       atomic.Bool
	slow, refuse bool
	released     chan time.Time
}

func (p *fakePad) Prepare(context.Context, bool) error { return nil }
func (p *fakePad) Input(ctx context.Context, _ string, _, _, _, _ float64) error {
	p.active.Store(true)
	if p.slow {
		<-ctx.Done()
		return errors.New(zero.BadReply)
	}
	return nil
}
func (p *fakePad) Release(context.Context) error {
	if p.active.Swap(false) {
		p.released <- time.Now()
	}
	if p.refuse {
		return errors.New(zero.BadStop)
	}
	return nil
}
func (p *fakePad) Close()        {}
func (p *fakePad) Holding() bool { return p.active.Load() }

func TestPilotLifecycle(t *testing.T) {
	for _, scenario := range []string{"missed frames", "link closed", "stalled upstream", "end", "neutral", "no receipt", "old frame", "other lease"} {
		t.Run(scenario, func(t *testing.T) {
			a, b := net.Pipe()
			defer b.Close()
			stub := &fakePad{released: make(chan time.Time, 2), slow: scenario == "stalled upstream", refuse: scenario == "no receipt"}
			go WatchPilot(a, func() Pad { return stub })
			client := NewLink(b)
			invoke := func(op string) Reply {
				return client.Do(Order{Op: op, Lease: "new", Until: time.Now().Add(230 * time.Millisecond).UnixMilli(), Y: 1})
			}
			if r := invoke("claim"); !r.OK || stub.active.Load() {
				t.Fatal("claim", r)
			}
			if scenario == "old frame" {
				if r := client.Do(Order{Op: "drive", Y: 1, Lease: "new", Until: time.Now().Add(-time.Millisecond).UnixMilli()}); r.OK || stub.active.Load() {
					t.Fatal("old drive", r)
				}
				return
			}
			start := time.Now()
			if r := invoke("drive"); r.OK == stub.slow {
				t.Fatal("drive", r)
			}
			switch scenario {
			case "missed frames":
				for i := 0; i < 3; i++ {
					time.Sleep(35 * time.Millisecond)
					if !invoke("check").OK {
						t.Fatal("lost too early")
					}
				}
			case "link closed":
				b.Close()
			case "other lease":
				if client.Do(Order{Op: "stop", Lease: "old"}).OK || !stub.active.Load() {
					t.Fatal("mismatched lease")
				}
				if !invoke("stop").OK {
					t.Fatal("stop")
				}
			case "neutral":
				if !invoke("neutral").OK || !invoke("check").OK {
					t.Fatal("neutral revoked session")
				}
			case "end":
				if !invoke("stop").OK {
					t.Fatal("stop")
				}
			case "no receipt":
				if r := invoke("stop"); r.OK || r.Reason != zero.BadStop {
					t.Fatal("false release", r)
				}
			}
			select {
			case released := <-stub.released:
				elapsed := released.Sub(start)
				if elapsed >= 300*time.Millisecond || scenario == "missed frames" && elapsed < Manual {
					t.Fatal("manual release", elapsed)
				}
				t.Log("simulated input released after", elapsed)
			case <-time.After(time.Second):
				t.Fatal("no scoped release")
			}
			if scenario != "neutral" && scenario != "link closed" {
				if invoke("drive").OK {
					t.Fatal("expired lease resumed")
				}
			}
		})
	}
}

type refusedPad struct {
	fakePad
	fault error
}

func (p *refusedPad) Input(context.Context, string, float64, float64, float64, float64) error {
	return p.fault
}

func TestPreflightVersusUncertainReply(t *testing.T) {
	var g pilot
	stub := &refusedPad{fault: zero.ErrBinding}
	run := func(op string, lb bool) Reply {
		return g.run(Order{Lease: "scope", Op: op, Gamepad: true, OriginalDrive: true, LeftKick: lb, Until: time.Now().Add(300 * time.Millisecond).UnixMilli()}, func() Pad { return stub })
	}
	if !run("claim", false).OK {
		t.Fatal("claim")
	}
	if r := run("kick_left", true); r.OK || r.Rejected || g.lease != "" {
		t.Fatal("legacy gamepad accepted LB", r)
	}
	if !run("claim", true).OK {
		t.Fatal("new claim")
	}
	for _, op := range []string{"sit_toggle", "kick_left"} {
		if r := run(op, true); r.OK || !r.Rejected || r.Lease != "scope" || r.Reason != zero.BadBinding || !run("check", true).OK {
			t.Fatal(op, r)
		}
	}
	// A matching string from anywhere else is not proof nothing was sent.
	stub.fault = errors.New(zero.BadBinding)
	if r := run("sit_toggle", true); r.OK || r.Rejected || g.lease != "" {
		t.Fatal("uncertain reply kept lease", r)
	}
}

func TestSupplySampleSurvivesMonitorLink(t *testing.T) {
	for _, fail := range []bool{false, true} {
		a, b := net.Pipe()
		stub := &refusedPad{fakePad: fakePad{refuse: fail}, fault: zero.Snapshot{Volts: new(8.51)}.SupplyFault()}
		go WatchPilot(a, func() Pad { return stub })
		client := NewLink(b)
		if !client.Do(Order{Op: "claim", Lease: "test"}).OK {
			t.Fatal("claim")
		}
		r := client.Do(Order{Op: "drive", Lease: "test", Y: 1, Until: time.Now().Add(220 * time.Millisecond).UnixMilli()})
		b.Close()
		if r.OK || r.Released == fail || r.Supply == nil || r.Supply.Volts == nil ||
			*r.Supply.Volts != 8.51 || r.Supply.Hottest != nil || len(r.Supply.Causes) != 2 ||
			(r.Reason == zero.BadStop) != fail || (r.Reason == zero.BadSupply) == fail {
			t.Fatalf("unexpected protection result: %+v", r)
		}
	}
}

type finitePad struct {
	fakePad
	done bool
}

func (p *finitePad) Holding() bool { return !p.done && p.fakePad.Holding() }

func TestFiniteHoldEndsWithScopedRelease(t *testing.T) {
	for _, fail := range []bool{false, true} {
		var g pilot
		stub := &finitePad{fakePad: fakePad{released: make(chan time.Time, 2), refuse: fail}}
		run := func(op string) Reply {
			return g.run(Order{Lease: "scope", Op: op, Gamepad: true, OriginalDrive: true, Until: time.Now().Add(300 * time.Millisecond).UnixMilli()}, func() Pad { return stub })
		}
		if !run("claim").OK || !run("play_dead").OK || g.deadline.IsZero() {
			t.Fatal("missing initial deadline")
		}
		stub.done = true
		r := run("play_dead")
		if !g.deadline.IsZero() || stub.active.Load() {
			t.Fatal("watchdog extended a completed hold")
		}
		if fail {
			if r.OK || g.lease != "" || r.Reason != zero.BadStop {
				t.Fatal("missing release receipt", r)
			}
		} else if !r.OK || !r.Released || g.lease != "scope" {
			t.Fatal("did not release confirmed hold", r)
		}
	}
}
