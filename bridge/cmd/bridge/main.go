package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/grandcat/zeroconf"
	"io"
	"microduckfarm.dev/bridge/internal/farm"
	"microduckfarm.dev/bridge/internal/guard"
	"microduckfarm.dev/bridge/internal/install"
	"microduckfarm.dev/bridge/internal/zero"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func main() {
	if len(os.Args) != 2 && (len(os.Args) != 3 || !strings.HasPrefix(os.Args[2], "--pilot=") ||
		(os.Args[1] != "install" && os.Args[1] != "upgrade" && os.Args[1] != "repair")) {
		fmt.Fprintln(os.Stderr, "Choose issue-device, issue-ios, revoke-ios, probe, status, serve, watch, install, upgrade, repair, rollback, recover, bind or uninstall")
		os.Exit(2)
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	var public string
	if len(os.Args) == 3 {
		public = strings.TrimPrefix(os.Args[2], "--pilot=")
	}
	if err := run(ctx, os.Args[1], public); err != nil {
		// Never include an upstream response, auth header or device address here.
		fmt.Fprintln(os.Stderr, err.Error())
		os.Exit(1)
	}
}
func run(ctx context.Context, op, public string) error {
	switch op {
	case "watch":
		// A separate one-way connection keeps raw measurements off the
		// time-critical lease socket and robotd access out of the LAN server.
		go guard.Serve(ctx, install.FeedbackSocket, func(c net.Conn) {
			zero.RelayFeedback(ctx, c)
		})
		return guard.Serve(ctx, install.Socket, func(c net.Conn) {
			guard.WatchPilot(c, func() guard.Pad { return zero.NewPad() })
		})
	case "serve":
		return serve(ctx)
	case "probe", "status":
		return probe(ctx)
	}
	if os.Geteuid() != 0 {
		return errors.New("installation permission required")
	}
	if runtime.GOOS != "linux" || runtime.GOARCH != "arm64" {
		return errors.New("expected Linux ARM64")
	}
	syscall.Umask(022)
	manager := install.Installer{Systemctl: install.Systemctl, Check: healthy, Unregister: func(id farm.Identity) error { return farm.NewCloud(id).Unregister(ctx) }}
	manager.PilotKey = public
	if op == "issue-device" || op == "issue-ios" || op == "revoke-ios" {
		if !isTerminal() {
			return errors.New("use a private interactive terminal")
		}
		id, err := install.ReadIdentity(install.Identity)
		if err != nil {
			return errors.New("check installation")
		}
		return pairingCode(id, op)
	}
	if op == "bind" {
		if isTerminal() {
			return errors.New("binding requires an encrypted noninteractive session")
		}
		id, err := install.ReadIdentity(install.Identity)
		if err != nil || healthy(id) != nil {
			return errors.New("check installation health before binding")
		}
		return json.NewEncoder(os.Stdout).Encode(farm.Object{"id": id.ID(), "root": id.Root, "credential": id.Admin})
	}
	if op != "install" && op != "upgrade" && op != "repair" && op != "recover" && op != "rollback" && op != "uninstall" {
		return errors.New("operation unsupported")
	}
	snapshot := sample(ctx, zero.New())
	if source := snapshot.MaintenanceInput(); source != "" && source != "Maintenance" && source != "Unknown owner" {
		return errors.New("release original input before maintenance")
	}
	self, err := os.Open("/proc/self/exe")
	if err != nil {
		return errors.New("package unavailable")
	}
	defer self.Close()
	h := sha256.New()
	if _, err = io.Copy(h, self); err != nil {
		return errors.New("unable to read package")
	}
	if _, err = self.Seek(0, 0); err != nil {
		return err
	}
	result, err := manager.Apply(op, self, hex.EncodeToString(h.Sum(nil)))
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(farm.Object{"message": result})
}
func isTerminal() bool {
	info, e := os.Stdout.Stat()
	return e != nil || info.Mode()&os.ModeCharDevice != 0
}
func sample(parent context.Context, p *zero.Probe) zero.Snapshot {
	ctx, done := context.WithTimeout(parent, 2200*time.Millisecond)
	defer done()
	return p.Sample(ctx)
}
func probe(ctx context.Context) error {
	s := sample(ctx, zero.New())
	i := install.Installer{}
	v := i.Version()
	active := v != "" && install.Systemctl("is-active", "--quiet", "duck-farm-bridge.service") == nil && install.Systemctl("is-active", "--quiet", "duck-farm-guard.service") == nil
	var disk syscall.Statfs_t
	syscall.Statfs("/", &disk)
	mb := float64(disk.Bavail) * float64(disk.Bsize) / (1 << 20)
	// Do not extend an existing sudo ticket or treat it as passwordless access.
	sudoPath, err := exec.LookPath("/usr/bin/sudo")
	hasSudo := err == nil
	privileged := os.Geteuid() == 0 || hasSudo && exec.CommandContext(ctx, sudoPath, "-k", "-n", "-v").Run() == nil
	sysd := 0
	if out, err := exec.CommandContext(ctx, "/usr/bin/systemctl", "--version").Output(); err == nil {
		fields := strings.Fields(string(out))
		if len(fields) > 1 {
			sysd, _ = strconv.Atoi(fields[1])
		}
	}
	return json.NewEncoder(os.Stdout).Encode(farm.Object{
		"os": runtime.GOOS, "arch": runtime.GOARCH, "firmware": s.Firmware, "app": s.Version, "bridge": v, "active": active, "previous": i.Previous(), "freeMB": int64(mb), "systemd": sysd,
		"motion": s.Online, "phase": s.Phase, "owner": s.MaintenanceInput(), "diagnostic": s.Problem,
		"privileged": privileged, "sudoAvailable": hasSudo, "target": farm.Version,
		"pilotCompatible": s.Version == "1.0.377" && s.Firmware == zero.PilotFirmware,
		"supported":       sysd >= 247 && runtime.GOARCH == "arm64" && runtime.GOOS == "linux" && mb > 64,
	})
}
func localClient(id farm.Identity) (*http.Client, error) {
	roots := x509.NewCertPool()
	if !roots.AppendCertsFromPEM([]byte(id.Root)) {
		return nil, errors.New("invalid root")
	}
	client := &http.Client{Timeout: 1100 * time.Millisecond, Transport: &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots, ServerName: id.Name(), MinVersion: tls.VersionTLS13}}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return client, nil
}
func pairingCode(id farm.Identity, op string) error {
	client, err := localClient(id)
	if err != nil {
		return err
	}
	defer client.CloseIdleConnections()
	var hello struct{ ID, Session string }
	if !postLocal(client, id, "open", "", &hello) || hello.ID != id.ID() {
		return errors.New("Bridge unavailable")
	}
	defer postLocal(client, id, "close", hello.Session, &farm.Object{})
	var result struct {
		Code, Fingerprint string
		Revoked           bool
	}
	if !postLocal(client, id, op, hello.Session, &result) {
		return errors.New("check Bridge version, current session and existing device pairings")
	}
	if result.Revoked {
		fmt.Println("iOS pairing revoked")
		return nil
	}
	fmt.Printf("Microduck #%s  SHA-256 %s  pairing code %s (5 min, single use)\n", strings.ToUpper(id.ID()[26:]), result.Fingerprint, result.Code)
	return nil
}
func postLocal(client *http.Client, id farm.Identity, path, sid string, out any) bool {

	r, _ := http.NewRequest("POST", fmt.Sprintf("https://127.0.0.1:%d/%s", farm.Port, path), bytes.NewBufferString("{}"))
	r.Header.Set("Authorization", "Bearer "+id.Admin)
	r.Header.Set("X-Farm-Session", sid)
	resp, err := client.Do(r)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == 200 && json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(out) == nil
}
func healthy(id farm.Identity) error {
	client, err := localClient(id)
	if err != nil {
		return err
	}
	defer client.CloseIdleConnections()
	post := func(path, sid string, out any) bool { return postLocal(client, id, path, sid, out) }
	for tries := 0; tries < 14; tries++ {
		var hello struct{ ID, Session string }
		if post("open", "", &hello) && hello.ID == id.ID() {
			var packet struct{ Duck struct{ ID, Bridge string } }
			valid := post("state", hello.Session, &packet) && packet.Duck.ID == id.ID() && packet.Duck.Bridge == (install.Installer{}).Version()
			var close farm.Object
			if valid && post("close", hello.Session, &close) {
				return nil
			}
		}
		time.Sleep(250 * time.Millisecond)
	}
	return errors.New("local health check failed")
}

