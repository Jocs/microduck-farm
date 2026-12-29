package farm

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"os"
	"slices"
	"testing"
	"time"
)

func TestDeniedPairingChangesPreserveGrantsAndPendingCode(t *testing.T) {
	phone := controllerGrant{Platform: "iOS", Public: Random(), Digest: Random()}
	mac := controllerGrant{Platform: "macOS", Public: Random(), Digest: Random()}
	for _, tc := range []struct {
		name   string
		grants []controllerGrant
		op     string
	}{
		{"legacy revoke with only a Mac", []controllerGrant{mac}, "revoke"},
		{"legacy revoke with multiple devices", []controllerGrant{phone, mac}, "revoke"},
		{"legacy issue with an existing Mac", []controllerGrant{mac}, "issue"},
		{"missing target", []controllerGrant{phone}, "revoke:"},
		{"unknown target", []controllerGrant{phone}, "revoke:" + mac.id()},
		{"unknown operation", []controllerGrant{phone}, "issue-other"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := newHarness(t)
			h.EnablePairing(t.TempDir())
			h.pairing.grants = slices.Clone(tc.grants)
			pending, err := h.managePairing("mac", "admin", "issue-device")
			if err != nil {
				t.Fatal(err)
			}
			if _, err := h.managePairing("mac", "admin", tc.op); err != pairingDenied {
				t.Fatal("expected pairing denial")
			}
			if !slices.Equal(h.pairing.grants, tc.grants) || h.pairing.code != pending["code"] {
				t.Fatal("denial changed pairing state")
			}
		})
	}
}

func TestIndependentPhone(t *testing.T) {
	h := newHarness(t)
	dir := t.TempDir()
	h.EnablePairing(dir)
	for _, v := range [][2]string{{"remote", ""}, {"guest", "observer"}, {"guest", "admin"}} {
		if _, err := h.managePairing(v[0], v[1], "issue"); err == nil {
			t.Fatal("not the manager")
		}
	}
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	credential := Random()
	key := Hash(credential)
	issue := func() []byte {
		reply, err := h.managePairing("mac", "admin", "issue")
		if err != nil {
			t.Fatal(err)
		}
		body, _ := json.Marshal(Object{"code": reply["code"], "credential": credential, "public": hex.EncodeToString(pub)})
		return body
	}
	expired := issue()
	h.pairing.until = time.Now()
	if _, err := h.pairDevice(expired); err == nil {
		t.Fatal("expired")
	}
	limited := issue()
	for range 5 {
		h.pairDevice([]byte("{}"))
	}
	if _, err := h.pairDevice(limited); err == nil {
		t.Fatal("rate limit")
	}
	body := issue()
	if _, err := h.pairDevice(body); err != nil {
		t.Fatal(err)
	}
	if _, err := h.pairDevice(body); err == nil {
		t.Fatal("replay")
	}
	if _, err := h.managePairing("mac", "admin", "issue"); err == nil {
		t.Fatal("silently replaced")
	}
	h.Close("mac")
	h.pilot.public = nil // No Mac key installed or connected.
	h.pairing = devicePairing{}
	h.EnablePairing(dir)
	h.Open("phone", key)
	packet, _ := h.Packet("phone", key)
	if packet["duck"].(Object)["pilot"].(Object)["ios"] != true {
		t.Fatal("missing phone role")
	}
	claim := func(sid, key string, signer ed25519.PrivateKey) string {
		b, _ := h.raw(sid, "claim", Object{"confirm": true, "value": "gamepad-v377-lb"})
		proof := hex.EncodeToString(ed25519.Sign(signer, append([]byte(LeftKickApprovalDomain), b...)))
		return h.intent(sid, key, b, proof)["receipt"].(Object)["stage"].(string)
	}
	if claim("remote", "", priv) != "rejected" || claim("guest", "observer", priv) != "rejected" || claim("phone", key, h.signer) != "rejected" || len(h.orders) != 0 {
		t.Fatal("invalid claim")
	}
	if claim("phone", key, priv) != "executed" {
		t.Fatal("phone")
	}
	h.pilot.public = h.signer.Public().(ed25519.PublicKey)
	h.Open("mac", "admin")
	if claim("mac", "admin", h.signer) != "rejected" {
		t.Fatal("two controllers")
	}
	if _, err := h.managePairing("mac", "admin", "revoke"); err != nil || h.Driving() || h.pairedAccess(key) {
		t.Fatal("revoke")
	}
	if claim("phone", key, priv) != "rejected" {
		t.Fatal("revoked")
	}
	h.claim()
	if !h.Driving() {
		t.Fatal("lost Mac enrollment")
	}
}

