// Command watch hosts a separate lease monitor for a local simulator. It has no
// device access. Stdout describes the requests, never an actuator confirmation.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"microduckfarm.dev/bridge/internal/guard"
)

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "Provide a private simulator directory")
		os.Exit(1)
	}
	dir := os.Args[1]
	meta, err := os.Lstat(dir)
	if err != nil || !meta.IsDir() || meta.Mode().Perm()&0077 != 0 {
		fmt.Fprintln(os.Stderr, "Private directory required")
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	writer := json.NewEncoder(os.Stdout)
	err = guard.Run(ctx, filepath.Join(dir, "watch.sock"), func(r guard.Request) {
		if writer.Encode(r) != nil {
			stop()
		}
	})
	if err != nil && ctx.Err() == nil {
		fmt.Fprintln(os.Stderr, "Monitor stopped")
		os.Exit(1)
	}
}