// Type=simple can report active a few milliseconds before the socket exists.
// Allow a bounded wait only at boot. Losing a live monitor always ends this
// instance, including its sessions, instead of reconnecting in place.
func connectMonitor(ctx context.Context, path string) (net.Conn, error) {
	startup, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	var d net.Dialer
	for {
		c, err := d.DialContext(startup, "unix", path)
		if err == nil || !(errors.Is(err, syscall.ENOENT) || errors.Is(err, syscall.ECONNREFUSED)) {
			return c, err
		}
		select {
		case <-startup.Done():
			return nil, startup.Err()
		case <-time.After(25 * time.Millisecond):
		}
	}
}

func serve(ctx context.Context) error {
	path := os.Getenv("CREDENTIALS_DIRECTORY")
	if !filepath.IsAbs(path) {
		return errors.New("missing service credentials")
	}
	id, err := install.ReadIdentity(filepath.Join(path, "identity"))
	if err != nil {
		return errors.New("invalid service credentials")
	}
	conn, err := connectMonitor(ctx, install.Socket)
	if err != nil {
		return errors.New("independent monitor unavailable")
	}
	defer conn.Close()
	child, stop := context.WithCancel(ctx)
	defer stop()
	state := farm.NewState(id.ID())
	state.ConfigurePilot(guard.NewLink(conn), farm.Hash(id.Admin), os.Getenv("FARM_PILOT_KEY"))
	state.EnablePairing(os.Getenv("STATE_DIRECTORY"))
	go state.WatchFeedback(child, install.FeedbackSocket)
	defer state.ShutdownPilot()
	go func() {
		for child.Err() == nil {
			if !state.CheckMonitor() {
				stop()
				return
			}
			time.Sleep(80 * time.Millisecond)
		}
	}()
	grants := farm.NewGrants(id)
	server, err := farm.LAN(id, state, grants)
	if err != nil {
		return errors.New("LAN credential failed")
	}
	ln, err := net.Listen("tcp4", fmt.Sprintf(":%d", farm.Port))
	if err != nil {
		return errors.New("LAN listener unavailable")
	}
	defer ln.Close()
	go func() {
		p := zero.New()
		for child.Err() == nil {
			started := time.Now()
			state.UpdateAt(sample(child, p), started)
			for i := 0; i < 5; i++ {
				time.Sleep(130 * time.Millisecond)
				if state.Driving() {
					break
				}
			}
		}
	}()
	go farm.NewCloud(id).Serve(child, state, grants)
	host := "MicroDuck-" + strings.ToUpper(id.ID()[26:])
	// Only public CA material is advertised. The operator checks its fingerprint
	// against the trusted code issuer before sending a pairing code.
	txt := []string{"id=" + id.ID(), "protocol=1"}
	for i, root := 0, id.Root; len(root) > 0; i++ {
		n := min(200, len(root))
		txt = append(txt, fmt.Sprintf("ca%d=%s", i, root[:n]))
		root = root[n:]
	}
	if service, e := zeroconf.Register(host, "_duckfarm._tcp", "local.", farm.Port, txt, nil); e == nil {
		defer service.Shutdown()
	}
	return farm.Listen(child, ln, server)
}
