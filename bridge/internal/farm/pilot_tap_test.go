package farm

import (
	"crypto/ed25519"
	"encoding/hex"
	"encoding/json"
	"slices"
	"testing"
	"time"

	"microduckfarm.dev/bridge/internal/guard"
	"microduckfarm.dev/bridge/internal/zero"
)

func newTapHarness(t *testing.T) *padHarness {
	t.Helper()
	h := newHarness(t)
	h.Update(sampleForPad(true, true))
	raw, _ := h.raw("mac", "claim", Object{"confirm": true, "value": "gamepad-v377"})
	proof := hex.EncodeToString(ed25519.Sign(h.signer, append([]byte(GamepadApprovalDomain), raw...)))
	if r := h.intent("mac", "admin", raw, proof)["receipt"].(Object); r["stage"] != "executed" {
		t.Fatal(r)
	}
	yes, no := true, false
	h.feedback = &zero.Feedback{At: time.Now(), IMUReady: true, Policy: "walk", Torque: &yes, Fallen: &no, Lifted: &no,
		Models: map[string]bool{"sitstand": true, "ground_pick": true, "kick_right": true}}
	return h
}

func TestPilotTapOverlappingSample(t *testing.T) {
	for _, op := range []string{"sit_toggle", "ground_pick", "kick_right", "Chirp"} {
		t.Run(op, func(t *testing.T) {
			h := newTapHarness(t)
			data := Object{"value": op}
			if op != "Chirp" {
				data["confirm"] = true
			}
			// Polling can observe the press, then wait for the action's
			// transaction to finish before UpdateAt acquires the state lock.
			started := time.Now()
			h.send("action", data, "accepted")
			busy := sampleForPad(true, true)
			active := true
			busy.Controlled, busy.Motion.Controlled = &active, &active
			h.UpdateAt(busy, started)
			if !h.Driving() || len(h.orders) != 2 || h.pilot.input != "" || h.pilotBlock() != "" {
				t.Fatal("confirmed tap misread as external control", h.pilot.notice, h.orders)
			}
			h.send("pulse", Object{}, "accepted")

			// Even immediately after a tap, a new sample showing control
			// belongs to someone else.
			h.Update(busy)
			if h.Driving() || h.pilot.released || h.pilot.notice != zero.BadInput || h.orders[len(h.orders)-1].Op != "stop" {
				t.Fatal("new external input ignored", h.pilot.notice, h.orders)
			}
		})
	}
}

func TestPilotTapReleaseUnconfirmed(t *testing.T) {
	h := newTapHarness(t)
	h.refuse = "sit_toggle"
	h.send("action", Object{"value": "sit_toggle", "confirm": true}, "unknown")
	h.Update(sampleForPad(true, true))
	if h.Driving() || h.pilot.released || h.pilot.notice != zero.BadStop {
		t.Fatal("tap release uncertainty lost")
	}
}

func TestModelPreflightDoesNotReportUnconfirmedStop(t *testing.T) {
	h := newTapHarness(t)
	h.preflight = "sit_toggle"
	gen, deadline := h.generation, h.pilot.until
	r := h.send("action", Object{"value": "sit_toggle", "confirm": true}, "rejected")
	if r["reason"] != zero.BadBinding || !h.Driving() || h.generation != gen || h.pilot.until != deadline || h.pilot.notice != "" || len(h.orders) != 2 {
		t.Fatal("preflight changed the approval, renewed idle time or retried", r, h.orders)
	}
	h.send("pulse", Object{}, "accepted")
	h.send("stop", Object{}, "executed")
}

func TestLeftKickRequiresNewScopeAndReportedModel(t *testing.T) {
	h := newTapHarness(t)
	f := h.feedback
	f.Models["kick_left"] = true
	action := Object{"value": "kick_left", "confirm": true}
	h.send("action", action, "rejected")
	h.send("stop", Object{}, "executed")
	claim := func(domain string, stage string) {
		raw, _ := h.raw("mac", "claim", Object{"confirm": true, "value": "gamepad-v377-lb"})
		proof := hex.EncodeToString(ed25519.Sign(h.signer, append([]byte(domain), raw...)))
		if r := h.intent("mac", "admin", raw, proof)["receipt"].(Object); r["stage"] != stage {
			t.Fatal(r)
		}
	}
	claim(GamepadApprovalDomain, "rejected")
	claim(LeftKickApprovalDomain, "executed")
	if !h.orders[len(h.orders)-1].LeftKick {
		t.Fatal("guard did not receive the new scope")
	}
	f.Models["kick_left"] = false
	h.send("action", action, "rejected")
	f.Models["kick_left"] = true
	h.send("action", Object{"value": "kick_left"}, "rejected")
	h.send("action", Object{"value": "skill", "confirm": true}, "rejected")
	h.send("action", action, "accepted")
	if !h.Driving() || h.orders[len(h.orders)-1].Op != "kick_left" {
		t.Fatal("missing left kick")
	}
	h.send("stop", Object{}, "executed")
}

func TestNamedSitNeverMasksOtherInput(t *testing.T) {
	h := newTapHarness(t)
	h.namedSit = true
	before := time.Now()
	h.send("action", Object{"value": "sit_toggle", "confirm": true}, "accepted")
	busy := sampleForPad(true, true)
	active := true
	busy.Controlled, busy.Motion.Controlled = &active, &active
	h.UpdateAt(busy, before)
	if h.Driving() || h.pilot.notice != zero.BadInput {
		t.Fatal("named skill incorrectly allowed overlapping input")
	}
}

