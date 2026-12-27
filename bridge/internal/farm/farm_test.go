package farm

import (
	"bytes"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"microduckfarm.dev/bridge/internal/zero"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestOfflinePinnedLAN(t *testing.T) {
	id, err := Generate()
	if err != nil {
		t.Fatal(err)
	}
	grants := NewGrants(id)
	state := NewState(id.ID())
	server, err := LAN(id, state, grants)
	if err != nil {
		t.Fatal(err)
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go Listen(t.Context(), ln, server)
	defer server.Close()
	config := &tls.Config{RootCAs: x509.NewCertPool(), ServerName: id.Name(), MinVersion: tls.VersionTLS13}
	url := "https://" + ln.Addr().String()
	bad := &http.Client{Transport: &http.Transport{TLSClientConfig: config.Clone()}}
	if _, err = bad.Post(url+"/open", "application/json", nil); err == nil {
		t.Fatal("untrusted cert accepted")
	}
	config.RootCAs = x509.NewCertPool()
	config.RootCAs.AppendCertsFromPEM([]byte(id.Root))
	client := &http.Client{Transport: &http.Transport{TLSClientConfig: config}}
	defer client.CloseIdleConnections()
	post := func(path, key, sid string, want int) Object {
		r, _ := http.NewRequest("POST", url+"/"+path, bytes.NewBufferString("{}"))
		r.Header.Set("Authorization", "Bearer "+key)
		r.Header.Set("X-Farm-Session", sid)
		res, err := client.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != want {
			t.Fatalf("unexpected %d for %s", res.StatusCode, path)
		}
		b, _ := io.ReadAll(res.Body)
		if bytes.Contains(b, []byte(id.Admin)) || bytes.Contains(b, []byte(id.Key)) {
			t.Fatal("credential leaked")
		}
		var v Object
		if want == 200 && json.Unmarshal(b, &v) != nil {
			t.Fatal("invalid notice")
		}
		return v
	}
	guest := Random()
	post("open", guest, "", 403)
	first := post("open", id.Admin, "", 200)["session"].(string)
	post("state", id.Admin, first, 200)
	post("close", id.Admin, first, 200)
	post("state", id.Admin, first, 403)
	second := post("open", id.Admin, "", 200)["session"].(string)
	if second == first {
		t.Fatal("session reused")
	}
	grants.Set(map[string]int64{Hash(guest): time.Now().Add(time.Hour).UnixMilli()})
	post("state", guest, second, 403)
	sid := post("open", guest, "", 200)["session"].(string)
	post("state", guest, sid, 200)
	grants.Set(nil)
	post("state", guest, sid, 403)
}
func TestDeniedMotionAndRedactedSummary(t *testing.T) {
	state := NewState("duck")
	if !state.Open("browser", "") {
		t.Fatal("open")
	}
	idle := false
	state.Update(zero.Snapshot{Online: true, Version: "V377", Firmware: "control.141", Input: "off", Pad: &idle, Controlled: &idle})
	packet, _ := state.Packet("browser", "")
	d := packet["duck"].(Object)
	if d["simulated"] != false || d["ready"] != false || d["joints"].([]Object)[0]["actual"] != nil {
		t.Fatal("false motion capability")
	}
	makeIntent := func(n int, op string) Object {
		return Object{"id": fmt.Sprint(n), "op": op, "duck": "duck", "session": "browser", "seq": n, "v": 1, "gen": d["gen"], "at": state.now(), "ttl": 220, "data": Object{}}
	}
	test := func(c Object, reason string) {
		b, _ := json.Marshal(c)
		receipt := state.Intent("browser", "", b)["receipt"].(Object)
		if receipt["stage"] != "rejected" || !strings.Contains(receipt["reason"].(string), reason) {
			t.Errorf("unexpected result %v", receipt)
		}
	}
	for key, value := range map[string]any{"session": "other", "duck": "other", "gen": -1, "at": -1500, "ttl": 555} {
		c := makeIntent(1, "drive")
		c[key] = value
		test(c, map[string]string{"session": "Wrong", "duck": "Wrong", "gen": "Stale", "at": "Expired", "ttl": "Expired"}[key])
	}
	test(makeIntent(4, "drive"), "V377")
	test(makeIntent(3, "drive"), "order")
	test(makeIntent(5, "mode"), "On-site")
	test(makeIntent(6, "stop"), "unconfirmed")
	test(makeIntent(7, "fault"), "forbidden")
	busy := true
	state.Update(zero.Snapshot{Online: true, Pad: &busy})
	test(makeIntent(8, "claim"), "Stale generation")
	packet, _ = state.Packet("browser", "")
	d = packet["duck"].(Object)
	test(makeIntent(9, "claim"), "GameSir")
}
func TestMotionReadbackNeverGrantsControl(t *testing.T) {
	s := NewState("duck")
	if !s.Open("viewer", "lan") {
		t.Fatal("session")
	}
	packet := func() Object {
		p, err := s.Packet("viewer", "lan")
		if err != nil {
			t.Fatal(err)
		}
		b, err := json.Marshal(p["duck"])
		var d Object
		if err != nil || json.Unmarshal(b, &d) != nil {
			t.Fatal("invalid state")
		}
		if d["ready"] != false || d["simulated"] != false || d["owner"] != "" || d["torque"] != false {
			t.Fatal("observation incorrectly unlocked control")
		}
		return d
	}
	on, off := true, false
	v := zero.Snapshot{Online: true, Fresh: true, Version: "1.0.377", Firmware: "control.141", Input: "drive", Pad: &off, Controlled: &off}
	v.Motion = &zero.MotionReport{Homed: &off, Policy: &off, Active: "none", Input: "drive", SourceAgeMS: 150}
	s.Update(v)
	d := packet()
	if d["motionReport"].(Object)["homed"] != false {
		t.Fatal("explicit false lost")
	}
	v.Motion = &zero.MotionReport{Homed: &on, Policy: &on, Active: "none", Input: "drive", SourceAgeMS: 150}
	s.Update(v)
	s.Update(v)
	d = packet()
	if d["home"] != true || d["walk"] != true || d["motionReport"].(Object)["policyEnabled"] != true {
		t.Fatal("missing motion flags")
	}
	gen := s.generation
	for n, op := range []string{"claim", "drive", "walk", "action", "stop", "release"} {
		data, _ := json.Marshal(Object{"id": fmt.Sprint(n), "v": 1, "duck": "duck", "session": "viewer", "op": op, "gen": gen, "seq": n + 1, "at": s.now(), "ttl": 220, "data": Object{}})
		r := s.Intent("viewer", "lan", data)["receipt"].(Object)
		if r["stage"] != "rejected" || (op == "stop" || op == "release") && !strings.Contains(r["reason"].(string), "unconfirmed") {
			t.Errorf("unexpected %s receipt %v", op, r)
		}
	}
	v.Motion = &zero.MotionReport{Homed: &on, Policy: &off, Active: "explore", Input: "drive"}
	s.Update(v)
	d = packet()
	if s.generation <= gen || d["external"] != "Autonomous behavior" {
		t.Fatal("did not invalidate old generation on external control")
	}
	logs, _ := json.Marshal(d["logs"])
	for _, want := range []string{"Console reported HOME complete", "Console reported walking policy enabled", "Console reported walking policy disabled"} {
		if bytes.Count(logs, []byte(want)) != 1 {
			t.Fatalf("missing or duplicate transition %s", want)
		}
	}
	s.sampled = s.sampled.Add(-2 * time.Second)
	if d = packet(); d["motionReport"] != nil || d["home"] != false || d["walk"] != false {
		t.Fatal("cached readback survived expiry")
	}
}

func TestCloudRequest(t *testing.T) {
	id, _ := Generate()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		if r.Method != "POST" || r.Header.Get("X-Farm-Bridge") != "1" || r.Header.Get("Authorization") != "Bearer "+id.Key || bytes.Contains(b, []byte(id.Admin)) || bytes.Contains(b, []byte(id.Private)) {
			t.Error("incorrect auth boundary")
		}
		if r.URL.Path == "/register" && !bytes.Contains(b, []byte(Hash(id.Admin))) {
			t.Error("missing verifier")
		}
		fmt.Fprint(w, "{}")
	}))
	defer srv.Close()
	cloud := NewCloud(id)
	cloud.api = srv.URL + "/"
	if cloud.Register(t.Context()) != nil || cloud.Unregister(t.Context()) != nil {
		t.Fatal("identity transaction")
	}
}
