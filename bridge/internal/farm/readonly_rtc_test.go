package farm

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/pion/webrtc/v4"
	"microduckfarm.dev/bridge/internal/zero"
)

// Exercise the production Bridge data channel with a synthetic V377 sample.
// The signaling server, both peers and the identity exist only in this test.
func TestReadOnlyConsoleOverWebRTC(t *testing.T) {
	id, err := Generate()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 12*time.Second)
	defer cancel()
	sockets := make(chan *websocket.Conn, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+id.Key {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/d/" + id.ID() + "/ws":
			ws, err := websocket.Accept(w, r, nil)
			if err != nil {
				t.Error(err)
				return
			}
			defer ws.CloseNow()
			sockets <- ws
			<-ctx.Done()
		case "/d/" + id.ID() + "/leases", "/d/" + id.ID() + "/turn":
			_, _ = w.Write([]byte("{}"))
		default:
			t.Error("unexpected signaling request")
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	cloud := NewCloud(id)
	cloud.api = server.URL + "/"
	state := newHarness(t).State
	state.id = id.ID()
	done := make(chan error, 1)
	go func() { done <- cloud.online(ctx, state, NewGrants(id), "") }()
	defer func() {
		cancel()
		<-done
	}()
	var ws *websocket.Conn
	select {
	case ws = <-sockets:
	case <-ctx.Done():
		t.Fatal("signaling did not connect")
	}

	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	settings := webrtc.SettingEngine{}
	settings.SetIncludeLoopbackCandidate(true)
	settings.SetIPFilter(func(ip net.IP) bool { return ip.IsLoopback() })
	pc, err := webrtc.NewAPI(webrtc.WithSettingEngine(settings)).NewPeerConnection(webrtc.Configuration{})
	check(err)
	defer pc.Close()
	dc, err := pc.CreateDataChannel("farm.v1", nil)
	check(err)
	messages := make(chan []byte, 16)
	dc.OnMessage(func(m webrtc.DataChannelMessage) {
		select {
		case messages <- m.Data:
		case <-ctx.Done():
		}
	})
	offer, err := pc.CreateOffer(nil)
	check(err)
	gathered := webrtc.GatheringCompletePromise(pc)
	check(pc.SetLocalDescription(offer))
	select {
	case <-gathered:
	case <-ctx.Done():
		t.Fatal("offer timed out")
	}
	const sid = "synthetic-mobile-session"
	check(wsjson.Write(ctx, ws, Object{"type": "rtc", "phone": "owner", "from": sid, "sdp": pc.LocalDescription()}))
	var answer struct {
		To  string
		SDP webrtc.SessionDescription
	}
	check(wsjson.Read(ctx, ws, &answer))
	if answer.To != sid {
		t.Fatal("wrong signaling session")
	}
	check(pc.SetRemoteDescription(answer.SDP))
	receive := func(kind string) Object {
		t.Helper()
		for {
			select {
			case raw := <-messages:
				var msg Object
				check(json.Unmarshal(raw, &msg))
				if msg["type"] == kind {
					return msg
				}
			case <-ctx.Done():
				t.Fatal("missing data-channel response", kind)
			}
		}
	}
	receive("state")
	// The data channel authenticates a dedicated video offer. This data-only
	// offer is intentionally incompatible and cannot open a media source.
	camera, err := json.Marshal(Object{"type": "camera", "revision": 1, "enable": true, "sdp": pc.LocalDescription()})
	check(err)
	check(dc.SendText(string(camera)))
	if reply := receive("camera"); reply["revision"] != float64(1) || reply["sdp"] != nil {
		t.Fatal("invalid video-only negotiation")
	}
	check(dc.SendText(`{"type":"camera","revision":2,"enable":false}`))
	if reply := receive("camera"); reply["revision"] != float64(2) {
		t.Fatal("camera close failed")
	}
	on, off := true, false
	state.Update(zero.Snapshot{
		Online: true, Fresh: true, Version: "1.0.377", Firmware: "control.141", Mode: "motion", Phase: "control",
		Input: "drive", Pad: &off, Controlled: &off,
		Motion: &zero.MotionReport{Homed: &on, Policy: &off, Input: "drive", Active: "none", Controlled: &off, Gamepad: &off, SourceAgeMS: 40},
	})
	d := receive("state")["duck"].(Object)
	report, ok := d["motionReport"].(Object)
	if d["pilot"] != nil || !ok || report["homed"] != true || report["policyEnabled"] != false || d["ready"] != false || d["owner"] != "" {
		t.Fatal("invalid remote readback")
	}
	for i, op := range []string{"claim", "drive", "stop"} {
		packet, err := json.Marshal(Object{"id": op, "v": 1, "op": op, "duck": id.ID(), "session": sid, "gen": d["gen"], "seq": i + 1, "ttl": 240, "at": state.now(), "data": Object{}})
		check(err)
		check(dc.SendText(string(packet)))
		receipt := receive("receipt")["receipt"].(Object)
		want := "Hardware locked"
		if op == "stop" {
			want = "Stop unconfirmed"
		}
		if receipt["op"] != op || receipt["stage"] != "rejected" || !strings.Contains(receipt["reason"].(string), want) {
			t.Fatalf("unexpected remote %s receipt", op)
		}
	}
	// A delayed first packet can shift the clock relative to the ticker.
	// Check expiry against the sample, not a fixed number of received frames.
	for {
		next := receive("state")["duck"].(Object)
		if next["now"].(float64)-next["sampled"].(float64) <= 1000 {
			continue
		}
		if next["motionReport"] != nil {
			t.Fatal("remote readback was refreshed without a new source sample")
		}
		break
	}
	check(wsjson.Write(ctx, ws, Object{"type": "left", "session": sid}))
	for {
		if _, err := state.Packet(sid, ""); err != nil {
			break
		}
		select {
		case <-time.After(10 * time.Millisecond):
		case <-ctx.Done():
			t.Fatal("remote session survived disconnection")
		}
	}
}