func TestPlayDeadHoldCannotRenewAfterGuardRelease(t *testing.T) {
	h := newTapHarness(t)
	h.feedback.Models["play_dead"] = true
	press := Object{"value": "play_dead", "confirm": true, "enable": true}
	keep := Object{"value": "play_dead", "confirm": true, "enable": false}
	h.feedback.Policy = "sit"
	h.send("drive", press, "rejected")
	h.feedback.Policy = "walk"
	h.send("drive", press, "accepted")
	if r := h.send("drive", press, "rejected"); r["reason"] != zero.BadInput {
		t.Fatal("duplicate press mistaken for an idle renewal", r)
	}
	h.feedback.Policy = "play_dead"
	h.send("drive", keep, "accepted")
	h.playDone = true
	h.feedback.Policy = "walk"
	h.send("drive", keep, "executed")
	if h.pilot.input != "" || !h.Driving() {
		t.Fatal("did not clear the hold")
	}
	end, pulse, orders := h.pilot.until, h.pilot.lastPulse, len(h.orders)
	if r := h.send("drive", keep, "rejected"); r["reason"] != "No active button press to renew." {
		t.Fatal("late renewal reported an input conflict", r)
	}
	if !h.Driving() || end != h.pilot.until || pulse != h.pilot.lastPulse || len(h.orders) != orders {
		t.Fatal("late renewal extended the lease or sent a second press")
	}
	h.send("stop", Object{}, "executed")
}

func TestRenewalAfterRefusedRoll(t *testing.T) {
	h := newTapHarness(t)
	h.feedback.Models["roulade"] = true
	h.preflight = "roulade"
	if r := h.send("drive", Object{"value": "roulade", "confirm": true, "enable": true}, "rejected"); r["reason"] != zero.BadBinding {
		t.Fatal("first press lost the binding error", r)
	}
	end, pulse, orders := h.pilot.until, h.pilot.lastPulse, len(h.orders)
	if r := h.send("drive", Object{"value": "roulade", "confirm": true, "enable": false}, "rejected"); r["reason"] != noActivePress {
		t.Fatal("idle renewal reported another fault", r)
	}
	if !h.Driving() || end != h.pilot.until || pulse != h.pilot.lastPulse || len(h.orders) != orders || h.pilot.input != "" {
		t.Fatal("renewal after rejected roll affected control")
	}
	h.send("stop", Object{}, "executed")
}

func TestPlayDeadSupplyTrip(t *testing.T) {
	for _, fail := range []bool{false, true} {
		h := newTapHarness(t)
		h.feedback.Models["play_dead"] = true
		h.send("drive", Object{"value": "play_dead", "confirm": true, "enable": true}, "accepted")
		s := sampleForPad(true, true)
		*s.Volts, *s.Hottest = 6.99, 60
		want := zero.BadSupply
		if fail {
			h.refuse, want = "stop", zero.BadStop
		}
		h.Update(s)
		if h.Driving() || h.pilot.released || h.orders[len(h.orders)-1].Op != "stop" || h.pilot.notice != want {
			t.Fatal("unsafe protective exit", h.pilot, h.orders)
		}
		// Both normal polling and the independent joint summary can recover
		// before the Mac sees this packet. The event must retain the trip.
		*s.Volts, *s.Hottest = 7.5, 36
		h.Update(s)
		packet, err := h.Packet("mac", "admin")
		if err != nil {
			t.Fatal(err)
		}
		data, err := json.Marshal(packet["duck"])
		if err != nil {
			t.Fatal(err)
		}
		var d struct {
			Pilot struct{ SupplyTrip *supplyTrip }
			Logs  []struct {
				Text       string
				SupplyTrip *supplyTrip
			}
		}
		if err = json.Unmarshal(data, &d); err != nil {
			t.Fatal(err)
		}
		last := d.Logs[len(d.Logs)-1]
		if last.Text != want {
			t.Fatal(last.Text)
		}
		for _, trip := range []*supplyTrip{d.Pilot.SupplyTrip, last.SupplyTrip} {
			if trip == nil || trip.InputReleased == fail || trip.Volts == nil || *trip.Volts != 6.99 ||
				trip.Hottest == nil || *trip.Hottest != 60 || !slices.Equal(trip.Causes, []string{"low_voltage", "high_temperature"}) {
				t.Fatalf("missing trip details: %+v", trip)
			}
		}
		h.send("drive", Object{"value": "play_dead", "confirm": true, "enable": false}, "rejected")
		h.claim()
		if h.pilot.trip != nil || h.pilot.notice != "" {
			t.Fatal("previous trip on a fresh claim")
		}
		if h.events[len(h.events)-2]["supplyTrip"] == nil {
			t.Fatal("fresh claim erased history")
		}
	}
}

type supplyMonitor struct{ *virtualMonitor }

func (m supplyMonitor) Do(o guard.Order) guard.Reply {
	if o.Op == "sit_toggle" {
		// The monitor's independent sample can disagree with the polling loop.
		s := sampleForPad(true, true)
		s.Volts = nil
		return guard.Reply{Reason: zero.BadSupply, Released: true, Supply: s.SupplyFault()}
	}
	return m.virtualMonitor.Do(o)
}

func TestInputPreflightUsesMonitorSupplySample(t *testing.T) {
	h := newTapHarness(t)
	h.pilot.monitor = supplyMonitor{h.virtualMonitor}
	h.send("action", Object{"value": "sit_toggle", "confirm": true}, "unknown")
	trip := h.pilot.trip
	if h.Driving() || h.pilot.released || trip == nil || !trip.InputReleased || trip.Volts != nil ||
		!slices.Equal(trip.Causes, []string{"voltage_unavailable"}) {
		t.Fatalf("missing guard fault: %+v", trip)
	}
}
