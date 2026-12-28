// Package install owns exactly two units, an identity, and two binary slots.
// All paths in production are constants. No user-selected paths or commands.
package install

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"microduckfarm.dev/bridge/internal/farm"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

//go:embed duck-farm-guard.service
var guard string

//go:embed duck-farm-bridge.service
var service string

const Base = "/opt/microduck-farm"
const Identity = "/var/lib/microduck-farm/identity"
const Socket = "/run/duck-farm-guard/lease.sock"
const FeedbackSocket = "/run/duck-farm-guard/feedback.sock"
const unitDir = "/etc/systemd/system/"
const first = "duck-farm-guard.service"
const second = "duck-farm-bridge.service"

var units = map[string]string{first: guard, second: service}

type Installer struct {
	Root       string
	PilotKey   string
	Systemctl  func(...string) error
	Check      func(farm.Identity) error
	Unregister func(farm.Identity) error
}

func Systemctl(args ...string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/systemctl", args...)
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "LANG=C"}
	return cmd.Run()
}
func (i Installer) path(p string) string { return filepath.Join(i.Root, p) }
func ReadIdentity(path string) (farm.Identity, error) {
	var id farm.Identity
	b, err := os.ReadFile(path)
	if err != nil {
		return id, err
	}
	if err = json.Unmarshal(b, &id); err != nil {
		return id, errors.New("invalid identity")
	}
	return id, id.Validate()
}
func (i Installer) current() string {
	slot, _ := os.Readlink(i.path(Base + "/current"))
	if slot == "blue" || slot == "green" {
		return slot
	}
	return ""
}
func (i Installer) Version() string {
	b, _ := os.ReadFile(i.path(Base + "/current/version"))
	if len(b) > 48 {
		return "Unknown"
	}
	return strings.TrimSpace(string(b))
}
func (i Installer) Previous() bool { return i.current() != "" && i.verify(other(i.current())) == nil }
func other(slot string) string {
	if slot == "blue" {
		return "green"
	}
	return "blue"
}
func atomic(path string, data []byte, mode os.FileMode) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".staging-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if err = file.Chmod(mode); err != nil {
		return err
	}
	if _, err = file.Write(data); err != nil {
		return err
	}
	if err = file.Sync(); err != nil {
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	if err = os.Rename(file.Name(), path); err != nil {
		return err
	}
	dir, err := os.Open(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}
func (i Installer) save(id farm.Identity) error {
	b, err := json.Marshal(id)
	if err != nil {
		return err
	}
	return atomic(i.path(Identity), b, 0600)
}
func digest(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }
func manifest(image string, version, monitor, adapter []byte) string {
	return strings.Join([]string{image, digest(version), digest(monitor), digest(adapter)}, "\n")
}
func (i Installer) verify(slot string) error {
	dir := i.path(Base + "/" + slot)
	var files [5][]byte
	for n, name := range []string{"duck-bridge", "version", first, second, "sha256"} {
		path := dir + "/" + name
		if st, err := os.Lstat(path); err != nil || !st.Mode().IsRegular() || st.Size() <= 0 || st.Size() > 64<<20 {
			return errors.New("invalid slot file")
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		files[n] = data
	}
	if string(files[4]) != manifest(digest(files[0]), files[1], files[2], files[3]) {
		return errors.New("slot checksum mismatch")
	}
	return nil
}
func (i Installer) stage(slot string, b []byte, expected string) error {
	if len(b) == 0 || len(b) > 64<<20 || digest(b) != expected {
		return errors.New("package checksum mismatch")
	}
	dir := i.path(Base + "/" + slot)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	// Enrol only a public verification key. It is part of the slot manifest,
	// so a failed upgrade also restores the old control policy.
	if i.PilotKey != "" {
		if b, err := hex.DecodeString(i.PilotKey); err != nil || len(b) != 32 {
			return errors.New("invalid operator key")
		}
	}
	adapter := strings.Replace(service, "Environment=FARM_PILOT_KEY=\n", "Environment=FARM_PILOT_KEY="+i.PilotKey+"\n", 1)
	// V377 binds /run/robotd.sock as root:robot 0660. Only the local
	// monitor can open it. Keep summary-only hosts without robot bootable.
	monitor := guard
	groups, _ := os.ReadFile(i.path("/etc/group"))
	for line := range strings.Lines(string(groups)) {
		if strings.HasPrefix(line, "robot:") {
			monitor = strings.Replace(monitor, "User=duckfarm\n", "User=duckfarm\nSupplementaryGroups=robot\n", 1)
			break
		}
	}
	for name, v := range map[string]string{first: monitor, second: adapter} {
		if err := atomic(filepath.Join(dir, name), []byte(v), 0644); err != nil {
			return err
		}
	}
	if err := atomic(dir+"/duck-bridge", b, 0755); err != nil {
		return err
	}
	if err := atomic(dir+"/version", []byte(farm.Version), 0644); err != nil {
		return err
	}
	hashes := manifest(expected, []byte(farm.Version), []byte(monitor), []byte(adapter))
	if err := atomic(dir+"/sha256", []byte(hashes), 0644); err != nil {
		return err
	}
	return i.verify(slot)
}
func (i Installer) link(slot string) error {
	if err := i.verify(slot); err != nil {
		return err
	}
	path := i.path(Base + "/current")
	os.Remove(path + ".new")
	if err := os.Symlink(slot, path+".new"); err != nil {
		return err
	}
	if err := os.Rename(path+".new", path); err != nil {
		return err
	}
	for name := range units {
		dest := i.path(unitDir + name)
		if _, err := os.Lstat(dest); os.IsNotExist(err) {
			if err = os.Symlink(Base+"/current/"+name, dest); err != nil {
				return err
			}
		}
	}
	return nil
}
func (i Installer) start(id farm.Identity) error {
	// Restarting the monitor also restarts its dependent. Switch both in a
	// single ordered job and give a manually selected slot its own start budget.
	// Ordinary process crashes still use systemd's restart limits. is-active
	// with multiple unit names succeeds if just ONE is running.
	for _, args := range [][]string{
		{"daemon-reload"}, {"enable", first, second},
		{"stop", second, first}, {"reset-failed", first, second},
		{"start", first, second},
		{"is-active", "--quiet", first}, {"is-active", "--quiet", second},
	} {
		if err := i.Systemctl(args...); err != nil {
			return errors.New("service startup failed")
		}
	}
	return i.Check(id)
}
func (i Installer) remove(id farm.Identity) (string, error) {
	if err := i.Systemctl("disable", "--now", second, first); err != nil {
		return "", errors.New("service stop unconfirmed")
	}
	status := "Uninstalled"
	if i.Unregister != nil && i.Unregister(id) != nil {
		status = "Uninstalled locally · cloud cleanup pending. Old identity destroyed"
	}
	for name := range units {
		if err := os.Remove(i.path(unitDir + name)); err != nil && !os.IsNotExist(err) {
			return "", err
		}
	}
	if err := i.Systemctl("daemon-reload"); err != nil {
		return "", err
	}
	for _, slot := range []string{"blue", "green"} {
		for _, name := range []string{first, second, "duck-bridge", "sha256", "version"} {
			if err := os.Remove(i.path(Base + "/" + slot + "/" + name)); err != nil && !os.IsNotExist(err) {
				return "", err
			}
		}
		_ = os.Remove(i.path(Base + "/" + slot))
	}
	for _, p := range []string{Base + "/current", Base + "/current.new", Identity} {
		if err := os.Remove(i.path(p)); err != nil && !os.IsNotExist(err) {
			return "", err
		}
	}
	_ = os.Remove(i.path(Base))
	_ = os.Remove(filepath.Dir(i.path(Identity)))
	return status, nil
}

// Apply holds a device-local lock. A complete verified slot is selected by one
// rename. Interrupted staging never modifies the running slot or calibration.
func (i Installer) Apply(op string, src io.Reader, expected string) (string, error) {
	if err := os.MkdirAll(i.path("/run"), 0755); err != nil {
		return "", err
	}
	lock, err := os.OpenFile(i.path("/run/duck-farm-install.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return "", err
	}
	defer lock.Close()
	if syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		return "", errors.New("another installation is running")
	}
	old := i.current()
	for name := range units {
		p := i.path(unitDir + name)
		if _, err := os.Lstat(p); !os.IsNotExist(err) {
			if target, _ := os.Readlink(p); target != Base+"/current/"+name {
				return "", errors.New("unrelated system service exists")
			}
		}
	}
	id, err := ReadIdentity(i.path(Identity))
	missing := os.IsNotExist(err)
	if err != nil && !missing {
		return "", errors.New("identity unreadable · check on site")
	}
	switch op {
	case "uninstall":
		if missing && old == "" {
			return "Already absent", nil
		}
		return i.remove(id)
	case "recover":
		if missing || old == "" {
			return "", errors.New("not installed")
		}
		prev := id
		id.Admin = farm.Random()
		if err = i.save(id); err != nil {
			return "", err
		}
		if err = i.start(id); err != nil {
			if i.save(prev) != nil || i.start(prev) != nil {
				return "", errors.New("manager recovery failed · repair required")
			}
			return "", errors.New("previous manager restored")
		}
		return "Manager replaced", nil
	case "install", "repair", "upgrade", "rollback":
	default:
		return "", errors.New("unknown operation")
	}
	if op == "install" && old != "" && !missing && i.verify(old) == nil && i.Check(id) == nil {
		return "Already installed", nil
	}
	next := other(old)
	if op == "rollback" {
		if old == "" || missing || i.verify(next) != nil {
			return "", errors.New("no verified rollback available")
		}
	} else {
		if src == nil {
			return "", errors.New("missing package")
		}
		b, e := io.ReadAll(io.LimitReader(src, (64<<20)+1))
		if e != nil {
			return "", e
		}
		// Mobile upgrades cannot enrol or replace the Mac's key. Copy it
		// from the verified active slot while holding the installer lock.
		if i.PilotKey == "preserve" {
			if old == "" || missing || i.verify(old) != nil {
				return "", errors.New("cannot verify current enrollment")
			}
			unit, err := os.ReadFile(i.path(Base + "/" + old + "/" + second))
			if err != nil {
				return "", err
			}
			i.PilotKey = ""
			for line := range strings.Lines(string(unit)) {
				if public, ok := strings.CutPrefix(strings.TrimSpace(line), "Environment=FARM_PILOT_KEY="); ok {
					i.PilotKey = public
				}
			}
		}
		if e = i.stage(next, b, expected); e != nil {
			return "", e
		}
	}
	if missing {
		if old != "" {
			return "", errors.New("missing identity · inspect before repair")
		}
		if err = os.MkdirAll(filepath.Dir(i.path(Identity)), 0700); err != nil {
			return "", err
		}
		if id, err = farm.Generate(); err != nil {
			return "", err
		}
		if err = i.save(id); err != nil {
			return "", err
		}
	}
	if err = i.link(next); err == nil {
		err = i.start(id)
	}
	if err != nil {
		if old != "" && i.link(old) == nil && i.start(id) == nil {
			return "", errors.New("startup failed · previous service restored")
		}
		if old == "" {
			if e := i.Systemctl("disable", "--now", second, first); e != nil {
				return "", errors.New("startup and stop unconfirmed · inspect on site")
			}
			_ = os.Remove(i.path(Base + "/current"))
			return "", errors.New("startup failed · no service active, retry installation")
		}
		return "", errors.New("startup failed · rollback unconfirmed, inspect on site")
	}
	return fmt.Sprintf("Healthy · %s", i.Version()), nil
}
