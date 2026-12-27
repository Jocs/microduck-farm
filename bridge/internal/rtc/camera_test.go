package rtc

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/pion/webrtc/v4"
	"github.com/pion/webrtc/v4/pkg/media"
)

// Simulate ZERO's loopback GStreamer signaller, including producer discovery,
// a WebRTC data channel that must never be forwarded, and synthetic RTP.
func TestSharedHeadCamera(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	var opens atomic.Int32
	ended := make(chan struct{}, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Mark each session so a delayed packet from the original media
		// source cannot satisfy any of the reopen assertions below.
		marker := 0x70 + byte(opens.Add(1))
		defer func() { ended <- struct{}{} }()
		ws, err := websocket.Accept(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer ws.CloseNow()
		write := func(data any) bool {
			if err := wsjson.Write(ctx, ws, data); err != nil {
				t.Error(err)
				return false
			}
			return true
		}
		type msg map[string]any
		read := func(op string) bool {
			var data msg
			if err := wsjson.Read(ctx, ws, &data); err != nil || data["type"] != op {
				t.Errorf("wanted %s, got %v (%v)", op, data["type"], err)
				return false
			}
			return true
		}
		if !write(msg{"type": "welcome"}) || !read("list") || !write(msg{"type": "list", "producers": []any{}}) || !read("list") ||
			!write(msg{"type": "list", "producers": []any{msg{"id": "camera"}}}) || !read("startSession") ||
			!write(msg{"type": "sessionStarted", "sessionId": "local"}) {
			return
		}
		pc, err := videoPeer(nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer pc.Close()
		channel, err := pc.CreateDataChannel("upstream", nil)
		if err != nil {
			t.Error(err)
			return
		}
		channel.OnMessage(func(webrtc.DataChannelMessage) { t.Error("upstream control channel was used") })
		track, err := webrtc.NewTrackLocalStaticSample(h264, "fake", "camera")
		if err != nil {
			t.Error(err)
			return
		}
		if _, err = pc.AddTrack(track); err != nil {
			t.Error(err)
			return
		}
		offer, err := pc.CreateOffer(nil)
		if err != nil {
			t.Error(err)
			return
		}
		gathered := webrtc.GatheringCompletePromise(pc)
		if err = pc.SetLocalDescription(offer); err != nil {
			t.Error(err)
			return
		}
		<-gathered
		if !write(msg{"type": "peer", "sessionId": "local", "sdp": pc.LocalDescription()}) {
			return
		}
		var reply struct {
			Type, SessionID string
			SDP             webrtc.SessionDescription
		}
		if err := wsjson.Read(ctx, ws, &reply); err != nil || reply.Type != "peer" || reply.SessionID != "local" {
			t.Errorf("invalid answer: %v", err)
			return
		}
		if err := pc.SetRemoteDescription(reply.SDP); err != nil {
			t.Error(err)
			return
		}
		done := make(chan struct{})
		defer close(done)
		go func() {
			every := time.NewTicker(40 * time.Millisecond)
			defer every.Stop()
			for {
				select {
				case <-done:
					return
				case <-every.C:
					_ = track.WriteSample(media.Sample{Data: []byte{0, 0, 0, 1, 0x65, marker}, Duration: 40 * time.Millisecond})
				}
			}
		}()
		var end msg
		if err := wsjson.Read(ctx, ws, &end); err != nil || end["type"] != "endSession" || end["sessionId"] != "local" {
			t.Error("unexpected signalling message")
		}
	}))
	defer server.Close()
	camera := &Camera{url: "ws" + strings.TrimPrefix(server.URL, "http")}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	type viewer struct{ read, unsubscribe, disconnect func() }
	subscriber := func(marker byte) viewer {
		t.Helper()
		pc, err := webrtc.NewPeerConnection(webrtc.Configuration{})
		check(err)
		pc.OnDataChannel(func(*webrtc.DataChannel) { t.Error("camera forwarded a data channel") })
		video := make(chan *webrtc.TrackRemote, 1)
		pc.OnTrack(func(track *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
			video <- track
		})
		_, err = pc.AddTransceiverFromKind(webrtc.RTPCodecTypeVideo, webrtc.RTPTransceiverInit{Direction: webrtc.RTPTransceiverDirectionRecvonly})
		check(err)
		offer, err := pc.CreateOffer(nil)
		check(err)
		gathered := webrtc.GatheringCompletePromise(pc)
		check(pc.SetLocalDescription(offer))
		<-gathered
		watch, stop := context.WithCancel(ctx)
		answer := make(chan *webrtc.SessionDescription, 1)
		go camera.Watch(watch, *pc.LocalDescription(), nil, answer, func() {})
		sdp := <-answer
		if sdp == nil {
			t.Fatal("video negotiation failed")
		}
		check(pc.SetRemoteDescription(*sdp))
		var track *webrtc.TrackRemote
		select {
		case track = <-video:
		case <-ctx.Done():
			t.Fatal("did not receive synthetic head camera video")
		}
		read := func() {
			t.Helper()
			check(track.SetReadDeadline(time.Now().Add(2 * time.Second)))
			packet, _, err := track.ReadRTP()
			check(err)
			if !strings.EqualFold(track.Codec().MimeType, webrtc.MimeTypeH264) || string(packet.Payload) != string([]byte{0x65, marker}) {
				t.Fatal("RTP payload was not preserved")
			}
		}
		read()
		// Lose the unsubscribe signal while the telemetry session stays open.
		// A DTLS close must end Watch without cancelling its parent context.
		disconnect := func() {
			t.Helper()
			defer stop()
			check(pc.Close())
			select {
			case <-answer:
			case <-time.After(2 * time.Second):
				t.Fatal("camera viewer survived peer close")
			}
		}
		return viewer{
			read:       read,
			disconnect: disconnect,
			unsubscribe: func() {
				stop()
				check(pc.Close())
			},
		}
	}
	first := subscriber(0x71)
	second := subscriber(0x71)
	last := subscriber(0x71)
	first.unsubscribe()
	second.disconnect()
	select {
	case <-ended:
		t.Fatal("camera closed while another viewer was still subscribed")
	case <-time.After(100 * time.Millisecond):
	}
	if opens.Load() != 1 {
		t.Fatal("more than one upstream camera session")
	}
	last.read()
	closeLast := func(stop func()) {
		t.Helper()
		stop()
		select {
		case <-ended:
		case <-time.After(2 * time.Second):
			t.Fatal("last unsubscribe did not close mediad")
		}
	}
	closeLast(last.disconnect)
	// Keep the Bridge's Camera alive, start a fresh WebRTC viewer each
	// time, and require new H.264 payloads after both full shutdowns.
	closeLast(subscriber(0x72).unsubscribe)
	closeLast(subscriber(0x73).unsubscribe)
	if opens.Load() != 3 {
		t.Fatal("expected exactly one new source for each reopen")
	}
}

func TestCameraRejectsControlPeer(t *testing.T) {
	camera := &Camera{}
	for _, m := range []string{"m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "m=video 9 UDP/TLS/RTP/SAVPF 106\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel"} {
		answer := make(chan *webrtc.SessionDescription, 1)
		camera.Watch(t.Context(), webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: "v=0\r\n" + m + "\r\na=recvonly\r\n"}, nil, answer, func() { t.Error("camera woke up") })
		if <-answer != nil || camera.source != nil {
			t.Fatal("non-video offer accepted")
		}
	}
}
