package cli

import (
	"bytes"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"gopkg.in/yaml.v3"
)

// envDoc is the EnvironmentFile shape plus a CLI-only target field.
type envDoc struct {
	Name       string            `yaml:"name"`
	Target     string            `yaml:"target"`
	Variables  map[string]string `yaml:"variables"`
	SecretKeys []string          `yaml:"secretKeys"`
}

type envData struct {
	Target string
	Vars   map[string]string
}

func loadEnvFile(path string) (*envData, error) {
	public, err := decodeEnvFile(path)
	if err != nil {
		return nil, fmt.Errorf("env-file: %w", err)
	}
	out := &envData{
		Target: strings.TrimSpace(public.Target),
		Vars:   copyVars(public.Variables),
	}
	if isLocalEnvName(path) {
		return out, nil
	}
	localPath := localCompanion(path)
	if _, err := os.Stat(localPath); err != nil {
		if os.IsNotExist(err) {
			return out, nil
		}
		return nil, fmt.Errorf("env-file: %w", err)
	}
	local, err := decodeEnvFile(localPath)
	if err != nil {
		return nil, fmt.Errorf("env-file %s: %w", filepath.Base(localPath), err)
	}
	if t := strings.TrimSpace(local.Target); t != "" {
		out.Target = t
	}
	for k, v := range local.Variables {
		out.Vars[k] = v
	}
	return out, nil
}

func decodeEnvFile(path string) (*envDoc, error) {
	data, err := readCapped(path, maxEnvBytes)
	if err != nil {
		return nil, err
	}
	dec := yaml.NewDecoder(bytes.NewReader(data))
	dec.KnownFields(true)
	var doc envDoc
	if err := dec.Decode(&doc); err != nil {
		return nil, err
	}
	var extra yaml.Node
	if err := dec.Decode(&extra); err != io.EOF {
		if err == nil {
			return nil, fmt.Errorf("must contain a single YAML document")
		}
		return nil, err
	}
	if doc.Variables == nil {
		doc.Variables = map[string]string{}
	}
	return &doc, nil
}

func localCompanion(path string) string {
	ext := filepath.Ext(path)
	base := strings.TrimSuffix(path, ext)
	if ext == "" {
		ext = ".yml"
	}
	return base + ".local" + ext
}

func isLocalEnvName(path string) bool {
	base := filepath.Base(path)
	return strings.HasSuffix(base, ".local.yml") || strings.HasSuffix(base, ".local.yaml")
}

func copyVars(in map[string]string) map[string]string {
	out := make(map[string]string, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func processVars(environ []string) map[string]string {
	out := map[string]string{}
	for _, e := range environ {
		k, v, ok := strings.Cut(e, "=")
		if !ok || !strings.HasPrefix(k, envVarPrefix) {
			continue
		}
		name := strings.TrimPrefix(k, envVarPrefix)
		if name == "" {
			continue
		}
		out[name] = v
	}
	return out
}

func lookupEnv(environ []string, name string) string {
	for i := len(environ) - 1; i >= 0; i-- {
		k, v, ok := strings.Cut(environ[i], "=")
		if ok && k == name {
			return v
		}
	}
	return ""
}

func mergeVars(file, process, flags map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range file {
		out[k] = v
	}
	for k, v := range process {
		out[k] = v
	}
	for k, v := range flags {
		out[k] = v
	}
	return out
}

func resolveVars(opts *options, environ []string) (vars map[string]string, envTarget string, err error) {
	fileVars := map[string]string{}
	if opts.envFile != "" {
		loaded, err := loadEnvFile(opts.envFile)
		if err != nil {
			return nil, "", err
		}
		fileVars = loaded.Vars
		envTarget = loaded.Target
	}
	return mergeVars(fileVars, processVars(environ), opts.vars), envTarget, nil
}

func resolveTarget(flagTarget, envTarget string, environ []string) (string, error) {
	t := strings.TrimSpace(flagTarget)
	if t == "" {
		t = strings.TrimSpace(lookupEnv(environ, envTargetName))
	}
	if t == "" {
		t = strings.TrimSpace(envTarget)
	}
	if t == "" {
		return "", fmt.Errorf("target is required (--target, %s, or env-file target)", envTargetName)
	}
	if !strings.HasPrefix(t, "https://") && !strings.HasPrefix(t, "http://") {
		return "", fmt.Errorf("target must start with https:// or http://")
	}
	return t, nil
}

func readCapped(path string, max int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if st.IsDir() {
		return nil, fmt.Errorf("%s is a directory", path)
	}
	if st.Size() > max {
		return nil, fmt.Errorf("file exceeds the %d byte limit", max)
	}
	data, err := io.ReadAll(io.LimitReader(f, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > max {
		return nil, fmt.Errorf("file exceeds the %d byte limit", max)
	}
	return data, nil
}
