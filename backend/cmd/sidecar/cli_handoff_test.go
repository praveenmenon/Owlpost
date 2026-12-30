package main

import "testing"

func TestInvokedAsCLI(t *testing.T) {
	tests := []struct {
		arg0 string
		want bool
	}{
		{arg0: "owlpost", want: true},
		{arg0: "./owlpost", want: true},
		{arg0: "/usr/local/bin/owlpost", want: true},
		{arg0: `C:\Users\me\AppData\Local\Owlpost\cli\bin\owlpost.exe`, want: true},
		{arg0: "OWLPOST.EXE", want: true},
		{arg0: "owlpost-sidecar", want: false},
		{arg0: "/Applications/Owlpost.app/Contents/Resources/sidecar/owlpost-sidecar", want: false},
		{arg0: "owlpost-sidecar.exe", want: false},
		{arg0: "/usr/local/bin/owlpost-sidecar", want: false},
		{arg0: "", want: false},
	}
	for _, tt := range tests {
		if got := invokedAsCLI(tt.arg0); got != tt.want {
			t.Errorf("invokedAsCLI(%q)=%v, want %v", tt.arg0, got, tt.want)
		}
	}
}
