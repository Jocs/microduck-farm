package farm

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// Only a paired LAN controller (or the local administrator) can issue
// this code. It never goes to the signaling service or a WebRTC peer.
type controllerGrant struct {
	Duck     string
	Digest   string
	Public   string
	Cloud    string
	Platform string
}
type devicePairing struct {
	file     string
	grants   []controllerGrant
	code     string
	until    time.Time
	attempts int
}

func (s *State) EnablePairing(dir string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !filepath.IsAbs(dir) {
		return
	}
	p := &s.pairing
	p.file = filepath.Join(dir, "ios.json")
	b, err := os.ReadFile(p.file)
	if err != nil {
		return
	}
	var list []controllerGrant
	if json.Unmarshal(b, &list) != nil {
		// Bridge 0.4.0 stored one iPhone in this file.
		var old controllerGrant
		if json.Unmarshal(b, &old) != nil {
			return
		}
		old.Platform = "iOS"
		list = []controllerGrant{old}
	}
	for _, g := range list {
		if g.Duck == s.id && validControllerKey(g.Digest) && validControllerKey(g.Public) && validControllerKey(g.Cloud) && (g.Platform == "iOS" || g.Platform == "macOS") {
			p.grants = append(p.grants, g)
		}
	}
}
func validControllerKey(k string) bool {
	pub, err := hex.DecodeString(k)
	return err == nil && len(pub) == ed25519.PublicKeySize && k != strings.Repeat("0", 64)
}

const maxControllers = 12

func (s *State) controllerDigests() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	var keys []string
	for _, g := range s.pairing.grants {
		keys = append(keys, g.Cloud)
	}
	return strings.Join(keys, ",")
}
func (g controllerGrant) matches(key string) bool {
	return key != "" && subtle.ConstantTimeCompare([]byte(g.Digest), []byte(key)) == 1
}
func (g controllerGrant) id() string { return Hash(g.Public)[:12] }
func (s *State) controller(key string) *controllerGrant {
	for i, g := range s.pairing.grants {
		if g.matches(key) {
			return &s.pairing.grants[i]
		}
	}
	return nil
}
func (s *State) pairedLocal(key string) bool {
	return !strings.HasPrefix(key, "remote:") && s.controller(key) != nil
}
func (s *State) pairedAccess(key string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pairedLocal(key)
}
func (s *State) pilotPublic(key string) ed25519.PublicKey {
	if s.manager(key) {
		return s.pilot.public
	}
	if g := s.controller(key); g != nil {
		pub, _ := hex.DecodeString(g.Public)
		return pub
	}
	return nil
}
func (p *devicePairing) save(grant []controllerGrant) error {
	b, err := json.Marshal(grant)
	if err != nil {
		return err
	}
	if err = os.WriteFile(p.file+".tmp", b, 0600); err != nil {
		return err
	}
	if err = os.Rename(p.file+".tmp", p.file); err != nil {
		return err
	}
	p.grants = grant
	p.code = ""
	return nil
}

var pairingDenied = errors.New("local pairing unavailable")

func (s *State) managePairing(sid, key, op string) (Object, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := &s.pairing
	if p.file == "" || (!s.manager(key) && !s.pairedLocal(key)) || s.active(sid, key) == nil {
		return nil, pairingDenied
	}
	// The legacy issue/revoke endpoints only know about a single iPhone.
	switch {
	case op == "issue-device", op == "issue" && len(p.grants) == 0:
		if s.driving() || len(p.grants) >= maxControllers {
			return nil, pairingDenied
		}
		return p.issueCode()
	case op == "revoke" && len(p.grants) == 1 && p.grants[0].Platform == "iOS":
		return s.revokeController(key, p.grants[0].id())
	case strings.HasPrefix(op, "revoke:"):
		return s.revokeController(key, strings.TrimPrefix(op, "revoke:"))
	default:
		return nil, pairingDenied
	}
}

func (s *State) revokeController(key, id string) (Object, error) {
	p := &s.pairing
	i := slices.IndexFunc(p.grants, func(g controllerGrant) bool {
		return g.id() == id && !g.matches(key)
	})
	if i < 0 {
		return nil, pairingDenied
	}
	if s.driving() {
		if v := s.sessions[s.pilot.sid]; v != nil && p.grants[i].matches(v.key) {
			s.endPilot("")
		}
	}
	if err := p.save(slices.Delete(slices.Clone(p.grants), i, i+1)); err != nil {
		return nil, err
	}
	return Object{"revoked": true}, nil
}

func (p *devicePairing) issueCode() (Object, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(100000000))
	if err != nil {
		return nil, err
	}
	p.code = fmt.Sprintf("%08d", n)
	p.until = time.Now().Add(5 * time.Minute)
	p.attempts = 5
	return Object{"code": p.code, "expires": p.until.UnixMilli()}, nil
}
func (s *State) pairDevice(body []byte) (Object, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := &s.pairing
	var req struct{ Code, Public, Credential, Platform string }
	if s.pilot == nil || s.driving() || p.file == "" || p.code == "" || p.attempts <= 0 || !time.Now().Before(p.until) || len(p.grants) >= maxControllers {
		return nil, pairingDenied
	}
	p.attempts--
	if json.Unmarshal(body, &req) != nil || !validControllerKey(req.Public) || !validControllerKey(req.Credential) ||
		subtle.ConstantTimeCompare([]byte(req.Code), []byte(p.code)) != 1 {
		return nil, pairingDenied
	}
	if req.Platform == "" {
		req.Platform = "iOS"
	}
	if req.Platform != "iOS" && req.Platform != "macOS" {
		return nil, pairingDenied
	}
	g := controllerGrant{Duck: s.id, Digest: Hash(req.Credential), Public: strings.ToLower(req.Public), Cloud: Hash(Hash("farm/ios/signaling/v1:" + req.Credential)), Platform: req.Platform}
	for _, old := range p.grants {
		if old.Public == g.Public || old.Digest == g.Digest {
			return nil, pairingDenied
		}
	}
	if err := p.save(append(slices.Clone(p.grants), g)); err != nil {
		return nil, err
	}
	return Object{"id": s.id, "paired": true}, nil
}
