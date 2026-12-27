package farm

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"
)

// Negotiate an answer but never complete ICE: this test exercises the real
// authenticated LAN path without opening a media source.
func TestCameraIsScopedToSessionAndRejectsLateOffers(t *testing.T) {
	id, err := Generate()
	if err != nil {
		t.Fatal(err)
	}
	state := NewState(id.ID())
	grants := NewGrants(id)
	server, err := LAN(id, state, grants)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	guest := Random()
	grants.Set(map[string]int64{Hash(guest): time.Now().Add(time.Minute).UnixMilli()})
	state.Open("owner", Hash(id.Admin))
	state.Open("guest", Hash(guest))
	defer state.Close("owner")
	defer state.Close("guest")
	camera := func(sid, bearer string, rev int, offer *webrtc.SessionDescription, want int) Object {
		t.Helper()
		raw, err := json.Marshal(Object{"type": "camera", "revision": rev, "enable": offer != nil, "sdp": offer})
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("POST", "https://duck/camera", bytes.NewReader(raw))
		r.RemoteAddr = "127.0.0.1:12345"
		r.Header.Set("Authorization", "Bearer "+bearer)
		r.Header.Set("X-Farm-Session", sid)
		w := httptest.NewRecorder()
		server.Handler.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("status: got %d want %d", w.Code, want)
		}
		var result Object
		if want == 200 && json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Fatal("invalid response")
		}
		return result
	}
	status := func(sid, bearer string) string {
		t.Helper()
		packet, err := state.Packet(sid, Hash(bearer))
		if err != nil {
			t.Fatal(err)
		}
		d := packet["duck"].(Object)
		if d["owner"] != "" || d["ready"] != false || len(d["viewers"].([]string)) != 0 {
			t.Fatal("unconfirmed video or control")
		}
		return d["camera"].(string)
	}
	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer pc.Close()
	if _, err = pc.AddTransceiverFromKind(webrtc.RTPCodecTypeVideo, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionRecvonly}); err != nil {
		t.Fatal(err)
	}
	offer, err := pc.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	camera("owner", guest, 1, &offer, 403)
	camera("guest", Random(), 1, &offer, 403)
	camera("expired", id.Admin, 1, &offer, 403)
	if status("owner", id.Admin) != "off" {
		t.Fatal("video active without request")
	}
	result := camera("guest", guest, 1, &offer, 200)
	if result["sdp"] == nil || status("guest", guest) != "opening" || status("owner", id.Admin) != "off" {
		t.Fatal("video signaling not isolated")
	}
	camera("guest", guest, 3, nil, 200)
	camera("guest", guest, 2, &offer, 403)
	if status("guest", guest) != "off" {
		t.Fatal("stale offer restarted a closed camera")
	}
	// Reuse the existing authenticated Farm session. Each newer offer
	// must get its own answer, even if a previous close is still unwinding.
	for _, revision := range []int{4, 6} {
		result = camera("guest", guest, revision, &offer, 200)
		if result["sdp"] == nil || result["revision"] != float64(revision) || status("guest", guest) != "opening" {
			t.Fatalf("camera did not reopen at revision %d", revision)
		}
		camera("guest", guest, revision-1, nil, 403)
		if revision == 4 {
			camera("guest", guest, revision+1, nil, 200)
		}
	}
	grants.Set(nil)
	camera("guest", guest, 7, &offer, 403)
	deadline := time.Now().Add(2 * time.Second)
	for status("guest", guest) != "failed" {
		if time.Now().After(deadline) {
			t.Fatal("camera session survived grant revocation")
		}
		time.Sleep(20 * time.Millisecond)
	}
}
