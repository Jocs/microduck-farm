package zero

import (
	"bufio"
	"context"
	"encoding/json"
	"net"
	"time"
)

// Only V377's virtual controls. Check the actual mapping before every
// skill edge. A changed binding must never trigger a different action.
type mapping struct{ button, slot string }

var mappings = map[string]mapping{
	"ground_pick": {"a", "ground_pick"},
	"roulade":     {"x", "roulade"},
	"kick_right":  {"rb", "kick_right"},
	"sit_toggle":  {"dpad_down", "sitstand"},
}

const BadBinding = "Gamepad model or binding unavailable. Check the original console."

func GamepadOnly(op string) bool {
	_, skill := mappings[op]
	return skill || op == "play_dead" || op == "torque_off" || op == "power_hold"
}

func (f *Feedback) AllowsButton(op string, held bool) bool {
	if op == "torque_off" || op == "power_hold" {
		return true
	}
	if f == nil || f.Torque == nil || !*f.Torque || !f.IMUReady || (f.TorqueOffPending != nil && *f.TorqueOffPending) {
		return false
	}
	// A play-dead continuation sends only zero speed until the Walk handoff.
	// Each held X frame requests another roll, so keep checking for pickup
	// even though the roll itself can legitimately report a fall.
	if !held || op != "play_dead" {
		if f.Lifted == nil || *f.Lifted || f.Fallen == nil {
			return false
		}
		if *f.Fallen && !(held && op == "roulade") {
			return false
		}
	}
	if op == "play_dead" {
		return f.Models[op]
	}
	binding, ok := mappings[op]
	return ok && f.Models[binding.slot]
}

// Read-only query. All button frames still pass through the V377 webpad
// arbiter. The daemon socket never receives an input or a controller hello.
func checkBinding(ctx context.Context, socket, op string) bool {
	m, ok := mappings[op]
	if !ok {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Millisecond)
	defer cancel()
	conn, err := new(net.Dialer).DialContext(ctx, "unix", socket)
	if err != nil {
		return false
	}
	defer conn.Close()
	expires, _ := ctx.Deadline()
	if conn.SetDeadline(expires) != nil {
		return false
	}
	if _, err = conn.Write([]byte(`{"jsonrpc":"2.0","method":"pad.bindings","params":{},"id":1}` + "\n")); err != nil {
		return false
	}
	b, err := bufio.NewReaderSize(conn, 16384).ReadSlice('\n')
	var reply struct {
		ID     int
		Error  any
		Result struct {
			Bindings []struct {
				Button, Skill string
				Error         *string
			}
		}
	}
	if err != nil || json.Unmarshal(b, &reply) != nil || reply.ID != 1 || reply.Error != nil {
		return false
	}
	found := false
	for _, item := range reply.Result.Bindings {
		if item.Button != m.button {
			continue
		}
		if found || item.Skill != op || item.Error != nil && *item.Error != "" {
			return false
		}
		found = true
	}
	return found && ctx.Err() == nil
}