// Both platforms use the same code, the same claim scope and the same
// independent monitor. There is never a cloud approval or an inherited key.
func TestPeerPairingAcrossPlatforms(t *testing.T) {
	h := newHarness(t)
	dir := t.TempDir()
	h.EnablePairing(dir)
	pair := func(issuer, key, platform string) (string, ed25519.PrivateKey) {
		t.Helper()
		ticket, err := h.managePairing(issuer, key, "issue-device")
		if err != nil {
			t.Fatal(err)
		}
		public, priv, _ := ed25519.GenerateKey(rand.Reader)
		token := Random()
		req, _ := json.Marshal(Object{"Platform": platform, "Public": hex.EncodeToString(public), "Credential": token, "Code": ticket["code"]})
		if _, err := h.pairDevice(req); err != nil {
			t.Fatal(err)
		}
		if _, err := h.pairDevice(req); err == nil {
			t.Fatal("reused a code")
		}
		return Hash(token), priv
	}
	ios, signPhone := pair("mac", "admin", "iOS")
	h.Open("iphone", ios)
	h.Close("mac")
	mac, signMac := pair("iphone", ios, "macOS")
	h.Open("laptop", mac)
	other, _ := pair("laptop", mac, "iOS")
	h.pairing = devicePairing{}
	h.EnablePairing(dir)
	if len(h.pairing.grants) != 3 || !h.pairedAccess(other) {
		t.Fatal("lost peer")
	}
	claim := func(sid, key string, sign ed25519.PrivateKey) string {
		b, _ := h.raw(sid, "claim", Object{"confirm": true, "value": "gamepad-v377-lb"})
		proof := hex.EncodeToString(ed25519.Sign(sign, append([]byte(LeftKickApprovalDomain), b...)))
		return h.intent(sid, key, b, proof)["receipt"].(Object)["stage"].(string)
	}
	if claim("laptop", mac, signPhone) != "rejected" || claim("laptop", mac, signMac) != "executed" || claim("iphone", ios, signPhone) != "rejected" {
		t.Fatal("wrong scope or simultaneous owners")
	}
	g := h.controller(mac)
	remote := "remote:" + g.Cloud
	if h.pilotPublic(remote) != nil || h.pilotPublic("remote:owner") != nil {
		t.Fatal("signaling identity granted LAN control")
	}
	if _, err := h.managePairing("laptop", mac, "revoke:"+g.id()); err == nil {
		t.Fatal("self revocation")
	}
	if _, err := h.managePairing("iphone", ios, "revoke:"+g.id()); err != nil || h.Driving() || h.pairedAccess(mac) || h.pilotPublic(remote) != nil || !h.pairedAccess(ios) || !h.pairedAccess(other) {
		t.Fatal("revocation scope")
	}
	if claim("iphone", ios, signPhone) != "executed" {
		t.Fatal("remaining peer")
	}
}
func TestUpgradeFromSinglePhone(t *testing.T) {
	h := newHarness(t)
	dir := t.TempDir()
	h.EnablePairing(dir)
	grant := controllerGrant{Duck: h.id, Digest: Random(), Public: Random(), Cloud: Random()}
	old, _ := json.Marshal(Object{"Duck": grant.Duck, "Digest": grant.Digest, "Public": grant.Public, "Cloud": grant.Cloud})
	if err := os.WriteFile(h.pairing.file, old, 0600); err != nil {
		t.Fatal(err)
	}
	h.EnablePairing(dir)
	if !h.pairedAccess(grant.Digest) || h.pilotPublic("remote:"+grant.Cloud) != nil || h.controller(grant.Digest).Platform != "iOS" {
		t.Fatal("original grant lost")
	}
}
