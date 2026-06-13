package httpapi

import (
	"bytes"
	"strings"
	"testing"
)

func TestDesktopSuccessTemplateScriptIsValidJavaScript(t *testing.T) {
	var buf bytes.Buffer
	err := desktopSuccessTemplate.Execute(&buf, desktopSuccessViewData{
		AppName:    "Owlpost",
		UserName:   "Test User",
		DeepLink:   "datahopper://callback?session=test",
		HasSession: true,
	})
	if err != nil {
		t.Fatalf("template execute: %v", err)
	}

	html := buf.String()
	if strings.Contains(html, ": boolean") {
		t.Fatalf("desktop success script must not use TypeScript type annotations; found ': boolean' in rendered HTML")
	}
	if !strings.Contains(html, "window.location.href = url") {
		t.Fatalf("expected button click to use direct navigation for deep link")
	}
	if !strings.Contains(html, `data-deep-link="datahopper://callback?session=test"`) {
		t.Fatalf("expected deep link in rendered HTML")
	}
}
