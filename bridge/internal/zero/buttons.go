package zero

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net"
	"time"
)

// Only V377's virtual controls. Check the actual mapping before every
// skill edge. A changed binding must never trigger a different action.
type mapping struct{ button, slot string }

var mappings = map[string]mapping{
	"ground_pick": {"a", "ground_pick"},
	"roulade":     {"x", "roulade"},
	"kick_left":   {"lb", "kick_left"},
	"kick_right":  {"rb", "kick_right"},
	"sit_toggle":  {"dpad_down", "sitstand"},
}

const BadBinding = "Gamepad model or binding unavailable. Check the original console."

// Only returned before the first frame or named command. A rejected
// binding cannot be confused with an unconfirmed input or release.
var ErrBinding = errors.New(BadBinding)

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
	if !held {
		// V377 reports sit/rise during the sitstand cycle. Only the
		// sit/stand control can start from a seated posture.
		switch f.Policy {
		case "walk", "stand":
		case "sit":
			if op != "sit_toggle" {
				return false
			}
		default:
			return false
		}
	}
	if op == "play_dead" {
		return f.Models[op]
	}
	binding, ok := mappings[op]
	return ok && f.Models[binding.slot]
}

type bindingRoute int

const (
	unavailable bindingRoute = iota
	webpad
	namedSkill
)

// Read-only query. All button frames still pass through the V377 webpad
// arbiter. The daemon socket never receives an input or a controller hello.
func checkBinding(ctx context.Context, socket, op string) bindingRoute {
	m, ok := mappings[op]
	if !ok {
		return unavailable
	}
	ctx, cancel := context.WithTimeout(ctx, 45*time.Millisecond)
	defer cancel()
	conn, err := new(net.Dialer).DialContext(ctx, "unix", socket)
	if err != nil {
		return unavailable
	}
	defer conn.Close()
	expires, _ := ctx.Deadline()
	if conn.SetDeadline(expires) != nil {
		return unavailable
	}
	if _, err = conn.Write([]byte(`{"jsonrpc":"2.0","method":"pad.bindings","params":{},"id":1}` + "\n")); err != nil {
		return unavailable
	}
	b, err := bufio.NewReaderSize(conn, 16384).ReadSlice('\n')
	var reply struct {
		ID     int
		Error  any
		Result struct {
			Bindings []struct {
				Button string
				Skill  *string
				Error  *string
			}
		}
	}
	if err != nil || json.Unmarshal(b, &reply) != nil || reply.ID != 1 || reply.Error != nil {
		return unavailable
	}
	if ctx.Err() != nil {
		return unavailable
	}
	seen := make(map[string]bool)
	for _, item := range reply.Result.Bindings {
		if item.Button == "" || seen[item.Button] || item.Skill == nil {
			return unavailable
		}
		seen[item.Button] = true
		if item.Button == m.button && (*item.Skill != op || item.Error != nil && *item.Error != "") {
			return unavailable
		}
	}
	if seen[m.button] {
		// LB is a physical binding but is not a legal V377 webpad button.
		if op == "kick_left" {
			return namedSkill
		}
		return webpad
	}
	// HD1910's pad_bindings_report enumerates exactly six buttons and
	// omits dpad_down, even when the profile includes it. The webpad
	// also consults this table, so a DY edge would do nothing. Only
	// recognize this exact report, never an error or a partial reply.
	if op == "sit_toggle" && len(seen) == 6 && seen["a"] && seen["b"] && seen["x"] && seen["y"] && seen["lb"] && seen["rb"] {
		return namedSkill
	}
	return unavailable
}
