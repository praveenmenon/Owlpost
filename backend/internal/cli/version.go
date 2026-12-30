package cli

import (
	"fmt"
	"io"
	"os"
	"runtime/debug"
	"strings"
)

// Version is the CLI version. Release builds may override it with -ldflags.
var Version = "dev"

func cmdVersion(stdout io.Writer) int {
	fmt.Fprintf(stdout, "owlpost %s\n", resolveVersion())
	if exe, err := os.Executable(); err == nil && strings.TrimSpace(exe) != "" {
		fmt.Fprintln(stdout, exe)
	}
	return ExitOK
}

func resolveVersion() string {
	v := strings.TrimSpace(Version)
	if v != "" && v != "dev" {
		return v
	}
	info, ok := debug.ReadBuildInfo()
	if ok {
		if info.Main.Version != "" && info.Main.Version != "(devel)" {
			return info.Main.Version
		}
		for _, s := range info.Settings {
			if s.Key == "vcs.revision" && s.Value != "" {
				rev := s.Value
				if len(rev) > 7 {
					rev = rev[:7]
				}
				return rev
			}
		}
	}
	if v == "" {
		return "dev"
	}
	return v
}
