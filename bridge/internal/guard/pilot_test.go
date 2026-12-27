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
func (p *fakePad) Close() {}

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
