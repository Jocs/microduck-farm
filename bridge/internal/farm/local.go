package farm

import (
	"context"
	"crypto/subtle"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"microduckfarm.dev/bridge/internal/rtc"
)

type Grants struct {
	mu     sync.Mutex
	owner  string
	guests map[string]int64
}

func NewGrants(i Identity) *Grants            { return &Grants{owner: Hash(i.Admin)} }
func (g *Grants) Set(guests map[string]int64) { g.mu.Lock(); defer g.mu.Unlock(); g.guests = guests }
func (g *Grants) allowed(digest string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return subtle.ConstantTimeCompare([]byte(g.owner), []byte(digest)) == 1 || g.guests[digest] > time.Now().UnixMilli()
}
func LAN(id Identity, state *State, grants *Grants) (*http.Server, error) {
	cert, err := id.TLS()
	if err != nil {
		return nil, err
	}
	mux := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		ip, _, _ := net.SplitHostPort(r.RemoteAddr)
		addr := net.ParseIP(ip)
		auth := r.Header.Get("Authorization")
		key := Hash(strings.TrimPrefix(auth, "Bearer "))
		if r.Method != "POST" || r.TLS == nil || r.Header.Get("Origin") != "" || r.URL.RawQuery != "" || !(addr.IsPrivate() || addr.IsLoopback() || addr.IsLinkLocalUnicast()) {
			http.Error(w, "Not authorized", 403)
			return
		}
		if r.URL.Path != "/pair-ios" && r.URL.Path != "/pair-device" && (len(auth) != 71 || !strings.HasPrefix(auth, "Bearer ") || !(grants.allowed(key) || state.pairedAccess(key))) {
			http.Error(w, "Not authorized", 403)
			return
		}
		sid := r.Header.Get("X-Farm-Session")
		limit := 3072
		if r.URL.Path == "/camera" {
			limit = rtc.CameraSignalLimit
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, int64(limit)+1))
		if err != nil || len(body) > limit {
			http.Error(w, "Invalid message", 400)
			return
		}
		var result Object
		switch r.URL.Path {
		case "/pair-ios", "/pair-device":
			result, err = state.pairDevice(body)
		case "/revoke-device":
			var target struct{ ID string }
			if json.Unmarshal(body, &target) != nil || len(target.ID) != 12 {
				err = pairingDenied
			} else {
				result, err = state.managePairing(sid, key, "revoke:"+target.ID)
			}
		case "/issue-ios", "/revoke-ios", "/issue-device":
			result, err = state.managePairing(sid, key, strings.TrimSuffix(r.URL.Path[1:], "-ios"))
			if err == nil && strings.HasPrefix(r.URL.Path, "/issue-") {
				result["fingerprint"] = strings.ToUpper(Hash(id.Root)[:16])
			}
		case "/open":
			sid = Random()[:24]
			if !state.Open(sid, key) {
				http.Error(w, "Too many clients", 429)
				return
			}
			result = Object{"available": true, "session": sid, "id": id.ID()}
		case "/state":
			result, err = state.Packet(sid, key)
			if err != nil {
				http.Error(w, "Reconnect", 403)
				return
			}
		case "/camera":
			respond := state.camera(sid, key, body, grants, nil)
			if respond == nil {
				http.Error(w, "Invalid video session", 403)
				return
			}
			result = respond()
		case "/intent":
			result = state.intent(sid, key, body, r.Header.Get("X-Farm-Approval"))
		case "/close":
			if _, err := state.Packet(sid, key); err != nil {
				http.Error(w, "Already closed", 403)
				return
			}
			state.Close(sid)
			result = Object{"closed": true}
		default:
			http.Error(w, "Not found", 404)
			return
		}
		if err != nil {
			http.Error(w, "Local pairing unavailable", 403)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(result)
	})
	return &http.Server{Handler: mux, ReadHeaderTimeout: 2 * time.Second, ReadTimeout: 4 * time.Second, WriteTimeout: 4 * time.Second, IdleTimeout: 12 * time.Second, MaxHeaderBytes: 4096, TLSConfig: &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS13}}, nil
}
func Listen(ctx context.Context, ln net.Listener, srv *http.Server) error {
	go func() { <-ctx.Done(); _ = srv.Close() }()
	if err := srv.ServeTLS(ln, "", ""); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
